import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Db } from '../src/db/client.ts';
import { BudgetExhaustedError } from '../src/mcp/polite-fetch.ts';
import { budgetTable, gapChecks, updateCalls } from '../src/sync/budget.ts';
import { indicesWithHistory } from '../src/sync/config.ts';
import { crosscheck } from '../src/sync/crosscheck.ts';
import { findIssues, renderIssues } from '../src/sync/issues.ts';
import { acquireLock } from '../src/sync/lock.ts';
import { recordError, saveActions, saveIndexBars, saveStockBars } from '../src/sync/store.ts';
import { fakeNse, realResponse } from './fake-nse.ts';
import { indexBars, stockBars, weekdays } from './fake-provider.ts';
import { rawBar, setMembers, testDatabase } from './test-database.ts';

const TODAY = '2026-12-24';
const LIMITS = { quotesPerCall: 50, stockHistoryMonths: 3, indexHistoryMonths: 12 };

describe('the budget table', () => {
  it('adds up the calls for each universe', async () => {
    const db = await testDatabase();
    const symbols = Array.from({ length: 500 }, (_, i) => `S${i}`);
    await setMembers(db, { 'Nifty 50': symbols.slice(0, 50), 'Nifty 100': symbols.slice(0, 100), 'Nifty 200': symbols.slice(0, 200), 'Nifty 500': symbols });
    await saveIndexBars(db, indexBars('Nifty 50', [TODAY], () => 100), 'x', { from: TODAY, to: TODAY });
    const indices = indicesWithHistory.length;
    const rows = await budgetTable(db, LIMITS);
    // A day: 3 to connect, 1 for the dates, 1 for all indices, 1 per 50 stocks, 25 routine checks.
    expect(rows.map((row) => [row.universe, row.stocks, row.normalDay])).toEqual([['Nifty 50', 50, 31], ['Nifty 100', 100, 32], ['Nifty 200', 200, 34], ['Nifty 500', 500, 40]]);
    // After a missed day: 1 more for the indices of that day, and 1 per stock in place of the quotes.
    expect(rows.map((row) => row.afterMissedDay)).toEqual([81, 131, 231, 531]);
    // 13 months are 5 calls a stock and 2 an index, 5 years are 20 and 5. Each stock needs 1 more for its corporate actions.
    expect(rows.at(-1)).toMatchObject({ firstLoad: 5 + indices * 2 + 500 * 6, fiveYears: 5 + indices * 5 + 500 * 21 });
  });

  it('needs a call per stock after a missed day, however many there were', () => {
    expect([0, 1, 2, 10].map((days) => updateCalls(100, days, LIMITS))).toEqual([3, 32, 131, 139]);
  });

  it('counts how many stocks jump far enough to need a check', async () => {
    const db = await testDatabase();
    expect(await gapChecks(db)).toBeUndefined();
    await setMembers(db, { 'Nifty 50': ['A', 'B'] });
    const days = { from: '2026-12-23', to: TODAY };
    await saveStockBars(db, 'A', { bars: [rawBar('2026-12-23', 100), rawBar(TODAY, 105, { prevClose: 100 })] }, 'x', days);
    await saveStockBars(db, 'B', { bars: [rawBar('2026-12-23', 100), rawBar(TODAY, 90, { open: 0, prevClose: 100 })] }, 'x', days);
    expect(await gapChecks(db)).toEqual({ average: 1, most: 2, mostOn: TODAY });
    // The market opened 5% higher as well, so only B stands out.
    await saveIndexBars(db, [{ ...indexBars('Nifty 50', [TODAY], () => 102)[0]!, open: 105, pctChange: 2 }], 'x', { from: TODAY, to: TODAY });
    expect(await gapChecks(db)).toEqual({ average: 0.5, most: 1, mostOn: TODAY });
  });
});

