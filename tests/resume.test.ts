import { expect, it } from 'vitest';
import type { Db } from '../src/db/client.ts';
import { addMonths } from '../src/market/dates.ts';
import { saveIndexBars } from '../src/sync/store.ts';
import { backfill, contents, market, quiet, TODAY } from './backfill-fixture.ts';
import { fakeProvider } from './fake-provider.ts';
import { setMembers, testDatabase } from './test-database.ts';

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
