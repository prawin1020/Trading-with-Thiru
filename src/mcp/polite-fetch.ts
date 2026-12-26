import { setTimeout as delay } from 'node:timers/promises';
import type { ServerId } from './servers.ts';

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: Date.now,
  sleep: (ms) => delay(ms),
};

/** One HTTP request to NSE, as the call log records it. */
export interface McpRequest {
  server: ServerId;
  /** The JSON-RPC method, or the HTTP verb when there is no body. */
  method: string;
  tool?: string;
  /** JSON. */
  args?: string;
}

/** Decides when a request may go out, and remembers what became of it. */
export interface RequestGate {
  /** Waits for a turn. Rejects when NSE must not be called at all right now. */
  admit(request: McpRequest): Promise<Admission>;
  /** Holds back the next request, whoever makes it. */
  pause(ms: number): void;
  /** Set while NSE is refusing us. */
  refusal(): Promise<AccessDeniedError | undefined>;
}

export interface Admission {
  settle(outcome: { status: number } | { error: string }): Promise<void>;
}

/** NSE's firewall refused the request. Calling again soon would only prolong the block. */
export class AccessDeniedError extends Error {
  override readonly name = 'AccessDeniedError';

  constructor(readonly retryAt: Date, now: number) {
    const minutes = Math.ceil((retryAt.getTime() - now) / 60_000);
    super(`NSE refused access (HTTP 403), usually a temporary block after too many calls. Try again in ${minutes} minutes.`);
  }
}

/** Today's allowance is used up. */
export class BudgetExhaustedError extends Error {
  override readonly name = 'BudgetExhaustedError';
}

export interface PoliteFetchOptions {
  server: ServerId;
  /** Share one between everything that calls the same host. */
  gate: RequestGate;
  fetch?: typeof fetch;
  maxAttempts?: number;
  /** How long one attempt may wait for response headers before it counts as hung. */
  attemptTimeoutMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
}

export const RETRYABLE_STATUS: ReadonlySet<number> = new Set([408, 425, 429, 500, 502, 503, 504]);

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
 * A fetch that asks the gate before every attempt and retries transient failures
 * with exponential backoff and jitter. Retrying is safe because only tools marked
 * read-only by the server can be called (see ToolName).
 */
export function createPoliteFetch(options: PoliteFetchOptions): typeof fetch {
  const {
    server,
    gate,
    fetch: baseFetch = fetch,
    maxAttempts = 4,
    attemptTimeoutMs = 30_000,
    baseDelayMs = 5_000,
    maxDelayMs = 60_000,
    random = Math.random,
  } = options;

  const backoff = (attempt: number) =>
    Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)) * (0.5 + random() / 2);

  return async (input, init) => {
    const request: McpRequest = { server, ...describe(init) };
    for (let attempt = 1; ; attempt++) {
      const admission = await gate.admit(request);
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
        await admission.settle({ error: reasonFor(error) });
        if (isLast || init?.signal?.aborted || !isTransient(error)) throw error;
        gate.pause(backoff(attempt));
        continue;
      } finally {
        clearTimeout(timer);
      }

      await admission.settle({ status: response.status });
      const refusal = await gate.refusal();
      if (refusal) {
        await response.body?.cancel();
        throw refusal;
      }
      if (isLast || !RETRYABLE_STATUS.has(response.status)) return response;
      await response.body?.cancel();
      const asked = parseRetryAfter(response.headers.get('retry-after'), Date.now());
      gate.pause(asked === undefined ? backoff(attempt) : Math.min(asked, maxDelayMs));
    }
  };
}

function describe(init: RequestInit | undefined): Omit<McpRequest, 'server'> {
  if (typeof init?.body !== 'string') return { method: init?.method ?? 'GET' };
  const { method, params } = JSON.parse(init.body) as { method: string; params?: { name?: string; arguments?: unknown } };
  return method === 'tools/call' ? { method, tool: params?.name, args: JSON.stringify(params?.arguments ?? {}) } : { method };
}

/** Node's fetch reports network failures as TypeError('fetch failed') with the reason in `cause`. */
function causeOf(error: unknown): unknown {
  return error instanceof Error ? (error.cause ?? error) : error;
}

function reasonFor(error: unknown): string {
  const cause = causeOf(error);
  return cause instanceof Error ? cause.message : String(cause);
}

/** Worth trying again: the network hiccuped, and nothing was wrong with the request. */
export function isTransient(error: unknown): boolean {
  if (error instanceof Error && error.name === 'TimeoutError') return true;
  const code = (causeOf(error) as { code?: unknown } | null)?.code;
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
