import type { Db, Queries } from '../db/client.ts';
import type { Prisma } from '../db/generated/client.ts';
import { addDays, type IsoDate } from '../market/dates.ts';
import type { FundamentalTable } from '../providers/fundamental-provider.ts';
import type { ColumnUse } from '../screen/fundamentals.ts';
import { seedScreens } from '../screen/prebuilt.ts';
import { currentMembers } from '../universe/constituents.ts';
import { checkLines, type Checked } from './check.ts';
import { readHeadings, type Column } from './columns.ts';
import { matchLines, type KnownStock, type Line } from './match.ts';
import type { SymbolMap } from './symbol-map.ts';

export interface ImportOptions {
  /** The day the export was made. */
  asOf: IsoDate;
  /** The index that it is meant to cover. Null takes every stock of the database that is in the file. */
  scope: string | null;
  map: SymbolMap;
}

/** Everything that an import finds out, before anything is stored. */
export interface ImportPlan extends Checked {
  table: FundamentalTable;
  source: string;
  asOf: IsoDate;
  scope: string | null;
  columns: Column[];
  lines: Line[];
  /** Stocks that the export is meant to cover, but that no line was matched to. */
  missing: string[];
  expected: number;
}

export async function planImport(db: Db, source: string, table: FundamentalTable, { asOf, scope, map }: ImportOptions): Promise<ImportPlan> {
  const stocks = await knownStocks(db, table, asOf, scope);
  const columns = readHeadings(table.headings);
  const lines = matchLines(table, columns, stocks, map, scope);
  const matched = new Set(lines.flatMap(({ status, symbol }) => (status === 'matched' ? symbol! : [])));
  const expected = stocks.filter(({ inScope }) => inScope);
  return {
    ...{ table, source, asOf, scope, columns, lines },
    ...checkLines(lines, columns, stocks),
    missing: expected.filter(({ symbol }) => !matched.has(symbol)).map(({ symbol }) => symbol),
    expected: expected.length,
  };
}

async function knownStocks(db: Db, { synthetic }: FundamentalTable, asOf: IsoDate, scope: string | null): Promise<KnownStock[]> {
  const stocks = await db.stock.findMany({ orderBy: { symbol: 'asc' } });
  if (stocks.length === 0) throw new Error('The database has no stocks yet. Load the index lists first: npm run constituents -- import');
  const members = scope === null ? undefined : new Set(await currentMembers(db, scope));
  if (members?.size === 0) throw new Error(`The member list of ${scope} is not loaded. See: npm run constituents -- status`);
  // Published prices, as the export has them too. Made-up ones compare with nothing.
  const closes = synthetic ? [] : await db.$queryRaw<{ symbol: string; date: IsoDate; price: number }[]>`
    SELECT b.symbol, b.date, b.close AS price FROM daily_bars b
    WHERE b.date = (SELECT max(n.date) FROM daily_bars n WHERE n.symbol = b.symbol AND n.date <= ${asOf} AND n.date > ${addDays(asOf, -8)})`;
  const close = new Map(closes.map(({ symbol, ...rest }) => [symbol, rest]));
  return stocks.map(({ symbol, name, isin }) => ({ symbol, name: name ?? symbol, isin, inScope: members?.has(symbol) ?? true, close: close.get(symbol) ?? null }));
}

/** Stores an export beside the earlier ones. The same file for the same day replaces itself, for example after a change in symbol_map.csv. */
export async function saveImport(db: Db, { table, source, asOf, scope, columns, lines, figures, flags }: ImportPlan, now: number): Promise<number> {
  const matched = lines.filter(({ status }) => status === 'matched');
  if (matched.length === 0) throw new Error('No line could be matched to a stock, so nothing was stored');
  const stocks = matched.filter(({ line }) => figures.get(line)!.size > 0).length;
  // As the newest import it would only hide the figures of an earlier one.
  if (stocks === 0) throw new Error('The lines that were matched to a stock have no figures, so nothing was stored');
  const valuesOf = (field: string | null) => (field === null ? 0 : matched.filter(({ line }) => figures.get(line)!.has(field)).length);
  const uses: ColumnUse[] = columns.map(({ heading, field }) => ({ heading, field, values: valuesOf(field) }));

  const id = await db.$transaction(async (queries: Queries) => {
    await queries.fundamentalSnapshot.deleteMany({ where: { asOf, sha256: table.sha256 } });
    const { id: snapshotId } = await queries.fundamentalSnapshot.create({
      data: { asOf, source, synthetic: table.synthetic, scope, file: table.file, sha256: table.sha256, stocks, columns: uses as unknown as Prisma.InputJsonArray, importedAt: new Date(now) },
    });
    await queries.fundamentalRow.createMany({ data: lines.map(({ line, company, cells, status, symbol, reason }) => ({ snapshotId, line, company, cells, status, symbol, reason })) });
    await queries.fundamentalValue.createMany({
      data: matched.flatMap(({ line, symbol }) => [...figures.get(line)!].map(([field, value]) => ({ snapshotId, symbol: symbol!, field, number: typeof value === 'number' ? value : null, text: typeof value === 'string' ? value : null }))),
    });
    await queries.fundamentalFlag.createMany({ data: flags.map((flag) => ({ snapshotId, ...flag })) });
    return snapshotId;
  }, { maxWait: 30_000, timeout: 60_000 });
  await seedScreens(db); // Some of the pre-built screens wait for these fields.
  return id;
}

/** Takes an export out again, with all its figures. */
export async function removeImport(db: Db, id: number): Promise<boolean> {
  const { count } = await db.fundamentalSnapshot.deleteMany({ where: { id } });
  if (count > 0) await seedScreens(db);
  return count > 0;
}
