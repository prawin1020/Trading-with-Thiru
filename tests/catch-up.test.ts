import { describe, expect, it } from 'vitest';
import { CallLog } from '../src/db/call-log.ts';
import type { Db } from '../src/db/client.ts';
import { istDate } from '../src/market/dates.ts';
import { createPoliteFetch, type Clock } from '../src/mcp/polite-fetch.ts';
import { SourceUnavailableError, type PriceProvider } from '../src/providers/price-provider.ts';
import type { CatchUp } from '../src/sync/catch-up.ts';
import { syncConfig } from '../src/sync/config.ts';
import { runDaily } from '../src/sync/daily.ts';
import { renderIssues } from '../src/sync/issues.ts';
import { evening, figures, FRIDAY, names, setup } from './daily-fixture.ts';
import { setMembers } from './test-database.ts';

const { dailyCallBudget: USUAL, catchUpCallBudget: RAISED } = syncConfig;
const [MONDAY, TUESDAY, WEDNESDAY] = ['2026-12-21', '2026-12-22', '2026-12-23'] as const;

/** `npm run sync -- daily`, with the real call log and retries. Time only passes while something waits. */
async function run(db: Db, provider: PriceProvider, at: number, answer = (_callToday: number) => 200) {
  let time = at;
  const clock: Clock = { now: () => time, sleep: async (ms) => void (time += ms) };
  const log = new CallLog(db, { job: 'daily', dailyBudget: USUAL, minIntervalMs: 3_000, clock });
  const send = createPoliteFetch({ server: 'nse-bhavcopy', gate: log, fetch: async () => new Response(null, { status: answer(await log.usedToday()) }) });
  const guarded = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A) => {
    await send('http://nse.invalid').catch((error: Error) => { throw new SourceUnavailableError(error.message); });
    return call(...args);
  };
  const { available, latestBars, stockHistory, indexDay, indexHistory, corporateActions, ...rest } = provider;
  const nse: PriceProvider = {
    ...rest, available: guarded(available), latestBars: guarded(latestBars), stockHistory: guarded(stockHistory),
    indexDay: guarded(indexDay), indexHistory: guarded(indexHistory), corporateActions: guarded(corporateActions),
  };
  const heard: CatchUp[] = [];
  const result = await runDaily(db, nse, at, (catchUp) => {
    log.budget = catchUp.budget;
    heard.push(catchUp);
  });
  return { ...result, heard, budget: log.budget, used: await log.usedToday(), ended: time };
}

/** Calls that other commands have made earlier that day. */
async function spent(db: Db, calls: number, at: number) {
  const sentAt = new Date(at - 3_600_000);
  await db.mcpCall.createMany({ data: Array.from({ length: calls }, () => ({ sentAt, day: istDate(sentAt.getTime()), job: 'nse', server: 'nse-bhavcopy', method: 'tools/call', httpStatus: 200 })) });
}

