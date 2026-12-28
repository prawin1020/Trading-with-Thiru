import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import { inProject } from '../paths.ts';
import type { Line } from './match.ts';

export const SYMBOL_MAP = inProject('data', 'fundamentals', 'symbol_map.csv');

const HEAD = ['In the export', 'NSE symbol'];
/** Written in place of a symbol, it says that the company is left out on purpose. */
const LEAVE_OUT = '-';

/** What a person decided about names and codes that the importer could not place. */
export class SymbolMap {
  private readonly entries: Map<string, { symbol: string | null }>;

  constructor(entries: Iterable<readonly [string, string]> = []) {
    this.entries = new Map([...entries].map(([name, symbol]) => [keyOf(name), { symbol: symbol === LEAVE_OUT ? null : symbol.toUpperCase() }]));
  }

  /** By a company's name or NSE code. The symbol is null for one that is to be left out. */
  get(text: string): { symbol: string | null } | undefined {
    return text === '' ? undefined : this.entries.get(keyOf(text));
  }

  get size(): number {
    return this.entries.size;
  }
}

const keyOf = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

export function readSymbolMap(path = SYMBOL_MAP): SymbolMap {
  if (!existsSync(path)) return new SymbolMap();
  const rows = parse(readFileSync(path, 'utf8'), { bom: true, trim: true, skip_empty_lines: true, relax_column_count: true, info: true }) as unknown as { record: string[]; info: { lines: number } }[];
  const lines = rows.filter(({ record }) => !record[0]!.startsWith('#') && record[0] !== HEAD[0]);
  const seen = new Map<string, number>();
  for (const { record: [name, symbol = ''], info } of lines) {
    const fail = (what: string) => new Error(`${path}, line ${info.lines}: ${what}`);
    if (!name || !/^([A-Z0-9&-]+)$/i.test(symbol)) throw fail(`expected a company and its NSE symbol, or - to leave it out, but it says "${name}" and "${symbol}"`);
    if (seen.has(keyOf(name))) throw fail(`"${name}" stands in line ${seen.get(keyOf(name))} already`);
    seen.set(keyOf(name), info.lines);
  }
  return new SymbolMap(lines.map(({ record }) => [record[0]!, record[1]!] as const));
}

/** Lists what somebody has to look at, in the form of symbol_map.csv, so that a finished line can be copied there. */
export function writeUnmatched(lines: Line[], path: string): number {
  const open = lines.filter(({ status }) => status === 'review' || status === 'unmatched');
  const rows = open.map(({ key, line, status, reason, proposals }) => [key, '', status, String(line), proposals.map(({ symbol, name, likeness }) => `${symbol} (${name}, ${likeness.toFixed(2)})`).join('; '), reason]);
  writeFileSync(path, [[...HEAD, 'Status', 'Line', 'Could be', 'Why'], ...rows].map((row) => row.map(cell).join(',')).join('\n') + '\n');
  return open.length;
}

const cell = (text: string) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
