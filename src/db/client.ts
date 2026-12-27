import { existsSync, readdirSync } from 'node:fs';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { inProject } from '../paths.ts';
import { PrismaClient, type Prisma } from './generated/client.ts';
import { databaseUrl } from './url.ts';

export type Db = PrismaClient;

/** All that a function needs which only runs queries, so that it also works inside a transaction. */
export type Queries = Prisma.TransactionClient;

/** Runs several queries on one state of the database, although a sync may be writing to it. */
export const snapshot = <T>(db: Db, body: (queries: Queries) => Promise<T>): Promise<T> => db.$transaction(body, { maxWait: 30_000, timeout: 30_000 });

/** Something has to be set up or loaded first. The message says with which command. */
export class NotReadyError extends Error {
  override readonly name = 'NotReadyError';
}

const MIGRATIONS = inProject('prisma', 'migrations');

export async function openDatabase(url = databaseUrl()): Promise<Db> {
  // SQLite would quietly create an empty file, and every query would then fail with "no such table".
  if (!existsSync(url.replace(/^file:/, ''))) throw new NotReadyError('There is no database yet. Run: npm run db:setup');

  // The timeout covers a sync and a screen that write at the same moment.
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url, timeout: 30_000 }) });
  await db.$queryRaw`PRAGMA journal_mode = WAL`; // Lets a screen read while a sync writes.

  const applied = await db.$queryRaw<{ name: string }[]>`SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
  const missing = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !applied.some((m) => m.name === entry.name));
  if (missing.length > 0) {
    await db.$disconnect();
    throw new NotReadyError('The database is from an older version. Run: npm run db:setup');
  }
  return db;
}
