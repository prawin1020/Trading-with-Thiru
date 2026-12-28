import { FIELDS } from '../query/fields.ts';
import { headingOf, type Column } from './columns.ts';
import { companiesLike } from './company-names.ts';
import { PRICE_TOLERANCE, type KnownStock, type Line } from './match.ts';

/** Something to look at before trusting a line. The figure is stored and used all the same. */
export interface Flag {
  line: number;
  symbol: string | null;
  /** Null: it is about the whole line. Two names joined by " + ": about both. */
  field: string | null;
  detail: string;
}

export type Figures = Map<string, number | string>;

/** Limits that a sound figure does not cross. docs/FUNDAMENTALS.md has the same table. */
export const LIMITS: Record<string, { from: number; to: number }> = {
  'Market Capitalization': { from: 1, to: Infinity },
  'Price to Earning': { from: 1, to: 1_000 },
  'Industry PE': { from: 1, to: 1_000 },
  'Dividend yield': { from: 0, to: 20 },
  Debt: { from: 0, to: Infinity },
  'Face value': { from: 0.1, to: Infinity },
  'Promoter holding': { from: 0, to: 100 },
  'FII holding': { from: 0, to: 100 },
  'DII holding': { from: 0, to: 100 },
  'Pledged percentage': { from: 0, to: 100 },
  'Delivery % 1M': { from: 0, to: 100 },
};

/** Fields without natural limits. Here the other companies show what is usual. */
export const COMPARED = ['Altman Z Score', 'Current ratio', 'Leverage', 'Financial leverage'];
const ENOUGH_TO_COMPARE = 20;
const FAR_OUT = 10;

const HOLDINGS = ['Promoter holding', 'FII holding', 'DII holding'];
const SHARES = 'Number of equity shares';
const units = new Map(FIELDS.map(({ name, unit }) => [name, unit]));

/** Null for a blank cell, and undefined for one that is no number. */
export function readNumber(text: string): number | null | undefined {
  const plain = text.replace(/[,₹%\s]/g, '').replace('−', '-');
  if (/^(|-|—|–|n\/?a|nan|none|null)$/i.test(plain)) return null;
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(plain) ? Number(plain) : undefined;
}

export interface Checked {
  /** The figures of each line that was matched to a stock, by the number of the line. */
  figures: Map<number, Figures>;
  flags: Flag[];
  /** What was found out about the file as a whole. */
  remarks: string[];
}

/** Reads the figures of every line, and flags what looks wrong. */
export function checkLines(lines: Line[], columns: Column[], stocks: readonly KnownStock[]): Checked {
  const bySymbol = new Map(stocks.map((stock) => [stock.symbol, stock]));
  const figures = new Map<number, Figures>();
  const flags: Flag[] = [];
  const remarks: string[] = [];
  const show = (value: number) => value.toLocaleString('en-IN', { maximumFractionDigits: 2 });

  for (const line of lines) {
    const own: Figures = new Map();
    const flag = (field: string | null, detail: string) => void flags.push({ line: line.line, symbol: line.symbol, field, detail });
    for (const { heading, field } of columns) {
      if (field === null) continue;
      const text = line.cells[heading]!.trim();
      if (units.get(field) === 'text') {
        if (text !== '' && text !== '-') own.set(field, text);
        continue;
      }
      const value = readNumber(text);
      if (value === undefined) flag(field, `${field} says "${text.slice(0, 40)}", which is no number and counts as blank`);
      else if (value !== null) own.set(field, value);
    }
    figures.set(line.line, own);

    for (const [field, { from, to }] of Object.entries(LIMITS)) {
      const value = own.get(field) as number | undefined;
      if (value !== undefined && (value < from || value > to)) flag(field, `${field} is ${show(value)}, and ${value < from ? `below ${show(from)}` : `above ${show(to)}`} is hardly possible`);
    }
    const held = HOLDINGS.filter((field) => own.has(field));
    const sum = held.reduce((total, field) => total + (own.get(field) as number), 0);
    if (sum > 100.5) flag(held.join(' + '), `${held.join(' and ')} add up to ${show(sum)}%`);
    flags.push(...identityFlags(line, columns, bySymbol.get(line.symbol ?? '')));
  }

  for (const field of COMPARED) flags.push(...outliers(lines, figures, field, show));
  remarks.push(...countSharesInCrores(lines, columns, figures, flags));
  const order = new Map(lines.map(({ line }, i) => [line, i]));
  return { figures, flags: flags.sort((a, b) => order.get(a.line)! - order.get(b.line)!), remarks };
}

