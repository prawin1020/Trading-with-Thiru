import { describe, expect, it } from 'vitest';
import { BENCHMARK } from '../src/db/calendar.ts';
import type { Db } from '../src/db/client.ts';
import { addMonths } from '../src/market/dates.ts';
import { NoDataError, SourceUnavailableError } from '../src/providers/price-provider.ts';
import { runBackfill, type BackfillHooks } from '../src/sync/backfill.ts';
import { indicesWithHistory } from '../src/sync/config.ts';
import { loadHistory } from '../src/sync/load.ts';
import { chunksNeeded, expectedDay, nextChunk, planBackfill, stockGroups } from '../src/sync/plan.ts';
import { saveIndexBars } from '../src/sync/store.ts';
import { fakeProvider, indexBars, stockBars, weekdays, type Market } from './fake-provider.ts';
import { setMembers, testDatabase } from './test-database.ts';

const TODAY = '2026-12-24';
const FIVE_YEARS = weekdays('2021-12-27', TODAY);
/** Enough for an index that nothing is computed from. Only the Nifty 50 has to show every trading day. */
const NOW_AND_THEN = FIVE_YEARS.filter((_, i) => i % 20 === 0);

/** A market in which every stock has five years of prices, except NEWCO, which was listed on 10 August 2026. */
function market(symbols: string[]): Market {
  return {
    today: TODAY,
    stocks: Object.fromEntries(symbols.map((symbol) => [symbol, stockBars(symbol === 'NEWCO' ? weekdays('2026-08-10', TODAY) : FIVE_YEARS, (_, i) => 100 + (i % 10))])),
    indices: Object.fromEntries(indicesWithHistory.map((index) => [index, indexBars(index, index === BENCHMARK ? FIVE_YEARS : NOW_AND_THEN, (_, i) => 20_000 + i)])),
    actions: {},
  };
}

const quiet = (more: Partial<BackfillHooks> = {}): BackfillHooks => ({ onDone() {}, onFailed() {}, onWait() {}, sleep: async () => {}, ...more });

/** What `npm run sync -- backfill --start` does: plan from what is stored, then work through it. */
async function backfill(db: Db, { provider }: ReturnType<typeof fakeProvider>, months = 13, hooks = quiet()) {
  const plan = await planBackfill(db, provider.limits, TODAY, months);
  return { plan, result: await runBackfill(db, provider, plan, hooks) };
}

const historyCalls = (calls: string[]) => calls.filter((call) => call.startsWith('history'));
const contents = async (db: Db) => ({
  bars: await db.dailyBar.findMany({ omit: { fetchedAt: true }, orderBy: [{ symbol: 'asc' }, { date: 'asc' }] }),
  indexBars: await db.indexBar.count(),
  figures: await db.indicator.findMany({ orderBy: { symbol: 'asc' } }),
  states: await db.syncState.findMany({ omit: { updatedAt: true }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
});

describe('nextChunk', () => {
  const goal = { from: '2025-11-24', to: TODAY };
  const state = (coveredFrom: string, coveredTo: string, atStart = false) => ({ coveredFrom, coveredTo, atStart });
  it.each([
    ['nothing yet: the newest days first', undefined, TODAY],
    ['then backwards', state('2026-09-24', TODAY), '2026-09-23'],
    ['far enough back', state('2025-11-20', TODAY), undefined],
    ['back to the listing', state('2026-08-10', TODAY, true), undefined],
    ['new days come before old ones', state('2026-09-24', '2026-12-18'), TODAY],
    ['a long absence is closed in steps that join up', state('2025-11-20', '2026-06-30'), '2026-09-30'],
  ])('%s', (_case, before, end) => {
    expect(nextChunk(before, goal, 3)).toBe(end);
  });

  it('needs 5 calls for 13 months and 20 for 5 years, at 3 months each', () => {
    expect(chunksNeeded(undefined, { from: addMonths(TODAY, -13), to: TODAY }, 3).calls).toBe(5);
    expect(chunksNeeded(undefined, { from: addMonths(TODAY, -60), to: TODAY }, 3).calls).toBe(20);
  });
});

it('expects a new day from 6 pm in India, and none at the weekend', () => {
  const at = (time: string) => expectedDay(Date.parse(`${time}+05:30`));
  expect(at('2026-12-24T17:59')).toBe('2026-12-23');
  expect(at('2026-12-24T18:00')).toBe('2026-12-24');
  expect(at('2026-12-27T20:00')).toBe('2026-12-25');
  expect(at('2026-12-28T09:00')).toBe('2026-12-25');
});

describe('the plan', () => {
  it('puts each stock in the first tier that has it, and stocks outside the Nifty 500 last', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 500': ['A', 'B', 'C', 'D'], 'Nifty 200': ['A', 'B', 'C'], 'Nifty 50': ['B'], 'Nifty 100': ['A', 'B'], 'Nifty India Defence': ['Z', 'D'] });
    expect(await stockGroups(db)).toEqual([
      { name: 'Nifty 50', symbols: ['B'] },
      { name: 'Nifty 100', symbols: ['A'] },
      { name: 'Nifty 200', symbols: ['C'] },
      { name: 'Nifty 500', symbols: ['D'] },
      { name: 'Only in a sector list', symbols: ['Z'] },
    ]);
  });

  it('brings everything to 13 months before anything goes back 5 years', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['B'], 'Nifty 500': ['A', 'B'] });
    const plan = await planBackfill(db, fakeProvider(market([])).provider.limits, TODAY, 60);
    expect(plan.filter((item) => item.kind === 'stock').map((item) => [item.group, item.name, item.calls])).toEqual([
      ['Nifty 50', 'B', 6],
      ['Nifty 500', 'A', 6],
      ['Nifty 50, back to 2021-12-24', 'B', 15],
      ['Nifty 500, back to 2021-12-24', 'A', 15],
    ]);
    expect(plan[0]).toMatchObject({ kind: 'index', name: 'Nifty 50', calls: 2 });
  });
});

