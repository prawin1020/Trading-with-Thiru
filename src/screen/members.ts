import type { Db } from '../db/client.ts';
import type { IsoDate } from '../market/dates.ts';
import type { Indicator } from '../db/generated/client.ts';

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
export async function whyNoFigures(db: Db, day: IsoDate): Promise<(symbol: string) => string> {
  const states = new Map((await db.syncState.findMany({ where: { kind: 'stock' } })).map((state) => [state.name, state]));
  const replaced = new Map((await db.dataIssue.findMany({ where: { kind: 'side market row', date: day } })).map((issue) => [issue.subject, issue.detail]));
  return (symbol) => {
    const state = states.get(symbol);
    if (state?.error) return state.error;
    if (!state?.coveredTo) return 'no history loaded yet';
    if (state.coveredTo < day) return `prices complete only up to ${state.coveredTo}`;
    if (!state.actionsFrom) return 'history not completely loaded yet';
    return replaced.get(symbol) ?? 'NSE has no price for this day';
  };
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
