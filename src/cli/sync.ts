/**
 * Loads end-of-day prices into the local database. Screens read only from there.
 *
 *   npm run sync -- daily                         add the newest day (run this every evening)
 *   npm run sync -- backfill [--years 5]          show what is missing, how many calls that takes and how long
 *   npm run sync -- backfill [--years 5] --start  fetch it; can be stopped and started again at any time
 *   npm run sync -- crosscheck                    compare 52-week ranges with NSE's live feed
 *   npm run sync -- status                        how complete the database is
 *   npm run sync -- budget                        calls needed for each universe
 */
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { expectedDay, expectedDaysAfter, latestDay } from '../db/calendar.ts';
import { BACKFILL_JOB } from '../db/call-log.ts';
import { openDatabase, type Db } from '../db/client.ts';
import { databaseUrl } from '../db/url.ts';
import { NseApi } from '../market/nse-api.ts';
import { noCache } from '../mcp/cache.ts';
import { NseClient } from '../mcp/nse.ts';
import { inProject } from '../paths.ts';
import { NSE_LIMITS, NseMcpProvider } from '../providers/nse-mcp-provider.ts';
import { runBackfill } from '../sync/backfill.ts';
import { budgetTable, FIRST_CALLS, gapChecks, updateCalls } from '../sync/budget.ts';
import { syncConfig } from '../sync/config.ts';
import { crosscheck } from '../sync/crosscheck.ts';
import { runDaily } from '../sync/daily.ts';
import { findIssues, renderIssues } from '../sync/issues.ts';
import { newestCompleteDay } from '../sync/load.ts';
import { acquireLock } from '../sync/lock.ts';
import { planBackfill, stockGroups, type WorkItem } from '../sync/plan.ts';
import { openNse } from './connect.ts';
import { clock, day, DISCLAIMER, table } from './format.ts';
import { run, UsageError } from './run.ts';

const ISSUES_FILE = inProject('docs', 'DATA_ISSUES.md');

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { years: { type: 'string' }, start: { type: 'boolean', default: false } },
});

await run(async () => {
  switch (positionals.join(' ')) {
    case 'daily': await withNse('daily', daily); break;
    case 'backfill': await backfill(); break;
    case 'crosscheck': await withNse('crosscheck', compareWithLive); break;
    case 'status': await withDatabase(printStatus); break;
    case 'budget': await withDatabase(printBudget); break;
    default: throw new UsageError('Usage: npm run sync -- daily | backfill [--years 5] [--start] | crosscheck | status | budget');
  }
  console.log(`\n${DISCLAIMER}`);
});

type Nse = Awaited<ReturnType<typeof openNse>> & { api: NseApi; provider: NseMcpProvider };

/** For jobs that talk to NSE. Only one runs at a time, and each ends by writing down what is wrong with the data. */
async function withNse(job: string, work: (nse: Nse) => Promise<void>): Promise<void> {
  const release = acquireLock(`${databaseUrl().replace(/^file:/, '')}.lock`);
  try {
    const nse = await openNse(job);
    const api = new NseApi(new NseClient(nse.connections, noCache));
    try {
      await work({ ...nse, api, provider: new NseMcpProvider(api) });
      await findIssues(nse.db);
      await writeFile(ISSUES_FILE, await renderIssues(nse.db));
    } finally {
      await nse.close();
    }
  } finally {
    release();
  }
}

async function withDatabase(work: (db: Db) => Promise<void>): Promise<void> {
  const db = await openDatabase();
  try {
    await work(db);
  } finally {
    await db.$disconnect();
  }
}

async function daily({ db, log, provider }: Nse): Promise<void> {
  const newest = await latestDay(db);
  if (newest && updateCalls(1, expectedDaysAfter(newest, Date.now()), NSE_LIMITS) > syncConfig.dailyCallBudget) {
    throw new Error(`The newest prices are from ${day(newest)}. So many days do not fit into the daily budget. Add them with: npm run sync -- backfill --start`);
  }
  const result = await runDaily(db, provider, Date.now(), ({ missed, stocks, budget, pushedBackOn }) => {
    log.budget = budget;
    console.log(`Missed: ${missed.map(day).join(', ')}. ${stocks} stocks need a call of their own, which takes about ${duration(stocks)}.`);
    if (pushedBackOn) console.log(`NSE refused calls on ${day(pushedBackOn)}, so this goes on within the usual ${budget} calls a day.`);
    else console.log(`For this run the budget is ${budget} calls instead of ${syncConfig.dailyCallBudget}.`);
  });
  console.log(result.newDays.length > 0 ? `Added ${result.newDays.map(day).join(', ')}.` : `Nothing newer than ${day(result.day)} is out yet.`);
  if (result.actionsChecked > 0) console.log(`Checked the corporate actions of ${result.actionsChecked} stocks.`);
  if (result.stopped) {
    console.log(`Stopped early: ${result.stopped}`);
    process.exitCode = 1;
  }
  if (result.incomplete.length > 0) console.log(`${result.incomplete.length} stocks still lack days. They are STALE, so screens leave them out. The next run carries on with them.`);
  if (result.neverLoaded.length > 0) console.log(`${result.neverLoaded.length} stocks have no history yet. Load it with: npm run sync -- backfill`);
  console.log(`Calls to NSE today: ${await log.usedToday()} of ${log.budget}.`);
}

