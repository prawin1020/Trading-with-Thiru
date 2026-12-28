import type { Queries } from '../db/client.ts';
import { Prisma } from '../db/generated/client.ts';
import { industryOf, NARROWER_SECTORS } from '../market/sectors.ts';
import type { ArithmeticOperator, Comparator, Condition, Value } from '../query/ast.ts';
import { FIELDS } from '../query/fields.ts';
import { formulaOf } from '../query/formulas.ts';
import { NEWEST_IMPORT } from './fundamentals.ts';

/** The tables that every screen reads: each stock with its newest figures and the bar of the same day. */
export const STOCKS = Prisma.sql`
  FROM symbols s
  LEFT JOIN indicators i ON i.symbol = s.symbol AND i.date = (SELECT max(newest.date) FROM indicators newest WHERE newest.symbol = s.symbol)
  LEFT JOIN daily_bars b ON b.symbol = i.symbol AND b.date = i.date`;

/** Where the fields of docs/FIELDS.md that come from prices and index lists are stored. */
const COLUMNS = new Map([
  ['Symbol', 's.symbol'],
  ['Company Name', 's.name'],
  ['Sector', 's.industry'], // Under NSE's label. See `isOneOf` and `sectorOf`.
  ['Industry', 's.industry'],
  ['Index', '(SELECT json_group_array(x.name) FROM constituent_membership m JOIN indices x ON x.id = m.index_id WHERE m.symbol = s.symbol AND m.valid_to IS NULL)'],
  ['Close', 'i.close'],
  ['Open', 'b.open'],
  ['High', 'b.high'],
  ['Low', 'b.low'],
  ['Volume', 'b.volume'],
  ['Avg Volume 20D', 'i.avg_volume_20d'],
  ['Volume vs 20D Avg', 'i.volume_vs_20d'],
  ['DMA 20', 'i.dma_20'],
  ['DMA 50', 'i.dma_50'],
  ['DMA 100', 'i.dma_100'],
  ['DMA 200', 'i.dma_200'],
  ['EMA 20', 'i.ema_20'],
  ['EMA 50', 'i.ema_50'],
  ['RSI 14', 'i.rsi_14'],
  ['ATR 14', 'i.atr_14'],
  ['Volatility 30D', 'i.volatility_30d'],
  ['52w High', 'i.high_52w'],
  ['52w Low', 'i.low_52w'],
  ['% from 52w High', 'i.pct_from_52w_high'],
  ['% from 52w Low', 'i.pct_from_52w_low'],
  ['Return 1D', 'i.ret_1d'],
  ['Return 1W', 'i.ret_1w'],
  ['Return 1M', 'i.ret_1m'],
  ['Return 3M', 'i.ret_3m'],
  ['Return 6M', 'i.ret_6m'],
  ['Return YTD', 'i.ret_ytd'],
  ['Return 1Y', 'i.ret_1y'],
  ['Return 3Y', 'i.ret_3y'],
  ['Return 5Y', 'i.ret_5y'],
  ['RS vs Nifty 3M', 'i.rs_nifty_3m'],
  ['RS vs Nifty 6M', 'i.rs_nifty_6m'],
]);

const promised = FIELDS.filter(({ available, formula }) => available === 'true' && !formula).map(({ name }) => name);
const mismatch = [...promised.filter((name) => !COLUMNS.has(name)), ...[...COLUMNS.keys()].filter((name) => !promised.includes(name))];
if (mismatch.length > 0) throw new Error(`docs/FIELDS.md and src/screen/compile.ts disagree about what is available: ${mismatch.join(', ')}`);

/** A field's value as SQL. Its text comes from this file and from docs/FIELDS.md, never from a query. */
export function columnOf(name: string): Prisma.Sql {
  const formula = formulaOf(name);
  if (formula) return compute(formula);
  const column = COLUMNS.get(name);
  if (column) return Prisma.raw(column);
  const field = FIELDS.find((one) => one.name === name && one.source === 'Fundamental');
  if (!field) throw new Error(`There is no column for the field ${name}`);
  const value = Prisma.raw(field.unit === 'text' ? 'v.text' : 'v.number');
  return Prisma.sql`(SELECT ${value} FROM fundamental_values v WHERE v.snapshot_id = ${NEWEST_IMPORT} AND v.symbol = s.symbol AND v.field = ${name})`;
}

/** The fields from prices that no stock has a value for yet, such as Return 5Y before five years are loaded. */
export async function fieldsWithoutValues(db: Queries): Promise<string[]> {
  const names = FIELDS.filter(({ available, unit }) => available === 'true' && unit !== 'text').map(({ name }) => name);
  const counts = names.map((name, i) => Prisma.sql`count(${columnOf(name)}) AS ${Prisma.raw(`count_${i}`)}`);
  const [row] = await db.$queryRaw<Record<string, bigint>[]>`SELECT ${Prisma.join(counts)} ${STOCKS}`;
  return names.filter((_, i) => row![`count_${i}`] === 0n);
}

