import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client.ts';
import type { Indicator } from '../src/db/generated/client.ts';
import type { IndexBar } from '../src/providers/price-provider.ts';
import { membersByDistanceFromHigh } from '../src/screen/members.ts';
import { breadth, rankSectors, sectorLeaders } from '../src/screen/sectors.ts';
import { trendScreen } from '../src/screen/trend.ts';
import { RESEARCH_SECTORS } from '../src/market/sectors.ts';
import { recordIssues, saveIndexBars } from '../src/sync/store.ts';
import { indexBars, weekdays } from './fake-provider.ts';
import { setMembers, testDatabase } from './test-database.ts';

const TODAY = '2026-12-24';
const YEAR = weekdays('2025-12-24', TODAY);
const SPAN = { from: YEAR[0]!, to: TODAY };

const EMPTY = { ret1d: null, dma50: null, dma200: null, rsi14: null, pctFrom52wHigh: null, unadjustedReason: null };
async function setFigures(db: Db, symbol: string, figures: Partial<Indicator>, date = TODAY) {
  await db.indicator.create({ data: { ...EMPTY, symbol, date, close: 100, historyFrom: YEAR[0]!, ...figures } });
}

describe('sector ranking', () => {
  /** Each index stood at 100, reached its high once, and closes at 90, so a higher high means a larger distance. */
  const sector = (index: string, high: number): IndexBar[] => indexBars(index, YEAR, () => 90).map((bar, i) => (i === 100 ? { ...bar, high } : bar));

  it('ranks one index for each economic sector, with the banks nested under Financials', async () => {
    const db = await testDatabase();
    const highs = { 'Nifty IT': 120, 'Nifty Financial Services': 100, 'Nifty Bank': 95, 'Nifty Private Bank': 96, 'Nifty PSU Bank': 97, 'Nifty Healthcare Index': 92, 'Nifty Pharma': 91, 'Nifty500 Healthcare': 90 };
    await saveIndexBars(db, Object.entries(highs).flatMap(([index, high]) => sector(index, high)), 'x', SPAN);
    const { ranked, unranked } = await rankSectors(db, TODAY);
    expect(ranked.map((row) => [row.sector, row.index, Number(row.pctFromHigh.toFixed(2))])).toEqual([
      ['Healthcare', 'Nifty Healthcare Index', -2.17],
      ['Financials', 'Nifty Financial Services', -10],
      ['Information Technology', 'Nifty IT', -25],
    ]);
    expect(ranked[1]!.subSectors.map((sub) => sub.index)).toEqual(['Nifty Bank', 'Nifty Private Bank', 'Nifty PSU Bank']);
    expect(unranked).toHaveLength(8);
    expect(unranked[0]).toEqual({ name: 'Automobiles', reason: 'no history loaded yet' });

    // The research view has all 21, so Healthcare turns up three times.
    const research = await rankSectors(db, TODAY, 'research');
    expect(research.ranked.slice(0, 3).map((row) => row.sector)).toEqual(['Nifty500 Healthcare', 'Nifty Pharma', 'Nifty Healthcare Index']);
    expect(research.ranked.length + research.unranked.length).toBe(RESEARCH_SECTORS.length);
  });

  it('says why an index cannot be ranked, and never guesses', async () => {
    const db = await testDatabase();
    await saveIndexBars(db, [
      ...sector('Nifty Auto', 100).slice(0, -1),
      ...sector('Nifty FMCG', 100).slice(1),
      ...sector('Nifty Metal', 100).map((bar, i) => (i === 7 ? { ...bar, high: null } : bar)),
    ], 'x', SPAN);
    const reasons = new Map((await rankSectors(db, TODAY)).unranked.map((row) => [row.name, row.reason]));
    expect(reasons.get('Automobiles')).toBe('newest value is from 2026-12-23');
    expect(reasons.get('FMCG')).toBe('less than 52 weeks of data, starting 2025-12-25');
    expect(reasons.get('Metals')).toBe('NSE gives no daily high for some days');
  });

  it('ignores highs that are more than 52 weeks old', async () => {
    const db = await testDatabase();
    const days = weekdays('2025-12-01', TODAY);
    await saveIndexBars(db, indexBars('Nifty Auto', days, (day) => (day < '2025-12-24' ? 500 : 90)), 'x', { from: days[0]!, to: TODAY });
    expect((await rankSectors(db, TODAY)).ranked[0]).toMatchObject({ sector: 'Automobiles', pctFromHigh: 0 });
  });

  it('goes on to the stocks of the first sector', async () => {
    const db = await testDatabase();
    await saveIndexBars(db, [...sector('Nifty Healthcare Index', 92), ...sector('Nifty Bank', 91), ...sector('Nifty Financial Services', 100)], 'x', SPAN);
    await setMembers(db, { 'Nifty Healthcare Index': ['SUNPHARMA', 'CIPLA'], 'Nifty Bank': ['SBIN'] });
    for (const [symbol, distance] of [['SUNPHARMA', -4], ['CIPLA', -1], ['SBIN', 0]] as const) await setFigures(db, symbol, { pctFrom52wHigh: distance });
    const { top } = await sectorLeaders(db, TODAY);
    expect(top!.ranked.map((row) => row.symbol)).toEqual(['CIPLA', 'SUNPHARMA']);
  });
});