describe('the list of data issues', () => {
  const days = weekdays('2026-01-26', '2026-02-06');
  const store = async (db: Db, symbol: string, bars = stockBars(days, () => 100)) => saveStockBars(db, symbol, { bars }, 'x', { from: days[0]!, to: days.at(-1)! });

  it("finds the Sunday session that NSE's history lacks", async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A', 'B', 'C'] });
    await saveIndexBars(db, indexBars('Nifty 50', days, () => 100), 'x', { from: days[0]!, to: days.at(-1)! });
    // On Sunday 1 February 2026 (Budget day) all of them moved, so Monday's previous close is not Friday's close.
    for (const symbol of ['A', 'B', 'C']) await store(db, symbol, stockBars(days, () => 100).map((bar) => (bar.date === '2026-02-02' ? { ...bar, prevClose: 97 } : bar)));
    await findIssues(db);
    await findIssues(db);
    const issues = await db.dataIssue.findMany({ where: { kind: 'missing session' }, select: { subject: true, date: true, detail: true } });
    expect(issues).toEqual([{ subject: 'market', date: '2026-02-02', detail: "3 of 3 stocks name a previous close other than their last one on record, 2026-01-30. NSE's history lacks a session between the two days" }]);
  });

  it('tells a day that one stock lacks from a session that all lack', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A', 'B', 'C'] });
    await saveIndexBars(db, indexBars('Nifty 50', days, () => 100), 'x', { from: days[0]!, to: days.at(-1)! });
    await store(db, 'A');
    await store(db, 'B');
    await store(db, 'C', stockBars(days, () => 100).map((bar) => (bar.date === '2026-02-04' ? { ...bar, prevClose: 95 } : bar)));
    await findIssues(db);
    expect(await db.dataIssue.findMany({ select: { kind: true, subject: true, detail: true } })).toEqual([{ kind: 'missing day', subject: 'C', detail: 'The previous close should be 95, but the last one on record (2026-02-03) is 100' }]);
    const text = await renderIssues(db);
    expect(text).toContain('| 2026-02-04 | C | The previous close should be 95, but the last one on record (2026-02-03) is 100 |');
    expect(text).toContain('Newest prices: 2026-02-06');
  });

  it('gives a stock whose price NSE replaced one line, however often that happened', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A', 'B', 'IDEA'] });
    await saveIndexBars(db, indexBars('Nifty 50', days, () => 100), 'x', { from: days[0]!, to: days.at(-1)! });
    await store(db, 'A');
    await store(db, 'B');
    const replaced = ['2026-01-28', '2026-02-04'];
    const rising = stockBars(days, (_, i) => 100 + i)
      .filter((bar) => !replaced.includes(bar.date))
      .map((bar) => (bar.date === '2026-02-06' ? { ...bar, prevClose: 1 } : bar));
    const problems = replaced.map((date) => ({ date, detail: 'A row of series T0' }));
    await saveStockBars(db, 'IDEA', { bars: rising, problems }, 'x', { from: days[0]!, to: days.at(-1)! });
    await findIssues(db);
    // The day after a replaced price names a close that is not on record, which is no news. On 6 February it is.
    expect(await db.dataIssue.findMany({ where: { kind: 'missing day' }, select: { date: true } })).toEqual([{ date: '2026-02-06' }]);
    expect(await renderIssues(db)).toContain('| 2026-02-04 | IDEA | A row of series T0. Also on 2026-01-28 |');
  });

  it('names symbols whose prices start or stop, and tells a renamed company from a new one', async () => {
    const db = await testDatabase();
    const [first, last] = [days[0]!, days.at(-1)!];
    await setMembers(db, { 'Nifty 50': ['NEWNAME', 'LISTED', 'STEADY', 'OLDNAME', 'DIVISLAB'] });
    await saveIndexBars(db, indexBars('Nifty 50', days, () => 100), 'x', { from: first, to: last });
    const figures = (symbol: string, historyFrom: string) => ({ symbol, date: last, close: 100, historyFrom });
    await db.indicator.createMany({ data: [figures('NEWNAME', '2026-01-30'), figures('LISTED', '2026-01-30'), figures('STEADY', '2025-01-01')] });
    const dividend = { exDate: '2022-06-30', actionType: 'DIVIDEND', purpose: 'Dividend - Rs 30 Per Share', adjustmentFactor: 1 };
    for (const symbol of ['NEWNAME', 'STEADY']) {
      await store(db, symbol);
      await saveActions(db, symbol, [dividend], { from: '2021-12-27', to: last });
    }
    await store(db, 'OLDNAME', stockBars(['2026-01-28', '2026-01-29'], () => 100));
    // Its price of the newest day is missing too, but for a reason that has a section of its own.
    await saveStockBars(db, 'DIVISLAB', { bars: stockBars(days.slice(0, -1), () => 100), problems: [{ date: last, detail: 'A row of series BL' }] }, 'x', { from: first, to: last });
    await findIssues(db);
    const found = await db.dataIssue.findMany({ where: { kind: { in: ['short history', 'prices stopped'] } }, orderBy: { subject: 'asc' } });
    expect(found.map(({ subject, date, detail }) => [subject, date, detail])).toEqual([
      ['LISTED', '2026-01-30', 'First day with a price: a new listing, or an older company under a new symbol'],
      ['NEWNAME', '2026-01-30', 'First day under this symbol. The company is older: its corporate actions go back to 2022-06-30'],
      ['OLDNAME', '2026-01-29', 'Last day with a price: delisted, suspended, or now under another symbol'],
    ]);
  });

  it('lists what could not be loaded once, until it works again', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['GONE', 'NEVER'] });
    await store(db, 'GONE');
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
    for (const evening of ['2026-02-09T19:00+05:30', '2026-02-10T19:00+05:30']) {
      vi.setSystemTime(evening);
      for (const symbol of ['GONE', 'NEVER']) await recordError(db, 'stock', symbol, 'Unknown symbol');
      await findIssues(db);
    }
    const failures = (await renderIssues(db)).match(/^.*Unknown symbol.*$/gm);
    expect(failures).toEqual(['| 2026-02-10 | GONE | Unknown symbol (prices are complete up to 2026-02-06) |', '| 2026-02-10 | NEVER | Unknown symbol (nothing is loaded yet) |']);
    for (const symbol of ['GONE', 'NEVER']) await store(db, symbol);
    await findIssues(db);
    expect(await renderIssues(db)).not.toContain('Unknown symbol');
  });
});

