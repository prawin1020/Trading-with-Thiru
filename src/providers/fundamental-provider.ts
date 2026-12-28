/** A source of company fundamentals. An interface of a data vendor would be a second one, with its key from the environment. */
export interface FundamentalProvider {
  /** Stored with every snapshot, and shown next to its figures. */
  readonly name: string;
  read(): Promise<FundamentalTable>;
}

/** One table of companies, word for word. What its columns and companies are is decided later. */
export interface FundamentalTable {
  file: string;
  sha256: string;
  /** The figures are made up, and the table says so. */
  synthetic: boolean;
  headings: string[];
  rows: TableRow[];
  /** Lines below the headings that are about no company. */
  skipped: { line: number; text: string; reason: string }[];
}

export interface TableRow {
  /** Where it stands, counted from 1. */
  line: number;
  /** The text of each cell by its heading. */
  cells: Record<string, string>;
}
