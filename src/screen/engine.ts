import { expectedDaysAfter, newestDay } from '../db/calendar.ts';
import { NotReadyError, snapshot, type Db, type Queries } from '../db/client.ts';
import { Prisma } from '../db/generated/client.ts';
import { addMonths, type IsoDate } from '../market/dates.ts';
import { sectorOf } from '../market/sectors.ts';
import { FIELDS } from '../query/fields.ts';
import { partsOf } from '../query/formulas.ts';
import type { ParsedQuery } from '../query/parser.ts';
import { columnOf, compile, indicesIn, isMember, STOCKS, storedName } from './compile.ts';
import { flagsOf, newestImport, whyNotInExport, type Imported } from './fundamentals.ts';
import { describeAdjustment } from './history.ts';
import { daysWithoutPrice, liveFeedNotes, whyNoFigures } from './members.ts';
import { isInUniverse, membersKnownSince, type Universe } from './universe.ts';

export interface Sort {
  field: string;
  direction: 'asc' | 'desc';
}

export const DEFAULT_SORT: Sort = { field: '% from 52w High', direction: 'desc' };

export interface ScreenRequest {
  /** Every field in it must be available. */
  query: ParsedQuery;
  universe: Universe;
  /** Names of fields, as in docs/FIELDS.md. */
  columns: string[];
  sort: Sort;
  limit: number;
  offset: number;
  includeStale: boolean;
}

export type FieldValue = number | string | string[] | null;

export interface ScreenRow {
  symbol: string;
  company: string | null;
  sector: string | null;
  /** The day of every figure in the row. Null: the stock has none at all. */
  asOf: IsoDate | null;
  /** The figures are not from the market's newest day. */
  stale: boolean;
  values: Record<string, FieldValue>;
  /** What a reader has to know about these figures. */
  notes: string[];
}

/** Stocks that were left out for the same reason. */
export interface Exclusion {
  reason: string;
  stale: boolean;
  asOf: IsoDate | null;
  symbols: string[];
}

export interface ScreenResult {
  /** The market's newest day. */
  day: IsoDate;
  rows: ScreenRow[];
  matched: number;
  /** Stocks that are up to date and have every figure the query needs. */
  tested: number;
  /** All stocks of the universe: those tested and those left out. */
  stocks: number;
  excluded: {
    stale: number;
    /** For each field of the query, how many stocks were left out because they lack it. One stock can count under several. */
    missing: Record<string, number>;
    /** The same counts divided by reason, such as "not in Nifty 500 export" and "field blank in export". */
    missingReasons: Record<string, Record<string, number>>;
    /** Stocks for which a formula in the query has no result, such as a division by zero. */
    noResult: number;
    details: Exclusion[];
  };
  membersKnownSince: IsoDate;
  /** The export that all fundamental figures are from. Null: none was imported yet. */
  fundamentals: Imported | null;
  warnings: string[];
}

/**
 * Tests every stock of a universe. It reads only the local database.
 *
 * A stock takes part if it is up to date and has a value for each field in the
 * query, or matches without the missing ones. All others are counted with the
 * reason, so that nobody takes "not tested" for "does not match".
 */
export async function runScreen(db: Db, request: ScreenRequest, now: number): Promise<ScreenResult> {
  return snapshot(db, (queries) => screenStocks(queries, request, now)); // Or a sync could mix two days into one result.
}

