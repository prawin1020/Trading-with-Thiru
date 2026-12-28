export type QueryErrorCode =
  | 'EMPTY_QUERY'
  | 'SYNTAX'
  | 'UNKNOWN_FIELD'
  | 'UNKNOWN_VALUE'
  | 'TYPE_MISMATCH'
  | 'INVALID_RANGE'
  | 'LIMIT_EXCEEDED'
  | 'FIELD_NOT_AVAILABLE';

/** What is wrong with a query, where, and what to do about it. */
export interface QueryError {
  code: QueryErrorCode;
  message: string;
  /** Characters from the start of the query, so 0 is the first one. */
  position: number;
  length: number;
  expected: string;
  suggestion: string;
}

/** The names in "Did you mean A, B or C?". Each can stand in place of what was typed. */
export const proposalsIn = (suggestion: string): string[] => /^Did you mean (.+)\?$/.exec(suggestion)?.[1]!.split(/, | or /) ?? [];

/** "A", "A or B", "A, B or C". */
export const either = (names: readonly string[]): string => [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' or ');
