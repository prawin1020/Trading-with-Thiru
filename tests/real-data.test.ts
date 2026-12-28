import { describe, expect, it, onTestFinished } from 'vitest';
import { createApi } from '../src/api/index.ts';
import { newestDay } from '../src/db/calendar.ts';
import { NotReadyError, openDatabase, type Db } from '../src/db/client.ts';
import { call } from './call-api.ts';
import { trendOfPhase2 } from './screen-fixture.ts';

/** The prices are not in git, so these tests only run where a sync has loaded some. They read and change nothing. */
describe('on the real prices', () => {
  async function realPrices(skip: (note: string) => never): Promise<{ db: Db; day: string }> {
    try {
      const db = await openDatabase();
      onTestFinished(() => db.$disconnect());
      return { db, day: await newestDay(db) };
    } catch (error) {
      if (error instanceof NotReadyError) skip(error.message);
      throw error;
    }
  }

  it('the trend query gives the same as the SQL of Phase 2', async ({ skip }) => {
    const { db, day } = await realPrices(skip);
    const query = 'Close > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70';
    const { json } = await call(createApi(async () => db).runScreen, { body: { query, universe: 'nifty500', limit: 500 } });

    const { rows, tested } = await trendOfPhase2(db, 'Nifty 500', day);
    const rounded = rows.map(([symbol, ...figures]) => [symbol, ...figures.map((figure) => Number(Number(figure).toFixed(4)))]);
    expect(json.rows.map((row: { symbol: string; values: object }) => [row.symbol, ...Object.values(row.values)])).toEqual(rounded);
    expect(json).toMatchObject({ total_matched: rows.length, total_tested: tested, data_as_of: day });
    expect(new Set(json.rows.map((row: { as_of_date: string }) => row.as_of_date))).toEqual(new Set([day]));

    // The result that Phase 2 was approved with. Every newer day has its own.
    if (day === '2026-12-24') {
      expect(json).toMatchObject({ total_matched: 46, total_tested: 488, excluded: { stale: 1 } });
      expect(json.rows[0]).toMatchObject({ symbol: 'LAURUSLABS', values: { '% from 52w High': -0.522 } });
    }
  });

  it('Healthcare is 20 index members or 44 stocks with the sector label', async ({ skip }) => {
    const { db, day } = await realPrices(skip);
    const api = createApi(async () => db);
    const screen = async (body: object) => (await call(api.runScreen, { body: { columns: ['Index'], limit: 500, include_stale: true, ...body } })).json;
    const members = await screen({ query: 'Close > 0', universe: 'sector:Healthcare' });
    const labelled = await screen({ query: 'Sector = Healthcare', universe: 'nifty500' });
    const both = await screen({ query: 'Sector = Healthcare', universe: 'sector:Healthcare' });

    const { json: { universes } } = await call(api.listUniverses);
    expect(universes.find((universe: { id: string }) => universe.id === 'sector:Healthcare')).toMatchObject({ name: 'Nifty Healthcare Index', stocks: members.universe.stocks });
    expect(members.rows.every((row: { values: { Index: string[] } }) => row.values.Index.includes('Nifty Healthcare Index'))).toBe(true);
    expect(labelled.rows.every((row: { sector: string }) => row.sector === 'Healthcare')).toBe(true);
    expect(labelled.total_matched).toBe(await db.stock.count({ where: { industry: 'Healthcare', memberships: { some: { index: { name: 'Nifty 500' }, validTo: null } }, indicators: { some: {} } } }));
    expect(both.total_matched).toBeLessThanOrEqual(Math.min(members.total_matched, labelled.total_matched)); // Both filters at once.

    if (day === '2026-12-24') expect([members.total_matched, labelled.total_matched, both.total_matched]).toEqual([20, 44, 20]);
  });

  it('a 5-year return accounts for every stock of the universe', async ({ skip }) => {
    const { db, day } = await realPrices(skip);
    const { json } = await call(createApi(async () => db).runScreen, { body: { query: 'Return 5Y > 100' } });
    const { total_tested, excluded, universe } = json;
    expect(total_tested + excluded.stale + (excluded.missing_data['Return 5Y'] ?? 0)).toBe(universe.stocks);
    expect(total_tested).toBe(await db.indicator.count({ where: { date: day, ret5y: { not: null }, stock: { memberships: { some: { index: { name: 'Nifty 500' }, validTo: null } } } } }));
  });
});
