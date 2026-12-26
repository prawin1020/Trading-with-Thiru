import { describe, expect, it } from 'vitest';
import { BACKFILL_JOB, CallLog, type CallLogOptions } from '../src/db/call-log.ts';
import type { Db } from '../src/db/client.ts';
import type { Clock } from '../src/mcp/polite-fetch.ts';
import { testDatabase } from './test-database.ts';

const START = Date.parse('2026-12-21T19:00+05:30');
const MINUTE = 60_000;
const request = { server: 'nse-bhavcopy', method: 'tools/call', tool: 'fake_tool', args: '{}' } as const;

/** Time only moves when something sleeps, so waits can be asserted exactly. */
function fakeClock(): Clock {
  let time = START;
  return { now: () => time, sleep: async (ms) => void (time += ms) };
}

const logOn = (db: Db, clock: Clock, options: Partial<CallLogOptions> = {}) => new CallLog(db, { job: 'daily', dailyBudget: 100, minIntervalMs: 3_000, clock, ...options });

async function call(log: CallLog, status = 200) {
  await (await log.admit(request)).settle({ status });
}

describe('pacing', () => {
  it('lets one call out every three seconds, also when many ask at once', async () => {
    const db = await testDatabase();
    const clock = fakeClock();
    const log = logOn(db, clock);
    await Promise.all([1, 2, 3].map(() => call(log)));
    const sent = (await db.mcpCall.findMany({ orderBy: { id: 'asc' } })).map((row) => row.sentAt.getTime() - START);
    expect(sent).toHaveLength(3);
    expect(sent[1]! - sent[0]!).toBeGreaterThanOrEqual(3_000);
    expect(sent[2]! - sent[1]!).toBeGreaterThanOrEqual(3_000);
  });

  it('keeps the distance between two programs, and after a restart', async () => {
    const db = await testDatabase();
    const clock = fakeClock();
    await call(logOn(db, clock));
    await call(logOn(db, clock, { job: 'nse' }));
    expect(clock.now() - START).toBe(3_000);
  });

  it('waits longer when told to', async () => {
    const db = await testDatabase();
    const clock = fakeClock();
    const log = logOn(db, clock);
    log.pause(20_000);
    await call(log);
    expect(clock.now() - START).toBe(20_000);
  });
});

describe('the daily budget', () => {
  it('is never exceeded, whatever the jobs are called', async () => {
    const db = await testDatabase();
    const clock = fakeClock();
    await call(logOn(db, clock, { dailyBudget: 3 }));
    await call(logOn(db, clock, { dailyBudget: 3, job: 'nse' }));
    await call(logOn(db, clock, { dailyBudget: 3, job: 'crosscheck' }));
    const log = logOn(db, clock, { dailyBudget: 3 });
    await expect(log.admit(request)).rejects.toThrow("Today's budget of 3 calls to NSE is used up");
    expect(await log.usedToday()).toBe(3);
    expect(await db.mcpCall.count()).toBe(3);
  });

  it('starts again at midnight in India', async () => {
    const db = await testDatabase();
    const clock = fakeClock();
    const log = logOn(db, clock, { dailyBudget: 1 });
    await call(log);
    await clock.sleep(4 * 60 * MINUTE); // 23:00
    await expect(log.admit(request)).rejects.toThrow('budget');
    await clock.sleep(60 * MINUTE); // midnight
    await call(log);
  });

  it('does not count or limit the backfill, which keeps the same pace', async () => {
    const db = await testDatabase();
    const clock = fakeClock();
    const backfill = logOn(db, clock, { dailyBudget: 1, job: BACKFILL_JOB });
    for (let i = 0; i < 3; i++) await call(backfill);
    expect(clock.now() - START).toBe(6_000);
    await call(logOn(db, clock, { dailyBudget: 1 }));
    expect(await backfill.usedToday()).toBe(1);
  });
});

describe('after a refusal', () => {
  it('makes no calls for 15 minutes, even after a restart', async () => {
    const db = await testDatabase();
    const clock = fakeClock();
    const log = logOn(db, clock);
    await call(log, 403);
    expect((await log.refusal())?.retryAt).toEqual(new Date(START + 15 * MINUTE));
    await clock.sleep(14 * MINUTE);
    await expect(logOn(db, clock).admit(request)).rejects.toThrow('Try again in 1 minutes');
    await clock.sleep(MINUTE);
    await call(logOn(db, clock));
    expect(await db.mcpCall.count()).toBe(2);
  });

  it('doubles the pause while the refusals go on, up to four hours', async () => {
    const db = await testDatabase();
    const clock = fakeClock();
    const log = logOn(db, clock);
    const pauses = [];
    for (let i = 0; i < 7; i++) {
      await call(log, 403);
      const pause = (await log.refusal())!.retryAt.getTime() - clock.now();
      pauses.push(pause / MINUTE);
      await clock.sleep(pause);
    }
    expect(pauses).toEqual([15, 30, 60, 120, 240, 240, 240]);
    await call(log);
    await call(log, 403);
    expect((await log.refusal())!.retryAt.getTime() - clock.now()).toBe(15 * MINUTE);
  });

  it('stops calls that were already waiting for their turn', async () => {
    const db = await testDatabase();
    const clock = fakeClock();
    const log = logOn(db, clock);
    const first = await log.admit(request);
    const second = log.admit(request);
    await first.settle({ status: 403 });
    await expect(second).rejects.toMatchObject({ name: 'AccessDeniedError' });
  });
});

it('records each call before it is sent, so a killed program still leaves a trace', async () => {
  const db = await testDatabase();
  const clock = fakeClock();
  const log = logOn(db, clock);
  const admission = await log.admit(request);
  const row = { ...request, job: 'daily', day: '2026-12-21', sentAt: new Date(START) };
  expect(await db.mcpCall.findFirst()).toMatchObject({ ...row, httpStatus: null, durationMs: null });
  await clock.sleep(250);
  await admission.settle({ status: 200 });
  await log.recordToolError(request, 'Symbol not found');
  expect(await db.mcpCall.findFirst()).toMatchObject({ ...row, httpStatus: 200, durationMs: 250, error: 'Symbol not found' });
});