/** The name under which `indicators.unadjusted_fields` lists a stored field. */
export const storedName = (field: string): string | undefined => /^i\.(\w+)$/.exec(COLUMNS.get(field) ?? '')?.[1];

const COMPARE: Record<Comparator, Prisma.Sql> = { '>': Prisma.raw('>'), '<': Prisma.raw('<'), '>=': Prisma.raw('>='), '<=': Prisma.raw('<='), '=': Prisma.raw('='), '!=': Prisma.raw('<>') };
const CALCULATE: Record<ArithmeticOperator, Prisma.Sql> = { '+': Prisma.raw('+'), '-': Prisma.raw('-'), '*': Prisma.raw('*'), '/': Prisma.raw('/') };

/**
 * A condition as SQL over the tables of STOCKS: 1 if a stock meets it, 0 if not,
 * and null if that depends on a figure the stock lacks.
 *
 * Whatever comes from the query is a bound parameter. The rest is fixed text
 * from this file, chosen by looking it up.
 */
export function compile(node: Condition): Prisma.Sql {
  switch (node.type) {
    case 'and':
      return Prisma.join(node.children.map(compile), ' AND ', '(', ')');
    case 'or':
      return Prisma.join(node.children.map(compile), ' OR ', '(', ')');
    case 'not':
      return Prisma.sql`(NOT ${compile(node.child)})`;
    case 'compare':
      if (node.right.type === 'text') {
        const same = isOneOf(node.left, [node.right]);
        return node.operator === '=' ? same : Prisma.sql`(NOT ${same})`;
      }
      return Prisma.sql`(${compute(node.left)} ${COMPARE[node.operator]} ${compute(node.right)})`;
    case 'between':
      return Prisma.sql`(${compute(node.value)} BETWEEN ${compute(node.low)} AND ${compute(node.high)})`;
    case 'in':
      if (node.list[0]?.type === 'text') return isOneOf(node.value, node.list);
      return Prisma.sql`(${compute(node.value)} IN (${Prisma.join(node.list.map(compute))}))`;
  }
}

function compute(node: Value): Prisma.Sql {
  switch (node.type) {
    case 'number':
      return Prisma.sql`${node.value}`;
    case 'field':
      return columnOf(node.name);
    case 'negate':
      return Prisma.sql`(-${compute(node.value)})`;
    case 'arithmetic':
      return Prisma.sql`(${compute(node.left)} ${CALCULATE[node.operator]} ${compute(node.right)})`; // Dividing by zero gives null.
    case 'text':
      throw new Error('A text cannot be calculated with');
  }
}

/** Whether a text field has one of these values. */
function isOneOf(field: Value, list: Value[]): Prisma.Sql {
  if (field.type !== 'field') throw new Error('Only a field can be compared with a text');
  const values = textsIn(list);
  if (field.name === 'Index') return isMember(values);
  if (field.name !== 'Sector') return Prisma.sql`(${columnOf(field.name)} IN (${Prisma.join(values)}))`;

  const indices = narrowerIndices(values);
  const industries = values.filter((value) => !NARROWER_SECTORS.some(({ sector }) => sector === value)).map(industryOf);
  const parts = [];
  if (industries.length > 0) parts.push(Prisma.sql`s.industry IN (${Prisma.join(industries)})`);
  if (indices.length > 0) parts.push(isMember(indices));
  return Prisma.join(parts, ' OR ', '(', ')');
}

/** Whether a stock is in one of these indices now. */
export const isMember = (indices: string[]): Prisma.Sql =>
  Prisma.sql`EXISTS (SELECT 1 FROM constituent_membership m JOIN indices x ON x.id = m.index_id WHERE m.symbol = s.symbol AND m.valid_to IS NULL AND x.name IN (${Prisma.join(indices)}))`;

/** The indices whose member lists a condition needs, so that a list that is not loaded can be told from one without matches. */
export function indicesIn(node: Condition): string[] {
  if (node.type === 'and' || node.type === 'or') return node.children.flatMap(indicesIn);
  if (node.type === 'not') return indicesIn(node.child);
  if (node.type === 'between') return [];
  const field = node.type === 'in' ? node.value : node.left;
  const values = textsIn(node.type === 'in' ? node.list : [node.right]);
  if (field.type !== 'field') return [];
  if (field.name === 'Index') return values;
  return field.name === 'Sector' ? narrowerIndices(values) : [];
}

const textsIn = (list: Value[]) => list.flatMap((item) => (item.type === 'text' ? item.value : []));
const narrowerIndices = (sectors: string[]) => NARROWER_SECTORS.filter(({ sector }) => sectors.includes(sector)).map(({ index }) => index);
