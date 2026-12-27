import { BENCHMARK } from '../src/db/calendar.ts';
import type { Db } from '../src/db/client.ts';
import type { CorporateAction } from '../src/market/adjust.ts';
import type { RawBar } from '../src/providers/price-provider.ts';
import { derive } from '../src/sync/derive.ts';
import { saveActions, saveIndexBars, saveStockBars } from '../src/sync/store.ts';
import { fakeProvider, indexBars, stockBars, weekdays, type Market } from './fake-provider.ts';
import { setMembers, testDatabase } from './test-database.ts';

/** Friday, the last day in the database before each test. The market goes on until Wednesday the 23rd. */
export const FRIDAY = '2026-12-18';
export const DAYS = weekdays('2026-11-02', '2026-12-23');
export const evening = (date: string) => Date.parse(`${date}T19:00+05:30`);

interface Setup {
  symbols: string[];
  /** Which index has which of them. All are in the Nifty 500 unless this says otherwise. */
  lists?: Record<string, string[]>;
  /** Replaces a stock's ordinary bars. */
  bars?: Record<string, RawBar[]>;
  actions?: Record<string, CorporateAction[]>;
  today: string;
}

/** A database that is complete up to Friday, and a market that has moved on to `today`. */
export async function setup({ symbols, lists = { 'Nifty 500': symbols }, bars = {}, actions = {}, today }: Setup) {
  const market: Market = {
    today,
    stocks: Object.fromEntries(symbols.map((symbol) => [symbol, bars[symbol] ?? stockBars(DAYS, () => 100)])),
    indices: { [BENCHMARK]: indexBars(BENCHMARK, DAYS, (_, i) => 20_000 + i), 'Nifty Bank': indexBars('Nifty Bank', DAYS, () => 50_000) },
    actions,
  };
  const db = await testDatabase();
  await setMembers(db, lists);
  const covered = { from: DAYS[0]!, to: FRIDAY };
  const known = <B extends { date: string }>(all: B[]) => all.filter((bar) => bar.date <= FRIDAY);
  await saveIndexBars(db, Object.values(market.indices).flatMap(known), 'fake', covered);
  for (const symbol of symbols) {
    await saveStockBars(db, symbol, { bars: known(market.stocks[symbol]!) }, 'fake', covered);
    await saveActions(db, symbol, [], { from: '2021-12-18', to: FRIDAY });
  }
  await derive(db, symbols);
  return { db, market, ...fakeProvider(market, { quotesPerCall: 12 }) };
}

export const names = (count: number) => Array.from({ length: count }, (_, i) => `S${100 + i}`);
export const count = (calls: string[], what: string) => calls.filter((call) => call.startsWith(what)).length;
export const figures = (db: Db, symbol: string) => db.indicator.findFirstOrThrow({ where: { symbol }, orderBy: { date: 'desc' } });