describe("the comparison with NSE's live feed", () => {
  const liveIndex = (yearHigh: number, timeVal = '24-Dec-2026 15:50') => ({ index: { ...realResponse('cm_get_index_quote').index, yearHigh, yearLow: 90, timeVal } });
  const stock = (symbol: string, fiftyTwoWeekHigh: number, fiftyTwoWeekLow: number, latestTimestamp = '2026-12-24 16:00:28') => ({ symbol, fiftyTwoWeekHigh, fiftyTwoWeekLow, latestTimestamp });

  async function setup() {
    const db = await testDatabase();
    const year = weekdays('2025-12-24', TODAY);
    const bars = ['Nifty Chemicals', 'Nifty Oil & Gas'].flatMap((index) => indexBars(index, year, (_, i) => (i === 9 ? 31_026.95 : i === 20 ? 90 : 30_000)));
    await saveIndexBars(db, bars, 'x', { from: year[0]!, to: TODAY });
    await setMembers(db, { 'Nifty 50': ['ACC', 'ABB', 'TCS'] });
    for (const [symbol, high52w] of [['ACC', 100], ['ABB', 200], ['TCS', 300]] as const) await db.indicator.create({ data: { symbol, date: TODAY, close: 1, high52w, low52w: 50, historyFrom: year[0]! } });
    return db;
  }

  it('logs every difference and changes nothing', async () => {
    const db = await setup();
    const { api, calls } = fakeNse({
      cm_get_index_quote: ({ indexName }) => liveIndex(indexName === 'NIFTY CHEMICALS' ? 31_895.45 : 31_026.95),
      cm_get_equity_stocks: ({ symbolFilter }) => ({ stocks: symbolFilter === 'A' ? [stock('ACC', 100.05, 50), stock('ABB', 200, 45), { ...stock('ABGSECINAV', 1, 1), fiftyTwoWeekHigh: null, fiftyTwoWeekLow: null }] : [stock('TCS', 999, 1, '2026-12-28 10:00:00')] }),
    });
    const before = await db.indicator.findMany();
    const result = await crosscheck(db, api, TODAY);
    // TCS has already traded on the next day, so the two describe different years.
    expect(result).toMatchObject({ indices: ['Nifty Chemicals', 'Nifty Oil & Gas'], stocks: ['ABB', 'ACC'], failures: [] });
    expect(result.disagreements.map((issue) => [issue.subject, issue.detail])).toEqual([
      ['Nifty Chemicals', '52-week high: 31026.95 from daily bars, 31895.45 live'],
      ['ABB', '52-week low: 50.00 from daily bars, 45.00 live'],
    ]);
    expect(await db.dataIssue.count({ where: { kind: 'live feed disagrees' } })).toBe(2);
    expect(await db.indicator.findMany()).toEqual(before);
    expect(calls.map((call) => call.args.indexName ?? call.args.symbolFilter)).toEqual(['NIFTY CHEMICALS', 'NIFTY OIL AND GAS', 'A', 'T']);
  });

  it('carries on after a reply that makes no sense', async () => {
    const db = await setup();
    const { api } = fakeNse({
      cm_get_index_quote: ({ indexName }) => (indexName === 'NIFTY CHEMICALS' ? { index: null } : liveIndex(40_000)),
      cm_get_equity_stocks: ({ symbolFilter }) => (symbolFilter === 'A' ? 'oops' : { stocks: [stock('TCS', 999, 50)] }),
    });
    const result = await crosscheck(db, api, TODAY);
    expect(result.failures.map(({ what }) => what)).toEqual(['Nifty Chemicals', 'stocks starting with A']);
    expect(result.disagreements.map((issue) => issue.subject)).toEqual(['Nifty Oil & Gas', 'TCS']);
  });

  it('keeps what it has found when NSE stops answering', async () => {
    const db = await setup();
    const { api } = fakeNse({
      cm_get_index_quote: () => liveIndex(40_000),
      cm_get_equity_stocks: () => {
        throw new BudgetExhaustedError('used up');
      },
    });
    await expect(crosscheck(db, api, TODAY)).rejects.toThrow('used up');
    expect(await db.dataIssue.count()).toBe(2);
  });

  it('forgets a difference that is gone', async () => {
    const db = await setup();
    const answers = (yearHigh: number) => fakeNse({ cm_get_index_quote: () => liveIndex(yearHigh), cm_get_equity_stocks: () => ({ stocks: [] }) }).api;
    await crosscheck(db, answers(40_000), TODAY);
    expect(await db.dataIssue.count()).toBe(2);
    await crosscheck(db, answers(31_026.95), TODAY);
    expect(await db.dataIssue.count()).toBe(0);
  });
});

