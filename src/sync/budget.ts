import { latestDay } from '../db/calendar.ts';
import type { Db } from '../db/client.ts';
import { addMonths, type IsoDate } from '../market/dates.ts';
import type { PriceProvider } from '../providers/price-provider.ts';
import { indicesWithHistory, syncConfig } from './config.ts';
import { chunksNeeded, expectedDay, stockGroups } from './plan.ts';

/** Opening an MCP session takes three requests before the first tool can be called. */
const SESSION_CALLS = 3;

export interface BudgetRow {
  universe: string;
  /** Together with every universe above it. */
  stocks: number;
  normalDay: number;
  /** Bulk quotes know only the newest day, so each stock then needs a history call. */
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
    return SESSION_CALLS + 2 + indicesWithHistory.length * perIndex + stocks * perStock;
  };
  let stocks = 0;
  return (await stockGroups(db)).map(({ name, symbols }) => {
    stocks += symbols.length;
    // Which days there are, all indices for the newest, and the corporate actions that are due for a check.
    const everyDay = SESSION_CALLS + 2 + Math.min(syncConfig.actionRefreshesPerDay, stocks);
    return {
      universe: name,
      stocks,
      normalDay: everyDay + Math.ceil(stocks / limits.quotesPerCall),
      afterMissedDay: everyDay + 1 + stocks, // The indices of the day before, and each stock's history in place of the quotes.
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

/** How many stocks a day opened so far from their last close that their corporate actions have to be checked. */
export async function gapChecks(db: Db): Promise<GapChecks | undefined> {
  const days = await db.$queryRaw<{ date: IsoDate; gaps: bigint }[]>`
    SELECT date, sum(prev_close > 0 AND abs((CASE WHEN open > 0 THEN open ELSE close END) / prev_close - 1) * 100 >= ${syncConfig.suspiciousGapPct}) AS gaps
    FROM daily_bars GROUP BY date ORDER BY gaps DESC`;
  const [worst] = days;
  if (!worst) return undefined;
  return { average: days.reduce((sum, day) => sum + Number(day.gaps), 0) / days.length, most: Number(worst.gaps), mostOn: worst.date };
}
