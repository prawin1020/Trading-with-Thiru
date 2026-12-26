import { fileURLToPath } from 'node:url';

/** Set DATABASE_URL to keep the database somewhere else. */
export function databaseUrl(): string {
  return process.env.DATABASE_URL ?? `file:${fileURLToPath(new URL('../../data/india-screener.db', import.meta.url))}`;
}
