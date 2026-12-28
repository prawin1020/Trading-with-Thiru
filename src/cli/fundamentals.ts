/**
 * Company fundamentals from a Screener.in export. docs/FUNDAMENTALS.md describes how to make one.
 *
 *   npm run fundamentals -- import <file> --as-of <yyyy-mm-dd> [--scope nifty500] [--map <file>] [--dry-run] [--allow-synthetic]
 *   npm run fundamentals -- status            every import so far, and which one the screens use
 *   npm run fundamentals -- coverage          how many stocks have a value, for each field and each universe
 *   npm run fundamentals -- remove <number>   takes an import out again
 */
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import * as z from 'zod';
import { openDatabase, type Db } from '../db/client.ts';
import { headingOf } from '../fundamentals/columns.ts';
import { fieldCoverage, THIN, universeCoverage } from '../fundamentals/coverage.ts';
import { planImport, removeImport, saveImport, type ImportPlan } from '../fundamentals/import.ts';
import type { Line } from '../fundamentals/match.ts';
import { readSymbolMap, SYMBOL_MAP, writeUnmatched } from '../fundamentals/symbol-map.ts';
import { istDate } from '../market/dates.ts';
import { ScreenerCsv } from '../providers/screener-csv.ts';
import { newestImport, type Imported } from '../screen/fundamentals.ts';
import { fieldsWithoutData, listScreens } from '../screen/saved.ts';
import { findUniverse } from '../screen/universe.ts';
import { loadVocabulary } from '../screen/vocabulary.ts';
import { day, DISCLAIMER, moment, SYNTHETIC, table } from './format.ts';
import { run, UsageError } from './run.ts';

const USAGE = `Usage:
  npm run fundamentals -- import <file> --as-of <yyyy-mm-dd> [--scope nifty500] [--map <file>] [--dry-run] [--allow-synthetic]
  npm run fundamentals -- status
  npm run fundamentals -- coverage
  npm run fundamentals -- remove <number>`;

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { 'as-of': { type: 'string' }, scope: { type: 'string', default: 'nifty500' }, map: { type: 'string', default: SYMBOL_MAP }, 'dry-run': { type: 'boolean', default: false }, 'allow-synthetic': { type: 'boolean', default: false } },
});
const [command, argument, ...others] = positionals;

await run(async () => {
  const work = { import: importFile, status: printStatus, coverage: printCoverage, remove: remove }[command ?? ''];
  if (!work || others.length > 0 || (argument === undefined) !== (command === 'status' || command === 'coverage')) throw new UsageError(USAGE);
  const db = await openDatabase();
  try {
    await work(db);
  } finally {
    await db.$disconnect();
  }
  console.log(`\n${DISCLAIMER}`);
});

async function importFile(db: Db): Promise<void> {
  const today = istDate(Date.now());
  const asOf = options['as-of'];
  if (asOf === undefined || !z.iso.date().safeParse(asOf).success || asOf > today) throw new UsageError(`--as-of takes the day on which the file was exported, such as ${today}. The file itself does not say it`);
  const universe = findUniverse(options.scope);
  if (!universe) throw new UsageError(`Unknown universe "${options.scope}" for --scope. The usual ones are nifty500, and all for every stock in the database`);

  const provider = new ScreenerCsv(argument!);
  const read = await provider.read();
  if (read.synthetic && !options['allow-synthetic']) throw new Error(`${read.file} says that its figures are SYNTHETIC, so it is not imported. For a test, repeat the command with --allow-synthetic, on a copy of the database`);

  const plan = await planImport(db, provider.name, read, { asOf, scope: universe.index, map: readSymbolMap(options.map) });
  const before = await newestImport(db);
  printPlan(plan);
  const unmatched = join(dirname(options.map), 'unmatched.csv');
  const open = writeUnmatched(plan.lines, unmatched);
  if (open > 0) console.log(`\n${open} to look at are in ${unmatched}. Fill in the NSE symbol, or - to leave a company out, copy the lines to ${options.map}, and import the file again.`);

  if (options['dry-run']) {
    console.log('\nNothing was stored, because of --dry-run.');
    return;
  }
  const id = await saveImport(db, plan, Date.now());
  const now = (await newestImport(db))!;
  console.log(`\nStored as import ${id}.${now.id === id ? ' Screens use it from now on.' : ` Screens go on using import ${now.id}, because that one is from ${day(now.asOf)}.`}`);
  if (before && now.id === id && now.stocks < before.stocks) console.log(`It has figures for ${now.stocks} stocks, and the one before had them for ${before.stocks}. Screens do not mix the two.`);
  const vocabulary = await loadVocabulary(db);
  const prebuilt = (await listScreens(db)).filter(({ slug }) => slug !== null);
  const waiting = prebuilt.filter((screen) => screen.pending !== null || fieldsWithoutData(screen, vocabulary).length > 0);
  console.log(`Pre-built screens that can run in full: ${prebuilt.length - waiting.length} of ${prebuilt.length}${waiting.length > 0 ? `. Waiting for a field: ${waiting.map(({ name }) => name).join(', ')}` : ''}`);
}

