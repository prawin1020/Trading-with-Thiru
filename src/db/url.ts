import { inProject } from '../paths.ts';

/** Set DATABASE_URL to keep the database somewhere else. */
export function databaseUrl(): string {
  return process.env.DATABASE_URL ?? `file:${inProject('data', 'india-screener.db')}`;
}
