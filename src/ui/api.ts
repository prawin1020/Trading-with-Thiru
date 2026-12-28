'use client';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiError, FieldInfo, FieldsAnswer, HistoryAnswer, Row, SavedScreenInfo, ScreenAnswer, ScreensAnswer, SectorLeadersAnswer, UniversesAnswer, ValidationAnswer } from '../api/types.ts';
import type { ScreenState } from './screen-state.ts';

/** The API refused a request. It always says why. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly errors: ApiError[];

  constructor(status: number, errors: ApiError[]) {
    super(errors[0]!.message);
    this.status = status;
    this.errors = errors;
  }
}

async function request<T>(method: string, path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch {
    throw new ApiFailure(0, [{ code: 'UNREACHABLE', message: 'The server does not answer. Is it still running?', suggestion: 'Start it with: npm start' }]);
  }
  if (response.status === 204) return undefined as T;
  const answer: (T & { errors?: ApiError[] }) | undefined = await response.json().catch(() => undefined);
  if (response.ok && answer) return answer;
  throw new ApiFailure(response.status, answer?.errors ?? [{ code: 'UNEXPECTED', message: `The server answered with status ${response.status} and no explanation` }]);
}

/** Any error as the list that the API would send. */
export const errorsOf = (error: unknown): ApiError[] => (error instanceof ApiFailure ? error.errors : [{ code: 'UNEXPECTED', message: String(error) }]);

/** The parts of the state that decide which rows there are. */
export type ScreenRequest = Pick<ScreenState, 'query' | 'universe' | 'columns' | 'sort' | 'limit' | 'includeStale'>;

const MOST_ROWS = 500; // In one answer of the API.

const fetchRows = ({ query, universe, columns, sort, limit, includeStale }: ScreenRequest, offset: number) =>
  request<ScreenAnswer>('POST', '/api/screen', { query, universe, columns, sort, limit: limit ?? MOST_ROWS, offset, include_stale: includeStale });

/** The rows of a screen, page by page. While new ones load, the old ones stay. */
export function useScreen(screen: ScreenRequest | undefined) {
  return useInfiniteQuery({
    queryKey: ['screen', screen],
    queryFn: ({ pageParam }) => fetchRows(screen!, pageParam),
    enabled: screen !== undefined,
    initialPageParam: 0,
    getNextPageParam: (page: ScreenAnswer) => (screen?.limit === null && page.offset + page.rows.length < page.total_matched ? page.offset + page.rows.length : undefined),
    placeholderData: keepPreviousData,
  });
}

/** Every matching row, also those that are not on the page yet. */
export async function fetchAllRows(screen: ScreenRequest): Promise<{ first: ScreenAnswer; rows: Row[] }> {
  const first = await fetchRows(screen, 0);
  const rows = [...first.rows];
  while (screen.limit === null && rows.length < first.total_matched) {
    const next = await fetchRows(screen, rows.length);
    if (next.rows.length === 0) break;
    rows.push(...next.rows);
  }
  return { first, rows };
}

/** How many stocks of the Nifty 500 carry a sector label, stale ones included, as an index counts its members. */
export function useSectorLabelCount(sectorQuery: string, universe: string) {
  return useQuery({
    queryKey: ['sector label count', sectorQuery, universe],
    queryFn: () => request<ScreenAnswer>('POST', '/api/screen', { query: sectorQuery, universe, limit: 1, include_stale: true }),
    select: (answer) => answer.total_matched,
  });
}

/** How many stocks a saved screen finds. Nothing is asked for one that cannot run. */
export function useMatchCount({ query, universe, runnable }: SavedScreenInfo) {
  return useQuery({
    queryKey: ['match count', query, universe],
    queryFn: () => request<ScreenAnswer>('POST', '/api/screen', { query, universe, limit: 1 }),
    select: (answer) => answer.total_matched,
    enabled: runnable,
  });
}

/** What the API makes of a query, without running it. Until it answers, `data` can still be about the query before, so it says which. */
export function useValidation(query: string) {
  return useQuery({
    queryKey: ['validate', query],
    queryFn: async () => ({ query, ...(await request<ValidationAnswer>('POST', '/api/screen/validate', { query })) }),
    enabled: query.trim() !== '',
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
}

/** Reads a formula such as "2 * Avg Volume 20D" by asking for the condition "formula > 0". */
export const readFormula = (formula: string): Promise<ValidationAnswer> => request('POST', '/api/screen/validate', { query: `${formula} > 0` });

export const useFields = () => useQuery({ queryKey: ['fields'], queryFn: () => request<FieldsAnswer>('GET', '/api/fields') });
export const useUniverses = () => useQuery({ queryKey: ['universes'], queryFn: () => request<UniversesAnswer>('GET', '/api/universes') });
export const useSectorLeaders = () => useQuery({ queryKey: ['sector-leaders'], queryFn: () => request<SectorLeadersAnswer>('GET', '/api/sector-leaders?top=3') });
export const useScreens = () => useQuery({ queryKey: ['screens'], queryFn: () => request<ScreensAnswer>('GET', '/api/screens') });

export const useHistory = (symbol: string, days: number) =>
  useQuery({ queryKey: ['history', symbol, days], queryFn: () => request<HistoryAnswer>('GET', `/api/stock/${encodeURIComponent(symbol)}/history?days=${days}`), placeholderData: (previous, query) => (query?.queryKey[1] === symbol ? previous : undefined) });

/** What can be kept of a screen. */
export type ScreenParts = Partial<Pick<SavedScreenInfo, 'name' | 'description' | 'query' | 'universe' | 'columns' | 'sort' | 'limit'>>;

/** Saving, changing, copying and deleting. The list is read again after each. */
export function useScreenChanges() {
  const client = useQueryClient();
  const change = <Input, Output>(run: (input: Input) => Promise<Output>) => ({ mutationFn: run, onSuccess: () => client.invalidateQueries({ queryKey: ['screens'] }) });
  return {
    create: useMutation(change((parts: ScreenParts) => request<SavedScreenInfo>('POST', '/api/screens', parts))),
    update: useMutation(change(({ id, ...parts }: ScreenParts & { id: number }) => request<SavedScreenInfo>('PATCH', `/api/screens/${id}`, parts))),
    clone: useMutation(change((id: number) => request<SavedScreenInfo>('POST', `/api/screens/${id}/clone`, {}))),
    remove: useMutation(change((id: number) => request<void>('DELETE', `/api/screens/${id}`))),
  };
}

/** Finds a field by its name. */
export const fieldNamed = (fields: FieldInfo[] | undefined, name: string): FieldInfo | undefined => fields?.find((field) => field.name === name);
