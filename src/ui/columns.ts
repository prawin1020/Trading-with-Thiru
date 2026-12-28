'use client';
import { useFields, useValidation } from './api.ts';
import { fieldsIn } from '../query/ast.ts';
import { useStored } from './kit/use-stored.ts';
import type { ScreenState } from './screen-state.ts';

/** What the table shows until someone chooses otherwise. */
export const DEFAULT_COLUMNS = ['Close', '% from 52w High', 'Return 1M', 'Return 3M', 'Return 6M', 'RSI 14', '% from DMA 200', 'Volume vs 20D Avg'];

/** They stand in every row. */
export const FIRST_COLUMNS = ['Symbol', 'Company Name', 'Sector'];

/** Columns are kept as one text, in an address as well as in the browser. No field name has a comma in it. */
export const readColumns = (text: string | null): string[] | null => {
  const names = text?.split(',').map((name) => name.trim()).filter(Boolean) ?? [];
  return names.length > 0 ? names : null;
};

export interface Columns {
  /** Undefined until it is known what the query tests. */
  shown: string[] | undefined;
  /** Whether they were chosen, here or on an earlier visit. */
  areChosen: boolean;
  /** Keeps a choice for the next visits too. Null goes back to the start. */
  remember: (columns: string[] | null) => void;
}

/**
 * The columns of a screen: those in its address, or else the ones chosen last
 * time or the usual ones. To these last two come the fields that the query
 * tests and that the table is sorted by, so that nothing it depends on is hidden.
 */
export function useColumns({ query, columns, sort }: Pick<ScreenState, 'query' | 'columns' | 'sort'>): Columns {
  const [stored, store] = useStored('columns');
  const { data: known, isError: hasNoFields } = useFields();
  const { data: answer, isError: isUnread } = useValidation(query);
  const own = readColumns(stored);
  const isRead = query.trim() === '' || isUnread || answer?.query === query; // If it cannot be read, the screen itself will say why.
  const tested = [...(answer?.ast ? fieldsIn(answer.ast) : []), ...(sort ? [sort.field] : [])];
  // A field without data would only repeat the refusal that the query gets anyway.
  const usable = tested.flatMap((name) => known?.fields.find((field) => field.name === name && field.available_now && !FIRST_COLUMNS.includes(name)) ?? []);
  // What a query asks of a company comes first, or it would stand beyond the edge of the screen.
  const [close, ...others] = DEFAULT_COLUMNS as [string, ...string[]];
  const usual = [close, ...usable.filter(({ source }) => source === 'Fundamental').map(({ name }) => name), ...others];
  return {
    shown: columns ?? (isRead && (known || hasNoFields) ? [...new Set([...(own ?? usual), ...usable.map(({ name }) => name)])] : undefined),
    areChosen: columns !== null || own !== null,
    remember: (chosen) => store(chosen && chosen.join(',')),
  };
}
