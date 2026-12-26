import { afterEach, describe, expect, it } from 'vitest';
import { CallLog } from '../src/db/call-log.ts';
import type { Db } from '../src/db/client.ts';
import { McpConnection, payloadOf, ToolError } from '../src/mcp/connection.ts';
import { AccessDeniedError, createPoliteFetch } from '../src/mcp/polite-fetch.ts';
import { startMockServer, type MockServer } from './mock-mcp-server.ts';
import { testDatabase } from './test-database.ts';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function connectTo(options?: Parameters<typeof startMockServer>[0]): Promise<[McpConnection, MockServer, Db]> {
  const db = await testDatabase();
  const log = new CallLog(db, { job: 'test', dailyBudget: 100, minIntervalMs: 0 });
  const server = await startMockServer(options);
  const politeFetch = createPoliteFetch({ server: 'nse-bhavcopy', gate: log, baseDelayMs: 1 });
  const connection = new McpConnection(server.url, politeFetch, (request, message) => log.recordToolError(request, message));
  cleanups.push(() => server.close(), () => connection.close());
  return [connection, server, db];
}

const calls = (server: MockServer, method: string) => server.received.filter((m) => m === method).length;

describe.each([{ sse: false }, { sse: true }])('over a real socket, $sse as SSE', (options) => {
  it('reports the server and walks every page of tools/list', async () => {
    const [connection, server] = await connectTo(options);
    expect(await connection.describe()).toEqual({
      name: 'mock',
      version: '9.9',
      protocolVersion: '2025-06-18',
      instructions: 'Be nice.',
    });
    expect((await connection.listTools()).map((t) => t.name)).toEqual(['fake_alpha', 'fake_beta', 'fake_gamma']);
    expect(calls(server, 'tools/list')).toBe(2);
  });

  it('passes arguments through and decodes the payload', async () => {
    const [connection] = await connectTo(options);
    expect(await connection.callTool('fake_alpha', { symbol: 'M&M' })).toEqual({ echo: { symbol: 'M&M' } });
  });
});

it('shares one handshake between concurrent calls', async () => {
  const [connection, server] = await connectTo();
  await Promise.all([1, 2, 3].map((n) => connection.callTool('fake_alpha', { n })));
  expect(calls(server, 'initialize')).toBe(1);
});

it('starts a new session when the server has dropped the old one', async () => {
  const [connection, server] = await connectTo();
  await connection.callTool('fake_alpha', { n: 1 });
  server.dropSessions();
  expect(await connection.callTool('fake_alpha', { n: 2 })).toEqual({ echo: { n: 2 } });
  expect(calls(server, 'initialize')).toBe(2);
});

it('rides out throttling', async () => {
  const [connection, server] = await connectTo();
  let attempts = 0;
  server.onCall = () =>
    ++attempts < 3 ? { httpStatus: 429 } : { result: { content: [], structuredContent: { attempts } } };
  expect(await connection.callTool('fake_alpha')).toEqual({ attempts: 3 });
});

it('makes no further requests once access is refused', async () => {
  const [connection, server] = await connectTo();
  server.onCall = () => ({ httpStatus: 403 });
  await expect(connection.callTool('fake_alpha')).rejects.toThrow(AccessDeniedError);
  const requests = server.received.length;
  await expect(connection.callTool('fake_beta')).rejects.toThrow(AccessDeniedError);
  await expect(connection.listTools()).rejects.toThrow(AccessDeniedError);
  expect(server.received).toHaveLength(requests);
});

it('raises tool failures instead of returning them as data', async () => {
  const [connection, server] = await connectTo();
  server.onCall = () => ({ result: { isError: true, content: [{ type: 'text', text: 'Unknown symbol' }] } });
  const failure = connection.callTool('fake_alpha', { symbol: 'NOPE' });
  await expect(failure).rejects.toThrow(ToolError);
  await expect(failure).rejects.toThrow('fake_alpha: Unknown symbol');
});

it('raises an error that NSE reports inside a successful reply', async () => {
  const [connection, server] = await connectTo();
  server.onCall = () => ({ result: { content: [{ type: 'text', text: '{"error":"Symbol not found: NOPE","hint":"..."}' }] } });
  await expect(connection.callTool('fake_alpha')).rejects.toThrow('fake_alpha: Symbol not found: NOPE');
});

it('logs every request, and what NSE reports inside a successful reply', async () => {
  const [connection, server, db] = await connectTo();
  server.onCall = () => ({ result: { content: [{ type: 'text', text: '{"error":"Symbol not found: NOPE"}' }] } });
  await expect(connection.callTool('fake_alpha', { symbol: 'NOPE' })).rejects.toThrow();
  const log = await db.mcpCall.findMany({ orderBy: { id: 'asc' }, select: { job: true, method: true, tool: true, args: true, httpStatus: true, error: true } });
  expect(log.filter((call) => call.method !== 'GET')).toEqual([
    { job: 'test', method: 'initialize', tool: null, args: null, httpStatus: 200, error: null },
    { job: 'test', method: 'notifications/initialized', tool: null, args: null, httpStatus: 202, error: null },
    { job: 'test', method: 'tools/call', tool: 'fake_alpha', args: '{"symbol":"NOPE"}', httpStatus: 200, error: 'Symbol not found: NOPE' },
  ]);
});

it('recovers after the first connection attempt fails', async () => {
  const [, server] = await connectTo();
  let down = true;
  const connection = new McpConnection(server.url, (input, init) =>
    down ? Promise.reject(new TypeError('fetch failed')) : fetch(input, init),
  );
  cleanups.push(() => connection.close());
  await expect(connection.callTool('fake_alpha')).rejects.toThrow();
  down = false;
  expect(await connection.callTool('fake_alpha', { n: 1 })).toEqual({ echo: { n: 1 } });
});

describe('payloadOf', () => {
  it('prefers structured output over text', () => {
    expect(payloadOf({ structuredContent: { a: 1 }, content: [{ type: 'text', text: '{"a":2}' }] })).toEqual({ a: 1 });
  });
  it('parses JSON carried in a text block', () => {
    expect(payloadOf({ content: [{ type: 'text', text: '[1,2]' }] })).toEqual([1, 2]);
  });
  it('falls back to plain text', () => {
    expect(payloadOf({ content: [{ type: 'text', text: 'Market closed' }] })).toBe('Market closed');
  });
});
