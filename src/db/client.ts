import { existsSync, readdirSync } from 'node:fs';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { inProject } from '../paths.ts';
import { PrismaClient } from './generated/client.ts';
import { databaseUrl } from './url.ts';

export type Db = PrismaClient;

const MIGRATIONS = inProject('prisma', 'migrations');

export async function openDatabase(url = databaseUrl()): Promise<Db> {
  // SQLite would quietly create an empty file, and every query would then fail with "no such table".
  if (!existsSync(url.replace(/^file:/, ''))) throw new Error('There is no database yet. Run: npm run db:setup');

  // The timeout covers a sync and a screen that write at the same moment.
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url, timeout: 30_000 }) });
  await db.$queryRaw`PRAGMA journal_mode = WAL`; // Lets a screen read while a sync writes.

  const applied = await db.$queryRaw<{ name: string }[]>`SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
  const missing = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !applied.some((m) => m.name === entry.name));
  if (missing.length > 0) {
    await db.$disconnect();
    throw new Error('The database is from an older version. Run: npm run db:setup');
  }
  return db;
}