async function backfill(): Promise<void> {
  const years = options.years === undefined ? undefined : Number(options.years);
  if (years !== undefined && !(Number.isInteger(years) && years >= 2 && years <= 5)) throw new UsageError('--years takes a whole number from 2 to 5. NSE has no more than five years.');
  const months = years ? years * 12 : syncConfig.backfillMonths;
  const reach = years ? `${years} years` : `${months} months`;

  // The estimate needs no calls.
  let missing = false;
  await withDatabase(async (db) => {
    const symbols = (await stockGroups(db)).flatMap((group) => group.symbols);
    if (symbols.length === 0) throw new Error('No index lists are loaded yet. Run: npm run constituents -- import');
    const newest = await latestDay(db);
    const newDays = newest ? expectedDaysAfter(newest, Date.now()) : 0;
    const plan = await planBackfill(db, NSE_LIMITS, newest ?? expectedDay(Date.now()), months);
    missing = plan.length > 0 || newDays > 0;
    if (!missing) return;

    const loaded = await db.syncState.count({ where: { kind: 'stock', name: { in: symbols }, coveredTo: { not: null } } });
    const first = !newest
      ? { group: 'Connection and newest day', calls: FIRST_CALLS }
      : newDays === 0
        ? { group: 'Connection', calls: updateCalls(loaded, 0, NSE_LIMITS) }
        : { group: `Days after ${day(newest)}, if there was trading`, items: loaded, calls: updateCalls(loaded, newDays, NSE_LIMITS) + 1 };
    console.log(`Backfill of ${reach}\n\n${planTable(first, plan)}`);
  });
  if (!missing) return console.log('Nothing is missing.');
  console.log(`\nAt one call every ${syncConfig.secondsBetweenCalls} seconds. This comes on top of the daily budget of ${syncConfig.dailyCallBudget} calls, which is for the nightly update.`);
  if (!options.start) return console.log('Nothing has been sent to NSE. To begin, add --start');

  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort());
  console.log('Stop it with Ctrl+C whenever you like. The same command carries on where it stopped.\n');
  await withNse(BACKFILL_JOB, async ({ db, provider }) => {
    // What is loaded already is brought up to date first, because that takes one call for 50 stocks.
    const to = (await latestDay(db)) ? (await runDaily(db, provider, Date.now())).day : await newestCompleteDay(provider);
    const plan = await planBackfill(db, provider.limits, to, months);
    let position = 0;
    try {
      const { failed } = await runBackfill(db, provider, plan, {
        signal: stop.signal,
        sleep: (ms) => delay(ms, undefined, { signal: stop.signal }),
        onDone: ({ group, name }, callsLeft) => console.log(`${clock()}  ${++position}/${plan.length}  ${group}: ${name}  (about ${duration(callsLeft)} left)`),
        onFailed: ({ group, name }, reason) => console.log(`${clock()}  ${++position}/${plan.length}  ${group}: ${name}  FAILED: ${reason}`),
        onWait: (reason, until) => console.log(`${clock()}  Waiting until ${clock(until)}: ${reason}`),
      });
      console.log(`\nDone, up to ${day(to)}. ${failed > 0 ? `${failed} could not be loaded. See npm run sync -- status` : 'Nothing failed.'}`);
    } catch (error) {
      if (!stop.signal.aborted) throw error;
      console.log('\nStopped. Everything fetched so far is saved.');
      process.exitCode = 130;
    }
  });
}

interface PlanRow {
  group: string;
  items?: number;
  calls: number;
}

function planTable(first: PlanRow, plan: WorkItem[]): string {
  const groups: PlanRow[] = [first, ...[...Map.groupBy(plan, (item) => item.group)].map(([group, items]) => ({ group, items: items.length, calls: items.reduce((sum, item) => sum + item.calls, 0) }))];
  const total: PlanRow = { group: 'Total', calls: groups.reduce((sum, group) => sum + group.calls, 0) };
  return table(
    [{ title: 'In this order', align: 'left' }, { title: 'Stocks or indices' }, { title: 'Calls at most' }, { title: 'Time' }],
    [...groups, total].map(({ group, items, calls }) => [group, items === undefined ? '' : count(items), count(calls), duration(calls)]),
  );
}

function count(n: number): string {
  return n.toLocaleString('en-IN');
}

