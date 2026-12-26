import { describe, expect, it } from 'vitest';
import { DbCache } from '../src/db/mcp-cache.ts';
import { cacheKey, expiryFor, nextEodRefresh } from '../src/mcp/cache.ts';
import { testDatabase } from './test-database.ts';

const ist = (local: string) => Date.parse(`${local}+05:30`);

describe('nextEodRefresh', () => {
  it.each([
    ['weekday morning: same evening', '2026-12-21T09:30', '2026-12-21T18:00'],
    ['one minute before the cut-off', '2026-12-21T17:59', '2026-12-21T18:00'],
    ['exactly at the cut-off: next day', '2026-12-21T18:00', '2026-12-22T18:00'],
    ['Friday evening: Monday', '2026-12-18T19:00', '2026-12-21T18:00'],
    ['Saturday: Monday', '2026-12-19T11:00', '2026-12-21T18:00'],
    ['Sunday: Monday', '2026-12-20T23:59', '2026-12-21T18:00'],
    ['just after midnight IST, still the previous day in UTC', '2026-12-22T00:30', '2026-12-22T18:00'],
    ['year end', '2026-12-31T20:00', '2027-01-01T18:00'],
  ])('%s', (_case, now, expected) => {
    expect(nextEodRefresh(ist(now))).toBe(ist(expected));
  });
});

it('keeps delayed live data for 60 seconds', () => {
  expect(expiryFor('DELAYED', 1_000)).toBe(61_000);
});

describe('cacheKey', () => {
  it('ignores argument order at every depth', () => {
    expect(cacheKey('s', 't', { a: 1, b: { c: 2, d: 3 } })).toBe(cacheKey('s', 't', { b: { d: 3, c: 2 }, a: 1 }));
  });

  it('separates servers, tools, values and list order', () => {
    const keys = [
      cacheKey('s', 't', { a: [1, 2] }),
      cacheKey('s', 't', { a: [2, 1] }),
      cacheKey('s', 't', { a: ['1', '2'] }),
      cacheKey('s', 'u', { a: [1, 2] }),
      cacheKey('r', 't', { a: [1, 2] }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('DbCache', () => {
  it('returns what was stored, and nothing for an unknown key', async () => {
    const cache = new DbCache(await testDatabase());
    const entry = { fetchedAt: 1_000, expiresAt: 2_000, data: { rows: [1, null, 'x'] } };
    await cache.set('k', { ...entry, data: 'older' });
    await cache.set('k', entry);
    expect(await cache.get('k')).toEqual(entry);
    expect(await cache.get('absent')).toBeUndefined();
  });

  it('throws out expired entries when it stores a new one', async () => {
    const db = await testDatabase();
    const cache = new DbCache(db);
    await cache.set('old', { fetchedAt: 0, expiresAt: 1_000, data: 1 });
    await cache.set('new', { fetchedAt: 5_000, expiresAt: 9_000, data: 2 });
    expect(await db.mcpCacheEntry.count()).toBe(1);
  });
});
