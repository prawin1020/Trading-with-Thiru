import type { Queries } from '../db/client.ts';
import { Prisma } from '../db/generated/client.ts';
import type { IsoDate } from '../market/dates.ts';
import { FIELDS, type Field, type FieldDefinition, type Missing } from '../query/fields.ts';
import { formulaOf, partsOf } from '../query/formulas.ts';

/** The id of the newest export of fundamentals. Every screen uses that one alone. This is the only place that says which it is, so date and figures cannot part. */
export const NEWEST_IMPORT = Prisma.sql`(SELECT n.id FROM fundamental_snapshots n ORDER BY n.as_of DESC, n.id DESC LIMIT 1)`;

/** The newest export of fundamentals, as far as screens need to know it. */
export interface Imported {
  id: number;
  /** The day the export was made. */
  asOf: IsoDate;
  source: string;
  /** The figures are made up. */
  synthetic: boolean;
  /** The index that the export is meant to cover, or null for every stock. */
  scope: string | null;
  importedAt: Date;
  /** How many stocks have figures from it. */
  stocks: number;
  /** The fields that the file has a column for. */
  columns: ReadonlySet<string>;
  /** How many stocks have a value for each field. Those that nobody has a value for are left out. */
  counts: ReadonlyMap<string, number>;
}

/** What a column of the file was taken for. */
export interface ColumnUse {
  heading: string;
  /** Null: it is none of the fields. */
  field: string | null;
  /** How many stocks have a value from it. */
  values: number;
}

export async function newestImport(db: Queries): Promise<Imported | null> {
  const [newest] = await db.$queryRaw<{ id: bigint | null }[]>`SELECT ${NEWEST_IMPORT} AS id`;
  const snapshot = newest?.id == null ? null : await db.fundamentalSnapshot.findUnique({ where: { id: Number(newest.id) } });
  if (!snapshot) return null;
  const { id, asOf, source, synthetic, scope, importedAt, stocks } = snapshot;
  const known = (snapshot.columns as unknown as ColumnUse[]).flatMap(({ field, values }) => (field === null ? [] : [{ field, values }]));
  return {
    id, asOf, source, synthetic, scope, importedAt, stocks,
    columns: new Set(known.map(({ field }) => field)),
    counts: new Map(known.filter(({ values }) => values > 0).map(({ field, values }) => [field, values])),
  };
}

/** Every field, with the reason why it cannot be used at the moment if there is one. */
export function fieldsNow(imported: Pick<Imported, 'asOf' | 'columns' | 'counts'> | null): Field[] {
  const stored = new Map(FIELDS.filter(({ formula }) => !formula).map((field) => [field.name, whyMissing(field, imported)]));
  return FIELDS.map((field) => {
    if (!formulaOf(field.name)) return { ...field, missing: stored.get(field.name)! };
    const part = partsOf(field.name).find((name) => stored.get(name));
    const missing = part === undefined ? null : stored.get(part)!;
    return { ...field, missing: missing && { ...missing, reason: `needs ${part}: ${missing.reason}` } };
  });
}

const FIELD_LIST = 'docs/FIELDS.md shows what is available';

function whyMissing({ name, available }: FieldDefinition, imported: Pick<Imported, 'asOf' | 'columns' | 'counts'> | null): Missing | null {
  if (available === 'true' || imported?.counts.has(name)) return null;
  if (available === 'false') return { label: 'Not in nightly feed', reason: "not stored, because NSE's nightly bulk quote leaves it out", help: FIELD_LIST };
  if (imported?.columns.has(name)) return { label: 'Blank in the newest export', reason: `blank for every stock in the export of ${imported.asOf}`, help: FIELD_LIST };
  if (available === 'not offered') return { label: 'Not offered in Screener export columns', reason: 'not offered in Screener export columns', help: FIELD_LIST };
  if (!imported) return { label: 'No fundamentals imported yet', reason: 'no fundamentals imported yet', help: 'docs/FUNDAMENTALS.md says how to import them' };
  return { label: 'Not in the newest export', reason: `not a column of the export of ${imported.asOf}`, help: 'docs/FUNDAMENTALS.md has the list of columns to export' };
}

/** Why a stock lacks a fundamental figure. The three are counted apart, since only the last one is about the company. */
export function whyNotInExport({ hasRow, inScope }: { hasRow: boolean; inScope: boolean }, scope: string | null): string {
  if (hasRow) return 'field blank in export';
  return inScope ? 'no row in the export' : `not in ${scope} export`;
}

/** What the import noticed about these stocks, for the fields in question, in words. */
export async function flagsOf(db: Queries, imported: Imported | null, symbols: string[], fields: string[]): Promise<Map<string, string[]>> {
  if (!imported || symbols.length === 0) return new Map();
  const parts = new Set(fields.flatMap(partsOf));
  const flags = await db.fundamentalFlag.findMany({ where: { snapshotId: imported.id, symbol: { in: symbols } }, orderBy: { id: 'asc' } });
  const about = flags.filter(({ field }) => field?.split(' + ').some((name) => parts.has(name)));
  return new Map([...Map.groupBy(about, ({ symbol }) => symbol!)].map(([symbol, own]) => [symbol, own.map(({ detail }) => `CHECK: ${detail}`)]));
}
