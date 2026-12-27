import { expectedDay, latestDay } from '../db/calendar.ts';
import type { Db } from '../db/client.ts';
import { addMonths, type IsoDate } from '../market/dates.ts';
import type { PriceProvider } from '../providers/price-provider.ts';
import { indicesWithHistory, syncConfig } from './config.ts';
import { suspiciousGaps } from './gaps.ts';
import { chunksNeeded, stockGroups } from './plan.ts';

/** Opening an MCP session takes three requests before the first tool can be called. */
const SESSION_CALLS = 3;
/** Finding the newest day with an empty database: which days there are, and whether the indices are out as well. */
export const FIRST_CALLS = SESSION_CALLS + 2;

/** Calls for the daily update when `days` trading days have come out since the last one. After a weekend it takes one more. */
export function updateCalls(stocks: number, days: number, limits: PriceProvider['limits']): number {
  if (days === 0) return SESSION_CALLS;
  const indices = 1 + days; // Which days there are, then all indices for each.
  const prices = days === 1 ? Math.ceil(stocks / limits.quotesPerCall) : stocks; // Bulk quotes know only the newest day.
  const actions = Math.min(syncConfig.actionRefreshesPerDay, stocks);
  return SESSION_CALLS + indices + prices + actions;
}

export interface BudgetRow {
  universe: string;
  /** The line has more stocks than this list alone: those of the lines above it as well. */
  adds: boolean;
  /** Together with every universe above it. */
  stocks: number;
  normalDay: number;
  afterMissedDay: number;
  firstLoad: number;
  fiveYears: number;
}

/** Calls needed from an empty database, for growing parts of the universe. Checks for sudden price gaps come on top. */
export async function budgetTable(db: Db, limits: PriceProvider['limits']): Promise<BudgetRow[]> {
  const to = (await latestDay(db)) ?? expectedDay(Date.now());
  const load = (stocks: number, months: number) => {
    const goal = { from: addMonths(to, -months), to };
    const perIndex = chunksNeeded(undefined, goal, limits.indexHistoryMonths).calls;
    const perStock = chunksNeeded(undefined, goal, limits.stockHistoryMonths).calls + 1; // One for its corporate actions.
    return FIRST_CALLS + indicesWithHistory.length * perIndex + stocks * perStock;
  };
  const sizes = new Map((await db.marketIndex.findMany({ select: { name: true, _count: { select: { memberships: { where: { validTo: null } } } } } })).map((row) => [row.name, row._count.memberships]));
  let stocks = 0;
  return (await stockGroups(db)).map(({ name, symbols }) => {
    stocks += symbols.length;
    return {
      universe: name,
      adds: sizes.get(name) !== stocks,
      stocks,
      normalDay: updateCalls(stocks, 1, limits),
      afterMissedDay: updateCalls(stocks, 2, limits),
      firstLoad: load(stocks, syncConfig.backfillMonths),
      fiveYears: load(stocks, 60),
    };
  });
}

export interface GapChecks {
  average: number;
  most: number;
  mostOn: IsoDate;
}

/** How many stocks a day opened so far from their last close that their corporate actions had to be checked. */
export async function gapChecks(db: Db): Promise<GapChecks | undefined> {
  const gaps = await suspiciousGaps(db);
  const [worst] = [...Map.groupBy(gaps, (gap) => gap.date)].sort(([, a], [, b]) => b.length - a.length);
  if (!worst) return undefined;
  const days = await db.dailyBar.groupBy({ by: ['date'] });
  return { average: gaps.length / days.length, most: worst[1].length, mostOn: worst[0] };
}