describe('the budget', () => {
  it('stays as it is when no trading day was missed', async () => {
    const { db, provider } = await setup({ symbols: names(20), today: MONDAY });
    await spent(db, USUAL - 5, evening(MONDAY));
    expect(await run(db, provider, evening(MONDAY))).toMatchObject({ heard: [], budget: USUAL, used: USUAL, stopped: `Today's budget of ${USUAL} calls to NSE is used up. It starts again at midnight, Indian time.` });
  });

  it('is raised for a run that finds a missed day, and for that run only', async () => {
    const { db, provider } = await setup({ symbols: names(20), today: TUESDAY });
    await spent(db, USUAL - 5, evening(TUESDAY));
    const first = await run(db, provider, evening(TUESDAY));
    expect(first).toMatchObject({ newDays: [MONDAY, TUESDAY], incomplete: [], stopped: undefined, budget: RAISED });
    expect(first.heard).toEqual([{ missed: [MONDAY], stocks: 20, budget: RAISED, pushedBackOn: undefined }]);
    expect(first.used).toBeGreaterThan(USUAL + 20);

    const later = new CallLog(db, { job: 'crosscheck', dailyBudget: USUAL, minIntervalMs: 0, clock: { now: () => first.ended + 60_000, sleep: async () => {} } });
    await expect(later.admit({ server: 'cm-market', method: 'tools/call' })).rejects.toThrow(`budget of ${USUAL} calls to NSE is used up`);
  });

  it('is there from the first call when an earlier run has left stocks behind, and ends the run when it is used up too', async () => {
    const { db, provider } = await setup({ symbols: names(20), today: TUESDAY });
    const broken = await run(db, { ...provider, stockHistory: async () => { throw new SourceUnavailableError('The network is down'); } }, evening(TUESDAY));
    expect(broken).toMatchObject({ newDays: [MONDAY, TUESDAY], stopped: 'The network is down' });
    expect(broken.incomplete).toHaveLength(20);

    await spent(db, RAISED - 10 - broken.used, evening(TUESDAY));
    const later = await run(db, provider, evening(TUESDAY) + 3 * 3_600_000);
    expect(later).toMatchObject({ newDays: [], used: RAISED, budget: RAISED, stopped: expect.stringContaining(`budget of ${RAISED} calls to NSE is used up`) });
    expect(later.incomplete).toHaveLength(20 - 9); // One call asked which days there are.
    expect(await run(db, provider, evening(WEDNESDAY))).toMatchObject({ incomplete: [], stopped: undefined, budget: RAISED });
  });

  it('counts the missed days from the stock that is furthest behind', async () => {
    const { db, provider } = await setup({ symbols: ['A', 'B', 'C'], today: WEDNESDAY });
    await db.syncState.updateMany({ where: { name: 'B' }, data: { coveredTo: '2026-12-16' } });
    const { heard } = await run(db, provider, evening(WEDNESDAY));
    expect(heard.map(({ missed, stocks }) => ({ missed, stocks }))).toEqual([
      { missed: ['2026-12-17'], stocks: 1 }, // Before it has asked for the new days.
      { missed: ['2026-12-17', FRIDAY, MONDAY, TUESDAY], stocks: 3 },
    ]);
  });

  it('is not raised for a stock that NSE no longer answers for', async () => {
    const { db, market, provider } = await setup({ symbols: ['A', 'GONE'], today: MONDAY });
    delete market.stocks.GONE;
    for (const today of [MONDAY, TUESDAY, WEDNESDAY]) {
      market.today = today;
      expect(await run(db, provider, evening(today))).toMatchObject({ day: today, incomplete: ['GONE'], heard: [], budget: USUAL });
    }
  });
});

