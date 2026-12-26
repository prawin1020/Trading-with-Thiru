import { latestDay } from '../db/calendar.ts';
import type { Db } from '../db/client.ts';
import { addMonths, type IsoDate } from '../market/dates.ts';
import { recordIssues, type Issue } from './store.ts';

/** Looks through everything stored for what NSE left out. Replaces the findings of the last search. */
export async function findIssues(db: Db): Promise<void> {
  const found = [...(await missingDays(db)), ...(await shortHistories(db))];
  await db.$transaction([
    db.dataIssue.deleteMany({ where: { kind: { in: ['missing session', 'missing day', 'short history'] } } }),
    ...recordIssues(db, found),
  ]);
}

/** Every bar names the close before it. Where that is not the close on record, a day in between is missing. */
async function missingDays(db: Db): Promise<Issue[]> {
  const gaps = await db.$queryRaw<{ symbol: string; date: IsoDate; since: IsoDate; expected: number; stored: number }[]>`
    SELECT symbol, date, since, prev_close AS expected, stored FROM (
      SELECT symbol, date, prev_close,
        lag(close) OVER (PARTITION BY symbol ORDER BY date) AS stored,
        lag(date) OVER (PARTITION BY symbol ORDER BY date) AS since
      FROM daily_bars
    ) WHERE abs(prev_close - stored) > 0.001 ORDER BY date DESC, symbol`;
  const barsPerDay = await db.$queryRaw<{ date: IsoDate; bars: number }[]>`SELECT date, count(*) AS bars FROM daily_bars GROUP BY date`;
  const total = new Map(barsPerDay.map((row) => [row.date, Number(row.bars)]));

  return [...Map.groupBy(gaps, (gap) => gap.date)].flatMap(([date, all]): Issue[] => {
    if (all.length >= total.get(date)! / 2) {
      const since = all[0]!.since;
      return [{ kind: 'missing session', subject: 'market', date, detail: `${all.length} of ${total.get(date)} stocks name a previous close other than their last one on record, ${since}. NSE's history lacks a session between the two days` }];
    }
    return all.map((gap): Issue => ({ kind: 'missing day', subject: gap.symbol, date, detail: `The previous close should be ${gap.expected}, but the last one on record (${gap.since}) is ${gap.stored}` }));
  });
}

async function shortHistories(db: Db): Promise<Issue[]> {
  const day = await latestDay(db);
  if (!day) return [];
  const rows = await db.indicator.findMany({ where: { date: day, historyFrom: { gt: addMonths(day, -12) } }, select: { symbol: true, historyFrom: true } });
  return rows.map(({ symbol, historyFrom }) => ({ kind: 'short history', subject: symbol, date: historyFrom, detail: 'First day with a price: a new listing, or an older company under a new symbol' }));
}

const KINDS: { kind: Issue['kind']; title: string; handling: string }[] = [
  {
    kind: 'missing session',
    title: "Trading sessions missing from NSE's history",
    handling: "One-day changes stay right, because they use NSE's own previous close. Moving averages reach one session further back than they should. That day's high and low are unknown, so a 52-week high or low set in that session would be missed.",
  },
  {
    kind: 'live feed disagrees',
    title: 'Live feed against end-of-day data',
    handling: "NSE's live feed gives its own 52-week high and low. Where they differ from the daily bars, the daily bars are used. The live figure is only recorded here.",
  },
  {
    kind: 'unadjusted',
    title: 'Prices that cannot be adjusted',
    handling: 'Demergers, rights issues and unexplained jumps come without a factor. Every figure whose window spans the day is left blank and marked UNADJUSTED, and screens skip it.',
  },
  {
    kind: 'factor not applied',
    title: 'Adjustment factors that the price contradicts',
    handling: 'NSE records a split or bonus, but the price did not move by it. The factor is not applied.',
  },
  {
    kind: 'side market row',
    title: "Another market's price in place of the share's own",
    handling: 'The row is dropped, so the stock has no price for that day.',
  },
  {
    kind: 'missing day',
    title: 'Days missing for single stocks',
    handling: 'Nothing is filled in. One-day changes stay right, for the same reason as above.',
  },
  {
    kind: 'revised by source',
    title: 'Prices NSE changed after they were stored',
    handling: 'Stored prices are never changed, so the first version stays in use.',
  },
  {
    kind: 'not found',
    title: 'Symbols NSE has no prices for',
    handling: 'They appear in an index list but in no screen.',
  },
  {
    kind: 'short history',
    title: 'Stocks with less than a year of prices',
    handling: 'Figures over longer periods are blank. The 52-week range counts from the first day.',
  },
];

/** The text of docs/DATA_ISSUES.md. */
export async function renderIssues(db: Db): Promise<string> {
  const issues = await db.dataIssue.findMany({ orderBy: [{ date: 'desc' }, { subject: 'asc' }] });
  const sections = KINDS.map(({ kind, title, handling }) => {
    const own = issues.filter((issue) => issue.kind === kind);
    const rows = own.map((issue) => `| ${issue.date} | ${issue.subject} | ${issue.detail.replaceAll('|', '/')} |`);
    return [`## ${title}`, '', handling, '', ...(own.length > 0 ? ['| Date | Subject | Detail |', '|---|---|---|', ...rows] : ['None found.']), ''].join('\n');
  });
  return [
    '# Data issues',
    '',
    `Written by \`npm run sync\` after every run. Do not edit by hand. Newest prices: ${await latestDay(db)}.`,
    'The end-of-day data is the source of truth. Nothing here is corrected silently.',
    '',
    ...sections,
  ].join('\n');
}