function duration(calls: number): string {
  const minutes = Math.ceil((calls * syncConfig.secondsBetweenCalls) / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

async function compareWithLive({ db, api }: Nse): Promise<void> {
  const newest = await latestDay(db);
  if (!newest) throw new Error('There is no history to compare yet.');
  const { indices, stocks, disagreements, failures } = await crosscheck(db, api, newest);
  console.log(`Compared the 52-week ranges of ${indices.length} indices and ${stocks.length} stocks with NSE's live feed   [EOD ${day(newest)}]`);
  for (const { what, reason } of failures) console.log(`  Not compared: ${what}: ${reason}`);
  if (indices.length + stocks.length === 0) return console.log('Nothing could be compared. If the market has opened since, try again after the evening update.');
  for (const { subject, detail } of disagreements) console.log(`  ${subject}: ${detail}`);
  console.log(disagreements.length === 0 ? 'They all agree.' : `${disagreements.length} disagree. The end-of-day figure stays in use, and docs/DATA_ISSUES.md lists them.`);
}

async function printStatus(db: Db): Promise<void> {
  const newest = await latestDay(db);
  if (!newest) return console.log('The database holds no prices yet. Load them with: npm run sync -- backfill');
  const states = new Map((await db.syncState.findMany({ where: { kind: 'stock' } })).map((state) => [state.name, state]));
  const groups = await stockGroups(db);

  console.log(`Newest day: ${day(newest)}\n`);
  console.log(
    table(
      [{ title: 'Stocks', align: 'left' }, { title: 'All' }, { title: 'Up to date' }, { title: 'STALE' }, { title: 'Not loaded' }, { title: 'History back to at least' }],
      groups.map(({ name, symbols }) => {
        const loaded = symbols.flatMap((symbol) => states.get(symbol) ?? []).filter((state) => state.coveredTo);
        const current = loaded.filter((state) => state.coveredTo! >= newest);
        const reach = loaded.filter((state) => !state.atStart).map((state) => state.coveredFrom!).sort().at(-1);
        return [name, symbols.length, current.length, loaded.length - current.length, symbols.length - loaded.length, reach ? day(reach) : ''].map(String);
      }),
    ),
  );
  const failed = [...states.values()].filter((state) => state.error);
  for (const { name, error } of failed) console.log(`${name}: ${error}`);

  const [bars, indexBars] = [await db.dailyBar.count(), await db.indexBar.count()];
  console.log(`\n${count(bars)} daily bars of stocks and ${count(indexBars)} of indices are stored.`);
  const jobs = await db.mcpCall.groupBy({ by: ['day', 'job'], _count: true, orderBy: [{ day: 'desc' }, { job: 'asc' }], take: 6 });
  console.log(`\nLatest calls to NSE:\n${jobs.map((row) => `  ${day(row.day)}  ${row.job}: ${count(row._count)}`).join('\n')}`);
}

async function printBudget(db: Db): Promise<void> {
  const rows = await budgetTable(db, NSE_LIMITS);
  if (rows.length === 0) throw new Error('No index lists are loaded yet. Run: npm run constituents -- import');
  const { dailyCallBudget, catchUpCallBudget, tiers } = syncConfig;
  const cell = (calls: number, budget: number) => `${count(calls)}${calls > budget ? ' *' : '  '}`;
  const load = (calls: number) => `${count(calls)} (${duration(calls)})`;
  console.log(
    table(
      [{ title: 'Universe', align: 'left' }, { title: 'Stocks' }, { title: 'Normal day' }, { title: 'After one missed day' }, { title: `First ${syncConfig.backfillMonths} months` }, { title: 'All 5 years' }],
      rows.map((row) => [
        row.adds ? `+ ${tiers.includes(row.universe) ? row.universe : row.universe.toLowerCase()}` : row.universe,
        count(row.stocks),
        cell(row.normalDay, dailyCallBudget),
        cell(row.afterMissedDay, catchUpCallBudget),
        load(row.firstLoad),
        load(row.fiveYears),
      ]),
    ),
  );
  console.log(`\nCalls to NSE, at one every ${syncConfig.secondsBetweenCalls} seconds. The daily budget is ${dailyCallBudget} calls, and ${catchUpCallBudget} for a run after a missed day. * is more than that.`);
  const gaps = await gapChecks(db);
  if (gaps) {
    console.log(`Each stock that opens ${syncConfig.suspiciousGapPct}% or more away from its last close, beyond the market's own move, costs one more: ${gaps.average.toFixed(1)} on an average day so far, ${gaps.most} on the worst (${day(gaps.mostOn)}).`);
  }
  const over = rows.find((row) => row.normalDay > dailyCallBudget);
  if (over) console.log(`The nightly update does not fit the budget from ${over.universe} on. Take that list out of "tiers" in config/sync.json, or raise the budget.`);
}
