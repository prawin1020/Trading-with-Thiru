import type { Db } from '../src/db/client.ts';
import type { IsoDate } from '../src/market/dates.ts';
import { seedScreens } from '../src/screen/prebuilt.ts';
import { saveIndexBars } from '../src/sync/store.ts';
import { indexBars, weekdays } from './fake-provider.ts';
import { addStocks, addTradingDays, NOW, TODAY, YESTERDAY, type Figures, type TestStock } from './screen-fixture.ts';
import { rawBar, testDatabase, type CleanUp } from './test-database.ts';

const HEALTH = 'Nifty Healthcare Index';
const FINANCE = 'Nifty Financial Services';

const figures = (more: Figures): Figures => ({ close: 100, dma20: 98, dma50: 95, dma100: 92, dma200: 90, rsi14: 60, pctFrom52wHigh: -8, high52w: 108.7, ret1d: 0.5, ret1m: 4, ret3m: -3, ret6m: 12, volume: 1_000, avgVolume20d: 1_000, volumeVs20d: 1, ...more });

/** Those with a story. The trend screen finds ALPHA, M&M, SPLIT and BRAVO, in this order. */
const STOCKS: Record<string, TestStock> = {
  ALPHA: { figures: figures({ close: 123456.7, pctFrom52wHigh: -0.522, volumeVs20d: 3.456, ret6m: null }), indices: [HEALTH] },
  BRAVO: { industry: 'Financial Services', figures: figures({ pctFrom52wHigh: -4 }), indices: [FINANCE, 'Nifty Bank'] },
  'M&M': { industry: 'Automobile and Auto Components', figures: figures({ pctFrom52wHigh: -1.2 }) },
  SPLIT: { industry: 'Power', figures: figures({ close: 200, pctFrom52wHigh: -2.5 }), hasGap: true },
  BROKEN: { industry: 'Metals & Mining', figures: figures({ close: 40, dma200: null, high52w: null, pctFrom52wHigh: null, unadjustedFields: 'dma_200,high_52w,pct_from_52w_high', unadjustedReason: 'Demerger on 2026-06-01' }), hasGap: true },
  YOUNG: { industry: 'Power', figures: figures({ dma200: null, pctFrom52wHigh: 0 }) },
  BEHIND: { figures: figures({ pctFrom52wHigh: -1 }), date: YESTERDAY, indices: [HEALTH, 'Nifty Realty'] }, // So everything in Realty is stale.
  DELTA: { figures: figures({ rsi14: 40, pctFrom52wHigh: -6 }), indices: [HEALTH] },
  ECHO: { figures: figures({ rsi14: 45, pctFrom52wHigh: -7 }), indices: [HEALTH, 'Nifty Pharma'] },
  FOXTROT: { figures: figures({ rsi14: 30, pctFrom52wHigh: -20 }) },
  GOLF: { figures: figures({ rsi14: 35, pctFrom52wHigh: -30 }) },
  HOTEL: { figures: figures({ rsi14: 38, pctFrom52wHigh: -5.5 }) },
};

/** Seven stocks of the made-up Nifty 500 carry the label Healthcare. Four of them are in the index, and one of those is stale. */
export const HEALTHCARE = { index: 4, label: 7 };
export const FILLERS = 510; // More than the API sends in one answer.

const YEAR = weekdays('2025-09-22', TODAY);

/** A small market with one of each: matches, a stale stock, a split, a demerger, a new listing, ranked sectors and saved screens. */
export async function demoMarket(file: string, cleanUp?: CleanUp): Promise<void> {
  const db = await testDatabase(file, cleanUp);
  await addTradingDays(db, YESTERDAY, TODAY);
  const fillers = Object.fromEntries(Array.from({ length: FILLERS }, (_, i) => [`X${String(i).padStart(3, '0')}`, { industry: 'Textiles', figures: figures({ dma200: 110, pctFrom52wHigh: -40 - i / 10 }) }]));
  await addStocks(db, { ...STOCKS, ...fillers });
  const sector = (name: string, high: number) => indexBars(name, YEAR, () => 90).map((bar, i) => (i === 200 ? { ...bar, high } : bar));
  await saveIndexBars(db, [...sector(HEALTH, 91), ...sector(FINANCE, 95), ...sector('Nifty Bank', 96), ...sector('Nifty IT', 120)], 'test', { from: YEAR[0]!, to: TODAY });
  await longHistory(db, 'SPLIT', (i) => 100 + i / 3, { exDate: '2026-12-22', type: 'BONUS', purpose: 'Bonus 1:1', factor: 0.5 });
  await longHistory(db, 'BROKEN', (i) => (i < 180 ? 90 : 40), { exDate: '2026-06-01', type: 'OTHER', purpose: 'Demerger', factor: null });
  await db.dataIssue.create({ data: { kind: 'live feed disagrees', subject: 'Nifty IT', date: TODAY, detail: '52-week high: 120.00 from daily bars, 123.00 live' } });
  await seedScreens(db);
}

/** Prices for every day before the newest one, and one corporate action. */
async function longHistory(db: Db, symbol: string, price: (i: number) => number, { exDate, type, purpose, factor }: { exDate: IsoDate; type: string; purpose: string; factor: number | null }): Promise<void> {
  const published = (date: IsoDate, i: number) => price(i) / (factor !== null && date < exDate ? factor : 1);
  await db.dailyBar.createMany({ data: YEAR.slice(0, -1).map((date, i) => ({ ...rawBar(date, published(date, i)), symbol, source: 'test', fetchedAt: new Date(NOW) })) });
  await db.corporateAction.createMany({ data: [{ symbol, exDate, actionType: type, purpose, factor: factor ?? 1 }, { symbol, exDate: '2026-08-03', actionType: 'DIVIDEND', purpose: 'Dividend - Rs 5 Per Share', factor: 1 }] });
  await db.priceAdjustment.create({ data: { symbol, exDate, status: factor === null ? 'unadjusted' : 'applied', factor, cumulativeFactor: factor, reason: purpose } });
}
