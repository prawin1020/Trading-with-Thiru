/**
 * Screens. They read only the local database and never call NSE.
 *
 *   npm run screen -- leaders [--research]  the 5 sectors nearest their 52-week high, and the 10 nearest stocks in the first
 *   npm run screen -- sector <name>         every stock of a sector, nearest to its 52-week high first
 *   npm run screen -- breadth [--research]  how many stocks take part in each sector's move
 *   npm run screen -- query "<text>"        the stocks that meet a condition. docs/FIELDS.md lists what it can be about
 *     [--universe <id>] [--columns "<field>, <field>"] [--sort "<field>"] [--ascending] [--limit <n>] [--include-stale]
 *   npm run screen -- trend                 one such query: an uptrend, near the high and not overbought
 *   npm run screen -- stock <symbol>        everything computed for one stock
 */
import { parseArgs } from 'node:util';
import { latestDay } from '../db/calendar.ts';
import { openDatabase, type Db } from '../db/client.ts';
import { addMonths, type IsoDate } from '../market/dates.ts';
import { findSector, LEADER_SECTORS } from '../market/sectors.ts';
import { FIELDS, type Field } from '../query/fields.ts';
import { DEFAULT_SORT, runScreen, type FieldValue } from '../screen/engine.ts';
import { daysWithoutPrice, membersByDistanceFromHigh, whyNoFigures, type LeftOut, type Members } from '../screen/members.ts';
import { readScreen, type Problem, type ScreenTexts } from '../screen/request.ts';
import { breadth, rankSectors, sectorLeaders, type IndexStanding, type SectorView } from '../screen/sectors.ts';
import { loadVocabulary } from '../screen/vocabulary.ts';
import { day, DISCLAIMER, moment, pct, price, table } from './format.ts';
import { run, UsageError } from './run.ts';

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    research: { type: 'boolean', default: false },
    universe: { type: 'string' },
    columns: { type: 'string' },
    sort: { type: 'string' },
    ascending: { type: 'boolean', default: false },
    limit: { type: 'string', default: '20' },
    'include-stale': { type: 'boolean', default: false },
  },
});
const [command, ...rest] = positionals;
const argument = rest.join(' ').trim();
const view: SectorView = options.research ? 'research' : 'leaders';

const TREND: ScreenTexts = {
  query: 'Price > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70',
  columns: ['Close', 'DMA 200', '% from 52w High', 'RSI', 'RS vs Nifty 6M', 'Volume vs 20D Avg'],
};

await run(async () => {
  let print: ((db: Db, today: IsoDate) => Promise<OneStock | void>) | undefined;
  if (command === 'leaders') print = printLeaders;
  else if (command === 'sector' && argument) print = printSector;
  else if (command === 'breadth') print = printBreadth;
  else if (command === 'trend') print = (db, today) => printQuery(db, today, TREND, 20);
  else if (command === 'query' && argument && /^[1-9]\d*$/.test(options.limit)) {
    const { universe, columns, sort } = options;
    const texts: ScreenTexts = { query: argument, universe, columns: columns?.split(',').map((name) => name.trim()), sort: sort === undefined && !options.ascending ? undefined : { field: sort ?? DEFAULT_SORT.field, direction: options.ascending ? 'asc' : 'desc' } };
    print = (db, today) => printQuery(db, today, texts, Number(options.limit), options['include-stale']);
  }
  else if (command === 'stock' && argument) print = printStock;
  if (!print) throw new UsageError('Usage: npm run screen -- leaders [--research] | sector <name> | breadth [--research] | trend | stock <symbol>\n       npm run screen -- query "<text>" [--universe <id>] [--columns "<field>, <field>"] [--sort "<field>"] [--ascending] [--limit <n>] [--include-stale]');

  const db = await openDatabase();
  try {
    const today = await latestDay(db);
    if (!today) throw new Error('The database holds no prices yet. Load them with: npm run sync -- backfill');
    const { date, symbol } = (await print(db, today)) ?? { date: today };
    console.log(`\n${await sources(db, date, symbol)}\nRead from the local database, with no call to NSE.\n\n${DISCLAIMER}`);
  } finally {
    await db.$disconnect();
  }
});

