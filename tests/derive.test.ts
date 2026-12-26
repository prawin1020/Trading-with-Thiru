import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client.ts';
import type { CorporateAction } from '../src/market/adjust.ts';
import type { RawBar } from '../src/providers/price-provider.ts';
import { derive } from '../src/sync/derive.ts';
import { saveActions, saveIndexBars, saveStockBars } from '../src/sync/store.ts';
import { indexBars, stockBars, weekdays } from './fake-provider.ts';
import { rawBar, setMembers, testDatabase } from './test-database.ts';

const action = (exDate: string, actionType: string, purpose: string, adjustmentFactor = 1): CorporateAction => ({ exDate, actionType, purpose, adjustmentFactor });

/** Stores a stock's bars and actions as the sync would. */
async function store(db: Db, symbol: string, bars: RawBar[], actions: CorporateAction[] = [], actionsTo = bars.at(-1)!.date) {
  const [from, to] = [bars[0]!.date, bars.at(-1)!.date];
  await setMembers(db, { 'Nifty 50': [symbol] });
  await saveIndexBars(db, indexBars('Nifty 50', bars.map((bar) => bar.date), () => 100), 'NSE MCP', { from, to });
  await saveStockBars(db, symbol, { bars }, 'NSE MCP', { from, to });
  await saveActions(db, symbol, actions, { from: '2021-12-27', to: actionsTo });
  return derive(db, [symbol]);
}

const figures = (db: Db) => db.indicator.findFirstOrThrow({ orderBy: { date: 'desc' } });
const adjustments = (db: Db) => db.priceAdjustment.findMany({ orderBy: { exDate: 'asc' }, select: { exDate: true, status: true, factor: true, cumulativeFactor: true, reason: true } });

describe('Kotak Mahindra Bank, which split 5 for 1 on 14 January 2026', () => {
  // Real NSE prices, fetched December 2026: the days that set the 52-week range, those around the split, and a few in between.
  const kotak: RawBar[] = [
    { ...rawBar('2025-12-24', 2163.7), open: 2168, high: 2178.2, low: 2161.1, prevClose: 2162.7, volume: 1_558_358 },
    { ...rawBar('2026-01-06', 2146.4), open: 2202.1, high: 2228, low: 2135, prevClose: 2190.9, volume: 5_308_207 },
    { ...rawBar('2026-01-13', 2132.6), open: 2126.9, high: 2144.4, low: 2120, prevClose: 2133.3, volume: 2_543_530 },
    { ...rawBar('2026-01-14', 421), open: 426, high: 427.6, low: 418.8, prevClose: 2132.6, volume: 10_818_517 },
    { ...rawBar('2026-04-02', 358), open: 350.3, high: 359.85, low: 345.5, prevClose: 356.05, volume: 22_056_018 },
    { ...rawBar('2026-07-17', 389.95), open: 377.5, high: 391.8, low: 375.7, prevClose: 377.15, volume: 17_847_316 },
    { ...rawBar('2026-11-04', 459.4), open: 462.95, high: 465.45, low: 456.35, prevClose: 464.65, volume: 22_086_206 },
    { ...rawBar('2026-12-04', 529.95), open: 519.35, high: 537.05, low: 514, prevClose: 517.35, volume: 21_994_409 },
    { ...rawBar('2026-12-23', 510.6), open: 514.1, high: 516.35, low: 507.3, prevClose: 514.25, volume: 18_125_635 },
    { ...rawBar('2026-12-24', 510), open: 509, high: 515.7, low: 507.2, prevClose: 510.6, volume: 8_475_761 },
  ];
  const split = action('2026-01-14', 'SPLIT', 'Face Value Split (Sub-Division) - From Rs 5/- Per Share To Re 1/- Per Share', 0.2);

  it('is 5.04% below its 52-week high, not 77%', async () => {
    const db = await testDatabase();
    await store(db, 'KOTAKBANK', kotak, [split]);
    expect(await figures(db)).toMatchObject({
      date: '2026-12-24',
      close: 510,
      pctFrom52wHigh: expect.closeTo(-5.04, 2),
      high52w: 537.05,
      high52wOn: '2026-12-04',
      low52w: 345.5,
      low52wOn: '2026-04-02',
      ret1y: expect.closeTo(17.85, 2), // 510 against a fifth of 2,163.70.
      unadjustedFields: null,
    });
    // The prices as NSE publishes them are still there, and still suggest the wrong answer.
    const { _max } = await db.dailyBar.aggregate({ _max: { high: true } });
    expect((510 / _max.high! - 1) * 100).toBeCloseTo(-77.11, 2);
    expect(await adjustments(db)).toEqual([{ exDate: '2026-01-14', status: 'applied', factor: 0.2, cumulativeFactor: 0.2, reason: split.purpose }]);
  });

  it('is marked UNADJUSTED while NSE has no record of the split', async () => {
    const db = await testDatabase();
    await store(db, 'KOTAKBANK', kotak);
    expect(await figures(db)).toMatchObject({ pctFrom52wHigh: null, ret1y: null, unadjustedReason: '-80.0% opening gap with no recorded cause on 2026-01-14' });
    // The record arrives a day later. Nothing but the actions has to be fetched again.
    await saveActions(db, 'KOTAKBANK', [split], { from: '2021-12-27', to: '2026-12-25' });
    await derive(db, ['KOTAKBANK']);
    expect(await figures(db)).toMatchObject({ pctFrom52wHigh: expect.closeTo(-5.04, 2), unadjustedFields: null });
    expect(await db.dataIssue.count()).toBe(0);
  });
});