function printPlan({ table: { file, synthetic, rows, skipped }, asOf, scope, columns, lines, flags, remarks, missing, expected }: ImportPlan): void {
  if (synthetic) console.log(`${SYNTHETIC}\n`);
  const [nse, isin, bse] = (['nse', 'isin', 'bse'] as const).map((role) => headingOf(columns, role));
  console.log(`${file}, exported on ${day(asOf)}: ${rows.length} companies, ${columns.length} columns`);
  console.log(`Companies are found by: ${[nse && `NSE code (column "${nse}")`, isin && `ISIN (column "${isin}")`].filter(Boolean).join(', then ') || 'name only, since the file has no NSE code and no ISIN'}`);
  if (bse) console.log(`BSE codes (column "${bse}") are kept, but NSE's index lists have none to compare them with.`);
  for (const { line, text, reason } of skipped) console.log(`Line ${line} skipped, ${reason}: ${text}`);

  console.log(`\nColumns\n${table([{ title: 'In the file', align: 'left' }, { title: 'Used as', align: 'left' }], columns.map(({ heading, role, field, ignored }) => [heading, field ?? { company: 'Name of the company', nse: 'NSE code', isin: 'ISIN', bse: 'BSE code', price: 'Check only. It is not the close', none: `Not used${ignored === 'not needed' ? '' : `: ${ignored}`}` }[role ?? 'none']]))}`);
  for (const remark of remarks) console.log(remark);

  const count = (status: Line['status']) => lines.filter((line) => line.status === status).length;
  console.log(`\nCompanies\n${table([{ title: 'Result', align: 'left' }, { title: 'Lines' }, { title: 'Meaning', align: 'left' }], [
    ['Matched', String(count('matched')), 'Their figures are used'],
    ['Needs review', String(count('review')), 'Something fits, but not surely enough to use it'],
    ['Unmatched', String(count('unmatched')), 'Nothing fits'],
    ['Outside', String(count('outside')), scope ? `Not in the ${scope}, so left out` : 'In none of the index lists, so left out'],
  ])}`);
  // A long list of what went well would only hide the rest.
  const shown = lines.length <= 40 ? lines : lines.filter(({ status, symbol }) => status === 'review' || status === 'unmatched' || (status === 'outside' && symbol !== null));
  if (shown.length > 0) {
    const could = ({ proposals }: Line) => (proposals.length > 0 ? `. Could be ${proposals.map(({ symbol, name, likeness }) => `${symbol} (${name}, ${likeness.toFixed(2)})`).join(', ')}` : '');
    console.log(`\n${table([{ title: 'Line' }, { title: 'In the file', align: 'left' }, { title: 'Result', align: 'left' }, { title: 'Stock', align: 'left' }, { title: 'Why', align: 'left' }], shown.map((line) => [String(line.line), line.company, line.status, line.symbol ?? '', line.reason + could(line)]))}`);
  }

  // Nobody has to look at companies that are left out anyway.
  const byLine = new Map(lines.map((line) => [line.line, line]));
  const relevant = flags.filter(({ line }) => byLine.get(line)!.status !== 'outside');
  console.log(`\nTo check: ${relevant.length === 0 ? 'nothing' : relevant.length}${flags.length > relevant.length ? `, and ${flags.length - relevant.length} more in lines that are left out` : ''}`);
  for (const { line, detail } of relevant) console.log(`  line ${line}, ${byLine.get(line)!.symbol ?? byLine.get(line)!.company}: ${detail}`);

  const all = scope ? `stocks of the ${scope}` : 'stocks in the database';
  console.log(`\nWithout a line in the file: ${missing.length} of ${expected} ${all}${missing.length === 0 ? '' : missing.length <= 100 ? `\n  ${missing.join(', ')}` : `, such as ${missing.slice(0, 10).join(', ')}`}`);
}

