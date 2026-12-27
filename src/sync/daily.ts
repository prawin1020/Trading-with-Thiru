import { expectedDay, latestDay, tradingDays } from '../db/calendar.ts';
import type { Db } from '../db/client.ts';
import { addDays, istDate, type IsoDate } from '../market/dates.ts';
import { SourceUnavailableError, type IndexBar, type PriceProvider, type RawBar } from '../providers/price-provider.ts';
import { findCatchUp, type CatchUp } from './catch-up.ts';
import { indicesWithHistory, MAX_FAILURES_IN_A_ROW, syncConfig } from './config.ts';
import { derive } from './derive.ts';
import { suspiciousGaps } from './gaps.ts';
import { loadActions, loadHistory, type Kind } from './load.ts';
import { stockGroups } from './plan.ts';
import { clearError, recordError, recordIssues, saveIndexBars, saveStockBars } from './store.ts';

export interface DailyResult {
  /** The newest day that is now in the database. */
  day: IsoDate;
  newDays: IsoDate[];
  /** Stocks whose corporate actions were fetched again. */
  actionsChecked: number;
  /** Stocks that still lack days, so screens leave them out. The next run carries on with them. */
  incomplete: string[];
  /** In an index, but never loaded. That is the backfill's job. */
  neverLoaded: string[];
  /** Why the update stopped early, if it did. */
  stopped: string | undefined;
  /** Set if stocks had missed a trading day. */
  catchUp?: CatchUp;
}

/**
 * Brings the database up to the newest day with as few calls as possible. One
 * call covers every index for a day, and one covers 50 stocks. Only stocks that
 * missed a day need a call of their own.
 *
 * It can be run any number of times: it asks only for what is missing, and for
 * nothing at all when no new day can be out.
 *
 * `onCatchUp` hears of missed days before the calls for them begin. Granting the
 * budget that they need is up to the caller, who owns the call log.
 */
export async function runDaily(db: Db, provider: PriceProvider, now: number, onCatchUp: (catchUp: CatchUp) => void = () => {}): Promise<DailyResult> {
  const start = await latestDay(db);
  if (!start) throw new Error('There is no history to add to yet. Load it first: npm run sync -- backfill');

  const symbols = (await stockGroups(db)).flatMap((group) => group.symbols);
  const result: DailyResult = { day: start, newDays: [], actionsChecked: 0, incomplete: [], neverLoaded: [], stopped: undefined };
  try {
    await update(db, provider, symbols, now, result, onCatchUp);
  } catch (error) {
    if (!(error instanceof SourceUnavailableError)) throw error;
    result.stopped = error.message;
  }
  await derive(db, symbols);

  const states = await statesOf(db, 'stock');
  result.incomplete = symbols.filter((symbol) => (states.get(symbol)?.coveredTo ?? result.day) < result.day);
  result.neverLoaded = symbols.filter((symbol) => !states.get(symbol)?.coveredTo);
  await logSlowdown(db, symbols, now, result.day);
  return result;
}

/** Leaves a record on the day NSE pushed back, because the stocks left over are out of date until a later evening. */
async function logSlowdown(db: Db, symbols: string[], now: number, day: IsoDate): Promise<void> {
  const left = await findCatchUp(db, symbols, day);
  if (left?.pushedBackOn !== istDate(now)) return;
  const detail = `NSE refused calls while ${left.missed.join(', ')} was being caught up. ${left.stocks} stocks were left for the next evenings, with the usual ${left.budget} calls a day`;
  await db.$transaction(recordIssues(db, [{ kind: 'catch-up slowed down', subject: 'market', date: left.pushedBackOn, detail }]));
}

