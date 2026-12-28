import type { Db } from '../src/db/client.ts';
import { planImport, saveImport, type ImportOptions, type ImportPlan } from '../src/fundamentals/import.ts';
import { SymbolMap } from '../src/fundamentals/symbol-map.ts';
import { parseExport } from '../src/providers/screener-csv.ts';
import { NOW, TODAY } from './screen-fixture.ts';

export const SOURCE = 'Screener.in CSV export';
export const SYNTHETIC_LINE = '# SYNTHETIC - NOT REAL FUNDAMENTALS - DO NOT USE FOR DECISIONS';

/** A file with one line for each company. What is left out stays blank. */
export function exportOf(companies: Record<string, string | number>[], heading = 'NSE Code'): string {
  const headings = [...new Set([heading, ...companies.flatMap((company) => Object.keys(company))])];
  return [headings, ...companies.map((company) => headings.map((name) => company[name] ?? ''))].map((cells) => cells.map((cell) => (String(cell).includes(',') ? `"${cell}"` : cell)).join(',')).join('\n');
}

export const planOf = (db: Db, text: string, { asOf = TODAY, scope = 'Nifty 500', map = new SymbolMap() }: Partial<ImportOptions> = {}): Promise<ImportPlan> =>
  planImport(db, SOURCE, parseExport(text, 'test.csv'), { asOf, scope, map });

/** Imports a file as the command does. */
export async function importText(db: Db, text: string, options?: Partial<ImportOptions>): Promise<number> {
  return saveImport(db, await planOf(db, text, options), NOW);
}
