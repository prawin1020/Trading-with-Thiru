import { latestDay, tradingDays } from '../db/calendar.ts';
import type { Db } from '../db/client.ts';
import { addDays, type IsoDate } from '../market/dates.ts';
import { NoDataError, SourceUnavailableError, type IndexBar, type PriceProvider } from '../providers/price-provider.ts';
import { MAX_FAILURES_IN_A_ROW, syncConfig } from './config.ts';
import { derive } from './derive.ts';
import { loadActions, loadHistory } from './load.ts';
import { expectedDay, stockGroups } from './plan.ts';
import { recordError, recordIssues, saveIndexBars, saveStockBars } from './store.ts';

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
}

/**
 * Brings the database up to the newest day with as few calls as possible. One
 * call covers every index for a day, and one covers 50 stocks. Only stocks that
 * missed a day need a call of their own.
 *
 * It can be run any number of times: it asks only for what is missing, and for
 * nothing at all when no new day can be out.
 */
export async function runDaily(db: Db, provider: PriceProvider, now: number): Promise<DailyResult> {
  const start = await latestDay(db);
  if (!start) throw new Error('There is no history to add to yet. Load it first: npm run sync -- backfill');

  const symbols = (await stockGroups(db)).flatMap((group) => group.symbols);
  const result: DailyResult = { day: start, newDays: [], actionsChecked: 0, incomplete: [], neverLoaded: [], stopped: undefined };
  try {
    await update(db, provider, symbols, now, result);
  } catch (error) {
    if (!(error instanceof SourceUnavailableError)) throw error;
    result.stopped = error.message;
  }
  await derive(db, symbols);

  const states = await stockStates(db);
  result.incomplete = symbols.filter((symbol) => (states.get(symbol)?.coveredTo ?? result.day) < result.day);
  result.neverLoaded = symbols.filter((symbol) => !states.get(symbol)?.coveredTo);
  return result;
}

async function update(db: Db, provider: PriceProvider, symbols: string[], now: number, result: DailyResult): Promise<void> {
  const nothingNew = result.day >= expectedDay(now);
  if (nothingNew && (await stocksBehind(db, symbols, result.day)).length === 0 && (await stocksWithUncheckedGaps(db)).length === 0) return;

  result.newDays = await addIndexDays(db, provider, result.day);
  const day = result.newDays.at(-1) ?? result.day;
  result.day = day;

  const renewActions = async (stocks: string[]) => {
    await forEachStock(db, stocks, day, (symbol) => loadActions(db, provider, symbol, day));
    result.actionsChecked += stocks.length;
  };
  await addLatestBars(db, provider, symbols, day);
  // Before anything else that costs calls: a split today makes today's figures wrong.
  await renewActions(await stocksWithUncheckedGaps(db));
  await forEachStock(db, await stocksBehind(db, symbols, day), day, async (symbol) => {
    const { coveredFrom } = await db.syncState.findUniqueOrThrow({ where: { kind_name: { kind: 'stock', name: symbol } } });
    await loadHistory(db, provider, 'stock', symbol, { from: coveredFrom!, to: day });
  });
  await renewActions(await stocksWithUncheckedGaps(db));
  if (result.newDays.length > 0) await renewActions(await longestUnchecked(db, symbols, day));
}

/** Stocks that lack days, apart from those whose last request failed. They get another try on the next new day. */
async function stocksBehind(db: Db, symbols: string[], day: IsoDate): Promise<string[]> {
  const states = await stockStates(db);
  return symbols.filter((symbol) => {
    const state = states.get(symbol);
    return state?.coveredTo && state.coveredTo < day && !state.error;
  });
}

async function stockStates(db: Db) {
  return new Map((await db.syncState.findMany({ where: { kind: 'stock' } })).map((state) => [state.name, state]));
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

/** Below this share of its usual volume, a day is more likely a side market's row than the stock's own. */
const PLAUSIBLE_VOLUME = 0.01;

/** Adds the newest day for all stocks, up to 50 with each call. */
async function addLatestBars(db: Db, provider: PriceProvider, symbols: string[], day: IsoDate): Promise<void> {
  const states = await stockStates(db);
  const lacking = symbols.filter((symbol) => (states.get(symbol)?.coveredTo ?? day) < day);
  const usualVolume = await averageVolumes(db);

  for (let i = 0; i < lacking.length; i += provider.limits.quotesPerCall) {
    const batch = lacking.slice(i, i + provider.limits.quotesPerCall);
    const bars = await provider.latestBars(batch);
    for (const symbol of batch) {
      const bar = bars.get(symbol);
      if (!bar) {
        await recordError(db, 'stock', symbol, 'The source does not know this symbol. It may have been renamed or delisted.');
        await db.$transaction(recordIssues(db, [{ kind: 'not found', subject: symbol, date: day, detail: 'No longer known under this symbol: renamed or delisted' }]));
        continue;
      }
      // Stored bars can never be corrected, so a doubtful one is left to the history call, which names the market it comes from.
      if (bar.volume < (usualVolume.get(symbol) ?? 0) * PLAUSIBLE_VOLUME) continue;
      if (bar.date > day) continue; // Published this very minute. The next run takes it.
      // The reply also says that there was no trading between the bar and today.
      const [dayBefore] = await tradingDays(db, { before: bar.date, limit: 1 });
      await saveStockBars(db, symbol, { bars: [bar] }, provider.name, { from: dayBefore ? addDays(dayBefore, 1) : bar.date, to: day });
    }
  }
}

async function averageVolumes(db: Db): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ symbol: string; average: number }[]>`
    SELECT symbol, avg(volume) AS average
    FROM (SELECT symbol, volume, row_number() OVER (PARTITION BY symbol ORDER BY date DESC) AS n FROM daily_bars)
    WHERE n <= 20 GROUP BY symbol`;
  return new Map(rows.map((row) => [row.symbol, row.average]));
}

/** Those that opened far from their last close since their corporate actions were fetched. It may have been a split. */
async function stocksWithUncheckedGaps(db: Db): Promise<string[]> {
  const rows = await db.$queryRaw<{ symbol: string }[]>`
    SELECT DISTINCT b.symbol FROM daily_bars b
    JOIN sync_state s ON s.kind = 'stock' AND s.name = b.symbol AND s.error IS NULL
    WHERE b.date > s.actions_to AND b.prev_close > 0
      AND abs((CASE WHEN b.open > 0 THEN b.open ELSE b.close END) / b.prev_close - 1) * 100 >= ${syncConfig.suspiciousGapPct}
    ORDER BY b.symbol`;
  return rows.map((row) => row.symbol);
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
async function forEachStock(db: Db, symbols: string[], day: IsoDate, work: (symbol: string) => Promise<void>): Promise<void> {
  let failuresInARow = 0;
  for (const symbol of symbols) {
    try {
      await work(symbol);
      failuresInARow = 0;
    } catch (error) {
      if (error instanceof SourceUnavailableError) throw error;
      const reason = (error as Error).message;
      await recordError(db, 'stock', symbol, reason);
      if (error instanceof NoDataError) await db.$transaction(recordIssues(db, [{ kind: 'not found', subject: symbol, date: day, detail: reason }]));
      if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) {
        throw new SourceUnavailableError(`${MAX_FAILURES_IN_A_ROW} stocks in a row failed, so this is not about single stocks. The last one, ${symbol}: ${reason}`);
      }
    }
  }
}
