import { BENCHMARK } from '../src/db/calendar.ts';
import type { Db } from '../src/db/client.ts';
import { runBackfill, type BackfillHooks } from '../src/sync/backfill.ts';
import { indicesWithHistory } from '../src/sync/config.ts';
import { planBackfill } from '../src/sync/plan.ts';
import { fakeProvider, indexBars, stockBars, weekdays, type Market } from './fake-provider.ts';

export const TODAY = '2026-12-24';
export const FIVE_YEARS = weekdays('2021-12-27', TODAY);
/** Enough for an index that nothing is computed from. Only the Nifty 50 has to show every trading day. */
const NOW_AND_THEN = FIVE_YEARS.filter((_, i) => i % 20 === 0);

/** A market in which every stock has five years of prices, except NEWCO, which was listed on 10 August 2026. */
export function market(symbols: string[]): Market {
  return {
    today: TODAY,
    stocks: Object.fromEntries(symbols.map((symbol) => [symbol, stockBars(symbol === 'NEWCO' ? weekdays('2026-08-10', TODAY) : FIVE_YEARS, (_, i) => 100 + (i % 10))])),
    indices: Object.fromEntries(indicesWithHistory.map((index) => [index, indexBars(index, index === BENCHMARK ? FIVE_YEARS : NOW_AND_THEN, (_, i) => 20_000 + i)])),
    actions: {},
  };
}

export const quiet = (more: Partial<BackfillHooks> = {}): BackfillHooks => ({ onDone() {}, onFailed() {}, onWait() {}, sleep: async () => {}, ...more });

/** What `npm run sync -- backfill --start` does: plan from what is stored, then work through it. */
export async function backfill(db: Db, { provider }: ReturnType<typeof fakeProvider>, months = 13, hooks = quiet()) {
  const plan = await planBackfill(db, provider.limits, TODAY, months);
  return { plan, result: await runBackfill(db, provider, plan, hooks) };
}

export const historyCalls = (calls: string[]) => calls.filter((call) => call.startsWith('history'));
export const contents = async (db: Db) => ({
  bars: await db.dailyBar.findMany({ omit: { fetchedAt: true }, orderBy: [{ symbol: 'asc' }, { date: 'asc' }] }),
  indexBars: await db.indexBar.count(),
  figures: await db.indicator.findMany({ orderBy: { symbol: 'asc' } }),
  states: await db.syncState.findMany({ omit: { updatedAt: true }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
});