it('ranks members and explains each one it cannot rank', async () => {
  const db = await testDatabase();
  await setMembers(db, { 'Nifty Bank': ['NEAR', 'FAR', 'DEMERGED', 'BEHIND', 'FAILED', 'NEW', 'LOADING', 'NOWHERE', 'RENAMED', 'DIVISLAB'] });
  await setFigures(db, 'FAR', { pctFrom52wHigh: -30 });
  await setFigures(db, 'NEAR', { pctFrom52wHigh: -0.5 });
  await setFigures(db, 'DEMERGED', { unadjustedReason: 'Demerger on 2026-04-30' });
  await setFigures(db, 'BEHIND', { pctFrom52wHigh: -1 }, '2026-12-22');
  await setFigures(db, 'RENAMED', { pctFrom52wHigh: -1 }, '2026-10-22');
  await db.syncState.createMany({
    data: [
      { kind: 'stock', name: 'BEHIND', coveredFrom: '2025-11-24', coveredTo: '2026-12-22' },
      { kind: 'stock', name: 'FAILED', error: 'Symbol not found' },
      { kind: 'stock', name: 'LOADING', coveredFrom: '2025-11-24', coveredTo: TODAY },
      ...['NOWHERE', 'RENAMED', 'DIVISLAB'].map((name) => ({ kind: 'stock', name, coveredFrom: '2025-11-24', coveredTo: TODAY, actionsFrom: '2021-12-24', actionsTo: TODAY })),
    ],
  });
  await db.$transaction(recordIssues(db, [{ kind: 'side market row', subject: 'DIVISLAB', date: TODAY, detail: 'A row of series BL' }]));
  const { ranked, unranked } = await membersByDistanceFromHigh(db, 'Nifty Bank', TODAY);
  expect(ranked.map((row) => row.symbol)).toEqual(['NEAR', 'FAR']);
  expect(ranked[0]).toMatchObject({ name: 'NEAR Ltd.', industry: 'Testing' });
  expect(Object.fromEntries(unranked.map((row) => [row.name, row.reason]))).toEqual({
    DEMERGED: 'UNADJUSTED: Demerger on 2026-04-30',
    BEHIND: 'prices complete only up to 2026-12-22',
    FAILED: 'Symbol not found',
    NEW: 'no history loaded yet',
    LOADING: 'history not completely loaded yet',
    NOWHERE: 'NSE has no prices for it',
    RENAMED: 'no price since 2026-10-22',
    DIVISLAB: 'A row of series BL',
  });
});

