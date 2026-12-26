import type { CallLog } from '../db/call-log.ts';
import { cacheKey, expiryFor, type CacheStore } from './cache.ts';
import { McpConnection } from './connection.ts';
import type { TOOL_NAMES } from './generated/tool-names.ts';
import { createPoliteFetch } from './polite-fetch.ts';
import { SERVER_IDS, SERVERS, type Freshness, type ServerId } from './servers.ts';

/** Only names returned by a live tools/list compile, so a made-up tool is a type error. */
export type ToolName<S extends ServerId> = (typeof TOOL_NAMES)[S][number];

/** A payload plus what the UI must show beside every number taken from it. */
export interface Sourced<T = unknown> {
  data: T;
  source: { server: ServerId; tool: string; freshness: Freshness; fetchedAt: Date; cached: boolean };
}

export type Connections = Record<ServerId, Pick<McpConnection, 'callTool' | 'close'>>;

/** Both servers share a host, so every connection goes through the same log. */
export function connectToNse(log: CallLog): Record<ServerId, McpConnection> {
  return Object.fromEntries(
    SERVER_IDS.map((server) => [
      server,
      new McpConnection(SERVERS[server].url, createPoliteFetch({ server, gate: log }), (request, message) => log.recordToolError(request, message)),
    ]),
  ) as Record<ServerId, McpConnection>;
}

export class NseClient {
  constructor(
    private readonly connections: Connections,
    private readonly cache: CacheStore,
    private readonly now: () => number = Date.now,
  ) {}

  async call<S extends ServerId>(
    server: S,
    tool: ToolName<S>,
    args: Record<string, unknown> = {},
    /** Overrides the server's normal cache lifetime. */
    maxAgeMs?: number,
  ): Promise<Sourced> {
    const { freshness } = SERVERS[server];
    const key = cacheKey(server, tool, args);

    const hit = await this.cache.get(key);
    const cached = hit !== undefined && hit.expiresAt > this.now();
    const entry = cached ? hit : await this.fetchAndStore(server, tool, args, key, maxAgeMs);
    return {
      data: entry.data,
      source: { server, tool, freshness, fetchedAt: new Date(entry.fetchedAt), cached },
    };
  }

  async close(): Promise<void> {
    await Promise.all(SERVER_IDS.map((id) => this.connections[id].close()));
  }

  private async fetchAndStore(
    server: ServerId,
    tool: string,
    args: Record<string, unknown>,
    key: string,
    maxAgeMs?: number,
  ) {
    const data = await this.connections[server].callTool(tool, args);
    const fetchedAt = this.now();
    const expiresAt = maxAgeMs === undefined ? expiryFor(SERVERS[server].freshness, fetchedAt) : fetchedAt + maxAgeMs;
    const entry = { fetchedAt, expiresAt, data };
    await this.cache.set(key, entry);
    return entry;
  }
}
