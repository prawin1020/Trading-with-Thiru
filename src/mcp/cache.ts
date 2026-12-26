import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Freshness } from './servers.ts';

export interface CacheEntry {
  fetchedAt: number;
  expiresAt: number;
  data: unknown;
}

/** Phase 2 replaces the file store with a SQLite one behind this interface. */
export interface CacheStore {
  get(key: string): Promise<CacheEntry | undefined>;
  set(key: string, entry: CacheEntry): Promise<void>;
}

export class FileCache implements CacheStore {
  constructor(private readonly dir: string) {}

  async get(key: string): Promise<CacheEntry | undefined> {
    try {
      return JSON.parse(await readFile(this.path(key), 'utf8')) as CacheEntry;
    } catch {
      return undefined; // Missing or corrupt: treat as a miss and refetch.
    }
  }

  async set(key: string, entry: CacheEntry): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    // Write then rename, so a reader never sees a half-written file.
    const tmp = `${this.path(key)}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(entry));
    await rename(tmp, this.path(key));
  }

  private path(key: string): string {
    return join(this.dir, `${key}.json`);
  }
}

/** Argument order must not matter: {a,b} and {b,a} are the same request. */
export function cacheKey(server: string, tool: string, args: Record<string, unknown>): string {
  return createHash('sha256')
    .update(JSON.stringify([server, tool, sortKeys(args)]))
    .digest('hex');
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, sortKeys(v)]),
  );
}

const LIVE_TTL_MS = 60_000;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const IST_OFFSET_MS = 5.5 * HOUR_MS; // IST has no daylight saving.
const EOD_REFRESH_HOUR = 18;

export function expiryFor(freshness: Freshness, now: number): number {
  return freshness === 'EOD' ? nextEodRefresh(now) : now + LIVE_TTL_MS;
}

/**
 * The next 18:00 IST that falls on a weekday.
 *
 * Exchange holidays are deliberately not modelled: on a holiday the entry
 * expires at 18:00 as if it were a trading day and is fetched once more, which
 * costs one call and returns the same data. Skipping a real trading day because
 * of a wrong holiday list would serve stale prices.
 */
export function nextEodRefresh(now: number): number {
  const ist = now + IST_OFFSET_MS; // Shifted so UTC arithmetic reads as IST.
  let refresh = Math.floor(ist / DAY_MS) * DAY_MS + EOD_REFRESH_HOUR * HOUR_MS;
  while (refresh <= ist || isWeekend(refresh)) refresh += DAY_MS;
  return refresh - IST_OFFSET_MS;
}

function isWeekend(shiftedMs: number): boolean {
  const day = new Date(shiftedMs).getUTCDay();
  return day === 0 || day === 6;
}