describe('derive', () => {
  const days = weekdays('2026-10-01', '2026-12-24');

  it('states the one-day return correctly on the day of a bonus', async () => {
    const db = await testDatabase();
    // SBC Exports, 24 December 2026: 1,165.40 before a 2-for-1 bonus and 385.40 after it.
    const bars = [{ ...rawBar('2026-12-23', 1165.4), prevClose: 1126.6 }, { ...rawBar('2026-12-24', 385.4), open: 388.6, prevClose: 1165.4 }];
    await store(db, 'SBCL', bars, [action('2026-12-24', 'BONUS', 'Bonus 2:1', 0.3333)]);
    expect((await figures(db)).ret1d).toBeCloseTo(-0.78, 1);
  });

  it('compounds later factors into earlier prices', async () => {
    const db = await testDatabase();
    const bars = stockBars(days, (day) => (day < '2026-11-02' ? 1000 : day < '2026-12-01' ? 500 : 100));
    await store(db, 'TWICE', bars, [action('2026-12-01', 'SPLIT', 'Split', 0.2), action('2026-11-02', 'BONUS', 'Bonus 1:1', 0.5)]);
    expect((await adjustments(db)).map((a) => [a.exDate, a.factor, a.cumulativeFactor])).toEqual([['2026-11-02', 0.5, 0.1], ['2026-12-01', 0.2, 0.2]]);
    expect(await figures(db)).toMatchObject({ ret1m: 0, dma50: 100, high52w: 100, low52w: 100 });
    // The view that other screens may read says the same as the figures.
    expect(await db.$queryRaw`SELECT DISTINCT close FROM adjusted_bars`).toEqual([{ close: 100 }]);
  });

  it('flags a demerger and logs it', async () => {
    const db = await testDatabase();
    await store(db, 'VEDL', stockBars(days, (day) => (day < '2026-12-01' ? 740 : 280)), [action('2026-12-01', 'OTHER', 'Demerger')]);
    expect(await figures(db)).toMatchObject({ pctFrom52wHigh: null, ret1w: 0, unadjustedReason: 'Demerger on 2026-12-01' });
    expect(await adjustments(db)).toMatchObject([{ exDate: '2026-12-01', status: 'unadjusted', factor: null, reason: 'Demerger' }]);
    expect(await db.dataIssue.findMany({ select: { kind: true, subject: true, date: true } })).toEqual([{ kind: 'unadjusted', subject: 'VEDL', date: '2026-12-01' }]);
  });

  it('does not apply a factor that the price contradicts, and logs that too', async () => {
    const db = await testDatabase();
    await store(db, 'TVSMOTOR', stockBars(days, () => 3290), [action('2026-11-02', 'BONUS', 'Bonus Ncrps 4:1', 0.2)]);
    expect(await figures(db)).toMatchObject({ high52w: 3290, unadjustedFields: null });
    expect(await adjustments(db)).toMatchObject([{ status: 'ignored', reason: 'Bonus Ncrps 4:1 (factor 0.2)' }]);
    expect(await db.dataIssue.findMany({ select: { kind: true } })).toEqual([{ kind: 'factor not applied' }]);
  });

  it('distrusts a sudden gap until the corporate actions have been fetched again', async () => {
    const db = await testDatabase();
    const bars = stockBars(days, (day) => (day < '2026-12-24' ? 100 : 91));
    await store(db, 'GAP', bars, [], '2026-12-23');
    expect(await figures(db)).toMatchObject({ ret1d: null, dma20: null, unadjustedReason: '-9.0% opening gap not yet checked against corporate actions on 2026-12-24' });
    await saveActions(db, 'GAP', [], { from: '2021-12-27', to: '2026-12-24' });
    await derive(db, ['GAP']);
    expect(await figures(db)).toMatchObject({ ret1d: expect.closeTo(-9, 10), unadjustedFields: null });
  });

  it('computes nothing for a stock whose corporate actions are unknown', async () => {
    const db = await testDatabase();
    const bars = stockBars(days, () => 100);
    await setMembers(db, { 'Nifty 50': ['NEW'] });
    await saveStockBars(db, 'NEW', { bars }, 'NSE MCP', { from: days[0]!, to: days.at(-1)! });
    expect(await derive(db, ['NEW'])).toEqual({ upToDate: 0 });
    expect(await db.indicator.count()).toBe(0);
  });

  it('computes nothing for the newest day while earlier ones are missing', async () => {
    const db = await testDatabase();
    expect(await store(db, 'LATE', stockBars(days, () => 100))).toEqual({ upToDate: 1 });
    await saveStockBars(db, 'LATE', { bars: [rawBar('2026-12-29', 100)] }, 'NSE MCP', { from: '2026-12-29', to: '2026-12-29' });
    await derive(db, ['LATE']);
    expect((await figures(db)).date).toBe('2026-12-24');
    // Once the 28th has been asked for, both days count.
    await saveStockBars(db, 'LATE', { bars: [rawBar('2026-12-28', 100)] }, 'NSE MCP', { from: '2026-12-25', to: '2026-12-29' });
    await derive(db, ['LATE']);
    expect((await figures(db)).date).toBe('2026-12-29');
  });

  it('gives the same result however often it runs', async () => {
    const db = await testDatabase();
    await store(db, 'SAME', stockBars(days, (_, i) => 100 + (i % 7)), [action('2026-12-01', 'OTHER', 'Demerger')]);
    const once = [await db.indicator.findMany(), await adjustments(db), await db.dataIssue.count()];
    await derive(db, ['SAME']);
    expect([await db.indicator.findMany(), await adjustments(db), await db.dataIssue.count()]).toEqual(once);
  });
});

