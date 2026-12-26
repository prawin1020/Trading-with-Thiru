import { parse } from 'csv-parse/sync';
import type { Db } from '../db/client.ts';
import type { IsoDate } from '../market/dates.ts';

/** Names and industries come from this list, for every stock in it. */
export const MASTER_LIST = 'Nifty 500';

export interface Constituent {
  symbol: string;
  name: string;
  industry: string;
  isin: string;
}

export interface MemberList {
  index: string;
  /** The day it was downloaded. NSE's files carry no date of their own. */
  asOf: IsoDate;
  members: Constituent[];
}

const COLUMNS = { symbol: 'Symbol', name: 'Company Name', industry: 'Industry', isin: 'ISIN Code' } as const;

/** Reads one of NSE's index lists. Throws, saying why, when the file cannot be that index's list. */
export function parseList(index: string, csv: string): Constituent[] {
  if (/^\s*</.test(csv)) throw new Error('this is a web page, not a CSV file');
  const [header = [], ...rows] = parse(csv, { bom: true, trim: true, skip_empty_lines: true }) as string[][];
  const missing = Object.values(COLUMNS).filter((column) => !header.includes(column));
  if (missing.length > 0) throw new Error(`the ${missing.join(' and ')} column is missing`);

  const field = (row: string[], column: string) => row[header.indexOf(column)]!;
  const members = rows.map((row) => ({
    symbol: field(row, COLUMNS.symbol),
    name: field(row, COLUMNS.name),
    industry: field(row, COLUMNS.industry),
    isin: field(row, COLUMNS.isin),
  }));

  const seen = new Set<string>();
  for (const { symbol } of members) {
    if (!/^[A-Z0-9&-]+$/.test(symbol)) throw new Error(`"${symbol}" is not an NSE symbol`);
    if (seen.has(symbol)) throw new Error(`${symbol} is listed twice`);
    seen.add(symbol);
  }
  // A demerger can leave an index a few members over its nominal size, but not a tenth.
  const nominal = Number(/ (\d+)$/.exec(index)?.[1] ?? members.length);
  if (members.length === 0 || Math.abs(members.length - nominal) > nominal / 10) {
    throw new Error(`it has ${members.length} stocks, which cannot be ${index}`);
  }
  return members;
}

export interface Change {
  index: string;
  members: number;
  joined: string[];
  left: string[];
}

/**
 * Records who joined and who left each index. Earlier memberships are closed,
 * never removed, so a backtest can ask who was in the index at the time. The
 * same lists can be imported any number of times.
 */
export async function importLists(db: Db, lists: MemberList[]): Promise<Change[]> {
  await saveStocks(db, lists);
  const changes: Change[] = [];
  for (const list of lists) changes.push(await saveMembers(db, list));
  return changes;
}

async function saveStocks(db: Db, lists: MemberList[]): Promise<void> {
  const masterFirst = lists.toSorted((a, b) => Number(b.index === MASTER_LIST) - Number(a.index === MASTER_LIST));
  const known = new Map((await db.stock.findMany()).map((stock) => [stock.symbol, stock]));
  const writes = [];
  const seen = new Set<string>();
  for (const { index, members } of masterFirst) {
    for (const { symbol, ...details } of members) {
      if (seen.has(symbol)) continue;
      seen.add(symbol);
      const data = { ...details, industrySource: index };
      const old = known.get(symbol);
      if (!old) writes.push(db.stock.create({ data: { symbol, ...data } }));
      // A sector's list must not overrule what the master said on another day.
      else if (index === MASTER_LIST || old.industrySource !== MASTER_LIST) writes.push(db.stock.update({ where: { symbol }, data }));
    }
  }
  await db.$transaction(writes);
}