/** What the source line is about, when it is not the whole market. */
interface OneStock {
  date: IsoDate;
  symbol: string;
}

/** Where the day's prices came from, and when the first and the last of them were fetched. */
async function sources(db: Db, date: IsoDate, symbol: string | null = null): Promise<string> {
  const rows = await db.$queryRaw<{ source: string; first: string; last: string }[]>`
    SELECT source, min(fetched_at) AS first, max(fetched_at) AS last FROM (
      SELECT source, fetched_at FROM daily_bars WHERE date = ${date} AND (${symbol} IS NULL OR symbol = ${symbol})
      UNION ALL SELECT source, fetched_at FROM index_bars WHERE date = ${date}
    ) GROUP BY source`;
  return rows.map(({ source, first, last }) => `Source: ${source}, end-of-day prices of ${day(date)}, fetched ${[...new Set([moment(first), moment(last)])].join(' to ')}.`).join('\n');
}

async function printLeaders(db: Db, today: IsoDate): Promise<void> {
  const { ranked, unranked, top } = await sectorLeaders(db, today, view);
  const [first] = ranked;
  if (!first || !top) throw new Error(`No sector can be ranked: ${unranked.map(({ name, reason }) => `${name}: ${reason}`).join('; ')}`);
  console.log(`Top 5 of ${ranked.length} sectors, nearest to the 52-week high first   [EOD ${day(today)}]\n`);
  console.log(sectorTable(ranked.slice(0, 5)));
  await noteLiveFeed(db, ranked.slice(0, 5).flatMap(({ index, subSectors }) => [index, ...subSectors.map((sub) => sub.index)]));
  noteLeftOut('Not ranked', unranked);
  console.log(`\nTop 10 of ${top.ranked.length + top.unranked.length} stocks in ${first.index}, by the same measure   [EOD ${day(today)}]\n`);
  await printMembers(db, top, 10, today);
}

async function printSector(db: Db, today: IsoDate): Promise<void> {
  const index = findSector(argument);
  if (!index) throw new Error(`Unknown sector "${argument}". Known sectors: ${LEADER_SECTORS.map(({ sector }) => sector).join(', ')}`);
  const members = await membersByDistanceFromHigh(db, index, today);
  const total = members.ranked.length + members.unranked.length;
  if (total === 0) throw new Error(`The member list of ${index} is not loaded. See: npm run constituents -- status`);
  const own = LEADER_SECTORS.find((leader) => leader.index === index);
  const { ranked, unranked } = await rankSectors(db, today, own ? 'leaders' : 'research');
  const position = ranked.findIndex((row) => row.index === index);
  console.log(`${index}   [EOD ${day(today)}]\n`);
  if (position >= 0) console.log(sectorTable([ranked[position]!], position + 1));
  else noteLeftOut('Not ranked', unranked.filter(({ name }) => name === (own?.sector ?? index)));
  await noteLiveFeed(db, [index]);
  console.log(`\nIts ${total} stocks, nearest to the 52-week high first\n`);
  await printMembers(db, members, total, today);
}

