import { execFile } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { openDatabase } from '../src/db/client.ts';
import { addMonths } from '../src/market/dates.ts';
import { runBackfill } from '../src/sync/backfill.ts';
import { indicesWithHistory } from '../src/sync/config.ts';
import { planBackfill, type WorkItem } from '../src/sync/plan.ts';
import { extendCoverage, recordIssues, saveIndexBars } from '../src/sync/store.ts';
import { importLists } from '../src/universe/constituents.ts';
import { fakeProvider, indexBars, stockBars, weekdays } from './fake-provider.ts';
import { setMembers } from './test-database.ts';

/** Runs the commands as a user would, on a database filled by the real backfill. */
const TODAY = '2026-12-24';
const DAYS = weekdays(addMonths(TODAY, -14), TODAY);
const dir = mkdtempSync(join(tmpdir(), 'india-screener-cli-'));
const [filled, empty, forgotten, named] = [join(dir, 'filled.db'), join(dir, 'empty.db'), join(dir, 'forgotten.db'), join(dir, 'named.db')];
afterAll(() => rmSync(dir, { recursive: true }));

beforeAll(async () => {
  for (const file of [filled, empty, forgotten, named]) copyFileSync(inject('emptyDatabase'), file);
  const old = await openDatabase(`file:${forgotten}`);
  await saveIndexBars(old, indexBars('Nifty 50', ['2024-10-07'], () => 25_000), 'fake', { from: '2024-10-07', to: '2024-10-07' });
  await old.$disconnect();

  const withNames = await openDatabase(`file:${named}`);
  const members = Object.entries({ COALINDIA: 'Coal India Ltd.', CHAMBLFERT: 'Chambal Fertilizers & Chemicals Ltd.', SUNTV: 'Sun TV Network Ltd.', TCS: 'Tata Consultancy Services Ltd.', TECHM: 'Tech Mahindra Ltd.' }).map(([symbol, name]) => ({ symbol, name, industry: 'Testing', isin: `INE${symbol}` }));
  await importLists(withNames, [{ index: 'Nifty 500', asOf: TODAY, members }]);
  await saveIndexBars(withNames, indexBars('Nifty 50', [TODAY], () => 25_000), 'fake', { from: TODAY, to: TODAY });
  await withNames.$disconnect();

  const db = await openDatabase(`file:${filled}`);
  await setMembers(db, { 'Nifty Media': ['LEFT', 'TINY'] }, '2026-12-01');
  await setMembers(db, { 'Nifty 500': ['CIPLA', 'SBIN', 'VEDL'], 'Nifty 50': ['SBIN'], 'Nifty Healthcare Index': ['CIPLA', 'TINY'], 'Nifty Media': ['TINY'] });
  await extendCoverage(db, 'stock', 'LEFT', { from: '2026-12-23', to: '2026-12-23' }); // It was loaded before it left.
  // Up 1.10 and down 0.90 in turn: an uptrend with an RSI of 55.
  const rising = stockBars(DAYS, (_, i) => 100 + i * 0.1 + (i % 2));
  const withGaps = rising.filter(({ date }) => date !== DAYS[10] && date !== DAYS.at(-100)); // One of them is older than a year.
  const { provider } = fakeProvider({
    today: TODAY,
    stocks: { CIPLA: withGaps, LEFT: rising, SBIN: stockBars(DAYS, (_, i) => 500 - i), TINY: rising.slice(-30), VEDL: rising },
    // Healthcare closes at its high, the others below theirs.
    indices: Object.fromEntries(indicesWithHistory.map((index, n) => [index, indexBars(index, index === 'Nifty Media' ? DAYS.slice(0, -1) : DAYS, (day) => (index === 'Nifty Healthcare Index' || day < TODAY ? 1_000 : 900 - n))])),
    actions: { VEDL: [{ exDate: '2026-04-30', actionType: 'OTHER', purpose: 'Demerger', adjustmentFactor: 1 }] },
  });
  // The indices come in at 18:30, every stock an hour after the one before.
  const start = Date.parse('2026-12-24T18:30+05:30');
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  let stocks = 0;
  const onDone = ({ kind }: WorkItem) => {
    if (kind === 'stock') stocks++;
    vi.setSystemTime(start + (stocks + 1) * 3_600_000);
  };
  await runBackfill(db, provider, await planBackfill(db, provider.limits, TODAY, 13), { onDone, onFailed() {}, onWait() {}, sleep: async () => {} });
  vi.useRealTimers();
  const live = ['Nifty Healthcare Index', 'CIPLA'].map((subject) => ({ kind: 'live feed disagrees' as const, subject, date: TODAY, detail: '52-week high: 1.00 from daily bars, 2.00 live' }));
  await db.$transaction(recordIssues(db, live));
  await db.$disconnect();
}, 30_000);