describe('a backfill', () => {
  it('makes exactly the calls it announced, and leaves nothing to do', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A', 'B'] });
    const source = fakeProvider(market(['A', 'B']));
    const { plan, result } = await backfill(db, source);
    expect(source.calls).toHaveLength(plan.reduce((sum, item) => sum + item.calls, 0));
    expect(source.calls.slice(-6)).toEqual(['history B 2026-12-24', 'history B 2026-09-23', 'history B 2026-06-22', 'history B 2026-03-21', 'history B 2025-12-20', 'actions B']);
    expect(result).toEqual({ failed: 0 });
    expect(await planBackfill(db, source.provider.limits, TODAY, 13)).toEqual([]);
    expect(await db.indicator.findMany({ select: { symbol: true, date: true, dma200: true, ret1y: true } })).toMatchObject([{ symbol: 'A', date: TODAY, dma200: expect.any(Number), ret1y: expect.any(Number) }, { symbol: 'B' }]);
  });

  /** Kills the job at the given call, starts it again, and compares with a run that nobody disturbed. */
  async function killAt(kill: number, prepare: () => Promise<Db>, reference: { calls: string[]; contents: unknown }) {
    const db = await prepare();
    const source = fakeProvider(market(['A', 'NEWCO']));
    const controller = new AbortController();
    source.hooks.before = (_call, count) => {
      if (count !== kill) return;
      controller.abort();
      throw new Error('killed');
    };
    await expect(backfill(db, source, 13, quiet({ signal: controller.signal }))).rejects.toThrow('killed');
    await backfill(db, source);
    expect(await contents(db)).toEqual(reference.contents);
    // The call that was cut off is the only one made twice.
    expect(source.calls.toSpliced(kill - 1, 1)).toEqual(reference.calls);
  }

  const withStocks = async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A', 'NEWCO'] });
    const goal = { from: addMonths(TODAY, -13), to: TODAY };
    await saveIndexBars(db, Object.values(market([]).indices).flat().filter((bar) => bar.date >= goal.from), 'fake', goal);
    return db;
  };

  it.each([
    ['stock', withStocks, (calls: number) => Array.from({ length: calls }, (_, i) => i + 1)],
    ['index', testDatabase, (calls: number) => [1, 2, 3, calls]],
  ])('can be killed at any %s call, and then fetches only what is missing', async (_kind, prepare, kills) => {
    const db = await prepare();
    const source = fakeProvider(market(['A', 'NEWCO']));
    await backfill(db, source);
    const reference = { calls: source.calls, contents: await contents(db) };
    expect(reference.calls.length).toBeGreaterThan(8);
    for (const kill of kills(reference.calls.length)) await killAt(kill, prepare, reference);
  });

  it('extends to five years without asking again for the first 13 months', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A'] });
    const source = fakeProvider(market(['A']));
    await backfill(db, source);
    const before = source.calls.length;
    await backfill(db, source, 60);
    expect(historyCalls(source.calls)).toHaveLength(20);
    expect(new Set(source.calls).size).toBe(source.calls.length);
    expect(source.calls.slice(before).filter((call) => call.startsWith('actions'))).toEqual([]);
    const { _min, _count } = await db.dailyBar.aggregate({ _min: { date: true }, _count: true });
    expect([_min.date, _count]).toEqual(['2021-12-27', FIVE_YEARS.length]);
  });

  it('stops at the listing date and remembers it', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['NEWCO'] });
    const source = fakeProvider(market(['NEWCO']));
    await backfill(db, source);
    expect(historyCalls(source.calls)).toEqual(['history NEWCO 2026-12-24', 'history NEWCO 2026-09-23', 'history NEWCO 2026-06-22']);
    expect(await planBackfill(db, source.provider.limits, TODAY, 60)).not.toContainEqual(expect.objectContaining({ name: 'NEWCO' }));
  });

  it('waits while the source refuses, and then goes on with the same call', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A'] });
    const source = fakeProvider(market(['A']));
    const retryAt = new Date(Date.now() + 15 * 60_000);
    source.hooks.before = (_call, count) => {
      if (count === 61 || count === 62) throw new SourceUnavailableError('refused', count === 61 ? retryAt : undefined);
    };
    const waits: [string, number][] = [];
    const slept: number[] = [];
    const { result } = await backfill(db, source, 13, quiet({ onWait: (reason, until) => waits.push([reason, until.getTime()]), sleep: async (ms) => void slept.push(ms) }));
    expect(result.failed).toBe(0);
    expect(waits[0]).toEqual(['refused', retryAt.getTime()]);
    expect(slept.map((ms) => Math.round(ms / 60_000))).toEqual([15, 5]);
    expect(source.calls[60]).toBe(source.calls[62]);
    expect(await db.syncState.count({ where: { error: { not: null } } })).toBe(0);
  });

  it('gives up when the source stays away, and loses nothing', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A'] });
    const source = fakeProvider(market(['A']));
    source.hooks.before = (_call, count) => {
      if (count > 3) throw new SourceUnavailableError('down');
    };
    await expect(backfill(db, source)).rejects.toThrow('down');
    expect(source.calls).toHaveLength(3 + 5);
    source.hooks.before = () => {};
    await backfill(db, source);
    expect(await planBackfill(db, source.provider.limits, TODAY, 13)).toEqual([]);
  });

  it('notes a symbol the source does not know, and carries on with the others', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A', 'DUMMY1', 'Z'] });
    const source = fakeProvider(market(['A', 'Z']));
    const failures: string[] = [];
    const { result } = await backfill(db, source, 13, quiet({ onFailed: ({ name }, reason) => failures.push(`${name}: ${reason}`) }));
    expect(result.failed).toBe(1);
    expect(failures).toEqual(['DUMMY1: No data for DUMMY1 up to 2026-12-24']);
    expect(await db.indicator.count()).toBe(2);
    expect((await planBackfill(db, source.provider.limits, TODAY, 13)).map((item) => item.name)).toEqual(['DUMMY1']);
  });

  it('stops when everything fails, instead of asking 500 times', async () => {
    const db = await testDatabase();
    const symbols = Array.from({ length: 50 }, (_, i) => `S${i + 10}`);
    await setMembers(db, { 'Nifty 50': symbols });
    const source = fakeProvider(market([]));
    source.hooks.before = (call) => {
      if (call.startsWith('history')) throw new Error('Unexpected response');
    };
    await expect(backfill(db, source)).rejects.toThrow('10 in a row failed, so this is not about single stocks. The last one, S19: Unexpected response');
    expect(historyCalls(source.calls)).toHaveLength(10);
  });
});