async function printBreadth(db: Db, today: IsoDate): Promise<void> {
  const { ranked, unranked } = await rankSectors(db, today, view);
  console.log(`Breadth: how many stocks take part   [EOD ${day(today)}]\n`);
  const rows = [];
  for (const { name, index } of [{ name: 'Nifty 500', index: 'Nifty 500' }, ...ranked.map(({ sector, index }) => ({ name: sector, index }))]) {
    const b = await breadth(db, index, today);
    rows.push(
      b.members === 0
        ? [name, 'BLOCKED: no member list', 'n/a', 'n/a', 'n/a', 'n/a']
        : [name, `${b.counted} of ${b.members}`, String(b.advances), String(b.declines), whole(b.pctAboveDma50), whole(b.pctAboveDma200)],
    );
  }
  console.log(table([{ title: 'Universe', align: 'left' }, { title: 'Stocks counted' }, { title: 'Up' }, { title: 'Down' }, { title: 'Above DMA 50 %' }, { title: 'Above DMA 200 %' }], rows));
  noteLeftOut('Not ranked', unranked);
}

async function printQuery(db: Db, today: IsoDate, texts: ScreenTexts, limit: number, includeStale = false): Promise<void> {
  const read = readScreen(texts, await loadVocabulary(db));
  const problems = read.ok ? read.screen.unavailable : read.problems;
  if (!read.ok || problems.length > 0) throw new Error(problems.map((problem) => explain(problem, texts.query)).join('\n'));
  const { query, universe, columns, sort } = read.screen;
  const { rows, matched, tested, stocks, excluded, warnings } = await runScreen(db, { query, universe, columns, sort, limit, offset: 0, includeStale }, Date.now());

  console.log(`Query: ${query.canonical}\nUniverse: ${universe.name}, ${stocks} stocks   [EOD ${day(today)}]\n`);
  const order = `by ${sort.field}, ${sort.direction === 'desc' ? 'highest' : 'lowest'} first`;
  console.log(`${matched} of ${tested} stocks tested match${matched > rows.length ? `. The first ${rows.length} ${order}` : matched > 0 ? `, ${order}` : ''}${matched > 0 ? ':\n' : '.'}`);
  if (rows.length > 0) {
    const fields = columns.map((name) => FIELDS.find((field) => field.name === name)!);
    const titles = fields.map(({ name, unit }): { title: string; align?: 'left' } => (unit === 'text' ? { title: name, align: 'left' } : { title: unit === '%' && !name.startsWith('%') ? `${name} %` : name }));
    console.log(table(
      [{ title: '#' }, { title: 'Symbol', align: 'left' }, { title: 'Sector', align: 'left' }, ...(includeStale ? [{ title: 'As of' }] : []), ...titles],
      rows.map((row, i) => [
        String(i + 1), row.symbol, row.sector ?? '',
        ...(includeStale ? [`${row.asOf ? day(row.asOf) : 'n/a'}${row.stale ? ' STALE' : ''}`] : []),
        ...fields.map((field) => show(row.values[field.name]!, field.unit)),
      ]),
    ));
  }
  for (const { symbol, notes } of rows) for (const note of notes) console.log(`${symbol}: ${note}`);
  if (stocks > tested) console.log(`\nNot tested: ${stocks - tested} of ${stocks} stocks`);
  noteLeftOut('', excluded.details.flatMap(({ reason, symbols }) => symbols.map((name) => ({ name, reason }))));
  for (const warning of warnings) console.log(`Note: ${warning}`);
}

/** Shows the place in the query that a problem is about. */
function explain({ in: part, message, position, length, suggestion }: Problem, query: string): string {
  if (part !== 'query') return `${message} ${suggestion}`;
  return `${message}\n  ${query.replace(/\s/g, ' ')}\n  ${' '.repeat(position)}${'^'.repeat(Math.max(length, 1))}\n  ${suggestion}`;
}

function show(value: FieldValue, unit: Field['unit']): string {
  if (typeof value !== 'number') return value === null ? 'n/a' : [value].flat().join(', ');
  if (unit === '%') return pct(value);
  if (unit === 'shares') return value.toLocaleString('en-IN', { maximumFractionDigits: 0 });
  return unit === 'price' ? price(value) : value.toFixed(unit === 'x' ? 2 : 1);
}