/** The same within a snapshot that is already open. */
export async function screenStocks(db: Queries, { query, universe, columns, sort, limit, offset, includeStale }: ScreenRequest, now: number): Promise<ScreenResult> {
  const day = await newestDay(db);
  await requireLists(db, [...(universe.index === null ? [] : [universe.index]), ...indicesIn(query.ast)]);
  const knownSince = await membersKnownSince(db, universe);

  const needed = [...new Set(query.fields.map((use) => use.field.name))];
  const shownFields = [...new Set([...columns, ...needed, sort.field])];
  const imported = await newestImport(db);
  const stocks = await readStocks(db, query, universe, [...new Set([...shownFields, ...needed.flatMap(partsOf)])], day, imported);
  const lacks = (stock: Stock) => needed.filter((name) => stock.values[name] === null);

  const staleOnes = includeStale ? [] : stocks.filter((stock) => stock.stale);
  const upToDate = stocks.filter((stock) => !staleOnes.includes(stock));
  const incomplete = upToDate.filter((stock) => !stock.matches && lacks(stock).length > 0);
  const withoutResult = upToDate.filter((stock) => stock.matches === null && !incomplete.includes(stock));
  const tested = upToDate.filter((stock) => !incomplete.includes(stock) && !withoutResult.includes(stock));

  const matching = tested.filter((stock) => stock.matches).sort(comparing(sort));
  const shown = matching.slice(offset, offset + limit);
  const why = await whyNoFigures(db, day);
  const notes = await findNotes(db, shown, shownFields, why, imported);
  const suspicious = await flagsOf(db, imported, matching.map(({ symbol }) => symbol), needed);
  const whyBlank = (stock: Stock, field: string) => reasonFor(stock, field, imported);

  const staleMatches = matching.filter((stock) => stock.stale).length;
  return {
    day,
    rows: shown.map((stock) => ({
      symbol: stock.symbol,
      company: stock.company,
      sector: stock.industry === null ? null : sectorOf(stock.industry),
      asOf: stock.asOf,
      stale: stock.stale,
      values: Object.fromEntries(columns.map((name) => [name, stock.values[name]!])),
      notes: notes.get(stock)!,
    })),
    matched: matching.length,
    tested: tested.length,
    stocks: stocks.length,
    excluded: {
      stale: staleOnes.length,
      missing: Object.fromEntries(needed.map((name) => [name, incomplete.filter((stock) => lacks(stock).includes(name)).length] as const).filter(([, count]) => count > 0)),
      missingReasons: Object.fromEntries(needed.flatMap((name) => {
        const without = incomplete.filter((stock) => lacks(stock).includes(name));
        return without.length > 0 ? [[name, Object.fromEntries([...Map.groupBy(without, (stock) => whyBlank(stock, name))].map(([reason, same]) => [reason, same.length]))]] : [];
      })),
      noResult: withoutResult.length,
      details: grouped([
        ...staleOnes.map((stock) => ({ stock, reason: `STALE: ${why(stock.symbol)}` })),
        ...incomplete.map((stock) => ({ stock, reason: whyMissing(lacks(stock), (field) => whyBlank(stock, field)) })),
        ...withoutResult.map((stock) => ({ stock, reason: 'A formula in the query has no result for it, such as a division by zero' })),
      ]),
    },
    membersKnownSince: knownSince,
    fundamentals: imported,
    warnings: [
      ...warnAboutFundamentals(imported, shownFields, day),
      ...(suspicious.size > 0 ? [`${count(suspicious.size, 'row')} of ${matching.length} with a figure that looks wrong. The notes say which`] : []),
      ...warnAboutAge(day, now),
      ...(staleOnes.length > 0 ? [`${count(staleOnes.length, 'stock')} of ${stocks.length} left out as STALE. Include stale stocks to see them, each with its own date`] : []),
      ...(staleMatches > 0 ? [`${count(staleMatches, 'row')} of ${matching.length} STALE. Their figures are from older days, so this order compares prices of different days`] : []),
      ...(tested.length === 0 ? ['No stock could be tested, so this is not a result of the query. "excluded" has the reasons'] : []),
    ],
  };
}

interface Stock {
  symbol: string;
  company: string | null;
  industry: string | null;
  asOf: IsoDate | null;
  stale: boolean;
  historyFrom: IsoDate | null;
  unadjustedFields: string[];
  unadjustedReason: string | null;
  /** Whether the newest export has figures for it, and whether it is meant to. */
  hasRow: boolean;
  inScope: boolean;
  /** Null if that depends on a figure the stock lacks. */
  matches: boolean | null;
  values: Record<string, FieldValue>;
}

