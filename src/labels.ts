import type { IsoDate } from './market/dates.ts';

/** Goes with everything the app prints or sends. */
export const DISCLAIMER = `Educational use only. Not investment advice. Not for order execution.
NSE provides this data for information and non-commercial use only. Do not redistribute it.`;

/** Goes with every result about the members of an index, from the first version on. */
export const survivorshipNote = (since: IsoDate): string =>
  `Index members are known only from ${since} on. Anything worked out for earlier days, such as a backtest, misses the companies that have left the index since, and so looks better than it was (survivorship bias).`;
