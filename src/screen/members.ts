import { BENCHMARK } from '../db/calendar.ts';
import type { Db, Queries } from '../db/client.ts';
import { addMonths, type IsoDate } from '../market/dates.ts';
import { Prisma, type Indicator } from '../db/generated/client.ts';

export type StockFigures = Indicator & { name: string | null; industry: string | null };

/** A stock or a sector that is missing from a result, and why. */
export interface LeftOut {
  name: string;
  reason: string;
}

export interface Members {
  /** Nearest to its 52-week high first. */
  ranked: StockFigures[];
  unranked: LeftOut[];
}

/** Looks up why stocks have no figures for the day. */
export async function whyNoFigures(db: Queries, day: IsoDate): Promise<(symbol: string) => string> {
  const states = new Map((await db.syncState.findMany({ where: { kind: 'stock' } })).map((state) => [state.name, state]));
  const replaced = new Map((await db.dataIssue.findMany({ where: { kind: 'side market row', date: day } })).map((issue) => [issue.subject, issue.detail]));
  const newest = new Map((await db.indicator.groupBy({ by: ['symbol'], _max: { date: true } })).map((row) => [row.symbol, row._max.date]));
  return (symbol) => {
    const state = states.get(symbol);
    if (state?.error) return state.error;
    if (!state?.coveredTo) return 'no history loaded yet';
    if (state.coveredTo < day) return `prices complete only up to ${state.coveredTo}`;
    if (!state.actionsFrom) return 'history not completely loaded yet';
    return replaced.get(symbol) ?? (newest.has(symbol) ? `no price since ${newest.get(symbol)}` : 'NSE has no prices for it');
  };
}

/** Where NSE's live feed gives another 52-week range than its daily prices, in words. The daily prices count. */
export async function liveFeedNotes(db: Queries, subjects: string[]): Promise<Map<string, string>> {
  const rows = await db.dataIssue.findMany({ where: { kind: 'live feed disagrees', subject: { in: subjects } } });
  return new Map(rows.map(({ subject, date, detail }) => [subject, `NSE's live feed disagreed on ${date}. ${detail}`]));
}

/** How many trading days of the past year these stocks have no price for. Only those that lack any are in the result. */
export async function daysWithoutPrice(db: Queries, day: IsoDate, symbols: string[]): Promise<Map<string, number>> {
  if (symbols.length === 0) return new Map();
  const rows = await db.$queryRaw<{ symbol: string; days: bigint }[]>`
    SELECT i.symbol, count(*) AS days
    FROM indicators i
    JOIN indices x ON x.name = ${BENCHMARK}
    JOIN index_bars t ON t.index_id = x.id AND t.date > ${addMonths(day, -12)} AND t.date BETWEEN i.history_from AND i.date
    WHERE i.date = ${day} AND i.symbol IN (${Prisma.join(symbols)}) AND NOT EXISTS (SELECT 1 FROM daily_bars b WHERE b.symbol = i.symbol AND b.date = t.date)
    GROUP BY i.symbol`;
  return new Map(rows.map((row) => [row.symbol, Number(row.days)]));
}

/** An index's current members with their figures for the day. */
export async function membersByDistanceFromHigh(db: Db, index: string, day: IsoDate): Promise<Members> {
  const members = await db.stock.findMany({
    where: { memberships: { some: { index: { name: index }, validTo: null } } },
    orderBy: { symbol: 'asc' },
    include: { indicators: { where: { date: day } } },
  });
  const why = await whyNoFigures(db, day);

  const result: Members = { ranked: [], unranked: [] };
  for (const { symbol, name, industry, indicators } of members) {
    const [figures] = indicators;
    if (figures?.pctFrom52wHigh != null) {
      result.ranked.push({ ...figures, name, industry });
      continue;
    }
    result.unranked.push({ name: symbol, reason: figures ? `UNADJUSTED: ${figures.unadjustedReason}` : why(symbol) });
  }
  result.ranked.sort((a, b) => b.pctFrom52wHigh! - a.pctFrom52wHigh!);
  return result;
}
