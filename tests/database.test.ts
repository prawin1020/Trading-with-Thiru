import { expect, it } from 'vitest';
import { openDatabase } from '../src/db/client.ts';
import { setMembers, testDatabase, rawBar } from './test-database.ts';

const stored = { symbol: 'TCS', ...rawBar('2026-12-24', 100), source: 'NSE MCP', fetchedAt: new Date(0) };

it('refuses to change, delete or replace a stored price', async () => {
  const db = await testDatabase();
  await setMembers(db, { 'Nifty 50': ['TCS'] });
  await db.dailyBar.create({ data: stored });

  await expect(db.dailyBar.updateMany({ data: { close: 1 } })).rejects.toThrow();
  await expect(db.dailyBar.deleteMany()).rejects.toThrow();
  await expect(db.dailyBar.create({ data: { ...stored, close: 1 } })).rejects.toThrow();
  await expect(db.$executeRaw`INSERT OR REPLACE INTO daily_bars SELECT symbol, date, 1, 1, 1, 1, 1, 1, 1, series, source, fetched_at FROM daily_bars`).rejects.toThrow(/already holds this day|constraint/i);
  expect(await db.dailyBar.findMany()).toEqual([stored]);
});

it('protects index values in the same way', async () => {
  const db = await testDatabase();
  const { id } = await db.marketIndex.create({ data: { name: 'Nifty 50' } });
  await db.indexBar.create({ data: { indexId: id, date: '2026-12-24', close: 100, source: 'NSE MCP', fetchedAt: new Date(0) } });
  await expect(db.indexBar.updateMany({ data: { close: 1 } })).rejects.toThrow();
  await expect(db.indexBar.deleteMany()).rejects.toThrow();
  await expect(db.$executeRaw`INSERT OR REPLACE INTO index_bars (index_id, date, close, source, fetched_at) VALUES (${id}, '2026-12-24', 1, 'x', ${new Date()})`).rejects.toThrow();
  expect((await db.indexBar.findFirstOrThrow()).close).toBe(100);
});

it('lets an index membership be ended, and nothing else', async () => {
  const db = await testDatabase();
  await setMembers(db, { 'Nifty 50': ['TCS', 'INFY'] }, '2026-12-01');
  await setMembers(db, { 'Nifty 50': ['TCS'] }, '2026-12-24');
  const { indexId } = await db.constituentMembership.findFirstOrThrow();
  const past = { indexId, symbol: 'INFY', validFrom: '2026-12-01' };
  const open = { ...past, symbol: 'TCS' };
  const history = [{ ...past, validTo: '2026-12-24' }, { ...open, validTo: null }];
  expect(await db.constituentMembership.findMany({ orderBy: { symbol: 'asc' } })).toEqual(history);

  const change = (where: typeof past, data: object) => db.constituentMembership.updateMany({ where, data });
  await expect(change(past, { validTo: null })).rejects.toThrow();
  await expect(change(past, { validTo: '2026-12-31' })).rejects.toThrow();
  await expect(change(open, { validTo: '2026-11-30' })).rejects.toThrow();
  await expect(change(open, { validFrom: '2020-01-01' })).rejects.toThrow();
  await expect(change(open, { symbol: 'INFY', validFrom: '2020-01-01' })).rejects.toThrow();
  await expect(db.constituentMembership.deleteMany()).rejects.toThrow();
  await expect(db.$executeRaw`INSERT OR REPLACE INTO constituent_membership (index_id, symbol, valid_from) VALUES (${indexId}, 'INFY', '2026-12-01')`).rejects.toThrow();
  expect(await db.constituentMembership.findMany({ orderBy: { symbol: 'asc' } })).toEqual(history);
});

it('restates prices through the adjusted_bars view and leaves the raw ones alone', async () => {
  const db = await testDatabase();
  await setMembers(db, { 'Nifty 50': ['SPLIT', 'DEMERGED', 'UNCHECKED'] });
  const bar = (symbol: string, date: string, close: number) => ({ ...stored, ...rawBar(date, close), symbol });
  await db.dailyBar.createMany({
    data: [
      // A 1:1 bonus on the 3rd and a 5-for-1 split on the 5th.
      bar('SPLIT', '2026-01-02', 1000), bar('SPLIT', '2026-01-03', 500), bar('SPLIT', '2026-01-04', 500), bar('SPLIT', '2026-01-05', 100),
      bar('DEMERGED', '2026-01-02', 80), bar('DEMERGED', '2026-01-05', 50),
      bar('UNCHECKED', '2026-01-05', 7),
    ],
  });
  for (const name of ['SPLIT', 'DEMERGED']) await db.syncState.create({ data: { kind: 'stock', name, actionsFrom: '2021-12-27', actionsTo: '2026-01-05' } });
  await db.priceAdjustment.createMany({
    data: [
      { symbol: 'SPLIT', exDate: '2026-01-03', status: 'applied', factor: 0.5, cumulativeFactor: 0.1, reason: 'Bonus 1:1' },
      { symbol: 'SPLIT', exDate: '2026-01-05', status: 'applied', factor: 0.2, cumulativeFactor: 0.2, reason: 'Split' },
      { symbol: 'DEMERGED', exDate: '2026-01-05', status: 'unadjusted', reason: 'Demerger' },
    ],
  });
  const rows = await db.$queryRaw<{ symbol: string; date: string; close: number; volume: number; adjustment_factor: number; unadjusted: bigint }[]>`SELECT * FROM adjusted_bars ORDER BY symbol DESC, date`;
  expect(rows.map((row) => [row.symbol, row.date, row.close, Math.round(row.volume), row.adjustment_factor, Number(row.unadjusted)])).toEqual([
    ['SPLIT', '2026-01-02', 100, 10_000, 0.1, 0],
    ['SPLIT', '2026-01-03', 100, 5_000, 0.2, 0],
    ['SPLIT', '2026-01-04', 100, 5_000, 0.2, 0],
    ['SPLIT', '2026-01-05', 100, 1_000, 1, 0],
    ['DEMERGED', '2026-01-02', 80, 1_000, 1, 1],
    ['DEMERGED', '2026-01-05', 50, 1_000, 1, 0],
    // UNCHECKED is absent: nobody has asked for its corporate actions, so its prices must not pass for adjusted ones.
  ]);
});

it('says what to do when there is no database yet', async () => {
  await expect(openDatabase('file:/nowhere/at-all.db')).rejects.toThrow('npm run db:setup');
});
