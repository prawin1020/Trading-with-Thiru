import type { Db, Queries } from '../db/client.ts';
import { addMonths, type IsoDate } from '../market/dates.ts';
import { LEADER_SECTORS, RESEARCH_SECTORS } from '../market/sectors.ts';
import { returnSince, yearRange } from '../market/stats.ts';
import { membersByDistanceFromHigh, type LeftOut, type Members } from './members.ts';

export interface IndexStanding {
  index: string;
  close: number;
  pctFromHigh: number;
  high: number;
  highOn: IsoDate;
  ret1d: number | null;
  ret1m: number | null;
  ret3m: number | null;
  ret1y: number | null;
}

export interface SectorStanding extends IndexStanding {
  sector: string;
  subSectors: IndexStanding[];
}

export interface SectorRanking {
  /** Nearest to its 52-week high first. */
  ranked: SectorStanding[];
  unranked: LeftOut[];
}

/** `leaders` has one index per economic sector. `research` has all 21, which overlap. */
export type SectorView = 'leaders' | 'research';

export async function rankSectors(db: Queries, day: IsoDate, view: SectorView = 'leaders'): Promise<SectorRanking> {
  const sectors = view === 'leaders' ? LEADER_SECTORS : RESEARCH_SECTORS.map((index) => ({ sector: index, index, subSectors: [] }));
  const result: SectorRanking = { ranked: [], unranked: [] };
  for (const { sector, index, subSectors } of sectors) {
    const own = await standing(db, index, day);
    if (typeof own === 'string') {
      result.unranked.push({ name: sector, reason: own });
      continue;
    }
    const nested = await Promise.all(subSectors.map((name) => standing(db, name, day)));
    result.ranked.push({ sector, ...own, subSectors: nested.filter((sub) => typeof sub !== 'string') });
  }
  result.ranked.sort((a, b) => b.pctFromHigh - a.pctFromHigh);
  return result;
}

/** Or the reason why the index has none. */
async function standing(db: Queries, index: string, day: IsoDate): Promise<IndexStanding | string> {
  const yearAgo = addMonths(day, -12);
  const bars = await db.indexBar.findMany({ where: { index: { name: index }, date: { lte: day } }, orderBy: { date: 'asc' } });
  const last = bars.at(-1);
  if (last?.date !== day) return last ? `newest value is from ${last.date}` : 'no history loaded yet';
  if (bars[0]!.date > yearAgo) return `less than 52 weeks of data, starting ${bars[0]!.date}`;

  const year = bars.flatMap(({ date, high, low }) => (date < yearAgo || high === null || low === null ? [] : [{ date, high, low }]));
  if (year.length < bars.filter((bar) => bar.date >= yearAgo).length) return 'NSE gives no daily high for some days';
  const { high, highOn } = yearRange(year);
  const since = (months: number) => returnSince(bars, addMonths(day, -months), [])?.value ?? null;
  return { index, close: last.close, pctFromHigh: (last.close / high - 1) * 100, high, highOn, ret1d: last.pctChange, ret1m: since(1), ret3m: since(3), ret1y: since(12) };
}

export interface Breadth {
  /** Members with figures for the day, out of all members. */
  counted: number;
  members: number;
  advances: number;
  declines: number;
  pctAboveDma50: number | null;
  pctAboveDma200: number | null;
}

/** How many of an index's stocks take part in its move. */
export async function breadth(db: Db, index: string, day: IsoDate): Promise<Breadth> {
  const rows = await db.indicator.findMany({ where: { date: day, stock: { memberships: { some: { index: { name: index }, validTo: null } } } }, select: { close: true, ret1d: true, dma50: true, dma200: true } });
  const share = (field: 'dma50' | 'dma200') => {
    const known = rows.filter((row) => row[field] !== null); // A stock too young for the average must not count as below it.
    return known.length === 0 ? null : (100 * known.filter((row) => row.close > row[field]!).length) / known.length;
  };
  return {
    counted: rows.length,
    members: await db.constituentMembership.count({ where: { index: { name: index }, validTo: null } }),
    advances: rows.filter((row) => (row.ret1d ?? 0) > 0).length,
    declines: rows.filter((row) => (row.ret1d ?? 0) < 0).length,
    pctAboveDma50: share('dma50'),
    pctAboveDma200: share('dma200'),
  };
}

export interface SectorLeaders extends SectorRanking {
  /** The stocks of the first sector. */
  top: Members | undefined;
}

export async function sectorLeaders(db: Db, day: IsoDate, view: SectorView = 'leaders'): Promise<SectorLeaders> {
  const ranking = await rankSectors(db, day, view);
  const [first] = ranking.ranked;
  return { ...ranking, top: first && (await membersByDistanceFromHigh(db, first.index, day)) };
}
