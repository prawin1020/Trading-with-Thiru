import { expect } from 'vitest';
import type { createApi } from '../src/api/index.ts';
import { blockNetwork } from './block-network.ts';

export type Api = ReturnType<typeof createApi>;

export interface Call {
  /** Sent as JSON, or as it is when it is a text. */
  body?: unknown;
  search?: string;
  /** The part of the address that names a saved screen, or a stock. */
  id?: string | number;
  symbol?: string;
  headers?: Record<string, string>;
}

/** Calls a handler as the web server would. Any attempt to use the network fails the test. */
export async function call(handler: Api[keyof Api], { body, search = '', id, symbol, headers = { 'Content-Type': 'application/json' } }: Call = {}) {
  const attempts: string[] = [];
  const unblock = blockNetwork((attempt) => attempts.push(attempt));
  const method = body === undefined ? 'GET' : 'POST';
  const request = new Request(`http://localhost/api${search}`, { method, headers, body: body === undefined || typeof body === 'string' ? (body as string) : JSON.stringify(body) });
  const response = await (handler as Api['getScreen'])(request, { params: Promise.resolve({ id: String(id), symbol }) }).finally(unblock);
  expect(attempts).toEqual([]);
  const text = await response.text();
  return { status: response.status, headers: response.headers, json: text === '' ? undefined : JSON.parse(text) };
}