describe('the lock', () => {
  const path = () => join(mkdtempSync(join(tmpdir(), 'lock-')), 'sync.lock');

  it('keeps a second sync out until the first is done', () => {
    const file = path();
    const release = acquireLock(file);
    expect(() => acquireLock(file)).toThrow(`Another sync is running (process ${process.pid})`);
    release();
    acquireLock(file)();
    expect(existsSync(file)).toBe(false);
  });

  it('is not held up by a process that was killed', async () => {
    const file = path();
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)']);
    writeFileSync(file, String(child.pid));
    expect(() => acquireLock(file)).toThrow('Another sync');
    child.kill('SIGKILL');
    await once(child, 'exit');
    acquireLock(file)();
  });
});

it.each(['./src/cli/screen.ts', './src/api/index.ts'])('%s never loads any NSE code', (program) => {
  // Type-only imports are fine, because they are gone at run time.
  const loaded = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { registerHooks } from 'node:module';
    registerHooks({ load(url, context, next) { if (url.includes('/src/')) console.log(url); return next(url, context); } });
    process.argv = ['node', 'screen'];
    await import('${program}');`], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'file:/nowhere/none.db' } }).stdout;
  expect(loaded).toContain('/src/screen/engine.ts');
  expect(loaded.split('\n').filter((url) => /\/src\/(mcp|providers|sync)\//.test(url))).toEqual([]);
});
