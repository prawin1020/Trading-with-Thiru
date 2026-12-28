import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inject, onTestFinished } from 'vitest';
import { openDatabase, type Db } from '../src/db/client.ts';
import type { IsoDate } from '../src/market/dates.ts';
import type { RawBar } from '../src/providers/price-provider.ts';
import { importLists } from '../src/universe/constituents.ts';

/** Registers what is to be done at the end: of the running test, unless a whole file shares something. */
export type CleanUp = (task: () => unknown) => void;

/** An empty database of its own for the running test. */
export async function testDatabase(file = join(temporaryDirectory(), 'test.db'), cleanUp: CleanUp = onTestFinished as CleanUp): Promise<Db> {
  copyFileSync(inject('emptyDatabase'), file);
  const db = await openDatabase(`file:${file}`);
  cleanUp(() => db.$disconnect());
  return db;
}

export function temporaryDirectory(cleanUp: CleanUp = onTestFinished as CleanUp): string {
  const dir = mkdtempSync(join(tmpdir(), 'india-screener-test-'));
  cleanUp(() => rmSync(dir, { recursive: true }));
  return dir;
}

/** Fills index lists without the size check that real files have to pass. */
export async function setMembers(db: Db, lists: Record<string, string[]>, asOf: IsoDate = '2026-12-24'): Promise<void> {
  await importLists(db, Object.entries(lists).map(([index, symbols]) => ({
    index,
    asOf,
    members: symbols.map((symbol) => ({ symbol, name: `${symbol} Ltd.`, industry: 'Testing', isin: `INE${symbol}` })),
  })));
}

export const rawBar = (date: IsoDate, close: number, more: Partial<RawBar> = {}): RawBar => ({
  date, open: close, high: close, low: close, close, prevClose: close, volume: 1_000, turnover: null, series: 'EQ', ...more,
});