async function update(db: Db, provider: PriceProvider, symbols: string[], now: number, result: DailyResult, onCatchUp: (catchUp: CatchUp) => void): Promise<void> {
  const lookForMissedDays = async () => {
    const found = await findCatchUp(db, symbols, result.day);
    if (!found) return;
    result.catchUp = found;
    onCatchUp(found);
  };
  await lookForMissedDays(); // An earlier run may have left some.
  const nothingNew = result.day >= expectedDay(now);
  if (nothingNew && (await behind(db, 'stock', symbols, result.day)).length === 0 && (await stocksWithUncheckedGaps(db)).length === 0) return;

  result.newDays = await addIndexDays(db, provider, result.day);
  const day = result.newDays.at(-1) ?? result.day;
  result.day = day;
  if (result.newDays.length > 0) await lookForMissedDays();
  // Now and then an index is missing from the list for a day, and a hole could hide a 52-week high.
  await forEach(db, 'index', await behind(db, 'index', indicesWithHistory, day), (index) => fillGap(db, provider, 'index', index, day));

  const renewActions = async (stocks: string[]) => {
    await forEach(db, 'stock', stocks, (symbol) => loadActions(db, provider, symbol, day));
    result.actionsChecked += stocks.length;
  };
  await addLatestBars(db, provider, symbols, day);
  // Before anything else that costs calls: a split today makes today's figures wrong.
  await renewActions(await stocksWithUncheckedGaps(db));
  await forEach(db, 'stock', await behind(db, 'stock', symbols, day), async (symbol) => {
    await fillGap(db, provider, 'stock', symbol, day);
    if ((await stocksWithUncheckedGaps(db)).includes(symbol)) {
      await loadActions(db, provider, symbol, day);
      result.actionsChecked++;
    }
    await derive(db, [symbol]); // Screens can use it now. The last stock may be half an hour away.
  });
  if (result.newDays.length > 0) await renewActions(await longestUnchecked(db, symbols, day));
}

/** Those that lack days, apart from any whose last request failed. They get another try on the next new day. */
async function behind(db: Db, kind: Kind, names: string[], day: IsoDate): Promise<string[]> {
  const states = await statesOf(db, kind);
  return names.filter((name) => {
    const state = states.get(name);
    return state?.coveredTo && state.coveredTo < day && !state.error;
  });
}

async function statesOf(db: Db, kind: Kind) {
  return new Map((await db.syncState.findMany({ where: { kind } })).map((state) => [state.name, state]));
}

async function fillGap(db: Db, provider: PriceProvider, kind: Kind, name: string, day: IsoDate): Promise<void> {
  const { coveredFrom } = await db.syncState.findUniqueOrThrow({ where: { kind_name: { kind, name } } });
  await loadHistory(db, provider, kind, name, { from: coveredFrom!, to: day });
}

/**
 * Adds every trading day since the last one on record, all indices at once, and
 * thereby finds out which days had trading.
 *
 * NSE loads shares and indices separately. A day counts only once it has both,
 * so between the two this adds nothing and the next run tries again.
 */
async function addIndexDays(db: Db, provider: PriceProvider, since: IsoDate): Promise<IsoDate[]> {
  const { to } = await provider.available();
  const days: { date: IsoDate; bars: IndexBar[] }[] = [];
  for (let ask = to; ask > since; ) {
    const bars = await provider.indexDay(ask);
    const date = bars[0]?.date;
    if (!date || date <= since) break;
    days.unshift({ date, bars });
    ask = addDays(date, -1);
  }
  if (days.at(-1)?.date !== to) return []; // The newest day is not complete yet.

  let previous = since;
  for (const { date, bars } of days) {
    await saveIndexBars(db, bars, provider.name, { from: addDays(previous, 1), to: date });
    previous = date;
  }
  return days.map(({ date }) => date);
}

/**
 * Adds the newest day for all stocks, up to 50 with each call. Those that lack
 * earlier days as well are left to their history call. If that has failed
 * before, they are asked about here first, which costs next to nothing.
 */
async function addLatestBars(db: Db, provider: PriceProvider, symbols: string[], day: IsoDate): Promise<void> {
  const states = await statesOf(db, 'stock');
  const [lastDay = day] = await tradingDays(db, { before: day, limit: 1 });
  const lacksOnlyToday = (symbol: string) => states.get(symbol)!.coveredTo! >= lastDay;
  const lacking = symbols.filter((symbol) => {
    const state = states.get(symbol);
    return state?.coveredTo && state.coveredTo < day && (lacksOnlyToday(symbol) || state.error);
  });
  const known = await recentTrading(db);

  for (let i = 0; i < lacking.length; i += provider.limits.quotesPerCall) {
    const batch = lacking.slice(i, i + provider.limits.quotesPerCall);
    const bars = await provider.latestBars(batch);
    // One without a price for the day had no trading. If that goes for most of them, the source is not ready yet, and
    // whoever carried on, the backfill included, would mark the day as done without its prices.
    const older = [...bars.values()].filter((bar) => bar.date < day);
    if (bars.size >= ENOUGH_TO_COMPARE && older.length > bars.size / 2) {
      throw new Error(`The source has the indices of ${day}, but for most stocks still an older price. Try again later.`);
    }
    const doubtful = fromSideMarkets(new Map([...bars].filter(([symbol]) => lacksOnlyToday(symbol))), known);
    for (const symbol of batch) {
      const bar = bars.get(symbol);
      if (!bar) {
        await recordError(db, 'stock', symbol, 'The source has no quote for this symbol. It may have been renamed or delisted.');
        continue;
      }
      if (states.get(symbol)!.error) await clearError(db, 'stock', symbol); // The source answers for it again, so it gets another try.
      // The history call, which comes next, brings all missing days and says which market a price is from.
      if (!lacksOnlyToday(symbol) || doubtful.has(symbol)) continue;
      if (bar.date > day) continue; // Published this very minute. The next run takes it.
      // An older bar means that the stock has not traded since. Either way, nothing is missing between the last day and this one.
      await saveStockBars(db, symbol, { bars: [bar] }, provider.name, { from: lastDay, to: day });
    }
  }
}

