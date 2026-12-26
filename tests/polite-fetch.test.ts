import { describe, expect, it } from 'vitest';
import { AccessDeniedError, createPoliteFetch, parseRetryAfter, type McpRequest, type RequestGate } from '../src/mcp/polite-fetch.ts';

type Step = number | Error | { status: number; retryAfter: string };

/** Lets everything through, and writes down what it was asked and told. */
function openGate() {
  const log = { requests: [] as McpRequest[], outcomes: [] as unknown[], pauses: [] as number[] };
  const gate: RequestGate = {
    admit: async (request) => {
      log.requests.push(request);
      return { settle: async (outcome) => void log.outcomes.push(outcome) };
    },
    pause: (ms) => void log.pauses.push(ms),
    refusal: async () => undefined,
  };
  return { gate, log };
}

function setup(steps: Step[]) {
  const { gate, log } = openGate();
  const politeFetch = createPoliteFetch({
    server: 'nse-bhavcopy',
    gate,
    random: () => 1, // Full jitter value, so backoff is exactly 5 s, 10 s, 20 s.
    fetch: async () => {
      const step = steps[log.requests.length - 1] ?? 200;
      if (step instanceof Error) throw step;
      if (typeof step === 'number') return new Response(null, { status: step });
      return new Response(null, { status: step.status, headers: { 'retry-after': step.retryAfter } });
    },
  });
  return { politeFetch, log };
}

const networkError = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });

describe('retries', () => {
  it('backs off exponentially on 503 and then succeeds', async () => {
    const { politeFetch, log } = setup([503, 503, 200]);
    expect((await politeFetch('http://x')).status).toBe(200);
    expect(log.pauses).toEqual([5_000, 10_000]);
  });

  it('waits as long as Retry-After asks, within reason', async () => {
    const { politeFetch, log } = setup([{ status: 429, retryAfter: '7' }, { status: 429, retryAfter: '86400' }, 200]);
    await politeFetch('http://x');
    expect(log.pauses).toEqual([7_000, 60_000]);
  });

  it('gives up after four attempts and returns the last response', async () => {
    const { politeFetch, log } = setup([503, 503, 503, 503, 200]);
    expect((await politeFetch('http://x')).status).toBe(503);
    expect(log.requests).toHaveLength(4);
  });

  it('does not retry a client error', async () => {
    const { politeFetch, log } = setup([400, 200]);
    expect((await politeFetch('http://x')).status).toBe(400);
    expect(log.requests).toHaveLength(1);
  });

  it('retries a dropped connection but not an unknown failure', async () => {
    const dropped = setup([networkError('ECONNRESET'), 200]);
    expect((await dropped.politeFetch('http://x')).status).toBe(200);

    const refusedByProxy = setup([networkError('UND_ERR_ABORTED'), 200]);
    await expect(refusedByProxy.politeFetch('http://x')).rejects.toThrow('fetch failed');
    expect(refusedByProxy.log.requests).toHaveLength(1);
  });

  it('retries a connection that never answers', async () => {
    let calls = 0;
    const politeFetch = createPoliteFetch({
      server: 'cm-market',
      gate: openGate().gate,
      attemptTimeoutMs: 20,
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
    const { politeFetch, log } = setup([networkError('ECONNRESET'), 200]);
    await expect(politeFetch('http://x', { signal: controller.signal })).rejects.toThrow();
    expect(log.requests).toHaveLength(1);
  });
});

it('tells the gate about every attempt: what is asked, and how it ended', async () => {
  const { politeFetch, log } = setup([networkError('ECONNRESET'), 503, 200]);
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fake_tool', arguments: { symbol: 'M&M' } } });
  await politeFetch('http://x', { method: 'POST', body });
  await politeFetch('http://x');
  const call = { server: 'nse-bhavcopy', method: 'tools/call', tool: 'fake_tool', args: '{"symbol":"M&M"}' };
  expect(log.requests).toEqual([call, call, call, { server: 'nse-bhavcopy', method: 'GET' }]);
  expect(log.outcomes).toEqual([{ error: 'ECONNRESET' }, { status: 503 }, { status: 200 }, { status: 200 }]);
});

it('gives up as soon as the gate reports a refusal', async () => {
  const { gate, log } = openGate();
  gate.refusal = async () => new AccessDeniedError(new Date(60_000), 0);
  const politeFetch = createPoliteFetch({ server: 'cm-market', gate, fetch: async () => new Response(null, { status: 403 }) });
  await expect(politeFetch('http://x')).rejects.toThrow('Try again in 1 minutes');
  expect(log.requests).toHaveLength(1);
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
