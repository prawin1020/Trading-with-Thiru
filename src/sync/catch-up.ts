import { PUSHES_BACK } from '../db/call-log.ts';
import { tradingDays } from '../db/calendar.ts';
import type { Db } from '../db/client.ts';
import type { IsoDate } from '../market/dates.ts';
import { syncConfig } from './config.ts';

/** What a run has to make up for, when some stocks lack a trading day before the newest one. */
export interface CatchUp {
  /** The days, oldest first. */
  missed: IsoDate[];
  /** How many stocks lack one. Each needs a call of its own. */
  stocks: number;
  /** Calls allowed today, all jobs but the backfill together. */
  budget: number;
  /** NSE has pushed back since the first of these days, last on this one. */
  pushedBackOn: IsoDate | undefined;
}

/**
 * Making up for a missed day takes more calls than the daily budget has, so such
 * a run gets a larger one. The danger in that is not the time it takes, but that
 * NSE blocks us. Once it has pushed back, the rest is therefore spread over the
 * following evenings with the usual budget, until nothing is missing any more.
 */
export async function findCatchUp(db: Db, symbols: string[], newest: IsoDate): Promise<CatchUp | undefined> {
  const [dayBefore] = await tradingDays(db, { before: newest, limit: 1 });
  if (!dayBefore) return undefined;
  // One whose last request failed is left out, as in the update itself. Or a delisted stock would raise the budget every day.
  const behind = await db.syncState.findMany({ where: { kind: 'stock', name: { in: symbols }, error: null, coveredTo: { lt: dayBefore } }, orderBy: { coveredTo: 'asc' } });
  const [furthest] = behind;
  if (!furthest) return undefined;

  const missed = (await tradingDays(db, { before: newest })).filter((day) => day > furthest.coveredTo!);
  const pushedBack = await db.mcpCall.findFirst({ where: { httpStatus: { in: PUSHES_BACK }, day: { gte: missed[0]! } }, orderBy: { id: 'desc' } });
  return { missed, stocks: behind.length, budget: pushedBack ? syncConfig.dailyCallBudget : syncConfig.catchUpCallBudget, pushedBackOn: pushedBack?.day };
}