describe('"no data" from a source with a fault', () => {
  const goal = { from: '2025-11-24', to: TODAY };
  /** Claims to know nothing of any day before the last three months. */
  const forgetful = (symbols: string[]) => {
    const source = fakeProvider(market(symbols));
    source.hooks.before = (call) => {
      if (call.startsWith('history') && call.slice(-10) < '2026-12-01') throw new NoDataError('Symbol not found');
    };
    return source;
  };

  it('is not taken for the listing date of a stock that already traded', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A', 'B'] });
    await expect(loadHistory(db, forgetful(['A']).provider, 'stock', 'A', goal)).rejects.toThrow('nothing shows that this was the first day');
    expect(await db.syncState.findFirst()).toMatchObject({ coveredFrom: '2026-09-24', atStart: false });

    // B's older prices are stored, and even they cannot be had now. So the fault is with the source.
    await loadHistory(db, fakeProvider(market(['B'])).provider, 'stock', 'B', goal);
    await expect(loadHistory(db, forgetful(['A', 'B']).provider, 'stock', 'A', goal)).rejects.toThrow('nothing shows');
  });

  it('is believed when the source still has older prices of another stock', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['B', 'EDGE'] });
    // Listed on the very first day of a chunk, so its bars alone cannot show whether there was anything before.
    const data = market(['B']);
    data.stocks.EDGE = stockBars(weekdays('2026-09-24', TODAY), () => 50);
    const source = fakeProvider(data);
    await loadHistory(db, source.provider, 'stock', 'B', goal);
    source.calls.length = 0;
    await loadHistory(db, source.provider, 'stock', 'EDGE', goal);
    expect(source.calls).toEqual(['history EDGE 2026-12-24', 'history EDGE 2026-09-23', 'history B 2026-09-23']);
    expect(await db.syncState.findUnique({ where: { kind_name: { kind: 'stock', name: 'EDGE' } } })).toMatchObject({ atStart: true });
  });

  it('does not make it ask for the same days for ever', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['A'] });
    const source = fakeProvider(market(['A']));
    await loadHistory(db, source.provider, 'stock', 'A', { from: '2026-10-01', to: '2026-10-30' });
    const shortReplies = { ...source.provider, stockHistory: async () => ({ bars: [], from: '2026-12-20' }) };
    await expect(loadHistory(db, shortReplies, 'stock', 'A', goal)).rejects.toThrow('does not join up');
  });
});
