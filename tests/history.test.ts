import { describe, expect, it } from 'vitest';
import { createApi } from '../src/api/index.ts';
import type { Db } from '../src/db/client.ts';
import type { CorporateAction } from '../src/market/adjust.ts';
import { saveIndexBars } from '../src/sync/store.ts';
import { call } from './call-api.ts';
import { indexBars, weekdays } from './fake-provider.ts';
import { action, store } from './stock-fixture.ts';
import { rawBar, setMembers, testDatabase } from './test-database.ts';

const DAYS = weekdays('2025-11-03', '2026-12-24'); // 299 of them.
const SPLIT_DAY = '2026-06-01';
const SPLIT = action(SPLIT_DAY, 'SPLIT', 'Face Value Split - From Rs 10/- To Rs 2/-', 0.2);
const DIVIDEND = action('2026-08-03', 'DIVIDEND', 'Dividend - Rs 5 Per Share');

/** A stock that gains a rupee a day, on today's share count, and splits 5 for 1. */
const price = (i: number) => 100 + i;
const bars = DAYS.map((date, i) => rawBar(date, price(i) * (date < SPLIT_DAY ? 5 : 1)));

async function historyOf(actions: CorporateAction[] = [SPLIT, DIVIDEND], more?: (db: Db) => Promise<unknown>) {
  const db = await testDatabase();
  await store(db, 'M&M', bars, actions);
  await more?.(db);
  const api = createApi(async () => db);
  return async (symbol: string, search = '') => call(api.getHistory, { symbol, search });
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const round = (value: number) => Number(value.toFixed(4));

describe('GET /api/stock/:symbol/history', () => {
  it('gives a year of adjusted closes with both averages, and what NSE announced', async () => {
    const history = await historyOf();
    const { status, json } = await history('M%26M');
    expect(status).toBe(200);
    const start = DAYS.findIndex((date) => date >= '2025-12-24');
    expect(json).toMatchObject({
      symbol: 'M&M', company: 'M&M Ltd.', sector: 'Testing', as_of_date: '2026-12-24', stale: false, history_from: '2025-11-03', days: 365,
      corporate_actions: [{ ex_date: SPLIT_DAY, type: 'SPLIT', purpose: SPLIT.purpose }, { ex_date: DIVIDEND.exDate, type: 'DIVIDEND', purpose: DIVIDEND.purpose }],
      adjustments: [{ ex_date: SPLIT_DAY, status: 'applied', factor: 0.2, reason: SPLIT.purpose }],
      notes: [`ADJUSTED: ${SPLIT.purpose} on ${SPLIT_DAY}. Earlier prices are multiplied by 0.2, so they compare with today's`],
      data_as_of: '2026-12-24', sources: [{ badge: 'EOD' }], survivorship_bias: { members_known_since: '2026-12-24' }, disclaimer: expect.stringContaining('Not investment advice'),
    });
    expect(json.prices).toHaveLength(DAYS.length - start);
    for (const [k, point] of json.prices.entries()) {
      const i = start + k;
      const average = (days: number) => (i + 1 < days ? null : round(mean(Array.from({ length: days }, (_, back) => price(i - back)))));
      expect(point).toEqual({ date: DAYS[i], close: price(i), dma_50: average(50), dma_200: average(200) });
    }
  });

  it('ends with the averages that a screen shows for the same day', async () => {
    const db = await testDatabase();
    await store(db, 'KOTAKBANK', bars, [SPLIT]);
    const api = createApi(async () => db);
    const { json: { prices } } = await call(api.getHistory, { symbol: 'kotakbank' });
    const { json: { rows: [row] } } = await call(api.runScreen, { body: { query: 'Close > 0', universe: 'nifty50', columns: ['Close', 'DMA 50', 'DMA 200'] } });
    expect(Object.values(row.values)).toEqual([prices.at(-1).close, prices.at(-1).dma_50, prices.at(-1).dma_200]);
    expect(row.notes).toEqual([`ADJUSTED: ${SPLIT.purpose} on ${SPLIT_DAY}. Earlier prices are multiplied by 0.2, so they compare with today's`]);
  });

  it('leaves an average blank while a demerger lies within it', async () => {
    const demerger = action('2026-09-01', 'OTHER', 'Demerger');
    const history = await historyOf([SPLIT, demerger]);
    const { json } = await history('M&M');
    const at = (date: string) => json.prices.find((point: { date: string }) => point.date === date);
    const first = DAYS.indexOf('2026-09-01');
    expect(at(DAYS[first - 1]!)).toMatchObject({ dma_50: expect.any(Number), dma_200: expect.any(Number) });
    expect(at(DAYS[first]!)).toMatchObject({ dma_50: null, dma_200: null });
    expect(at(DAYS[first + 48]!)).toMatchObject({ dma_50: null });
    expect(at(DAYS[first + 49]!)).toMatchObject({ dma_50: expect.any(Number), dma_200: null }); // Its 50 days begin on the ex-date.
    expect(json.adjustments).toMatchObject([{ status: 'applied' }, { ex_date: '2026-09-01', status: 'unadjusted', factor: null, reason: 'Demerger' }]);
    expect(json.notes[1]).toBe('UNADJUSTED: Demerger on 2026-09-01. Earlier prices do not compare with later ones');
  });

  it('says when a factor of NSE was not used, because the price contradicts it', async () => {
    const bonus = action('2026-10-01', 'BONUS', 'Bonus 4:1', 0.2);
    const { json } = await (await historyOf([SPLIT, bonus]))('M&M', '?days=90');
    expect(json.adjustments).toEqual([{ ex_date: '2026-10-01', status: 'ignored', factor: null, reason: 'Bonus 4:1 (factor 0.2)' }]);
    expect(json.notes).toEqual(['NOT ADJUSTED: Bonus 4:1 (factor 0.2) on 2026-10-01, because the price did not move by it']);
  });

  it('gives only the days asked for, and only their events', async () => {
    const { json } = await (await historyOf())('M&M', '?days=7');
    expect(json).toMatchObject({ days: 7, corporate_actions: [], adjustments: [], notes: [] });
    expect(json.prices.map((point: { date: string }) => point.date)).toEqual(['2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
    expect(json.prices[0]).toMatchObject({ close: 393, dma_200: expect.any(Number) }); // Worked out from days that are not shown.
  });

  it('marks a stock whose prices stop before the newest day, and shows its last ones', async () => {
    const history = await historyOf(undefined, (db) => saveIndexBars(db, indexBars('Nifty 50', ['2026-12-28'], () => 100), 'x', { from: '2026-12-25', to: '2026-12-28' }));
    expect((await history('M&M', '?days=2')).json).toMatchObject({ as_of_date: '2026-12-24', stale: true, data_as_of: '2026-12-28', prices: { length: 3 }, notes: ['STALE: prices complete only up to 2026-12-24'] });
  });

  it('answers for a stock without any prices', async () => {
    const history = await historyOf(undefined, (db) => setMembers(db, { 'Nifty Pharma': ['NEW'] }));
    expect(await history('NEW')).toMatchObject({ status: 200, json: { symbol: 'NEW', as_of_date: null, stale: true, history_from: null, prices: [], corporate_actions: [], notes: ['STALE: no history loaded yet'] } });
  });

  it.each(['NOPE', '', '%', '%E0%A4%A', '..%2F..%2Fetc%2Fpasswd', "x'; DROP TABLE symbols; --", '<script>alert(1)</script>', 'M%2526M', 'x'.repeat(5_000)])('knows no stock %j', async (symbol) => {
    const history = await historyOf();
    expect(await history(symbol)).toMatchObject({ status: 404, json: { errors: [{ code: 'NOT_FOUND', suggestion: "The database holds only the stocks of NSE's index lists" }] } });
    expect((await history('M&M')).status).toBe(200);
  });

  it.each(['?days=0', '?days=-5', '?days=1.5', '?days=x', '?days=99999', '?days=', '?dayz=5'])('refuses %s', async (search) => {
    expect(await (await historyOf())('M&M', search)).toMatchObject({ status: 400, json: { errors: [{ code: 'INVALID_REQUEST' }] } });
  });
});

it('a screen mentions a split only as long as one of its figures looks back that far', async () => {
  const db = await testDatabase();
  await store(db, 'OLD', bars, [SPLIT]);
  const api = createApi(async () => db);
  const notes = async (columns: string[]) => (await call(api.runScreen, { body: { query: 'Close > 0', universe: 'nifty50', columns } })).json.rows[0].notes;
  await db.priceAdjustment.updateMany({ data: { exDate: '2025-12-24' } }); // Exactly a year ago.
  expect(await notes(['Return 1Y'])).toEqual([]);
  expect(await notes(['Return 3Y'])).toHaveLength(1);
  await db.priceAdjustment.updateMany({ data: { exDate: '2023-12-24' } });
  expect(await notes(['Return 3Y'])).toEqual([]);
  expect(await notes(['Return 5Y'])).toHaveLength(1);
});
