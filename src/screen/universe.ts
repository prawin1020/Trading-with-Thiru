import { NotReadyError, type Queries } from '../db/client.ts';
import { Prisma } from '../db/generated/client.ts';
import type { IsoDate } from '../market/dates.ts';
import { findSector, LEADER_SECTORS, NARROWER_SECTORS } from '../market/sectors.ts';
import { keyOf } from '../query/names.ts';
import { isMember } from './compile.ts';

/** The stocks that a screen looks at. */
export interface Universe {
  id: string;
  name: string;
  /** Null for every stock that is in any of the index lists. */
  index: string | null;
}

const BROAD: Universe[] = [
  { id: 'nifty50', name: 'Nifty 50', index: 'Nifty 50' },
  { id: 'nifty100', name: 'Nifty 100', index: 'Nifty 100' },
  { id: 'nifty200', name: 'Nifty 200', index: 'Nifty 200' },
  { id: 'nifty500', name: 'Nifty 500', index: 'Nifty 500' },
  { id: 'midcap150', name: 'Nifty Midcap 150', index: 'Nifty Midcap 150' },
  { id: 'smallcap250', name: 'Nifty Smallcap 250', index: 'Nifty Smallcap 250' },
  { id: 'all', name: "Every stock in NSE's index lists", index: null },
];
const SECTORS: Universe[] = [...LEADER_SECTORS, ...NARROWER_SECTORS].map(({ sector, index }) => ({ id: `sector:${sector}`, name: index, index }));

export const UNIVERSES: readonly Universe[] = [...BROAD, ...SECTORS];

/** Accepts an id from the list, and `sector:` with any of NSE's 21 sector indices. */
export function findUniverse(id: string): Universe | undefined {
  const known = UNIVERSES.find((universe) => keyOf(universe.id) === keyOf(id));
  if (known || !id.toLowerCase().startsWith('sector:')) return known;
  const index = findSector(id.slice('sector:'.length));
  return SECTORS.find((universe) => universe.index === index) ?? (index ? { id: `sector:${index}`, name: index, index } : undefined);
}

export const isInUniverse = ({ index }: Universe): Prisma.Sql =>
  index === null ? Prisma.sql`EXISTS (SELECT 1 FROM constituent_membership m WHERE m.symbol = s.symbol AND m.valid_to IS NULL)` : isMember([index]);

/** The first day for which the members of an index are known, or of every index. */
export async function membersKnownSince(db: Queries, { index }: Pick<Universe, 'index'> = { index: null }): Promise<IsoDate> {
  const firsts = await db.constituentMembership.groupBy({ by: ['indexId'], _min: { validFrom: true }, ...(index === null ? {} : { where: { index: { name: index } } }) });
  const since = firsts.map((row) => row._min.validFrom!).sort().at(-1);
  if (!since) throw new NotReadyError('No index list is loaded. Load them with: npm run constituents -- import');
  return since;
}

export interface UniverseState extends Universe {
  stocks: number;
  /** Stocks whose figures are not from the market's newest day. */
  stale: number;
  /** The date of the member list, or of the oldest one for `all`. Null if it is not loaded. */
  membersAsOf: IsoDate | null;
}

/** How complete each universe is on the market's newest day. */
export async function describeUniverses(db: Queries, day: IsoDate): Promise<UniverseState[]> {
  const members = await db.$queryRaw<{ list: string; symbol: string; asOf: IsoDate | null }[]>`
    SELECT x.name AS list, m.symbol, (SELECT max(i.date) FROM indicators i WHERE i.symbol = m.symbol) AS asOf
    FROM constituent_membership m JOIN indices x ON x.id = m.index_id
    WHERE m.valid_to IS NULL`;
  const lists = await db.marketIndex.findMany({ where: { constituentsAsOf: { not: null } }, orderBy: { constituentsAsOf: 'asc' } });
  return UNIVERSES.map((universe) => {
    const asOf = new Map(members.filter(({ list }) => universe.index === null || universe.index === list).map((member) => [member.symbol, member.asOf]));
    const list = lists.find(({ name }) => universe.index === null || universe.index === name);
    return { ...universe, stocks: asOf.size, stale: [...asOf.values()].filter((date) => date === null || date < day).length, membersAsOf: list?.constituentsAsOf ?? null };
  });
}
