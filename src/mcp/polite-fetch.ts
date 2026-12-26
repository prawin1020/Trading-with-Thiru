import { setTimeout as delay } from 'node:timers/promises';

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: Date.now,
  sleep: (ms) => delay(ms),
};

/** Spaces out request starts. Share one instance across everything that calls the same host. */
export class RateLimiter {
  private nextSlot = 0;

  constructor(
    private readonly minIntervalMs: number,
    private readonly clock: Clock = systemClock,
  ) {}

  async acquire(): Promise<void> {
    const now = this.clock.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.minIntervalMs;
    if (slot > now) await this.clock.sleep(slot - now);
  }

  /** Holds back every caller, not only the one that was throttled. */
  pause(ms: number): void {
    this.nextSlot = Math.max(this.nextSlot, this.clock.now() + ms);
  }
}

/** NSE's firewall refused the request. Calling again soon would only prolong the block. */
export class AccessDeniedError extends Error {
  override readonly name = 'AccessDeniedError';
}

export interface PoliteFetchOptions {
  limiter: RateLimiter;
  clock?: Clock;
  fetch?: typeof fetch;
  maxAttempts?: number;
  /** How long one attempt may wait for response headers before it counts as hung. */
  attemptTimeoutMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** How long to make no calls at all after a 403. */
  cooldownMs?: number;
  random?: () => number;
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

const TRANSIENT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/**
 * A fetch that rate-limits every attempt and retries transient failures with
 * exponential backoff and jitter. Retrying is safe because only tools marked
 * read-only by the server can be called (see ToolName).
 */
export function createPoliteFetch(options: PoliteFetchOptions): typeof fetch {
  const {
    limiter,
    clock = systemClock,
    fetch: baseFetch = fetch,
    maxAttempts = 4,
    attemptTimeoutMs = 30_000,
    baseDelayMs = 1_000,
    maxDelayMs = 60_000,
    cooldownMs = 15 * 60_000,
    random = Math.random,
  } = options;

  const backoff = (attempt: number) =>
    Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)) * (0.5 + random() / 2);

  let deniedUntil = 0;
  const stopIfDenied = () => {
    if (clock.now() >= deniedUntil) return;
    const minutes = Math.ceil((deniedUntil - clock.now()) / 60_000);
    throw new AccessDeniedError(
      `NSE refused access (HTTP 403), usually a temporary block after too many calls. Not calling it again for ${minutes} minutes.`,
    );
  };

  return async (input, init) => {
    for (let attempt = 1; ; attempt++) {
      stopIfDenied();
      await limiter.acquire();
      stopIfDenied(); // Another caller may have been refused while this one was queued.
      const isLast = attempt >= maxAttempts;

      // Cleared once headers arrive, so a long streamed body is not cut off.
      const hung = new AbortController();
      const timer = setTimeout(
        () => hung.abort(new DOMException(`No reply within ${attemptTimeoutMs} ms`, 'TimeoutError')),
        attemptTimeoutMs,
      );
      const signal = init?.signal ? AbortSignal.any([init.signal, hung.signal]) : hung.signal;

      let response: Response;
      try {
        response = await baseFetch(input, { ...init, signal });
      } catch (error) {
        if (isLast || init?.signal?.aborted || !isTransient(error)) throw error;
        limiter.pause(backoff(attempt));
        continue;
      } finally {
        clearTimeout(timer);
      }

      if (response.status === 403) {
        await response.body?.cancel();
        deniedUntil = clock.now() + cooldownMs;
        stopIfDenied();
      }
      if (isLast || !RETRYABLE_STATUS.has(response.status)) return response;
      await response.body?.cancel();
      const asked = parseRetryAfter(response.headers.get('retry-after'), clock.now());
      limiter.pause(asked === undefined ? backoff(attempt) : Math.min(asked, maxDelayMs));
    }
  };
}

function isTransient(error: unknown): boolean {
  if (error instanceof Error && error.name === 'TimeoutError') return true;
  // Node's fetch reports network failures as TypeError('fetch failed') with the reason in `cause`.
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  const code = (cause as { code?: unknown } | null)?.code;
  return typeof code === 'string' && TRANSIENT_CODES.has(code);
}

/** Retry-After is either a number of seconds or an HTTP date. */
export function parseRetryAfter(header: string | null, now: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