/** Whether the rest of the line fits the stock that its code stands for. */
function identityFlags(line: Line, columns: Column[], stock: KnownStock | undefined): Flag[] {
  if (!stock || line.status !== 'matched') return [];
  const flag = (detail: string): Flag => ({ line: line.line, symbol: line.symbol, field: null, detail });
  const cell = (role: 'company' | 'isin' | 'price') => line.cells[headingOf(columns, role) ?? '']?.trim() ?? '';
  const [name, isin, price] = [cell('company'), cell('isin').toUpperCase(), readNumber(cell('price'))];
  return [
    ...(name && companiesLike(name, [stock]).length === 0 ? [flag(`The export calls it "${name}", but ${stock.symbol} is ${stock.name}`)] : []),
    ...(isin && stock.isin && isin !== stock.isin ? [flag(`The export gives the ISIN ${isin}, but ${stock.symbol} has ${stock.isin}`)] : []),
    ...(price && stock.close && Math.abs(price / stock.close.price - 1) > PRICE_TOLERANCE ? [flag(`The export has a price of ${price}, but ${stock.symbol} closed at ${stock.close.price} on ${stock.close.date}. It may be another company or another day`)] : []),
  ];
}

/** Values that lie ten times as far outside the middle half of all companies as that half is wide. */
function outliers(lines: Line[], figures: Map<number, Figures>, field: string, show: (value: number) => string): Flag[] {
  const known = lines.flatMap(({ line, symbol }) => {
    const value = figures.get(line)!.get(field);
    return typeof value === 'number' ? [{ line, symbol, value }] : [];
  });
  if (known.length < ENOUGH_TO_COMPARE) return [];
  const sorted = known.map(({ value }) => value).sort((a, b) => a - b);
  const at = (share: number) => sorted[Math.floor(share * (sorted.length - 1))]!;
  const [low, middle, high] = [at(0.25), at(0.5), at(0.75)];
  const reach = FAR_OUT * (high - low);
  return known.filter(({ value }) => reach > 0 && (value > high + reach || value < low - reach)).map(({ line, symbol, value }) => ({ line, symbol, field, detail: `${field} is ${show(value)}, far from the usual ${show(middle)}` }));
}

/** Shares times price is the market capitalization. That tells whether the shares are counted one by one or in crores, which is how they are stored. */
function countSharesInCrores(lines: Line[], columns: Column[], figures: Map<number, Figures>, flags: Flag[]): string[] {
  const priceHeading = headingOf(columns, 'price');
  if (priceHeading === undefined || !columns.some(({ field }) => field === SHARES)) return [];
  const known = lines.flatMap(({ line, symbol, cells }) => {
    const [shares, cap, price] = [figures.get(line)!.get(SHARES), figures.get(line)!.get('Market Capitalization'), readNumber(cells[priceHeading]!)];
    return typeof shares === 'number' && typeof cap === 'number' && price && cap > 0 && shares > 0 ? [{ line, symbol, shares, ratio: (shares * price) / cap }] : [];
  });
  if (known.length === 0) return [];
  const middle = known.map(({ ratio }) => ratio).sort((a, b) => a - b)[Math.floor(known.length / 2)]!;
  const scale = middle > 1e6 ? 1e7 : 1;
  if (scale > 1) for (const { line, shares } of known) figures.get(line)!.set(SHARES, shares / scale);
  for (const { line, symbol, ratio } of known) {
    if (ratio / scale < 0.8 || ratio / scale > 1.25) flags.push({ line, symbol, field: SHARES, detail: `Number of equity shares times the price is ${(ratio / scale).toFixed(2)} times the market capitalization, and not about the same` });
  }
  return [`${SHARES}: ${scale > 1 ? 'counted one by one in the file, stored in crores' : 'in crores'}, as shares times price shows`];
}
