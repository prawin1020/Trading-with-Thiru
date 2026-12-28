import type { IsoDate } from '../market/dates.ts';
import type { FundamentalTable, TableRow } from '../providers/fundamental-provider.ts';
import { headingOf, type Column } from './columns.ts';
import { companiesLike, companyNamed, type Likeness } from './company-names.ts';
import type { SymbolMap } from './symbol-map.ts';

export interface KnownStock {
  symbol: string;
  name: string;
  isin: string | null;
  /** Whether the export is meant to cover it. */
  inScope: boolean;
  /** Its newest close up to the day of the export, if there is one from the week before. */
  close: { date: IsoDate; price: number } | null;
}

export interface Line extends TableRow {
  company: string;
  /** The code or the name by which symbol_map.csv can name it. */
  key: string;
  /** What to do with it. See the model FundamentalRow in prisma/schema.prisma. */
  status: 'matched' | 'outside' | 'review' | 'unmatched';
  /** Set as soon as it is known which stock it is, also for one outside the export's index. */
  symbol: string | null;
  /** By what it was found, or why not. */
  reason: string;
  /** What it could be, best first. Only for lines that somebody has to look at. */
  proposals: Likeness[];
}

/** A price further off than this belongs to another company, or to another day. */
export const PRICE_TOLERANCE = 0.2;

/** `unless`: how to put it if that stock turns out to have a line of its own. */
type Verdict = Pick<Line, 'status' | 'symbol' | 'reason'> & { proposals?: Likeness[]; unless?: { symbol: string; reason: string } };

/**
 * Says for each line of an export which stock it is about. A code decides if
 * there is one. A name decides only if it is certain, and everything else is
 * left to a person.
 */
export function matchLines(table: FundamentalTable, columns: Column[], stocks: readonly KnownStock[], map: SymbolMap, scope: string | null): Line[] {
  const bySymbol = new Map(stocks.map((stock) => [stock.symbol, stock]));
  // Two symbols with one ISIN are one company that was renamed. The one in the index counts.
  const byIsin = new Map(stocks.toSorted((a, b) => Number(a.inScope) - Number(b.inScope)).flatMap((stock) => (stock.isin === null ? [] : [[stock.isin, stock]])));
  const [nseColumn, isinColumn, bseColumn, companyColumn, priceColumn] = (['nse', 'isin', 'bse', 'company', 'price'] as const).map((role) => headingOf(columns, role));

  const found = (stock: KnownStock, reason: string): Verdict => {
    const twin = stock.inScope || stock.isin === null ? stock : byIsin.get(stock.isin)!;
    const by = twin === stock ? reason : `${reason}, now ${twin.symbol} by its ISIN`;
    return twin.inScope ? { status: 'matched', symbol: twin.symbol, reason: by } : { status: 'outside', symbol: twin.symbol, reason: `${by}, but it is not in the ${scope}` };
  };

  const judge = (cells: Record<string, string>): Verdict => {
    const cell = (heading: string | undefined) => (heading === undefined ? '' : cells[heading]!.trim());
    const [code, isin, company] = [cell(nseColumn).toUpperCase(), cell(isinColumn).toUpperCase(), cell(companyColumn)];
    const byCode = bySymbol.get(code);
    if (byCode) return found(byCode, `NSE code ${code}`);

    const entry = map.get(code) ?? map.get(company);
    if (entry?.symbol === null) return { status: 'outside', symbol: null, reason: 'left out by symbol_map.csv' };
    if (entry) {
      const stock = bySymbol.get(entry.symbol);
      return stock ? found(stock, `${entry.symbol} by symbol_map.csv`) : { status: 'review', symbol: null, reason: `symbol_map.csv says ${entry.symbol}, which is not in the database` };
    }
    const byNumber = byIsin.get(isin);
    if (byNumber) return found(byNumber, `ISIN ${isin}${code ? `, although its NSE code ${code} is not in the database` : ''}`);

    const ranked = companiesLike(company, stocks);
    const named = companyNamed(ranked);
    if (code || isin || nseColumn !== undefined || isinColumn !== undefined) {
      // The codes say that it is none of the stocks. If the name fits one all the same, a code has probably changed.
      const which = code ? `NSE code ${code}` : isin ? `ISIN ${isin}` : undefined;
      const unknown = which ? `${which} is in none of NSE's index lists` : 'no NSE code, so not listed on NSE';
      if (!named) return { status: 'outside', symbol: null, reason: unknown };
      return { status: 'review', symbol: null, reason: `${which ? unknown : 'no NSE code'}, but the name fits ${named.symbol}`, proposals: ranked.slice(0, 3), unless: { symbol: named.symbol, reason: unknown } };
    }
    if (!named) {
      return ranked.length > 0
        ? { status: 'review', symbol: null, reason: ranked[1] && ranked[1].likeness > ranked[0]!.likeness - 0.05 ? 'the name fits several companies' : 'the name is not close enough to be sure', proposals: ranked.slice(0, 3) }
        : { status: 'unmatched', symbol: null, reason: "no company of NSE's index lists has a name like this" };
    }
    const { close } = bySymbol.get(named.symbol)!;
    const price = Number(cell(priceColumn).replaceAll(',', '') || NaN);
    if (close && Math.abs(price / close.price - 1) > PRICE_TOLERANCE) {
      return { status: 'review', symbol: null, reason: `the name fits ${named.symbol}, but that one closed at ${close.price} on ${close.date} and not near ${price}`, proposals: ranked.slice(0, 3) };
    }
    return found(bySymbol.get(named.symbol)!, named.likeness === 1 ? 'same name' : `shortened name (${named.likeness.toFixed(2)})`);
  };

  const judged = table.rows.map((row) => {
    const text = (heading: string | undefined) => (heading === undefined ? '' : row.cells[heading]!.trim());
    const company = text(companyColumn) || text(nseColumn) || text(isinColumn) || text(bseColumn);
    return { ...row, company, key: text(nseColumn) || company, ...judge(row.cells) };
  });
  const placed = new Set(judged.flatMap(({ status, symbol }) => (status === 'matched' ? symbol! : [])));
  const lines = judged.map(({ unless, proposals = [], ...line }): Line => (unless && placed.has(unless.symbol) ? { ...line, proposals: [], status: 'outside', reason: unless.reason } : { ...line, proposals }));

  // Two different lines for one stock: nobody can say which of them is right.
  for (const same of Map.groupBy(lines.filter(({ status }) => status === 'matched'), ({ symbol }) => symbol).values()) {
    if (same.length === 1) continue;
    const isRepeated = same.every(({ cells }) => JSON.stringify(cells) === JSON.stringify(same[0]!.cells));
    for (const [i, line] of same.entries()) {
      if (isRepeated && i === 0) continue;
      const others = same.filter((other) => other !== line).map((other) => other.line);
      Object.assign(line, isRepeated ? { status: 'outside', reason: `the same as line ${same[0]!.line}` } : { status: 'review', reason: `${line.symbol} stands in line ${others.join(' and ')} as well, with other figures` });
    }
  }
  return lines;
}