interface RecentTrading {
  date: IsoDate;
  close: number;
  averageVolume: number;
}

async function recentTrading(db: Db): Promise<Map<string, RecentTrading>> {
  const rows = await db.$queryRaw<(RecentTrading & { symbol: string })[]>`
    SELECT symbol, max(date) AS date, max(CASE WHEN n = 1 THEN close END) AS close, avg(volume) AS averageVolume
    FROM (SELECT symbol, date, close, volume, row_number() OVER (PARTITION BY symbol ORDER BY date DESC) AS n FROM daily_bars)
    WHERE n <= 20 GROUP BY symbol`;
  return new Map(rows.map((row) => [row.symbol, row]));
}

/** Below this share of a stock's usual volume, a quote is more likely from same-day settlement than from normal trading. */
const PLAUSIBLE_VOLUME = 0.01;
/** So many stocks can show whether something odd is their own trouble or the whole market's. */
const ENOUGH_TO_COMPARE = 10;

/**
 * Now and then NSE sends a side market's price in place of the stock's own, and
 * a quote does not say so. Stored bars can never be corrected, so it has to be
 * noticed here: hardly any volume, or a previous close other than ours. For a
 * block deal, that is the price of the last block deal, however long ago.
 */
function fromSideMarkets(bars: Map<string, RawBar>, known: Map<string, RecentTrading>): Set<string> {
  const quotes = [...bars].flatMap(([symbol, bar]) => {
    const last = known.get(symbol);
    return last && bar.date > last.date ? [{ symbol, bar, last }] : [];
  });
  const thin = quotes.filter(({ bar, last }) => bar.volume < last.averageVolume * PLAUSIBLE_VOLUME);
  const disputed = quotes.filter(({ bar, last }) => bar.prevClose !== null && bar.prevClose !== last.close);
  // After a session that NSE left out, nearly every stock names another previous close.
  const sessionMissing = quotes.length >= ENOUGH_TO_COMPARE && disputed.length > quotes.length / 2;
  return new Set([...thin, ...(sessionMissing ? [] : disputed)].map(({ symbol }) => symbol));
}

/** Those that may have been split since their corporate actions were fetched. */
async function stocksWithUncheckedGaps(db: Db): Promise<string[]> {
  const gaps = await suspiciousGaps(db, { unchecked: true });
  return [...new Set(gaps.filter((gap) => !gap.failed).map((gap) => gap.symbol))];
}

/** A few stocks a night in turn, because some events leave no visible gap and NSE adds others late. */
async function longestUnchecked(db: Db, symbols: string[], day: IsoDate): Promise<string[]> {
  const rows = await db.syncState.findMany({
    where: { kind: 'stock', name: { in: symbols }, actionsTo: { lt: day }, error: null },
    orderBy: [{ actionsTo: 'asc' }, { name: 'asc' }],
    take: syncConfig.actionRefreshesPerDay,
  });
  return rows.map((row) => row.name);
}

/** One stock's trouble must not hold up the others, unless they all have it. */
async function forEach(db: Db, kind: Kind, names: string[], work: (name: string) => Promise<void>): Promise<void> {
  let failuresInARow = 0;
  for (const name of names) {
    try {
      await work(name);
      failuresInARow = 0;
    } catch (error) {
      if (error instanceof SourceUnavailableError) throw error;
      const reason = (error as Error).message;
      await recordError(db, kind, name, reason);
      if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) {
        throw new SourceUnavailableError(`${MAX_FAILURES_IN_A_ROW} in a row failed, so this is not about single stocks. The last one, ${name}: ${reason}`);
      }
    }
  }
}