/** Every stock of the universe, in the order of the symbols. */
async function readStocks(db: Queries, query: ParsedQuery, universe: Universe, fields: string[], day: IsoDate, imported: Imported | null): Promise<Stock[]> {
  const columns = fields.map((name, i) => Prisma.sql`${columnOf(name)} AS ${Prisma.raw(`value_${i}`)}`);
  type Row = Omit<Stock, 'stale' | 'unadjustedFields' | 'hasRow' | 'inScope' | 'matches' | 'values'> & { unadjustedFields: string | null; hasRow: bigint; inScope: bigint; matches: bigint | null } & Record<`value_${number}`, number | string | null>;
  const rows = await db.$queryRaw<Row[]>`
    SELECT s.symbol, s.name AS company, s.industry, i.date AS asOf, i.history_from AS historyFrom, i.unadjusted_fields AS unadjustedFields,
      i.unadjusted_reason AS unadjustedReason, ${compile(query.ast)} AS matches, ${Prisma.join(columns)},
      EXISTS (SELECT 1 FROM fundamental_rows r WHERE r.snapshot_id = ${imported?.id ?? null} AND r.symbol = s.symbol AND r.status = 'matched') AS hasRow,
      ${imported?.scope ? isMember([imported.scope]) : Prisma.sql`1`} AS inScope
    ${STOCKS}
    WHERE ${isInUniverse(universe)}
    ORDER BY s.symbol`;
  return rows.map(({ symbol, company, industry, asOf, historyFrom, unadjustedFields, unadjustedReason, hasRow, inScope, matches, ...rest }) => ({
    symbol, company, industry, asOf, historyFrom, unadjustedReason,
    hasRow: hasRow === 1n,
    inScope: inScope === 1n,
    stale: asOf === null || asOf < day,
    unadjustedFields: unadjustedFields?.split(',') ?? [],
    matches: matches === null ? null : Number(matches) === 1,
    values: Object.fromEntries(fields.map((name, i) => [name, convert(name, rest[`value_${i}`]!)])),
  }));
}

function convert(field: string, value: number | string | null): FieldValue {
  if (typeof value !== 'string') return value;
  if (field === 'Index') return (JSON.parse(value) as string[]).sort(alphabetical);
  return field === 'Sector' ? sectorOf(value) : value;
}

/** Without this, a query about a list that was never loaded would find nothing and look like an answer. */
async function requireLists(db: Queries, indices: string[]): Promise<void> {
  const loaded = new Set((await db.marketIndex.findMany({ where: { constituentsAsOf: { not: null } } })).map((index) => index.name));
  const missing = [...new Set(indices)].filter((index) => !loaded.has(index));
  if (missing.length > 0) throw new NotReadyError(`The member list of ${missing.join(' and ')} is not loaded. See: npm run constituents -- status`);
}

/** As people sort names: capitals do not matter, and Nifty 50 comes before Nifty 100. */
const alphabetical = new Intl.Collator('en', { numeric: true }).compare;

/** Blank values come last in either direction. Equal ones stay in the order of their symbols, in which they are read. */
function comparing({ field, direction }: Sort): (a: Stock, b: Stock) => number {
  const sign = direction === 'asc' ? 1 : -1;
  return (a, b) => {
    const [x, y] = [a.values[field]!, b.values[field]!];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return sign * (typeof x === 'number' ? x - (y as number) : alphabetical(String(x), String(y)));
  };
}

const isUnadjusted = ({ unadjustedFields }: Stock) => (field: string) => partsOf(field).some((part) => unadjustedFields.includes(storedName(part)!));
const fundamental = new Set(FIELDS.filter(({ source }) => source === 'Fundamental').map(({ name }) => name));

/** Why a stock has no value for a field. */
function reasonFor(stock: Stock, field: string, imported: Imported | null): string {
  if (isUnadjusted(stock)(field)) return `UNADJUSTED: ${stock.unadjustedReason}`;
  const blank = partsOf(field).filter((part) => stock.values[part] === null);
  if (blank.length === 0) return 'its formula divides by zero';
  if (imported && blank.some((part) => fundamental.has(part))) return whyNotInExport(stock, imported.scope);
  return stock.asOf === null ? 'there are no prices for it' : 'the stock or the database has too little history for it';
}