describe('saveStockBars', () => {
  it('keeps the first version of a price and reports that NSE changed it', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['TCS'] });
    const days = { from: '2026-12-23', to: '2026-12-24' };
    await saveStockBars(db, 'TCS', { bars: [rawBar('2026-12-23', 100), rawBar('2026-12-24', 101)] }, 'NSE MCP', days);
    await saveStockBars(db, 'TCS', { bars: [rawBar('2026-12-23', 100), rawBar('2026-12-24', 101, { close: 102 })] }, 'NSE MCP', days);
    expect((await db.dailyBar.findMany()).map((bar) => bar.close)).toEqual([100, 101]);
    expect(await db.dataIssue.findMany({ select: { kind: true, subject: true, date: true, detail: true } })).toEqual([
      { kind: 'revised by source', subject: 'TCS', date: '2026-12-24', detail: 'close was 101, now 102' },
    ]);
  });

  it('never records days as covered that do not join up with the others', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['TCS'] });
    const cover = async (from: string, to: string) => {
      await saveStockBars(db, 'TCS', { bars: [] }, 'NSE MCP', { from, to });
      const { coveredFrom, coveredTo } = await db.syncState.findFirstOrThrow();
      return [coveredFrom, coveredTo];
    };
    expect(await cover('2026-06-01', '2026-06-30')).toEqual(['2026-06-01', '2026-06-30']);
    expect(await cover('2026-07-02', '2026-07-05')).toEqual(['2026-06-01', '2026-06-30']); // 1 July is missing.
    expect(await cover('2026-05-01', '2026-05-30')).toEqual(['2026-06-01', '2026-06-30']); // 31 May is missing.
    expect(await cover('2026-07-01', '2026-07-05')).toEqual(['2026-06-01', '2026-07-05']);
    expect(await cover('2026-05-01', '2026-05-31')).toEqual(['2026-05-01', '2026-07-05']);
    expect(await cover('2026-06-10', '2026-06-12')).toEqual(['2026-05-01', '2026-07-05']);
  });
});

describe('saveActions', () => {
  it('takes over corrections, but does not forget known events because of an empty reply', async () => {
    const db = await testDatabase();
    const span = { from: '2021-12-27', to: '2026-12-24' };
    const list = async () => (await db.corporateAction.findMany()).map((a) => a.exDate);
    await store(db, 'TCS', [rawBar('2026-12-24', 100)], [action('2026-06-01', 'SPLIT', 'Split', 0.5)]);
    await saveActions(db, 'TCS', [action('2026-06-03', 'SPLIT', 'Split', 0.5)], span);
    expect(await list()).toEqual(['2026-06-03']);
    await expect(saveActions(db, 'TCS', [], span)).rejects.toThrow('They were kept');
    expect(await list()).toEqual(['2026-06-03']);
  });

  it('copes with the same event listed twice', async () => {
    const db = await testDatabase();
    const dividend = action('2026-06-01', 'DIVIDEND', 'Dividend - Rs 8 Per Share');
    await store(db, 'TCS', [rawBar('2026-12-24', 100)], [dividend, dividend]);
    expect(await db.corporateAction.count()).toBe(1);
  });
});
