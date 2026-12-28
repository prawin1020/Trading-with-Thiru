import type { Queries } from '../db/client.ts';
import { FIELDS } from '../query/fields.ts';
import type { Imported } from '../screen/fundamentals.ts';
import { UNIVERSES } from '../screen/universe.ts';

export interface FieldCoverage {
  field: string;
  /** How many stocks of the index have a value. */
  known: number;
  percent: number;
}

export interface UniverseCoverage {
  id: string;
  name: string;
  stocks: number;
  /** How many of them have figures at all. */
  covered: number;
  /** The others. */
  without: string[];
}

/** Below this share of stocks, a screen on the field says little about the index as a whole. */
export const THIN = 80;

/** For how many stocks of an index each field has a value, thinnest first. Only fields that the export has a column for. */
export async function fieldCoverage(db: Queries, { id, columns }: Imported, index: string): Promise<{ stocks: number; fields: FieldCoverage[] }> {
  const members = new Set((await db.constituentMembership.findMany({ where: { index: { name: index }, validTo: null } })).map(({ symbol }) => symbol));
  const values = await db.fundamentalValue.findMany({ where: { snapshotId: id }, select: { symbol: true, field: true } });
  const known = Map.groupBy(values.filter(({ symbol }) => members.has(symbol)), ({ field }) => field);
  const fields = FIELDS.filter(({ name }) => columns.has(name)).map(({ name }) => {
    const count = known.get(name)?.length ?? 0;
    return { field: name, known: count, percent: members.size === 0 ? 0 : (100 * count) / members.size };
  });
  return { stocks: members.size, fields: fields.sort((a, b) => a.percent - b.percent) };
}

/** How many stocks of each universe have fundamentals. */
export async function universeCoverage(db: Queries, { id }: Imported): Promise<UniverseCoverage[]> {
  const covered = new Set((await db.fundamentalValue.findMany({ where: { snapshotId: id }, distinct: ['symbol'], select: { symbol: true } })).map(({ symbol }) => symbol));
  const memberships = await db.constituentMembership.findMany({ where: { validTo: null }, select: { symbol: true, index: { select: { name: true } } }, orderBy: { symbol: 'asc' } });
  return UNIVERSES.flatMap((universe) => {
    const symbols = [...new Set(memberships.filter(({ index }) => universe.index === null || universe.index === index.name).map(({ symbol }) => symbol))];
    if (symbols.length === 0) return [];
    const without = symbols.filter((symbol) => !covered.has(symbol));
    return [{ id: universe.id, name: universe.name, stocks: symbols.length, covered: symbols.length - without.length, without }];
  });
}