/** The same for all that it lacks, in one sentence for each reason. */
function whyMissing(fields: string[], why: (field: string) => string): string {
  return [...Map.groupBy(fields, why)].map(([reason, names]) => (reason.startsWith('UNADJUSTED') ? `${reason}, so there is no ${names.join(', ')}` : `No ${names.join(', ')}: ${reason}`)).join('. ');
}

function grouped(entries: { stock: Stock; reason: string }[]): Exclusion[] {
  return [...Map.groupBy(entries, ({ stock, reason }) => `${stock.asOf} ${reason}`).values()].map((same) => {
    const { stock, reason } = same[0]!;
    return { reason, stale: stock.stale, asOf: stock.asOf, symbols: same.map((entry) => entry.stock.symbol) };
  });
}

/** What limits the figures of each stock, for the fields in question. */
async function findNotes(db: Queries, stocks: Stock[], fields: string[], why: (symbol: string) => string, imported: Imported | null): Promise<Map<Stock, string[]>> {
  const flags = await flagsOf(db, imported, stocks.map(({ symbol }) => symbol), fields);
  const notes = new Map(stocks.map((stock) => [stock, [...(stock.stale ? [`STALE: ${why(stock.symbol)}`] : []), ...(flags.get(stock.symbol) ?? [])]]));
  if (fields.some((name) => name.includes('52w'))) {
    const disagreements = await liveFeedNotes(db, stocks.map(({ symbol }) => symbol));
    for (const [asOf, sameDay] of Map.groupBy(stocks, (stock) => stock.asOf)) {
      if (asOf === null) continue;
      const missing = await daysWithoutPrice(db, asOf, sameDay.map(({ symbol }) => symbol));
      for (const stock of sameDay) {
        const { symbol, historyFrom } = stock;
        if (historyFrom! > addMonths(asOf, -12)) notes.get(stock)!.push(`First price on ${historyFrom}, so the 52-week range covers less than a year`);
        if (missing.has(symbol)) notes.get(stock)!.push(`${count(missing.get(symbol)!, 'day')} of the past year missing from NSE's history. A high or low on them would be unknown`);
        if (disagreements.has(symbol)) notes.get(stock)!.push(disagreements.get(symbol)!);
      }
    }
  }
  // The figures that look back furthest decide how old a split still matters.
  const reach = fields.includes('Return 5Y') ? 60 : fields.includes('Return 3Y') ? 36 : 12;
  const adjustments = await db.priceAdjustment.findMany({ where: { status: 'applied', symbol: { in: stocks.map(({ symbol }) => symbol) } }, orderBy: { exDate: 'asc' } });
  for (const stock of stocks) {
    for (const adjustment of adjustments) {
      if (adjustment.symbol === stock.symbol && adjustment.exDate > addMonths(stock.asOf!, -reach)) notes.get(stock)!.push(describeAdjustment(adjustment));
    }
    const blank = fields.filter(isUnadjusted(stock));
    if (blank.length > 0) notes.get(stock)!.push(`UNADJUSTED: ${stock.unadjustedReason}, so there is no ${blank.join(', ')}`);
  }
  return notes;
}

/** What to know about the export behind the figures, if any of them is from it. */
function warnAboutFundamentals(imported: Imported | null, fields: string[], day: IsoDate): string[] {
  if (!imported || !fields.some((name) => fundamental.has(name))) return [];
  const unverified = fields.filter((name) => FIELDS.some((field) => field.name === name && field.label === 'not verified'));
  return [
    ...(imported.synthetic ? ['SYNTHETIC FIXTURE: the fundamentals are made up. Do not use them for decisions'] : []),
    ...(imported.asOf < addMonths(day, -3) ? [`The fundamentals are from ${imported.asOf}, more than three months before the prices. Companies have reported a quarter since`] : []),
    ...(unverified.length > 0 ? [`What Screener means by ${unverified.join(' and ')} is not verified`] : []),
  ];
}

/** A holiday also looks like a day that is missing, since NSE's tools have no calendar. */
export function warnAboutAge(day: IsoDate, now: number): string[] {
  const days = expectedDaysAfter(day, now);
  return days === 0 ? [] : [`The newest prices are from ${day}. Unless NSE was closed since, ${count(days, 'newer day')} can be fetched: npm run sync -- daily`];
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
