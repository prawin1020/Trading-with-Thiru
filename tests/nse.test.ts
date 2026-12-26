import { beforeEach, describe, expect, it } from 'vitest';
import type { CacheEntry, CacheStore } from '../src/mcp/cache.ts';
import { NseClient } from '../src/mcp/nse.ts';

const tool = 'fake_tool' as never; // Real names are enforced by the ToolName type.
const start = Date.parse('2026-12-21T10:00+05:30');

let now: number;
let served: number;
let failNext: boolean;
let client: NseClient;

beforeEach(() => {
  now = start;
  served = 0;
  failNext = false;
  const entries = new Map<string, CacheEntry>();
  const cache: CacheStore = {
    get: async (key) => entries.get(key),
    set: async (key, entry) => void entries.set(key, entry),
  };
  const connection = {
    callTool: async () => {
      if (failNext) throw new Error('boom');
      return { serial: ++served };
    },
    close: async () => {},
  };
  client = new NseClient({ 'nse-bhavcopy': connection, 'cm-market': connection }, cache, () => now);
});

describe('caching', () => {
  it('serves delayed data from cache for 60 seconds, then refetches', async () => {
    expect((await client.call('cm-market', tool)).source.cached).toBe(false);
    now += 59_000;
    const hit = await client.call('cm-market', tool);
    expect(hit).toMatchObject({ data: { serial: 1 }, source: { cached: true, fetchedAt: new Date(start) } });
    now += 2_000;
    expect(await client.call('cm-market', tool)).toMatchObject({ data: { serial: 2 }, source: { cached: false } });
  });

  it('serves EOD data until 18:00 IST', async () => {
    await client.call('nse-bhavcopy', tool);
    now = Date.parse('2026-12-21T17:59+05:30');
    expect((await client.call('nse-bhavcopy', tool)).source.cached).toBe(true);
    now = Date.parse('2026-12-21T18:00+05:30');
    expect((await client.call('nse-bhavcopy', tool)).source.cached).toBe(false);
  });

  it('does not mix up arguments or servers', async () => {
    await client.call('nse-bhavcopy', tool, { symbol: 'TCS' });
    await client.call('nse-bhavcopy', tool, { symbol: 'INFY' });
    await client.call('cm-market', tool, { symbol: 'TCS' });
    expect(served).toBe(3);
  });

  it('never caches a failure', async () => {
    failNext = true;
    await expect(client.call('nse-bhavcopy', tool)).rejects.toThrow('boom');
    failNext = false;
    expect((await client.call('nse-bhavcopy', tool)).data).toEqual({ serial: 1 });
  });
});

it('labels every payload with its source and freshness', async () => {
  const { source } = await client.call('cm-market', tool);
  expect(source).toEqual({
    server: 'cm-market',
    tool: 'fake_tool',
    freshness: 'DELAYED',
    fetchedAt: new Date(start),
    cached: false,
  });
});
