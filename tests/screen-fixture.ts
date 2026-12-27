import { BENCHMARK } from '../src/db/calendar.ts';
import type { Db } from '../src/db/client.ts';
import type { DailyBar, Indicator } from '../src/db/generated/client.ts';
import type { IsoDate } from '../src/market/dates.ts';
import type { Condition, Value } from '../src/query/ast.ts';
import { parseQuery, type ParsedQuery } from '../src/query/parser.ts';
import { DEFAULT_SORT, runScreen, type FieldValue, type ScreenRequest, type ScreenResult } from '../src/screen/engine.ts';
import { findUniverse } from '../src/screen/universe.ts';
import { loadVocabulary } from '../src/screen/vocabulary.ts';
import { importLists } from '../src/universe/constituents.ts';

export const YESTERDAY = '2026-12-23';
export const TODAY = '2026-12-24';
/** Thursday evening, when the newest prices are those of the day. */
export const NOW = Date.parse('2026-12-24T19:00:00+05:30');

export type Figures = Partial<Indicator & Pick<DailyBar, 'open' | 'high' | 'low' | 'volume'>>;
export interface TestStock {
  industry?: string;
  /** Besides the Nifty 500. */
  indices?: string[];
  /** Left out: the stock has no figures at all. */
  figures?: Figures;
  date?: IsoDate;
  /** NSE's history has no price for the day before. */
  hasGap?: boolean;
}

/** Where the tests put the value of each numeric field. */
export const PROPERTIES = {
  Open: 'open', High: 'high', Low: 'low', Close: 'close', Volume: 'volume', 'Avg Volume 20D': 'avgVolume20d', 'Volume vs 20D Avg': 'volumeVs20d',
  'DMA 20': 'dma20', 'DMA 50': 'dma50', 'DMA 100': 'dma100', 'DMA 200': 'dma200', 'EMA 20': 'ema20', 'EMA 50': 'ema50', 'RSI 14': 'rsi14', 'ATR 14': 'atr14', 'Volatility 30D': 'volatility30d',
  '52w High': 'high52w', '52w Low': 'low52w', '% from 52w High': 'pctFrom52wHigh', '% from 52w Low': 'pctFrom52wLow',
  'Return 1D': 'ret1d', 'Return 1W': 'ret1w', 'Return 1M': 'ret1m', 'Return 3M': 'ret3m', 'Return 6M': 'ret6m', 'Return YTD': 'retYtd', 'Return 1Y': 'ret1y', 'Return 3Y': 'ret3y', 'Return 5Y': 'ret5y',
  'RS vs Nifty 3M': 'rsNifty3m', 'RS vs Nifty 6M': 'rsNifty6m',
} as const satisfies Record<string, keyof Figures>;

const ALL_BLANK = Object.fromEntries(Object.values(PROPERTIES).slice(5).map((property) => [property, null]));

/** The day of the newest index value is the market's newest day. */
export async function addTradingDays(db: Db, ...days: IsoDate[]): Promise<void> {
  const index = await db.marketIndex.upsert({ where: { name: BENCHMARK }, create: { name: BENCHMARK }, update: {} });
  await db.indexBar.createMany({ data: days.map((date) => ({ indexId: index.id, date, high: 100, low: 100, close: 100, source: 'test', fetchedAt: new Date(NOW) })) });
}

export async function addStocks(db: Db, stocks: Record<string, TestStock>): Promise<void> {
  const lists = new Map<string, string[]>([['Nifty 500', Object.keys(stocks)]]);
  for (const [symbol, { indices = [] }] of Object.entries(stocks)) for (const index of indices) lists.set(index, [...(lists.get(index) ?? []), symbol]);
  const member = (symbol: string) => ({ symbol, name: `${symbol} Ltd.`, industry: stocks[symbol]!.industry ?? 'Healthcare', isin: `INE${symbol}` });
  await importLists(db, [...lists].map(([index, symbols]) => ({ index, asOf: TODAY, members: symbols.map(member) })));

  const known = Object.entries(stocks).filter(([, { figures }]) => figures);
  const split = known.map(([symbol, { figures = {}, date = TODAY }]) => {
    const { open = 100, high = 100, low = 100, volume = 1_000, ...rest } = figures;
    const close = rest.close ?? 100;
    return { bar: { symbol, date, open, high, low, close, volume, source: 'test', fetchedAt: new Date(NOW) }, indicator: { ...ALL_BLANK, historyFrom: '2025-01-01', ...rest, symbol, date, close } };
  });
  const dayBefore = split.filter(({ bar }) => bar.date > YESTERDAY && !stocks[bar.symbol]!.hasGap).map(({ bar }) => ({ ...bar, date: YESTERDAY }));
  await db.dailyBar.createMany({ data: [...split.map(({ bar }) => bar), ...dayBefore] });
  await db.indicator.createMany({ data: split.map(({ indicator }) => indicator) });
  await db.syncState.createMany({ data: known.map(([name, { date = TODAY }]) => ({ kind: 'stock', name, coveredFrom: '2025-01-01', coveredTo: date, actionsFrom: '2021-01-01', actionsTo: TODAY })) });
}

