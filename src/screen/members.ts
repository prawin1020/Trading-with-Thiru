import type { Db } from '../db/client.ts';
import type { IsoDate } from '../market/dates.ts';
import type { Indicator } from '../db/generated/client.ts';

export type StockFigures = Indicator & { name: string | null; industry: string | null };

export interface Members {
  /** Nearest to its 52-week high first. */
  ranked: StockFigures[];
  /** Members that cannot be ranked, and why. */
  unranked: { symbol: string; reason: string }[];
}

/** An index's current members with their figures for the day. */
export async function membersByDistanceFromHigh(db: Db, index: string, day: IsoDate): Promise<Members> {
  const members = await db.stock.findMany({
    where: { memberships: { some: { index: { name: index }, validTo: null } } },
    orderBy: { symbol: 'asc' },
    include: { indicators: { where: { date: day } } },
  });
  const states = new Map((await db.syncState.findMany({ where: { kind: 'stock' } })).map((state) => [state.name, state]));

  const result: Members = { ranked: [], unranked: [] };
  for (const { symbol, name, industry, indicators } of members) {
    const [figures] = indicators;
    if (figures?.pctFrom52wHigh != null) {
      result.ranked.push({ ...figures, name, industry });
      continue;
    }
    const state = states.get(symbol);
    const reason = figures ? `UNADJUSTED: ${figures.unadjustedReason}`
      : state?.error ? state.error
      : !state?.coveredTo ? 'no history loaded yet'
      : state.coveredTo < day ? `prices complete only up to ${state.coveredTo}`
      : 'NSE has no usable price for this day';
    result.unranked.push({ symbol, reason });
  }
  result.ranked.sort((a, b) => b.pctFrom52wHigh! - a.pctFrom52wHigh!);
  return result;
}
