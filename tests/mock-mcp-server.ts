import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Deliberately fake names: tests must never look like they document a real NSE tool. */
export const FAKE_TOOLS = ['fake_alpha', 'fake_beta', 'fake_gamma'].map((name) => ({
  name,
  description: `Test double ${name}`,
  inputSchema: { type: 'object' as const, properties: { symbol: { type: 'string' } }, required: ['symbol'] },
}));

type CallReply = { result: unknown } | { httpStatus: number; headers?: Record<string, string> };

export interface MockServer {
  url: string;
  /** JSON-RPC methods received, in order. */
  received: string[];
  onCall: (name: string, args: Record<string, unknown>) => CallReply;
  dropSessions(): void;
  close(): Promise<void>;
}

/** A Streamable HTTP MCP server with just enough behaviour to exercise the client's failure paths. */
export async function startMockServer(options: { sse?: boolean; pageSize?: number } = {}): Promise<MockServer> {
  const { sse = false, pageSize = 2 } = options;
  const sessions = new Set<string>();
  let nextSession = 1;

  const http = createServer(async (req, res) => {
    // A public tutorial reports that NSE answers session termination with 501.
    if (req.method !== 'POST') return void res.writeHead(req.method === 'DELETE' ? 501 : 405).end();
    const rpc = JSON.parse(await bodyOf(req));
    mock.received.push(rpc.method);

    const reply = (result: unknown, headers: Record<string, string> = {}) => {
      const message = JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result });
      res.writeHead(200, { 'content-type': sse ? 'text/event-stream' : 'application/json', ...headers });
      res.end(sse ? `event: message\ndata: ${message}\n\n` : message);
    };

    if (rpc.method === 'initialize') {
      const session = `session-${nextSession++}`;
      sessions.add(session);
      return reply(
        { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mock', version: '9.9' }, instructions: 'Be nice.' },
        { 'mcp-session-id': session },
      );
    }
    if (!sessions.has(String(req.headers['mcp-session-id']))) return void res.writeHead(404).end('Session not found');
    if (rpc.id === undefined) return void res.writeHead(202).end();

    if (rpc.method === 'tools/list') {
      const start = Number(rpc.params?.cursor ?? 0);
      const end = start + pageSize;
      return reply({ tools: FAKE_TOOLS.slice(start, end), ...(end < FAKE_TOOLS.length ? { nextCursor: String(end) } : {}) });
    }
    if (rpc.method === 'tools/call') {
      const outcome = mock.onCall(rpc.params.name, rpc.params.arguments);
      if ('httpStatus' in outcome) return void res.writeHead(outcome.httpStatus, outcome.headers).end();
      return reply(outcome.result);
    }
    res.writeHead(400).end();
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));

  const mock: MockServer = {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`,
    received: [],
    onCall: (_name, args) => ({ result: { content: [], structuredContent: { echo: args } } }),
    dropSessions: () => sessions.clear(),
    close: () =>
      new Promise((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
  return mock;
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
}
