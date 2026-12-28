import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parse } from 'csv-parse/sync';
import { headingOf, isHeadingLine, readHeadings } from '../fundamentals/columns.ts';
import type { FundamentalProvider, FundamentalTable, TableRow } from './fundamental-provider.ts';

/**
 * A file that was exported from Screener.in, or a table copied from one of its
 * pages and saved as CSV. The first has codes for each company, the second only
 * a shortened name.
 */
export class ScreenerCsv implements FundamentalProvider {
  readonly name = 'Screener.in CSV export';

  constructor(private readonly path: string) {}

  async read(): Promise<FundamentalTable> {
    try {
      return parseExport(readFileSync(this.path, 'utf8'), basename(this.path));
    } catch (error) {
      throw new Error(`${this.path} cannot be used: ${(error as Error).message}`);
    }
  }
}

/** Made-up figures carry this word above their headings or as a cell of their own, so that it survives a spreadsheet. */
const SYNTHETIC = 'SYNTHETIC';

export function parseExport(text: string, file: string): FundamentalTable {
  if (text.startsWith('PK') || text.includes('\0')) throw new Error('it is not a text file. Open it in Excel and save it as CSV');
  if (/^\s*</.test(text)) throw new Error('it is a web page and not a CSV file');
  const lines = readLines(text);
  const at = lines.findIndex(({ cells }) => isHeadingLine(cells));
  if (at === -1) {
    const first = lines.find(({ cells }) => !cells[0]?.startsWith('#'))?.cells.join(', ').slice(0, 200) ?? 'nothing';
    throw new Error(`no line has the headings of an export, such as Name, NSE Code and ROCE. Its first line is: ${first}`);
  }

  const headings = lines[at]!.cells;
  const twice = headings.find((heading, i) => heading !== '' && headings.indexOf(heading) !== i);
  if (twice !== undefined) throw new Error(`the heading "${twice}" stands there twice`);
  const company = headingOf(readHeadings(headings), 'company');

  const rows: TableRow[] = [];
  const skipped: FundamentalTable['skipped'] = [];
  for (const { line, cells } of lines.slice(at + 1)) {
    const row = { line, cells: Object.fromEntries(headings.flatMap((heading, i) => (heading === '' ? [] : [[heading, cells[i] ?? '']]))) };
    const skip = (reason: string) => skipped.push({ line, text: cells.filter(Boolean).join(', ').slice(0, 80), reason });
    if (isHeadingLine(cells)) skip('the headings once more'); // Screener's pages repeat them within a long table.
    else if (company !== undefined && /^median\b/i.test(row.cells[company]!)) skip('a median and not a company');
    else if (cells.length > headings.length && cells.slice(headings.length).some(Boolean)) throw new Error(`line ${line} has ${cells.length} cells, but there are only ${headings.length} headings`);
    else rows.push(row);
  }
  if (rows.length === 0) throw new Error('there is no company below its headings');
  const synthetic = lines.some(({ cells }, i) => (i < at ? cells.join(' ').includes(SYNTHETIC) : cells.includes(SYNTHETIC)));
  return { file, sha256: createHash('sha256').update(text).digest('hex'), synthetic, headings: headings.filter(Boolean), rows, skipped };
}

function readLines(text: string): { line: number; cells: string[] }[] {
  // Copied from a page, the cells are divided by tabs.
  const sample = text.split(/\r?\n/).find((line) => line.trim() !== '' && !line.replace(/^\uFEFF/, '').startsWith('#')) ?? '';
  const delimiter = ['\t', ';', ','].find((sign) => sample.split(sign).length > 2) ?? ',';
  const options = { bom: true, delimiter, record_delimiter: '\n', trim: true, skip_empty_lines: true, relax_column_count: true, relax_quotes: true, info: true } as const;
  const records = parse(text.replace(/\r\n?/g, '\n'), options) as unknown as { record: string[]; info: { lines: number } }[];
  // Taken from a page, M&M can come as M&amp;M.
  return records.map(({ record, info }) => ({ line: info.lines, cells: record.map((cell) => cell.replaceAll('&amp;', '&')) })).filter(({ cells }) => cells.some((cell) => cell !== ''));
}
