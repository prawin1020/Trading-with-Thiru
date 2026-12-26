import type { Db } from '../db/client.ts';
import { addDays, addMonths, istDate, type IsoDate } from '../market/dates.ts';
import { MASTER_LIST } from '../universe/constituents.ts';
import type { PriceProvider } from '../providers/price-provider.ts';
import { indicesWithHistory, syncConfig } from './config.ts';

export interface Span {
  from: IsoDate;
  to: IsoDate;
}

interface State {
  coveredFrom: IsoDate | null;
  coveredTo: IsoDate | null;
  atStart: boolean;
}

/** The last day of the next chunk to ask for, or undefined when nothing is missing. */
export function nextChunk(state: State | null | undefined, goal: Span, monthsPerChunk: number): IsoDate | undefined {
  if (!state?.coveredFrom || !state.coveredTo) return goal.to;
  if (state.coveredTo < goal.to) {
    const reach = addMonths(state.coveredTo, monthsPerChunk);
    return reach < goal.to ? reach : goal.to;
  }
  return state.atStart || state.coveredFrom <= goal.from ? undefined : addDays(state.coveredFrom, -1);
}

/** Calls still needed to reach the goal, and the state they would lead to. An upper limit: a recent listing needs fewer. */
export function chunksNeeded(state: State | null | undefined, goal: Span, monthsPerChunk: number): { calls: number; state: State | null | undefined } {
  let calls = 0;
  for (let end; (end = nextChunk(state, goal, monthsPerChunk)); calls++) {
    const from = addMonths(end, -monthsPerChunk);
    state = {
      coveredFrom: state?.coveredFrom && state.coveredFrom < from ? state.coveredFrom : from,
      coveredTo: state?.coveredTo && state.coveredTo > end ? state.coveredTo : end,
      atStart: state?.atStart ?? false,
    };
  }
  return { calls, state };
}

export interface StockGroup {
  name: string;
  symbols: string[];
}

/** Every stock to keep up to date, in the order that matters: each tier adds only what the ones before it lack. */
export async function stockGroups(db: Db): Promise<StockGroup[]> {
  const memberships = await db.constituentMembership.findMany({ select: { symbol: true, validTo: true, index: { select: { name: true } } }, orderBy: { symbol: 'asc' } });
  const current = memberships.filter((row) => row.validTo === null);
  const seen = new Set<string>();
  const take = (name: string, rows: typeof memberships): StockGroup => {
    const symbols = [...new Set(rows.map((row) => row.symbol))].filter((symbol) => !seen.has(symbol));
    for (const symbol of symbols) seen.add(symbol);
    return { name, symbols };
  };
  const groups = syncConfig.tiers.map((tier) => take(tier, current.filter((row) => row.index.name === tier)));

  // Leaving "Nifty 500" out of the tiers must not bring its stocks back through the sector lists.
  const master = new Set(current.filter((row) => row.index.name === MASTER_LIST).map((row) => row.symbol));
  groups.push(take('Only in a sector list', current.filter((row) => !master.has(row.symbol))));

  // A backtest that held a stock when it left the index needs its later prices too, and those who leave have often done badly.
  const loaded = new Set((await db.syncState.findMany({ where: { kind: 'stock', coveredTo: { not: null } }, select: { name: true } })).map((state) => state.name));
  const left = memberships.filter((row) => syncConfig.tiers.includes(row.index.name) || !master.has(row.symbol));
  groups.push(take('Former members', left.filter((row) => loaded.has(row.symbol))));
  return groups.filter((group) => group.symbols.length > 0);
}

export interface WorkItem {
  kind: 'index' | 'stock';
  name: string;
  group: string;
  goal: Span;
  /** At most. */
  calls: number;
}

/** What a backfill still has to do, in order. Reads only the database. */
export async function planBackfill(db: Db, limits: PriceProvider['limits'], to: IsoDate, months: number): Promise<WorkItem[]> {
  const groups = await stockGroups(db);
  const states = new Map((await db.syncState.findMany()).map((state) => [`${state.kind} ${state.name}`, state as State & { actionsFrom: string | null }]));
  const items: WorkItem[] = [];

  const plan = (kind: WorkItem['kind'], name: string, group: string, goal: Span) => {
    const key = `${kind} ${name}`;
    const before = states.get(key);
    const { calls, state } = chunksNeeded(before, goal, kind === 'stock' ? limits.stockHistoryMonths : limits.indexHistoryMonths);
    const askForActions = kind === 'stock' && !before?.actionsFrom;
    states.set(key, { ...state!, actionsFrom: goal.from });
    if (calls > 0 || askForActions) items.push({ kind, name, group, goal, calls: calls + (askForActions ? 1 : 0) });
  };

  // Everything gets its first year before anything gets five.
  for (const reach of months > syncConfig.backfillMonths ? [syncConfig.backfillMonths, months] : [months]) {
    const goal = { from: addMonths(to, -reach), to };
    const suffix = reach > syncConfig.backfillMonths ? `, back to ${goal.from}` : '';
    for (const index of indicesWithHistory) plan('index', index, `Index histories${suffix}`, goal);
    for (const { name, symbols } of groups) for (const symbol of symbols) plan('stock', symbol, `${name}${suffix}`, goal);
  }
  return items;
}

const SETTLED_BY_HOUR = 18; // The hour from which NSE's end-of-day files are normally complete, as in the cache rules.

/** The newest day that should have been published by now, holidays aside. */
export function expectedDay(now: number): IsoDate {
  let day = istDate(now - SETTLED_BY_HOUR * 60 * 60_000);
  while (isWeekend(day)) day = addDays(day, -1);
  return day;
}

/** How many days should have been published after this one, holidays aside. */
export function expectedDaysAfter(day: IsoDate, now: number): number {
  let days = 0;
  for (const last = expectedDay(now); day < last; ) {
    day = addDays(day, 1);
    if (!isWeekend(day)) days++;
  }
  return days;
}

const isWeekend = (day: IsoDate) => [0, 6].includes(new Date(day).getUTCDay());