async function printStock(db: Db, today: IsoDate): Promise<OneStock> {
  const symbol = argument.toUpperCase();
  const stock = await db.stock.findUnique({ where: { symbol }, include: { memberships: { where: { validTo: null }, include: { index: true } } } });
  const figures = await db.indicator.findFirst({ where: { symbol }, orderBy: { date: 'desc' } });
  if (!stock) throw new Error(`${symbol} is in none of the index lists, so the database does not hold it`);
  if (!figures) throw new Error(`There are no figures for ${symbol}: ${(await whyNoFigures(db, today))(symbol)}`);

  console.log(`${symbol}   ${stock.name ?? ''}   ${stock.industry ?? ''}   [EOD ${day(figures.date)}]`);
  if (figures.date < today) console.log(`No newer price than ${day(figures.date)}, while the market's newest day is ${day(today)}.`);
  console.log(`In: ${stock.memberships.map((row) => row.index.name).sort().join(', ') || 'none of the index lists any more'}\n`);
  const cross = (value: number | null) => (value === null ? 'n/a' : value > 0 ? 'crossed above today' : value < 0 ? 'crossed below today' : 'no cross today');
  const lastCross = (date: IsoDate | null) => (date ? day(date) : figures.dma50Over200Cross === null ? 'n/a' : 'none on record');
  const rows: [string, string][] = [
    ['Close', price(figures.close)],
    ...(['1d', '1w', '1m', '3m', '6m', 'Ytd', '1y', '3y', '5y'] as const).map((period): [string, string] => [`Return ${period.toUpperCase()} %`, pct(figures[`ret${period}`])]),
    ...(['dma20', 'dma50', 'dma100', 'dma200', 'ema20', 'ema50'] as const).map((name): [string, string] => [name.toUpperCase().replace('MA', 'MA '), price(figures[name])]),
    ['RSI 14', figures.rsi14?.toFixed(1) ?? 'n/a'],
    ['ATR 14', price(figures.atr14)],
    ['Volatility 30D, annual %', price(figures.volatility30d)],
    ['Volume vs 20D average', figures.volumeVs20d?.toFixed(2) ?? 'n/a'],
    ['52W high', figures.high52wOn ? `${price(figures.high52w)} on ${day(figures.high52wOn)}` : 'n/a'],
    ['From 52W high %', pct(figures.pctFrom52wHigh)],
    ['52W low', figures.low52wOn ? `${price(figures.low52w)} on ${day(figures.low52wOn)}` : 'n/a'],
    ['From 52W low %', pct(figures.pctFrom52wLow)],
    ['RS vs Nifty 50, 3M', pct(figures.rsNifty3m)],
    ['RS vs Nifty 50, 6M', pct(figures.rsNifty6m)],
    ['DMA 50 / DMA 200', cross(figures.dma50Over200Cross)],
    ['Last golden cross', lastCross(figures.goldenCrossOn)],
    ['Last death cross', lastCross(figures.deathCrossOn)],
    ['EMA 20 / EMA 50', cross(figures.ema20Over50Cross)],
    ['Price / DMA 200', cross(figures.priceOver200Cross)],
    ['History from', day(figures.historyFrom)],
  ];
  console.log(table([{ title: 'Figure', align: 'left' }, { title: 'Value' }], rows));
  await noteGaps(db, [figures], figures.date);
  const adjustments = await db.priceAdjustment.findMany({ where: { symbol }, orderBy: { exDate: 'desc' } });
  for (const { exDate, status, factor, reason } of adjustments) {
    const effect = { applied: `earlier prices multiplied by ${Number(factor?.toFixed(4))}`, ignored: 'not applied, the price did not move by it', unadjusted: 'UNADJUSTED, figures that span it are blank' }[status];
    console.log(`${day(exDate)}  ${reason}: ${effect}`);
  }
  return { date: figures.date, symbol };
}

