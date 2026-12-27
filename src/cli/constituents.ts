/**
 * Loads who is in each index from NSE's own CSV files. No other source is used.
 *
 *   npm run constituents -- download             fetch every list in data/constituents/manifest.json
 *   npm run constituents -- add "<index>" <url>  fetch one more, and list it only if it is a real index file
 *   npm run constituents -- import [--date D]    load the files in data/constituents/raw/ into the database
 *   npm run constituents -- status               counts and overlaps
 */
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import * as z from 'zod';
import { openDatabase, type Db } from '../db/client.ts';
import { istDate } from '../market/dates.ts';
import { MIN_CALL_INTERVAL_MS } from '../sync/config.ts';
import { checkOverlaps, importLists } from '../universe/constituents.ts';
import { Manifest, type ManifestEntry } from '../universe/manifest.ts';
import { day, DISCLAIMER, table } from './format.ts';
import { run, UsageError } from './run.ts';

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { date: { type: 'string' } } });
const [command, ...rest] = positionals;

await run(async () => {
  if (command === 'download') await download();
  else if (command === 'add' && rest.length === 2) await add(rest[0]!, rest[1]!);
  else if (command === 'import') await withDatabase(importFiles);
  else if (command === 'status') await withDatabase(printStatus);
  else {
    throw new UsageError(`Usage:
  npm run constituents -- download
  npm run constituents -- add "<index>" <url>
  npm run constituents -- import [--date yyyy-mm-dd]
  npm run constituents -- status`);
  }
  console.log(`\n${DISCLAIMER}`);
});

async function withDatabase(work: (db: Db) => Promise<void>): Promise<void> {
  const db = await openDatabase();
  try {
    await work(db);
  } finally {
    await db.$disconnect();
  }
}

async function download(): Promise<void> {
  const manifest = new Manifest();
  const failed: ManifestEntry[] = [];
  for (const [i, entry] of manifest.entries.entries()) {
    if (i > 0) await delay(MIN_CALL_INTERVAL_MS);
    try {
      const { row_count } = manifest.store(entry, await fetchText(entry.source_url), istDate(Date.now()));
      console.log(`ok      ${entry.index}: ${row_count} stocks`);
    } catch (error) {
      failed.push(entry);
      console.log(`FAILED  ${entry.index}: ${reason(error)}`);
    }
  }
  if (failed.length > 0) {
    process.exitCode = 1;
    console.log(`
Open these ${failed.length} addresses in a browser and save the files, without renaming them, in data/constituents/raw/:
${failed.map((entry) => `  ${entry.source_url}`).join('\n')}`);
  }
  console.log('\nThen load them with: npm run constituents -- import');
}

async function add(index: string, url: string): Promise<void> {
  const { row_count } = new Manifest().store({ index, source_url: url }, await fetchText(url), istDate(Date.now()));
  console.log(`${index}: a real list of ${row_count} stocks, added to the manifest.`);
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

/** Node hides the useful part of a network failure in `cause`. */
function reason(error: unknown): string {
  const { message, cause } = error as Error;
  return cause instanceof Error ? `${message} (${cause.message})` : message;
}

async function importFiles(db: Db): Promise<void> {
  const today = istDate(Date.now());
  if (options.date !== undefined && !(z.iso.date().safeParse(options.date).success && options.date <= today)) {
    throw new UsageError(`--date takes the day the files were downloaded, such as ${today}`);
  }
  const { lists, missing } = new Manifest().readLists(options.date);
  if (lists.length === 0) throw new Error('There are no lists in data/constituents/raw/ yet. Run: npm run constituents -- download');
  for (const { index, members, joined, left } of await importLists(db, lists)) {
    const names = (symbols: string[]) => (symbols.length > 10 ? `${symbols.length} stocks` : symbols.join(', '));
    const changes = [joined.length > 0 && `joined: ${names(joined)}`, left.length > 0 && `left: ${names(left)}`].filter(Boolean).join('; ');
    console.log(`${index}: ${members} stocks${changes ? `, ${changes}` : ', no change'}`);
  }
  for (const { index } of missing) console.log(`${index}: BLOCKED, its file is not in data/constituents/raw/`);
}

async function printStatus(db: Db): Promise<void> {
  const loaded = await db.marketIndex.findMany({ where: { constituentsAsOf: { not: null } }, orderBy: { id: 'asc' } });
  const members = await db.constituentMembership.findMany({ select: { indexId: true, validTo: true, stock: { select: { industrySource: true } } } });
  console.log(
    table(
      [{ title: 'Index', align: 'left' }, { title: 'Stocks' }, { title: 'Not in Nifty 500' }, { title: 'Left since the first list' }, { title: 'List of' }],
      loaded.map(({ id, name, constituentsAsOf }) => {
        const own = members.filter((row) => row.indexId === id);
        const current = own.filter((row) => row.validTo === null);
        return [name, String(current.length), String(current.filter((row) => row.stock.industrySource !== 'Nifty 500').length), String(own.length - current.length), day(constituentsAsOf!)];
      }),
    ),
  );
  console.log(`\n${await db.stock.count()} different symbols in all.\n`);
  for (const { claim, holds, exceptions } of await checkOverlaps(db)) {
    console.log(`${holds === undefined ? 'BLOCKED' : holds ? 'yes    ' : 'NO     '} ${claim}${exceptions.length > 0 ? `, except ${exceptions.join(', ')}` : ''}`);
  }
}
