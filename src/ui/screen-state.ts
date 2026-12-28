import type { Sort } from '../api/types.ts';

/** Everything that makes up a screen on the page. It lives in the address, so that a link brings back the same screen. */
export interface ScreenState {
  query: string;
  universe: string;
  /** Null: those that the API chooses to fit the query. */
  columns: string[] | null;
  /** Null: nearest to the 52-week high first. */
  sort: Sort | null;
  limit: number | null;
  includeStale: boolean;
  /** The saved screen it began with. */
  screen: string | null;
  /** The stock in the drawer. */
  stock: string | null;
}

export const FIRST_SCREEN: ScreenState = {
  query: 'Close > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70',
  universe: 'nifty500',
  columns: null,
  sort: null,
  limit: null,
  includeStale: false,
  screen: null,
  stock: null,
};

/** The names are those of the API where it has one. No field name has a comma in it. */
export function readState(params: Pick<URLSearchParams, 'get'>): ScreenState {
  const columns = params.get('columns')?.split(',').map((name) => name.trim()).filter(Boolean);
  const sort = params.get('sort');
  const limit = Number(params.get('limit'));
  return {
    query: params.get('query') ?? FIRST_SCREEN.query,
    universe: params.get('universe') ?? FIRST_SCREEN.universe,
    columns: columns?.length ? columns : null,
    sort: sort ? { field: sort, direction: params.get('direction') === 'asc' ? 'asc' : 'desc' } : null,
    limit: Number.isInteger(limit) && limit >= 1 && limit <= 500 ? limit : null,
    includeStale: params.get('include_stale') === 'true',
    screen: params.get('screen') || null,
    stock: params.get('stock') || null,
  };
}

/** Only what differs from the first screen, so that addresses stay short. */
export function writeState(state: ScreenState): string {
  const params = new URLSearchParams();
  if (state.query !== FIRST_SCREEN.query) params.set('query', state.query);
  if (state.universe !== FIRST_SCREEN.universe) params.set('universe', state.universe);
  if (state.columns) params.set('columns', state.columns.join(','));
  if (state.sort) {
    params.set('sort', state.sort.field);
    if (state.sort.direction === 'asc') params.set('direction', 'asc');
  }
  if (state.limit) params.set('limit', String(state.limit));
  if (state.includeStale) params.set('include_stale', 'true');
  if (state.screen) params.set('screen', state.screen);
  if (state.stock) params.set('stock', state.stock);
  return params.size > 0 ? `?${params}` : '';
}