export async function parse(db: Db, text: string): Promise<ParsedQuery> {
  const result = parseQuery(text, await loadVocabulary(db));
  if (!result.ok) throw new Error(`${text}: ${result.errors[0]!.message}`);
  return result.query;
}

/** Runs a query on the Nifty 500, unless `more` says otherwise. */
export async function screen(db: Db, query: string | ParsedQuery, { universe = 'nifty500', now = NOW, ...more }: Partial<Omit<ScreenRequest, 'query' | 'universe'>> & { universe?: string; now?: number } = {}): Promise<ScreenResult> {
  const request = { query: typeof query === 'string' ? await parse(db, query) : query, universe: findUniverse(universe)!, columns: ['Close'], sort: DEFAULT_SORT, limit: 500, offset: 0, includeStale: false, ...more };
  return runScreen(db, request, now);
}

export const symbols = ({ rows }: ScreenResult): string[] => rows.map((row) => row.symbol);

/**
 * What a condition means, written a second time without SQL: true, false, or
 * null where it depends on a value that is missing.
 */
export function evaluate(node: Condition, values: Record<string, FieldValue>): boolean | null {
  const decide = (known: (boolean | null)[], deciding: boolean) => (known.includes(deciding) ? deciding : known.includes(null) ? null : !deciding);
  const compareWith = (left: FieldValue, right: FieldValue, test: (a: number, b: number) => boolean) => (left === null || right === null ? null : test(left as number, right as number));
  switch (node.type) {
    case 'and':
      return decide(node.children.map((child) => evaluate(child, values)), false);
    case 'or':
      return decide(node.children.map((child) => evaluate(child, values)), true);
    case 'not': {
      const inner = evaluate(node.child, values);
      return inner === null ? null : !inner;
    }
    case 'compare': {
      if (node.right.type === 'text') {
        const same = hasText(node.left, [node.right], values);
        return same === null || node.operator === '=' ? same : !same;
      }
      const tests = { '>': (a: number, b: number) => a > b, '<': (a: number, b: number) => a < b, '>=': (a: number, b: number) => a >= b, '<=': (a: number, b: number) => a <= b, '=': (a: number, b: number) => a === b, '!=': (a: number, b: number) => a !== b };
      return compareWith(calculate(node.left, values), calculate(node.right, values), tests[node.operator]);
    }
    case 'between': {
      const value = calculate(node.value, values);
      return decide([compareWith(value, calculate(node.low, values), (a, b) => a >= b), compareWith(value, calculate(node.high, values), (a, b) => a <= b)], false);
    }
    case 'in':
      if (node.list[0]!.type === 'text') return hasText(node.value, node.list, values);
      return decide(node.list.map((item) => compareWith(calculate(node.value, values), calculate(item, values), (a, b) => a === b)), true);
  }
}

/** A stock can be in several sectors and indices, so those two fields hold lists. */
function hasText(field: Value, list: Value[], values: Record<string, FieldValue>): boolean | null {
  const own = calculate(field, values);
  return own === null ? null : list.some((item) => [own].flat().includes(calculate(item, values) as string));
}

function calculate(node: Value, values: Record<string, FieldValue>): FieldValue {
  if (node.type === 'number' || node.type === 'text') return node.value;
  if (node.type === 'field') return values[node.name]!;
  const finite = (n: number) => (Number.isFinite(n) ? n : null);
  if (node.type === 'negate') {
    const inner = calculate(node.value, values);
    return inner === null ? null : -(inner as number);
  }
  const [a, b] = [calculate(node.left, values), calculate(node.right, values)] as [number | null, number | null];
  if (a === null || b === null) return null;
  return finite({ '+': a + b, '-': a - b, '*': a * b, '/': a / b }[node.operator]);
}

/**
 * The trend screen as Phase 2 had it, with its SQL written by hand:
 * Price > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70.
 */
export async function trendOfPhase2(db: Db, index: string, day: string) {
  const members = await db.$queryRaw<{ symbol: string; close: number; dma200: number | null; pctFrom52wHigh: number | null; rsi14: number | null; matches: bigint | null }[]>`
    SELECT s.symbol, i.close, i.dma_200 AS dma200, i.pct_from_52w_high AS pctFrom52wHigh, i.rsi_14 AS rsi14,
      i.close > i.dma_200 AND i.pct_from_52w_high > -5 AND i.rsi_14 BETWEEN 50 AND 70 AS matches
    FROM constituent_membership m
    JOIN indices x ON x.id = m.index_id AND x.name = ${index}
    JOIN symbols s ON s.symbol = m.symbol
    LEFT JOIN indicators i ON i.symbol = m.symbol AND i.date = ${day}
    WHERE m.valid_to IS NULL
    ORDER BY i.pct_from_52w_high DESC, s.symbol`;
  const tested = members.filter((row) => row.dma200 !== null && row.pctFrom52wHigh !== null && row.rsi14 !== null);
  const rows = tested.filter((row) => Number(row.matches) === 1).map((row) => [row.symbol, row.close, row.dma200, row.pctFrom52wHigh, row.rsi14]);
  return { rows, tested: tested.length };
}