function sectorTable(rows: (IndexStanding & { sector: string; subSectors: IndexStanding[] })[], firstRank = 1): string {
  const cells = (s: IndexStanding) => [pct(s.pctFromHigh), price(s.high), day(s.highOn), price(s.close), pct(s.ret1d), pct(s.ret1m), pct(s.ret3m), pct(s.ret1y)];
  return table(
    [{ title: '#' }, { title: 'Sector', align: 'left' }, { title: 'Index', align: 'left' }, { title: 'From 52W high %' }, { title: '52W high' }, { title: 'High date' }, { title: 'Close' }, { title: '1D %' }, { title: '1M %' }, { title: '3M %' }, { title: '1Y %' }],
    rows.flatMap((row, i) => [
      [String(i + firstRank), row.sector === row.index ? '' : row.sector, row.index, ...cells(row)],
      ...row.subSectors.map((sub) => ['', '  within it', sub.index, ...cells(sub)]),
    ]),
  );
}

async function printMembers(db: Db, { ranked, unranked }: Members, limit: number, today: IsoDate): Promise<void> {
  const shown = ranked.slice(0, limit);
  console.log(
    table(
      [{ title: '#' }, { title: 'Symbol', align: 'left' }, { title: 'From 52W high %' }, { title: 'Close' }, { title: '52W high' }, { title: 'High date' }, { title: '1D %' }, { title: '3M %' }, { title: 'RSI 14' }, { title: 'Above DMA 200' }],
      shown.map((row, i) => [
        String(i + 1),
        row.symbol,
        pct(row.pctFrom52wHigh),
        price(row.close),
        price(row.high52w),
        day(row.high52wOn!),
        pct(row.ret1d),
        pct(row.ret3m),
        row.rsi14?.toFixed(1) ?? 'n/a',
        row.dma200 === null ? 'n/a' : row.close > row.dma200 ? 'yes' : 'no',
      ]),
    ),
  );
  await noteGaps(db, shown, today);
  noteLeftOut('Not ranked', unranked);
}

/** One line for each reason. */
function noteLeftOut(what: string, rows: LeftOut[]): void {
  const atMost = 40; // More than that only happens before the first load is complete.
  for (const [reason, same] of Map.groupBy(rows, (row) => row.reason)) {
    const names = same.slice(0, atMost).map(({ name }) => name).join(', ');
    console.log(`${what ? `${what} (${reason})` : reason}: ${names}${same.length > atMost ? ` and ${same.length - atMost} more` : ''}`);
  }
}

/** Where NSE's live feed gave another 52-week range at the last crosscheck. The daily bars are used all the same. */
async function noteLiveFeed(db: Db, names: string[]): Promise<void> {
  const disagreements = await db.dataIssue.findMany({ where: { kind: 'live feed disagrees', subject: { in: names } }, orderBy: { subject: 'asc' } });
  for (const { subject, date, detail } of disagreements) console.log(`${subject}: NSE's live feed disagreed on ${day(date)}. ${detail}`);
}

/** What a 52-week range cannot know: the time before a stock was listed, and days that NSE's history lacks. */
async function noteGaps(db: Db, rows: { symbol: string; historyFrom: IsoDate }[], today: IsoDate): Promise<void> {
  for (const { symbol, historyFrom } of rows) {
    if (historyFrom > addMonths(today, -12)) console.log(`${symbol}: first price on ${day(historyFrom)}, so its 52-week range covers less than a year.`);
  }
  const missing = await daysWithoutPrice(db, today, rows.map(({ symbol }) => symbol));
  const lacking = rows.flatMap(({ symbol }) => (missing.has(symbol) ? [`${symbol} ${missing.get(symbol)}`] : []));
  if (lacking.length > 0) console.log(`Days of the past year missing from NSE's history: ${lacking.join(', ')}. A high or low on them would be unknown.`);
  await noteLiveFeed(db, rows.map(({ symbol }) => symbol));
}

function whole(n: number | null): string {
  return n === null ? 'n/a' : n.toFixed(0);
}