describe('when NSE pushes back', () => {
  it('stops, then goes on in the following evenings with the usual budget, and writes that down', async () => {
    const symbols = names(30);
    const { db, market, provider } = await setup({ symbols, today: TUESDAY });
    const blockedAt = 12;
    const first = await run(db, provider, evening(TUESDAY), (call) => (call >= blockedAt ? 403 : 200));
    expect(first).toMatchObject({ newDays: [MONDAY, TUESDAY], used: blockedAt, budget: USUAL, stopped: expect.stringContaining('HTTP 403') });
    const left = first.incomplete.length;
    expect(left).toBeGreaterThan(10);
    expect(await db.dataIssue.findMany({ where: { kind: 'catch-up slowed down' } })).toMatchObject([
      { subject: 'market', date: TUESDAY, detail: `NSE refused calls while ${MONDAY} was being caught up. ${left} stocks were left for the next evenings, with the usual ${USUAL} calls a day` },
    ]);
    expect(await renderIssues(db)).toMatch(/## Missed days that took more than one evening[^#]*2026-12-22 \| market \| NSE refused calls/);

    // Later the same evening the raise is gone, so nothing more goes out once the usual budget is used up.
    await spent(db, USUAL, evening(TUESDAY));
    expect(await run(db, provider, evening(TUESDAY) + 3 * 3_600_000)).toMatchObject({ used: USUAL + blockedAt, budget: USUAL, stopped: expect.stringContaining(`budget of ${USUAL}`) });

    market.today = WEDNESDAY;
    const [entry] = await db.dataIssue.findMany({ where: { kind: 'catch-up slowed down' } });
    await run(db, { ...provider, stockHistory: async () => { throw new SourceUnavailableError('The network is down'); } }, evening(WEDNESDAY) - 3_600_000);
    const second = await run(db, provider, evening(WEDNESDAY));
    expect(second.heard.at(-1)).toEqual({ missed: [MONDAY, TUESDAY], stocks: left, budget: USUAL, pushedBackOn: TUESDAY });
    expect(second).toMatchObject({ day: WEDNESDAY, incomplete: [], stopped: undefined, budget: USUAL });
    expect(await db.dataIssue.findMany({ where: { kind: 'catch-up slowed down' } })).toEqual([entry]); // What happened that day, not since.
  });

  it('gives up the raise at once when NSE asks to slow down, though the call itself succeeds later', async () => {
    const { db, provider } = await setup({ symbols: names(30), today: TUESDAY });
    await spent(db, USUAL - 20, evening(TUESDAY));
    let asked = false;
    const result = await run(db, provider, evening(TUESDAY), (call) => {
      if (call !== USUAL - 10 || asked) return 200;
      asked = true;
      return 429;
    });
    expect(result).toMatchObject({ heard: [{ budget: RAISED }], budget: USUAL, used: USUAL, stopped: expect.stringContaining(`budget of ${USUAL}`) });
    expect(result.incomplete.length).toBeGreaterThan(0);
    expect(await db.dataIssue.count({ where: { kind: 'catch-up slowed down' } })).toBe(1);
  });

  it.each([{ refused: [MONDAY] }, { refused: [MONDAY, TUESDAY] }])('is just as careful when that is why the day was missed: refused on $refused', async ({ refused }) => {
    const { db, market, provider } = await setup({ symbols: names(5), today: MONDAY });
    for (const day of refused) {
      market.today = day;
      expect(await run(db, provider, evening(day) - 30 * 60_000, () => 403)).toMatchObject({ newDays: [], stopped: expect.stringContaining('HTTP 403') });
    }
    market.today = TUESDAY;
    const { heard, incomplete } = await run(db, provider, evening(TUESDAY));
    expect(heard).toEqual([{ missed: [MONDAY], stocks: 5, budget: USUAL, pushedBackOn: refused.at(-1) }]);
    expect(incomplete).toEqual([]);
  });

  it('raises the budget again for a day missed later', async () => {
    const { db, market, provider } = await setup({ symbols: names(5), today: MONDAY });
    await run(db, provider, evening(MONDAY));
    await db.mcpCall.updateMany({ data: { httpStatus: 403 } }); // The next command that day was refused, let us say.
    market.today = WEDNESDAY;
    const { heard } = await run(db, provider, evening(WEDNESDAY));
    expect(heard).toEqual([{ missed: [TUESDAY], stocks: 5, budget: RAISED, pushedBackOn: undefined }]);
  });
});

it('goes through the Nifty 50 first, then the 100, the 200, Midcap 150, Smallcap 250, and sector lists last', async () => {
  const symbols = ['A_SECTOR', 'B_SMALL', 'C_MID', 'D_200', 'E_100', 'F_50'];
  const { db, provider, calls } = await setup({
    symbols,
    lists: {
      'Nifty 50': ['F_50'], 'Nifty 100': ['E_100', 'F_50'], 'Nifty 200': ['D_200', 'E_100', 'F_50'], 'Nifty Midcap 150': ['C_MID', 'D_200'], 'Nifty Smallcap 250': ['B_SMALL'],
      'Nifty 500': symbols.slice(1), 'Nifty India Defence': ['A_SECTOR', 'C_MID'],
    },
    today: TUESDAY,
  });
  await run(db, provider, evening(TUESDAY));
  expect(calls.filter((call) => call.startsWith('history'))).toEqual(symbols.toReversed().map((symbol) => `history ${symbol} ${TUESDAY}`));
});

it('keeps a stock that only the newest Nifty 500 list has', async () => {
  const { db, provider } = await setup({ symbols: ['A', 'NEWEST'], today: TUESDAY });
  await setMembers(db, { 'Nifty Smallcap 250': ['A'] });
  expect(await run(db, provider, evening(TUESDAY))).toMatchObject({ incomplete: [] });
  expect(await figures(db, 'NEWEST')).toMatchObject({ date: TUESDAY });
});

it('lets each stock be screened as soon as its days are in', async () => {
  const { db, provider } = await setup({ symbols: ['A', 'B', 'C'], today: TUESDAY });
  const ready: string[][] = [];
  const { stockHistory } = provider;
  provider.stockHistory = async (symbol, to) => {
    ready.push((await db.indicator.findMany({ where: { date: TUESDAY }, orderBy: { symbol: 'asc' } })).map((row) => row.symbol));
    return stockHistory(symbol, to);
  };
  await run(db, provider, evening(TUESDAY));
  expect(ready).toEqual([[], ['A'], ['A', 'B']]);
});