async function saveMembers(db: Db, { index: name, asOf, members }: MemberList): Promise<Change> {
  const index = await db.marketIndex.upsert({ where: { name }, create: { name }, update: {} });
  if (index.constituentsAsOf && index.constituentsAsOf > asOf) {
    throw new Error(`${name}: a list from ${index.constituentsAsOf} is already loaded, and one from ${asOf} would rewrite history`);
  }
  const rows = await db.constituentMembership.findMany({ where: { indexId: index.id, OR: [{ validTo: null }, { validFrom: asOf }] } });
  const current = new Set(rows.filter((row) => row.validTo === null).map((row) => row.symbol));
  const listed = new Set(members.map((member) => member.symbol));
  const joined = [...listed].filter((symbol) => !current.has(symbol));
  const left = [...current].filter((symbol) => !listed.has(symbol));
  // These came, went and came back in lists of the same day, so the second of those lists was wrong.
  const back = joined.filter((symbol) => rows.some((row) => row.symbol === symbol));

  await db.$transaction([
    db.constituentMembership.updateMany({ where: { indexId: index.id, validTo: null, symbol: { in: left } }, data: { validTo: asOf } }),
    db.constituentMembership.updateMany({ where: { indexId: index.id, validFrom: asOf, symbol: { in: back } }, data: { validTo: null } }),
    db.constituentMembership.createMany({ data: joined.filter((symbol) => !back.includes(symbol)).map((symbol) => ({ indexId: index.id, symbol, validFrom: asOf })) }),
    db.marketIndex.update({ where: { id: index.id }, data: { constituentsAsOf: asOf } }),
  ]);
  return { index: name, members: listed.size, joined, left };
}

/** Today's members, as of the newest list. */
export async function currentMembers(db: Db, index: string): Promise<string[]> {
  const rows = await db.constituentMembership.findMany({ where: { index: { name: index }, validTo: null }, select: { symbol: true }, orderBy: { symbol: 'asc' } });
  return rows.map((row) => row.symbol);
}

/**
 * The members on a past day. Refuses days before the first list: answering with
 * later members would fill the past with companies that are known to have done well.
 */
export async function membersOn(db: Db, index: string, date: IsoDate): Promise<string[]> {
  const first = await db.constituentMembership.aggregate({ where: { index: { name: index } }, _min: { validFrom: true } });
  if (!first._min.validFrom || date < first._min.validFrom) {
    throw new Error(`The members of ${index} on ${date} are not known: the first list is from ${first._min.validFrom ?? 'no day yet'}`);
  }
  const rows = await db.constituentMembership.findMany({
    where: { index: { name: index }, validFrom: { lte: date }, OR: [{ validTo: null }, { validTo: { gt: date } }] },
    select: { symbol: true },
    orderBy: { symbol: 'asc' },
  });
  return rows.map((row) => row.symbol);
}

export interface OverlapCheck {
  claim: string;
  /** Undefined when a list it needs is not loaded. */
  holds: boolean | undefined;
  exceptions: string[];
}

/** How NSE defines its broad indices in terms of each other. */
export async function checkOverlaps(db: Db): Promise<OverlapCheck[]> {
  const lists = new Map<string, Set<string>>();
  for (const name of ['Nifty 50', 'Nifty 100', 'Nifty 200', 'Nifty 500', 'Nifty Midcap 150', 'Nifty Smallcap 250']) {
    const members = await currentMembers(db, name);
    if (members.length > 0) lists.set(name, new Set(members));
  }
  const within = (part: string, whole: string): OverlapCheck => {
    const [inner, outer] = [lists.get(part), lists.get(whole)];
    const exceptions = inner && outer ? [...inner.difference(outer)] : [];
    return { claim: `${part} is part of ${whole}`, holds: inner && outer && exceptions.length === 0, exceptions };
  };
  const parts = ['Nifty 100', 'Nifty Midcap 150', 'Nifty Smallcap 250'];
  const everything = lists.get(MASTER_LIST);
  const pieces = parts.flatMap((name) => [...(lists.get(name) ?? [])]);
  const complete = everything && parts.every((name) => lists.has(name));
  const twice = pieces.filter((symbol, i) => pieces.indexOf(symbol) !== i);
  const uneven = [...twice, ...new Set(pieces).symmetricDifference(everything ?? new Set<string>())];
  return [
    within('Nifty 50', 'Nifty 100'),
    within('Nifty 100', 'Nifty 200'),
    within('Nifty 200', 'Nifty 500'),
    within('Nifty Midcap 150', 'Nifty 500'),
    within('Nifty Smallcap 250', 'Nifty 500'),
    { claim: `${parts.join(' + ')} = Nifty 500, no stock twice`, holds: complete && uneven.length === 0, exceptions: complete ? uneven : [] },
  ];
}
