import { describe, expect, it } from 'vitest';
import { createPoliteFetch, parseRetryAfter, RateLimiter, type Clock } from '../src/mcp/polite-fetch.ts';

/** Time only moves when something sleeps, so waits can be asserted exactly. */
function fakeClock(): Clock {
  let time = 0;
  return { now: () => time, sleep: async (ms) => void (time += ms) };
}

type Step = number | Error | { status: number; retryAfter: string };

function setup(steps: Step[], options: { minIntervalMs?: number } = {}) {
  const clock = fakeClock();
  const startedAt: number[] = [];
  const politeFetch = createPoliteFetch({
    limiter: new RateLimiter(options.minIntervalMs ?? 0, clock),
    clock,
    random: () => 1, // Full jitter value, so backoff is exactly 1 s, 2 s, 4 s.
    fetch: async () => {
      const step = steps[startedAt.length] ?? 200;
      startedAt.push(clock.now());
      if (step instanceof Error) throw step;
      if (typeof step === 'number') return new Response(null, { status: step });
      return new Response(null, { status: step.status, headers: { 'retry-after': step.retryAfter } });
    },
  });
  return { politeFetch, startedAt, clock };
}

const networkError = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });

describe('rate limiting', () => {
  it('spaces out concurrent requests', async () => {
    const { politeFetch, startedAt } = setup([], { minIntervalMs: 1_000 });
    await Promise.all([1, 2, 3].map(() => politeFetch('http://x')));
    expect(startedAt).toHaveLength(3);
    expect(startedAt.at(-1)).toBeGreaterThanOrEqual(2_000);
  });
});

describe('retries', () => {
  it('backs off exponentially on 503 and then succeeds', async () => {
    const { politeFetch, startedAt } = setup([503, 503, 200]);
    expect((await politeFetch('http://x')).status).toBe(200);
    expect(startedAt).toEqual([0, 1_000, 3_000]);
  });

  it('waits as long as Retry-After asks', async () => {
    const { politeFetch, startedAt } = setup([{ status: 429, retryAfter: '7' }, 200]);
    await politeFetch('http://x');
    expect(startedAt).toEqual([0, 7_000]);
  });

  it('gives up after four attempts and returns the last response', async () => {
    const { politeFetch, startedAt } = setup([503, 503, 503, 503, 200]);
    expect((await politeFetch('http://x')).status).toBe(503);
    expect(startedAt).toHaveLength(4);
  });

  it('does not retry a client error', async () => {
    const { politeFetch, startedAt } = setup([400, 200]);
    expect((await politeFetch('http://x')).status).toBe(400);
    expect(startedAt).toHaveLength(1);
  });

  it('retries a dropped connection but not an unknown failure', async () => {
    const dropped = setup([networkError('ECONNRESET'), 200]);
    expect((await dropped.politeFetch('http://x')).status).toBe(200);

    const refusedByProxy = setup([networkError('UND_ERR_ABORTED'), 200]);
    await expect(refusedByProxy.politeFetch('http://x')).rejects.toThrow('fetch failed');
    expect(refusedByProxy.startedAt).toHaveLength(1);
  });

  it('retries a connection that never answers', async () => {
    let calls = 0;
    const politeFetch = createPoliteFetch({
      limiter: new RateLimiter(0),
      attemptTimeoutMs: 20,
      baseDelayMs: 1,
      fetch: (_url, init) => {
        if (++calls > 1) return Promise.resolve(new Response('ok'));
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        });
      },
    });
    expect(await (await politeFetch('http://x')).text()).toBe('ok');
    expect(calls).toBe(2);
  });

  it('stops at once when the caller aborts', async () => {
    const controller = new AbortController();
    controller.abort();
    const { politeFetch, startedAt } = setup([networkError('ECONNRESET'), 200]);
    await expect(politeFetch('http://x', { signal: controller.signal })).rejects.toThrow();
    expect(startedAt).toHaveLength(1);
  });
});

describe('when NSE refuses access', () => {
  it('stops calling completely, including requests already queued', async () => {
    let calls = 0;
    const politeFetch = createPoliteFetch({
      limiter: new RateLimiter(20), // Real time, so two requests are still waiting when the refusal arrives.
      fetch: async () => {
        calls++;
        return new Response(null, { status: 403 });
      },
    });
    const results = await Promise.allSettled([1, 2, 3].map(() => politeFetch('http://x')));
    expect(calls).toBe(1);
    for (const result of results) {
      expect(result).toMatchObject({ status: 'rejected', reason: { name: 'AccessDeniedError' } });
    }
  });

  it('tries again once the cool-down is over', async () => {
    const { politeFetch, startedAt, clock } = setup([403, 200]);
    await expect(politeFetch('http://x')).rejects.toThrow('Not calling it again for 15 minutes');
    await clock.sleep(14 * 60_000);
    await expect(politeFetch('http://x')).rejects.toThrow('for 1 minutes');
    await clock.sleep(60_000);
    expect((await politeFetch('http://x')).status).toBe(200);
    expect(startedAt).toHaveLength(2);
  });
});

describe('parseRetryAfter', () => {
  it.each([
    ['5', 5_000],
    ['Thu, 01 Jan 1970 00:00:30 GMT', 20_000],
    ['Thu, 01 Jan 1970 00:00:01 GMT', 0],
    ['soon', undefined],
    [null, undefined],
  ])('%s -> %s', (header, expected) => {
    expect(parseRetryAfter(header, 10_000)).toBe(expected);
  });
});