it('measures breadth among the stocks that have the figure', async () => {
  const db = await testDatabase();
  await setMembers(db, { 'Nifty Bank': ['A', 'B', 'C', 'D', 'NODATA'], 'Nifty IT': ['X'] });
  await setFigures(db, 'A', { ret1d: 1, dma50: 90, dma200: 80 });
  await setFigures(db, 'B', { ret1d: -1, dma50: 110, dma200: 80 });
  await setFigures(db, 'C', { ret1d: 0, dma50: 100, dma200: 120 }); // Level with its average, so not above it.
  await setFigures(db, 'D', { ret1d: 2, dma50: 99 }); // Too young for a 200-day average.
  await setFigures(db, 'X', { ret1d: 5, dma50: 1, dma200: 1 });
  expect(await breadth(db, 'Nifty Bank', TODAY)).toEqual({ counted: 4, members: 5, advances: 2, declines: 1, pctAboveDma50: 50, pctAboveDma200: expect.closeTo(66.67, 2) });
  expect(await breadth(db, 'Nifty Media', TODAY)).toMatchObject({ counted: 0, members: 0, pctAboveDma50: null });
});

describe('the trend screen', () => {
  const fits = { close: 100, dma200: 90, pctFrom52wHigh: -2, rsi14: 60 };

  it('applies all three conditions, at their exact limits', async () => {
    const db = await testDatabase();
    const cases: Record<string, Partial<Indicator>> = {
      FITS: fits,
      RSI50: { ...fits, rsi14: 50, pctFrom52wHigh: -3 },
      RSI70: { ...fits, rsi14: 70, pctFrom52wHigh: -4 },
      AT_DMA: { ...fits, dma200: 100 },
      FIVE_OFF: { ...fits, pctFrom52wHigh: -5 },
      RSI_HIGH: { ...fits, rsi14: 70.1 },
      RSI_LOW: { ...fits, rsi14: 49.9 },
      YOUNG: { ...fits, dma200: null },
      DEMERGED: { ...fits, pctFrom52wHigh: null, unadjustedFields: 'ret_1y,pct_from_52w_high' },
    };
    await setMembers(db, { 'Nifty 500': [...Object.keys(cases), 'NODATA'], 'Nifty India Defence': ['OUTSIDE'] });
    for (const [symbol, figures] of Object.entries({ ...cases, OUTSIDE: fits })) await setFigures(db, symbol, figures);
    const result = await trendScreen(db, 'Nifty 500', TODAY);
    expect(result.rows.map((row) => row.symbol)).toEqual(['FITS', 'RSI50', 'RSI70']);
    expect(result).toMatchObject({ matches: 3, tested: 7 });
    expect(Object.fromEntries(result.untested.map((row) => [row.name, row.reason]))).toEqual({
      YOUNG: 'fewer than 200 days of prices',
      DEMERGED: 'UNADJUSTED, after a demerger or a similar event',
      NODATA: 'no history loaded yet',
    });
    expect(result.rows[0]).toEqual({ symbol: 'FITS', name: 'FITS Ltd.', industry: 'Testing', ...fits, rsNifty6m: null, volumeVs20d: null, historyFrom: YEAR[0] });
  });

  it('counts all matches though it lists only the first 20', async () => {
    const db = await testDatabase();
    const symbols = Array.from({ length: 30 }, (_, i) => `S${i}`);
    await setMembers(db, { 'Nifty 500': symbols });
    for (const [i, symbol] of symbols.entries()) await setFigures(db, symbol, { ...fits, pctFrom52wHigh: -i / 10 });
    const { rows, matches } = await trendScreen(db, 'Nifty 500', TODAY);
    expect([rows.length, matches, rows.at(-1)!.symbol]).toEqual([20, 30, 'S19']);
  });

  it('leaves out former members and yesterday’s figures', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 500': ['LEFT', 'STAYS', 'STALE'] }, '2026-12-01');
    await setMembers(db, { 'Nifty 500': ['STAYS', 'STALE'] }, '2026-12-20');
    await setFigures(db, 'LEFT', fits);
    await setFigures(db, 'STAYS', fits);
    await setFigures(db, 'STALE', fits, '2026-12-23');
    expect((await trendScreen(db, 'Nifty 500', TODAY)).rows.map((row) => row.symbol)).toEqual(['STAYS']);
  });
});
