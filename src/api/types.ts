/**
 * What the API answers, as JSON. The handlers are checked against these types
 * and the pages read only through them, so neither can know a field that the
 * other does not.
 */
import type { IsoDate } from '../market/dates.ts';
import type { Query } from '../query/ast.ts';
import type { FieldValue, Sort } from '../screen/engine.ts';
import type { Problem } from '../screen/request.ts';

export type { FieldValue, IsoDate, Query, Sort };

/** One thing that is wrong. A mistake in a query also has its position, what was expected and a suggestion. */
export type ApiError = Problem | { code: string; in?: string; message: string; suggestion?: string };

/** The export that all fundamental figures of an answer are from. */
export interface FundamentalsInfo {
  /** The day the export was made. The prices have a date of their own. */
  as_of: IsoDate;
  source: string;
  /** SYNTHETIC FIXTURE: the figures are made up, for tests. */
  badge: 'SNAPSHOT' | 'SYNTHETIC FIXTURE';
  synthetic: boolean;
  /** The index that the export is meant to cover, or null for every stock. */
  scope: string | null;
  /** How many stocks have figures from it. */
  stocks: number;
  imported_at: string;
}

/** Part of every answer with market data. */
export interface Labels {
  /** The day of the prices. */
  data_as_of: IsoDate;
  /** Null: no export was imported yet. */
  fundamentals: FundamentalsInfo | null;
  sources: { provider: string; badge: 'EOD'; as_of_date: IsoDate; first_fetched_at: string; last_fetched_at: string }[];
  survivorship_bias: { members_known_since: IsoDate; note: string };
  disclaimer: string;
}

export interface Row {
  symbol: string;
  company: string | null;
  /** The sector label that a condition such as Sector = Healthcare tests, not an index. */
  sector: string | null;
  as_of_date: IsoDate | null;
  stale: boolean;
  values: Record<string, FieldValue>;
  notes: string[];
}

export interface Excluded {
  stale: number;
  missing_data: Record<string, number>;
  /** The same counts divided by reason. */
  missing_data_reasons: Record<string, Record<string, number>>;
  no_result: number;
  details: { reason: string; stale: boolean; as_of_date: IsoDate | null; symbols: string[] }[];
}

export interface ScreenAnswer extends Labels {
  rows: Row[];
  total_matched: number;
  total_tested: number;
  excluded: Excluded;
  query_canonical: string;
  ast: Query;
  universe: { id: string; name: string; stocks: number };
  columns: string[];
  sort: Sort;
  limit: number;
  offset: number;
  include_stale: boolean;
  warnings: string[];
  took_ms: number;
}

export interface ValidationAnswer {
  valid: boolean;
  runnable: boolean;
  query_canonical: string | null;
  ast: Query | null;
  errors: ApiError[];
}

export interface FieldInfo {
  name: string;
  aliases: string[];
  type: 'number' | 'text';
  unit: string;
  source: string;
  available_now: boolean;
  /** For a percentage that goes up or down. Only a change is good or bad news, and a distance is not. */
  sign?: 'change' | 'distance';
  /** Set if a column of the field would be empty. */
  unavailable_because?: string;
  /** What to know before using it: "snapshot", "period unknown" or "not verified". */
  label?: string;
  /** How it is worked out from other fields. */
  formula?: string;
  meaning: string;
  /** Every value of a field with a fixed set of them. */
  values?: string[];
}

export interface FieldsAnswer {
  fields: FieldInfo[];
  operators: { number: string[]; text: string[]; arithmetic: string[]; logic: string[] };
}

export interface UniverseInfo {
  id: string;
  name: string;
  stocks: number;
  stale: number;
  members_as_of: IsoDate | null;
}

export interface UniversesAnswer extends Labels {
  universes: UniverseInfo[];
  warnings: string[];
}

export interface IndexInfo {
  index: string;
  as_of_date: IsoDate;
  values: Record<string, FieldValue>;
  high_52w_on: IsoDate;
  /** What to know about its figures, such as another 52-week high in NSE's live feed. */
  notes: string[];
}

export interface SectorInfo extends IndexInfo {
  rank: number;
  sector: string;
  universe: string;
  sub_sectors: IndexInfo[];
  stocks: Row[];
  total_ranked: number;
  total_stocks: number;
  excluded?: Excluded;
  /** Why it has no stocks. */
  blocked?: string;
}

export interface SectorLeadersAnswer extends Labels {
  sectors: SectorInfo[];
  not_ranked: { sector: string; reason: string }[];
  top: number;
  query_canonical: string;
  sort: Sort;
  warnings: string[];
}

export interface HistoryAnswer extends Labels {
  symbol: string;
  company: string | null;
  sector: string | null;
  as_of_date: IsoDate | null;
  stale: boolean;
  history_from: IsoDate | null;
  days: number;
  prices: { date: IsoDate; close: number; dma_50: number | null; dma_200: number | null }[];
  corporate_actions: { ex_date: IsoDate; type: string; purpose: string }[];
  adjustments: { ex_date: IsoDate; status: string; factor: number | null; reason: string }[];
  notes: string[];
}

export interface SavedScreenInfo {
  id: number;
  slug: string | null;
  prebuilt: boolean;
  name: string;
  description: string | null;
  query: string;
  query_canonical: string;
  ast: Query;
  universe: string;
  columns: string[] | null;
  sort: Sort | null;
  limit: number | null;
  runnable: boolean;
  fields_without_data: string[];
  /** A condition that is left out of the query until its field has data. */
  pending: string | null;
  created_at: string;
  updated_at: string;
}

export interface ScreensAnswer {
  screens: SavedScreenInfo[];
}
