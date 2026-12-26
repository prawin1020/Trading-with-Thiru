import type { CacheEntry, CacheStore } from '../mcp/cache.ts';
import type { Db } from './client.ts';

export class DbCache implements CacheStore {
  constructor(private readonly db: Db) {}

  async get(key: string): Promise<CacheEntry | undefined> {
    const row = await this.db.mcpCacheEntry.findUnique({ where: { key } });
    return row ? { fetchedAt: row.fetchedAt.getTime(), expiresAt: row.expiresAt.getTime(), data: JSON.parse(row.data) } : undefined;
  }

  async set(key: string, entry: CacheEntry): Promise<void> {
    const row = { fetchedAt: new Date(entry.fetchedAt), expiresAt: new Date(entry.expiresAt), data: JSON.stringify(entry.data) };
    await this.db.$transaction([
      this.db.mcpCacheEntry.deleteMany({ where: { expiresAt: { lt: row.fetchedAt } } }),
      this.db.mcpCacheEntry.upsert({ where: { key }, create: { key, ...row }, update: row }),
    ]);
  }
}
