import type { Db } from '../db/client.ts';
import type { CorporateAction } from '../market/adjust.ts';
import type { IsoDate } from '../market/dates.ts';
import type { IndexBar, RawBar } from '../providers/price-provider.ts';

export interface Issue {
  kind:
    | 'missing session'
    | 'missing day'
    | 'side market row'
    | 'revised by source'
    | 'live feed disagrees'
    | 'factor not applied'
    | 'unadjusted'
    | 'request failed'
    | 'short history'
    | 'prices stopped'
    | 'catch-up slowed down';
  /** A symbol, an index, or "market". */
  subject: string;
  date: IsoDate;
  detail: string;
}

/** The days a reply settles, traded or not. */
export interface Coverage {
  from: IsoDate;
  to: IsoDate;
  /** The source has nothing older. */
  atStart?: boolean;
}

/**
 * Stores the bars that are new, and how far the history now reaches, in one
 * transaction. A stop at any moment therefore loses at most the reply in flight.
 *
 * A stored bar is never replaced. If the source has changed its mind, the
 * difference is reported and the first version stays.
 */
export async function saveStockBars(
  db: Db,
  symbol: string,
  { bars, problems = [] }: { bars: RawBar[]; problems?: { date: IsoDate; detail: string }[] },
  source: string,
  coverage: Coverage,
): Promise<void> {
  const stored = await db.dailyBar.findMany({ where: { symbol, date: { in: bars.map((bar) => bar.date) } } });
  const byDate = new Map(stored.map((bar) => [bar.date, bar]));
  const fetchedAt = new Date();

  const revised = bars.flatMap((bar): Issue[] => {
    const old = byDate.get(bar.date);
    const changes = old ? changed(old, bar, ['open', 'high', 'low', 'close', 'volume']) : [];
    return changes.length > 0 ? [{ kind: 'revised by source', subject: symbol, date: bar.date, detail: changes.join(', ') }] : [];
  });
  await db.$transaction([
    db.dailyBar.createMany({ data: bars.filter((bar) => !byDate.has(bar.date)).map((bar) => ({ symbol, ...bar, source, fetchedAt })) }),
    extendCoverage(db, 'stock', symbol, coverage),
    ...recordIssues(db, [...revised, ...problems.map(({ date, detail }): Issue => ({ kind: 'side market row', subject: symbol, date, detail }))]),
  ]);
}

/** Like saveStockBars, for several indices at once. Those seen for the first time are added. */
export async function saveIndexBars(db: Db, bars: IndexBar[], source: string, coverage: Coverage): Promise<void> {
  const names = [...new Set(bars.map((bar) => bar.index))];
  const known = await db.marketIndex.findMany({ where: { name: { in: names } }, select: { name: true } });
  await db.marketIndex.createMany({ data: names.filter((name) => !known.some((k) => k.name === name)).map((name) => ({ name })) });
  const ids = new Map((await db.marketIndex.findMany({ where: { name: { in: names } }, select: { id: true, name: true } })).map((row) => [row.name, row.id]));

  const stored = await db.indexBar.findMany({ where: { indexId: { in: [...ids.values()] }, date: { in: [...new Set(bars.map((bar) => bar.date))] } } });
  const byKey = new Map(stored.map((bar) => [`${bar.indexId} ${bar.date}`, bar]));
  const fetchedAt = new Date();

  const fresh = [];
  const revised: Issue[] = [];
  for (const { index, ...bar } of bars) {
    const indexId = ids.get(index)!;
    const old = byKey.get(`${indexId} ${bar.date}`);
    if (!old) {
      fresh.push({ indexId, ...bar, source, fetchedAt });
      continue;
    }
    const changes = changed(old, bar, ['open', 'high', 'low', 'close']);
    if (changes.length > 0) revised.push({ kind: 'revised by source', subject: index, date: bar.date, detail: changes.join(', ') });
  }
  await db.$transaction([
    db.indexBar.createMany({ data: fresh }),
    ...names.map((name) => extendCoverage(db, 'index', name, coverage)),
    ...recordIssues(db, revised),
  ]);
}

function changed<K extends string>(old: Record<K, number | null>, now: Record<K, number | null>, fields: K[]): string[] {
  return fields.filter((field) => old[field] !== now[field]).map((field) => `${field} was ${old[field]}, now ${now[field]}`);
}

/**
 * Days that do not join up with those already covered change nothing. The gap
 * therefore stays on record, and is asked for the next time.
 */
export function extendCoverage(db: Db, kind: 'stock' | 'index', name: string, { from, to, atStart = false }: Coverage) {
  return db.$executeRaw`
    INSERT INTO sync_state (kind, name, covered_from, covered_to, at_start, updated_at)
    VALUES (${kind}, ${name}, ${from}, ${to}, ${atStart}, ${new Date()})
    ON CONFLICT (kind, name) DO UPDATE SET
      covered_from = CASE
        WHEN covered_from IS NULL THEN excluded.covered_from
        WHEN excluded.covered_to >= date(covered_from, '-1 day') THEN min(covered_from, excluded.covered_from)
        ELSE covered_from END,
      covered_to = CASE
        WHEN covered_to IS NULL THEN excluded.covered_to
        WHEN excluded.covered_from <= date(covered_to, '+1 day') THEN max(covered_to, excluded.covered_to)
        ELSE covered_to END,
      at_start = max(at_start, excluded.at_start),
      error = NULL,
      updated_at = excluded.updated_at`;
}

/** Replaces what was known, because sources correct their lists. Raw prices are never touched by this. */
export async function saveActions(db: Db, symbol: string, actions: CorporateAction[], { from, to }: { from: IsoDate; to: IsoDate }): Promise<void> {
  const known = await db.corporateAction.count({ where: { symbol, exDate: { gte: from } } });
  // NSE also sends an empty list when a lookup goes wrong. Forgetting a split would be worse than asking again.
  if (actions.length === 0 && known > 0) throw new Error(`The source lists no corporate actions, though ${known} are on record. They were kept.`);

  // The same event can appear twice in one reply.
  const rows = new Map(actions.map((a) => [`${a.exDate} ${a.purpose}`, { symbol, exDate: a.exDate, actionType: a.actionType, purpose: a.purpose, factor: a.adjustmentFactor }]));
  await db.$transaction([
    db.corporateAction.deleteMany({ where: { symbol, exDate: { gte: from } } }),
    db.corporateAction.createMany({ data: [...rows.values()] }),
    db.syncState.update({ where: { kind_name: { kind: 'stock', name: symbol } }, data: { actionsFrom: from, actionsTo: to, error: null } }),
  ]);
}

export function recordIssues(db: Db, issues: Issue[]) {
  return issues.map(({ kind, subject, date, detail }) =>
    db.dataIssue.upsert({ where: { kind_subject_date: { kind, subject, date } }, create: { kind, subject, date, detail }, update: { detail } }),
  );
}

export async function recordError(db: Db, kind: 'stock' | 'index', name: string, error: string): Promise<void> {
  await db.syncState.upsert({ where: { kind_name: { kind, name } }, create: { kind, name, error }, update: { error } });
}

export async function clearError(db: Db, kind: 'stock' | 'index', name: string): Promise<void> {
  await db.syncState.update({ where: { kind_name: { kind, name } }, data: { error: null } });
}