async function printStatus(db: Db): Promise<void> {
  const all = await db.fundamentalSnapshot.findMany({ orderBy: [{ asOf: 'desc' }, { id: 'desc' }] });
  const used = await newestImport(db);
  if (all.length === 0) {
    console.log('No fundamentals have been imported yet. docs/FUNDAMENTALS.md says how.');
    return;
  }
  console.log(table(
    [{ title: 'Import' }, { title: 'Exported on' }, { title: 'Stocks' }, { title: 'For', align: 'left' }, { title: 'File', align: 'left' }, { title: 'Imported', align: 'left' }, { title: '', align: 'left' }],
    all.map(({ id, asOf, stocks, scope, file, importedAt, synthetic }) => [String(id), day(asOf), String(stocks), scope ?? 'all stocks', file, moment(importedAt), [id === used?.id && 'used by the screens', synthetic && 'SYNTHETIC FIXTURE'].filter(Boolean).join(', ')]),
  ));
}

async function printCoverage(db: Db): Promise<void> {
  const imported = await newestImport(db);
  if (!imported) throw new Error('No fundamentals have been imported yet. docs/FUNDAMENTALS.md says how');
  if (imported.synthetic) console.log(`${SYNTHETIC}\nWhat follows shows how the report works. It is not the coverage of real fundamentals.\n`);
  console.log(`${imported.source} of ${day(imported.asOf)}, ${imported.stocks} stocks\n`);
  await printFields(db, imported);
  const universes = await universeCoverage(db, imported);
  console.log(`\n${table(
    [{ title: 'Universe', align: 'left' }, { title: 'Stocks' }, { title: 'With figures' }, { title: '%' }, { title: 'Without', align: 'left' }],
    universes.map(({ name, stocks, covered, without }) => [name, String(stocks), String(covered), ((100 * covered) / stocks).toFixed(1), without.length > 30 ? `${without.length} stocks, such as ${without.slice(0, 5).join(', ')}` : without.join(', ')]),
  )}`);
}

async function printFields(db: Db, imported: Imported): Promise<void> {
  const index = imported.scope ?? 'Nifty 500';
  const { stocks, fields } = await fieldCoverage(db, imported, index);
  console.log(table([{ title: 'Field', align: 'left' }, { title: `Stocks of the ${index}` }, { title: '%' }, { title: '', align: 'left' }], fields.map(({ field, known, percent }) => [field, `${known} of ${stocks}`, percent.toFixed(1), percent < THIN ? `below ${THIN}%, so screens on it leave out many stocks` : ''])));
}

async function remove(db: Db): Promise<void> {
  const id = Number(argument);
  if (!Number.isInteger(id) || !(await removeImport(db, id))) throw new Error(`There is no import ${argument}. See: npm run fundamentals -- status`);
  const next = await newestImport(db);
  console.log(`Import ${id} is gone. ${next ? `Screens use import ${next.id} of ${day(next.asOf)} now.` : 'There are no fundamentals left, so screens on them do not run.'}`);
}
