import { latestDay } from '../db/calendar.ts';
import type { Db } from '../db/client.ts';
import { addMonths, istDate, type IsoDate } from '../market/dates.ts';
import { recordIssues, type Issue } from './store.ts';

/** Looks through everything stored for what NSE left out. Replaces the findings of the last search. */
export async function findIssues(db: Db): Promise<void> {
  const found = [...(await missingDays(db)), ...(await shortHistories(db)), ...(await endedHistories(db)), ...(await failedRequests(db))];
  await db.$transaction([
    db.dataIssue.deleteMany({ where: { kind: { in: ['missing session', 'missing day', 'short history', 'prices stopped', 'request failed'] } } }),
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
  const replaced = Map.groupBy(await db.dataIssue.findMany({ where: { kind: 'side market row' } }), (issue) => issue.subject);
  const isExplained = ({ symbol, since, date }: (typeof gaps)[number]) => replaced.get(symbol)?.some((issue) => issue.date > since && issue.date < date);

  return [...Map.groupBy(gaps, (gap) => gap.date)].flatMap(([date, all]): Issue[] => {
    if (all.length >= total.get(date)! / 2) {
      const since = all[0]!.since;
      return [{ kind: 'missing session', subject: 'market', date, detail: `${all.length} of ${total.get(date)} stocks name a previous close other than their last one on record, ${since}. NSE's history lacks a session between the two days` }];
    }
    return all.filter((gap) => !isExplained(gap)).map((gap): Issue => ({ kind: 'missing day', subject: gap.symbol, date, detail: `The previous close should be ${gap.expected}, but the last one on record (${gap.since}) is ${gap.stored}` }));
  });
}

async function shortHistories(db: Db): Promise<Issue[]> {
  const day = await latestDay(db);
  if (!day) return [];
  const rows = await db.$queryRaw<{ symbol: string; first: IsoDate; oldAction: IsoDate | null }[]>`
    SELECT i.symbol, i.history_from AS first, (SELECT min(ex_date) FROM corporate_actions a WHERE a.symbol = i.symbol AND a.ex_date < i.history_from) AS oldAction
    FROM indicators i WHERE i.date = ${day} AND i.history_from > ${addMonths(day, -12)}`;
  return rows.map(({ symbol, first, oldAction }) => ({
    kind: 'short history',
    subject: symbol,
    date: first,
    detail: oldAction ? `First day under this symbol. The company is older: its corporate actions go back to ${oldAction}` : 'First day with a price: a new listing, or an older company under a new symbol',
  }));
}

/** Stocks that are up to date, although their last price is not from the newest day. */
async function endedHistories(db: Db): Promise<Issue[]> {
  const day = await latestDay(db);
  if (!day) return [];
  const rows = await db.$queryRaw<{ symbol: string; last: IsoDate }[]>`
    SELECT b.symbol, max(b.date) AS last FROM daily_bars b
    JOIN sync_state s ON s.kind = 'stock' AND s.name = b.symbol AND s.covered_to >= ${day}
    WHERE NOT EXISTS (SELECT 1 FROM data_issues d WHERE d.kind = 'side market row' AND d.subject = b.symbol AND d.date = ${day})
    GROUP BY b.symbol HAVING max(b.date) < ${day}`;
  return rows.map(({ symbol, last }) => ({ kind: 'prices stopped', subject: symbol, date: last, detail: 'Last day with a price: delisted, suspended, or now under another symbol' }));
}

async function failedRequests(db: Db): Promise<Issue[]> {
  const rows = await db.syncState.findMany({ where: { error: { not: null } } });
  return rows.map(({ name, error, coveredTo, updatedAt }) => ({
    kind: 'request failed',
    subject: name,
    date: istDate(updatedAt.getTime()),
    detail: `${error} (${coveredTo ? `prices are complete up to ${coveredTo}` : 'nothing is loaded yet'})`,
  }));
}

interface Section {
  kind: Issue['kind'];
  title: string;
  handling: string;
  /** For what happens to the same stock again and again. */
  oneLinePerSubject?: boolean;
}

const SECTIONS: Section[] = [
  {
    kind: 'missing session',
    title: "Trading sessions missing from NSE's history",
    handling: "One-day changes stay right, because they use NSE's own previous close. Moving averages reach one session further back than they should. That day's high and low are unknown, so a 52-week high or low set in that session would be missed.",
  },
  {
    kind: 'live feed disagrees',
    title: 'Live feed against end-of-day data',
    handling: "NSE's live feed gives its own 52-week high and low. Where they differ from the daily bars, the daily bars are used. The live figure is only recorded here. A wider live range usually takes in a day that the daily bars lack: a missing session, or the time before the company changed its symbol.",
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
    handling:
      "The row is dropped, so the stock has no price for that day, and a 52-week high or low set on it would be missed. If it is the newest day, screens leave the stock out until the next one. One-day changes stay right, because they use NSE's own previous close.",
    oneLinePerSubject: true,
  },
  {
    kind: 'missing day',
    title: 'Days missing for single stocks',
    handling: 'NSE gives no reason for these. Nothing is filled in, and one-day changes stay right here too.',
  },
  {
    kind: 'revised by source',
    title: 'Prices NSE changed after they were stored',
    handling: 'Stored prices are never changed, so the first version stays in use.',
  },
  {
    kind: 'request failed',
    title: 'What could not be loaded',
    handling: 'The last request for these failed, on the day given. Screens name a stock that lacks prices instead of ranking it. It is asked for again on the next new day, or by the next backfill if nothing is loaded yet.',
  },
  {
    kind: 'catch-up slowed down',
    title: 'Missed days that took more than one evening',
    handling:
      'NSE refused calls while the app was catching up, so it went back to its usual number of calls a day. Until a later run reached them, the stocks left over were STALE: screens leave such a stock out, or show it with the date of its price.',
  },
  {
    kind: 'short history',
    title: 'Stocks with less than a year of prices',
    handling: 'Figures over longer periods are blank. The 52-week range counts from the first day.',
  },
  {
    kind: 'prices stopped',
    title: 'Stocks without a price for the newest day',
    handling: 'Screens name them instead of ranking them. Their old prices stay, so that a backtest still finds them.',
  },
];

/** The text of docs/DATA_ISSUES.md. */
export async function renderIssues(db: Db): Promise<string> {
  const issues = await db.dataIssue.findMany({ orderBy: [{ date: 'desc' }, { subject: 'asc' }] });
  const sections = SECTIONS.map(({ kind, title, handling, oneLinePerSubject }) => {
    const own = issues.filter((issue) => issue.kind === kind);
    const lines = [...Map.groupBy(own, (issue) => (oneLinePerSubject ? issue.subject : issue)).values()];
    const rows = lines.map(([newest, ...older]) => {
      const alsoOn = older.length > 0 ? `. Also on ${older.map((issue) => issue.date).join(', ')}` : '';
      return `| ${newest!.date} | ${newest!.subject} | ${newest!.detail.replaceAll('|', '/')}${alsoOn} |`;
    });
    return [`## ${title}`, '', handling, '', ...(rows.length > 0 ? ['| Date | Subject | Detail |', '|---|---|---|', ...rows] : ['None found.']), ''].join('\n');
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