/** The proxy leads nowhere, so that no mistake in here can ever reach NSE. */
function command(name: string, args: string[], file = filled): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const env = { ...process.env, DATABASE_URL: `file:${file}`, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1', HTTPS_PROXY: 'http://127.0.0.1:1', https_proxy: 'http://127.0.0.1:1' };
    execFile(process.execPath, ['--import', 'tsx', `src/cli/${name}.ts`, ...args], { env }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, output: stdout + stderr }));
  });
}

describe.concurrent('npm run screen', () => {
  it('leaders: the best sectors, then the stocks of the first', async ({ expect }) => {
    const { code, output } = await command('screen', ['leaders']);
    expect(output).toMatch(/Top 5 of 10 sectors.*\[EOD 24 Dec 2026\]/);
    expect(output).toContain('Not ranked (newest value is from 2026-12-23): Media');
    expect(output).toMatch(/1 {2}Healthcare +Nifty Healthcare Index +0\.00/);
    expect(output).toMatch(/Top 10 of 2 stocks in Nifty Healthcare Index/);
    for (const name of ['Nifty Healthcare Index', 'CIPLA']) expect(output).toContain(`${name}: NSE's live feed disagreed on 24 Dec 2026. 52-week high: 1.00 from daily bars, 2.00 live`);
    expect(output).toMatch(/1 {2}(CIPLA|TINY) /);
    expect(output).toContain('Source: fake, end-of-day prices of 24 Dec 2026, fetched 24 Dec 2026 18:30 IST to 24 Dec 2026 23:30 IST.');
    expect(output).toContain('with no call to NSE');
    expect(output).toContain('Not investment advice');
    expect(output).toContain('non-commercial use only');
    expect(code).toBe(0);
  });

  it('sector: every stock, found by the plain name', async ({ expect }) => {
    const { output } = await command('screen', ['sector', 'healthcare']);
    expect(output).toMatch(/CIPLA[^]*TINY|TINY[^]*CIPLA/);
    expect(output.match(/live feed disagreed/g)).toHaveLength(2); // the index and CIPLA
    expect(output).toContain('TINY: first price on 13 Nov 2026, so its 52-week range covers less than a year.');
    expect(output).not.toContain('CIPLA: first price');
    expect(output).toContain("Days of the past year missing from NSE's history: CIPLA 1. A high or low on them would be unknown.");
  });

  it('sector: says why an index has no rank', async ({ expect }) => {
    const { output } = await command('screen', ['sector', 'media']);
    expect(output).toContain('Not ranked (newest value is from 2026-12-23): Media');
    expect(output).toMatch(/Its 1 stocks[^]*TINY/);
  });

  it('breadth: says what it cannot show', async ({ expect }) => {
    const { output } = await command('screen', ['breadth']);
    expect(output).toMatch(/Nifty 500 +3 of 3 +0 +3 +67 +50/); // VEDL has no 200-day average since its demerger.
    expect(output).toMatch(/Realty +BLOCKED: no member list +n\/a +n\/a/);
    expect(output).toContain('Not ranked (newest value is from 2026-12-23): Media');
  });

  it('trend: shows the query it ran, and what it could not test', async ({ expect }) => {
    const { output } = await command('screen', ['trend']);
    expect(output).toContain('Query: Close > DMA 200 AND % from 52w High > -5 AND RSI 14 BETWEEN 50 AND 70\nUniverse: Nifty 500, 3 stocks   [EOD 24 Dec 2026]');
    expect(output).toContain('1 of 2 stocks tested match, by % from 52w High, highest first:');
    expect(output).toMatch(/1 {2}CIPLA +Testing/);
    expect(output).toContain("CIPLA: 1 day of the past year missing from NSE's history.");
    expect(output).toContain("CIPLA: NSE's live feed disagreed on 2026-12-24. 52-week high: 1.00 from daily bars, 2.00 live");
    expect(output).toContain('Not tested: 1 of 3 stocks\nUNADJUSTED: Demerger on 2026-04-30, so there is no DMA 200, % from 52w High: VEDL');
    expect(output).toContain('with no call to NSE');
  });

  it('query: runs any condition, with the columns and the order asked for', async ({ expect }) => {
    const { output, code } = await command('screen', ['query', 'close > 1', 'and', 'symbol != sbin', '--universe', 'all', '--columns', 'Index, Volume, RSI', '--sort', 'symbol', '--ascending', '--limit', '2']);
    expect(output).toContain('Query: Close > 1 AND Symbol != SBIN\n');
    expect(output).toContain('3 of 4 stocks tested match. The first 2 by Symbol, lowest first:');
    expect(output).toMatch(/# {2}Symbol +Sector +Index +Volume +RSI 14\n[- ]+\n1 {2}CIPLA +Testing +Nifty 500, Nifty Healthcare Index +[\d,]+ +\d\d\.\d\n2 {2}TINY .*\n[A-Z]/);
    expect(code).toBe(0);
  });

  it('query: points at the mistake', async ({ expect }) => {
    expect(await command('screen', ['query', 'Close > 5 AND ROCEE > 22'])).toEqual({ code: 1, output: 'Error: Unknown field "ROCEE".\n  Close > 5 AND ROCEE > 22\n                ^^^^^\n  Did you mean ROCE?\n' });
    expect(await command('screen', ['query', 'ROCE > 22'])).toEqual({ code: 1, output: expect.stringContaining('FIELD_NOT_AVAILABLE: ROCE (no fundamentals imported yet)') });
    expect(await command('screen', ['query', 'Close > 5', '--universe', 'nifty5', '--sort', 'Clse'])).toEqual({ code: 1, output: 'Error: Unknown universe "nifty5". Did you mean nifty50 or nifty500?\nUnknown field "Clse". Did you mean Close?\n' });
    expect(await command('screen', ['query', 'Close > 5', '--limit', '0'])).toEqual({ code: 2, output: expect.stringContaining('Usage:') });
  });

  it('stock: marks what a demerger spoils', async ({ expect }) => {
    const { output } = await command('screen', ['stock', 'vedl']);
    expect(output).toMatch(/^VEDL +VEDL Ltd\. +Testing +\[EOD 24 Dec 2026\]/);
    expect(output).toMatch(/From 52W high % +n\/a/);
    expect(output).toMatch(/RSI 14 +\d/);
    expect(output).toContain('30 Apr 2026  Demerger: UNADJUSTED, figures that span it are blank');
    expect(output).toContain('fetched 24 Dec 2026 18:30 IST to 24 Dec 2026 21:30 IST.'); // Its own price came in at 21:30.
  });

  it('stock: still shows one that has left its index', async ({ expect }) => {
    const { output } = await command('screen', ['stock', 'LEFT']);
    expect(output).toMatch(/^LEFT .*\[EOD 24 Dec 2026\]\nIn: none of the index lists any more\n/);
    expect(output).not.toContain("missing from NSE's history");
  });

  it('stock: says how many days it lacks', async ({ expect }) => {
    const { output } = await command('screen', ['stock', 'cipla']);
    expect(output).toContain("missing from NSE's history: CIPLA 1.");
  });

  it('refuses nonsense', async ({ expect }) => {
    expect(await command('screen', ['stock', 'GOLD'])).toEqual({ code: 1, output: expect.stringContaining('GOLD is in none of the index lists') });
    expect(await command('screen', ['sector', 'gold'])).toEqual({ code: 1, output: expect.stringContaining('Unknown sector "gold"') });
    expect(await command('screen', ['tomorrow'])).toEqual({ code: 2, output: expect.stringContaining('Usage:') });
    expect(await command('screen', ['leaders'], empty)).toEqual({ code: 1, output: expect.stringContaining('npm run sync -- backfill') });
  });
});

describe.concurrent('npm run sync', () => {
  it('backfill: shows calls and time first, and sends nothing without --start', async ({ expect }) => {
    const { output } = await command('sync', ['backfill', '--years', '5']);
    expect(output).toMatch(/Nifty 50, back to 2021-12-24 +1 +15 +1 min/);
    expect(output).toMatch(/Total +\d+ +\d+ min/);
    expect(output).toContain('Nothing has been sent to NSE. To begin, add --start');
  });

  it('backfill: does not ask again for what is loaded, only for newer days', async ({ expect }) => {
    const { output } = await command('sync', ['backfill']);
    expect(output).toMatch(/\nDays after 24 Dec 2026, if there was trading +5 +\d+ +\d+ min\nTotal /);
  });

  it('status and budget', async ({ expect }) => {
    const [status, budget] = await Promise.all([command('sync', ['status']), command('sync', ['budget'])]);
    expect(status.output).toMatch(/Nifty 50 +1 +1 +0 +0/);
    expect(status.output).toMatch(/daily bars of stocks and/);
    expect(budget.output).toMatch(/Nifty 500 +3 /);
    expect(budget.output).toContain('The daily budget is 300 calls, and 600 for a run after a missed day.');
  });

  it('daily: wants a backfill first', async ({ expect }) => {
    expect(await command('sync', ['daily'], empty)).toEqual({ code: 1, output: expect.stringContaining('Load it first: npm run sync -- backfill') });
  });

  it('daily: does not start what the budget never lets it finish', async ({ expect }) => {
    expect(await command('sync', ['daily'], forgotten)).toEqual({ code: 1, output: expect.stringMatching(/from 07 Oct 2024.*npm run sync -- backfill --start/) });
  });

  it('backfill: wants index lists first', async ({ expect }) => {
    expect(await command('sync', ['backfill'], empty)).toEqual({ code: 1, output: expect.stringContaining('npm run constituents -- import') });
  });
});

describe('npm run fundamentals', () => {
  const fixture = (name: string) => `data/fundamentals/fixtures/${name}`;
  const map = join(dir, 'symbol_map.csv'); // unmatched.csv is written beside it, and not into the real folder.
  const importing = (file: string, ...more: string[]) => command('fundamentals', ['import', fixture(file), '--map', map, ...more], named);

  it('import: wants to be told the day, and refuses made-up figures', async () => {
    const [noDay, wrongDay, madeUp, noFile, noUniverse] = await Promise.all([
      importing('screener_sample_10.csv'), importing('screener_sample_10.csv', '--as-of', '2999-01-01'), importing('synthetic_30.csv', '--as-of', TODAY), command('fundamentals', ['import', 'nothing.csv', '--as-of', TODAY], named), importing('screener_sample_10.csv', '--as-of', TODAY, '--scope', 'nifty5'),
    ]);
    for (const answer of [noDay, wrongDay]) expect(answer).toEqual({ code: 2, output: expect.stringContaining('--as-of takes the day on which the file was exported') });
    expect(madeUp).toEqual({ code: 1, output: 'Error: synthetic_30.csv says that its figures are SYNTHETIC, so it is not imported. For a test, repeat the command with --allow-synthetic, on a copy of the database\n' });
    expect(noFile).toEqual({ code: 1, output: expect.stringContaining('nothing.csv cannot be used: ENOENT') });
    expect(noUniverse).toEqual({ code: 2, output: expect.stringContaining('Unknown universe "nifty5" for --scope') });
    expect(await command('fundamentals', ['status'], named)).toEqual({ code: 0, output: expect.stringMatching(/^No fundamentals have been imported yet/) });
  });

  it('import: reports each of the ten real rows, and stores nothing in a dry run', async () => {
    const { code, output } = await importing('screener_sample_10.csv', '--as-of', TODAY, '--dry-run');
    expect(code).toBe(0);
    expect(output).toContain('screener_sample_10.csv, exported on 24 Dec 2026: 10 companies, 12 columns\nCompanies are found by: name only, since the file has no NSE code and no ISIN');
    expect(output).toMatch(/\nQtr Profit Var +YOY Quarterly profit growth\n/);
    expect(output).toMatch(/\nMatched +3 +Their figures are used\nNeeds review +0 .*\nUnmatched +7 +Nothing fits\nOutside +0 /);
    for (const [name, result] of [['Coal India', 'matched +COALINDIA +same name'], ['Chambal Fert\\.', 'matched +CHAMBLFERT +shortened name'], ['Sun TV Network', 'matched +SUNTV +same name'], ['Taparia Tools', "unmatched +no company of NSE's index lists"]]) expect(output).toMatch(new RegExp(`\\n +\\d+ +${name} +${result}`));
    expect(output).toContain('Taparia Tools: Price to Earning is 0.1, and below 1 is hardly possible');
    expect(output).toContain('Taparia Tools: Dividend yield is 415.9, and above 20 is hardly possible');
    expect(output).toContain('Without a line in the file: 2 of 5 stocks of the Nifty 500\n  TCS, TECHM');
    expect(output).toContain('7 to look at are in ');
    expect(readFileSync(join(dir, 'unmatched.csv'), 'utf8').split('\n')).toContain("Taparia Tools,,unmatched,11,,no company of NSE's index lists has a name like this");
    expect(output).toContain('Nothing was stored, because of --dry-run.');
    expect((await command('fundamentals', ['status'], named)).output).toContain('No fundamentals have been imported yet');
  });

  it('import, coverage, a query, status and remove: every one says that the figures are made up', async () => {
    const imported = await importing('synthetic_30.csv', '--as-of', TODAY, '--allow-synthetic');
    expect(imported.code).toBe(0);
    expect(imported.output).toMatch(/^SYNTHETIC FIXTURE: these figures are made up/);
    expect(imported.output).toContain('Companies are found by: NSE code (column "NSE Code"), then ISIN (column "ISIN Code")');
    expect(imported.output).toContain('TECHM: The export calls it "Wipro", but TECHM is Tech Mahindra Ltd.');
    expect(imported.output).toContain('Stored as import 1. Screens use it from now on.\nPre-built screens that can run in full: 11 of 11');

    const [coverage, status, query] = await Promise.all([command('fundamentals', ['coverage'], named), command('fundamentals', ['status'], named), command('screen', ['query', 'Price to Earning < 1 AND ROCE > 5', '--columns', 'PE, ROCE'], named)]);
    expect(coverage.output).toMatch(/^SYNTHETIC FIXTURE.*\nWhat follows shows how the report works\. It is not the coverage of real fundamentals\./);
    expect(coverage.output).toMatch(/\nROCE +3 of 5 +60\.0 +below 80%, so screens on it leave out many stocks\n/);
    expect(coverage.output).toMatch(/\nNifty 500 +5 +3 +60\.0 +CHAMBLFERT, SUNTV\n/);
    expect(status.output).toMatch(/\n +1 +24 Dec 2026 +3 +Nifty 500 +synthetic_30\.csv .* used by the screens, SYNTHETIC FIXTURE\n/);
    expect(query.output).toContain('Fundamentals: Screener.in CSV export of 24 Dec 2026, 3 stocks\nSYNTHETIC FIXTURE: these figures are made up.');

    expect(await command('fundamentals', ['remove', '1'], named)).toEqual({ code: 0, output: expect.stringContaining('Import 1 is gone. There are no fundamentals left') });
    expect(await command('fundamentals', ['remove', '1'], named)).toEqual({ code: 1, output: expect.stringContaining('There is no import 1.') });
    expect(await command('fundamentals', ['coverage'], named)).toEqual({ code: 1, output: expect.stringContaining('No fundamentals have been imported yet') });
  });

  it('shows how to use it', async () => {
    const answers = await Promise.all([[], ['import'], ['status', 'x'], ['delete', '1']].map((args) => command('fundamentals', args, named)));
    for (const answer of answers) expect(answer).toEqual({ code: 2, output: expect.stringMatching(/^Usage:\n {2}npm run fundamentals -- import <file> --as-of/) });
  });
});

it.each(['27-12-2026', '2026-02-30', '2999-01-01'])('npm run constituents -- import: refuses the date %s', async (date) => {
  expect(await command('constituents', ['import', '--date', date])).toEqual({ code: 2, output: expect.stringContaining('--date takes the day the files were downloaded') });
});

it('npm run constituents -- status: counts and overlaps', async () => {
  const { output } = await command('constituents', ['status']);
  expect(output).toMatch(/Nifty Healthcare Index +2 +1 +0 +24 Dec 2026/);
  expect(output).toContain('BLOCKED Nifty 50 is part of Nifty 100');
});
