import {
  Client,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/client';
import { isTransient, RETRYABLE_STATUS } from './polite-fetch.ts';

export type { Tool };

/** The tool ran and reported a failure, such as an unknown symbol. */
export class ToolError extends Error {
  override readonly name = 'ToolError';
}

/** The server or the network failed, and the same call may well work later. */
export function isOutage(error: unknown): boolean {
  if (error instanceof SdkHttpError) return error.status !== undefined && RETRYABLE_STATUS.has(error.status);
  return isTransient(error) || (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout);
}

export interface ServerDescription {
  name: string;
  version: string;
  protocolVersion: string | undefined;
  instructions: string | undefined;
}

/** Long enough for every retry in polite-fetch to finish before the SDK gives up. */
const REQUEST_TIMEOUT_MS = 180_000;

/** One MCP server: protocol handshake, session recovery and payload decoding. */
export class McpConnection {
  private client: Promise<Client> | undefined;
  private transport: StreamableHTTPClientTransport | undefined;

  constructor(
    private readonly url: string,
    private readonly fetchImpl: typeof fetch,
    private readonly onToolError: (request: { tool: string; args: string }, message: string) => Promise<void> = async () => {},
  ) {}

  describe(): Promise<ServerDescription> {
    return this.withSession(async (client) => {
      const info = client.getServerVersion();
      return {
        name: info?.name ?? 'unknown',
        version: info?.version ?? 'unknown',
        protocolVersion: this.transport?.protocolVersion,
        instructions: client.getInstructions(),
      };
    });
  }

  /** Every page of tools/list. */
  listTools(): Promise<Tool[]> {
    return this.withSession(
      async (client) => (await client.listTools({}, { timeout: REQUEST_TIMEOUT_MS })).tools,
    );
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const result = await this.withSession((client) =>
      client.callTool({ name, arguments: args }, { timeout: REQUEST_TIMEOUT_MS }),
    );
    const payload = payloadOf(result);
    const problem = result.isError ? textOf(result) || 'no error message' : reportedError(payload);
    if (problem === undefined) return payload;
    await this.onToolError({ tool: name, args: JSON.stringify(args) }, problem);
    throw new ToolError(`${name}: ${problem}`);
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    await (await client?.catch(() => undefined))?.close();
  }

  private connect(): Promise<Client> {
    this.client ??= this.open().catch((error: unknown) => {
      this.client = undefined; // Let the next call try again.
      throw error;
    });
    return this.client;
  }

  private async open(): Promise<Client> {
    // Generic on purpose: this name is sent to NSE.
    const client = new Client({ name: 'mcp-client', version: '1.0.0' });
    this.transport = new StreamableHTTPClientTransport(new URL(this.url), { fetch: this.fetchImpl });
    await client.connect(this.transport, { timeout: REQUEST_TIMEOUT_MS });
    return client;
  }

  /** A 404 mid-session means the server dropped it; the spec says to initialise again. */
  private async withSession<T>(run: (client: Client) => Promise<T>): Promise<T> {
    const client = await this.connect();
    try {
      return await run(client);
    } catch (error) {
      if (!(error instanceof SdkHttpError && error.status === 404)) throw error;
      await this.close();
      return run(await this.connect());
    }
  }
}

function textOf(result: CallToolResult): string {
  return result.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
}

/** NSE reports most failures inside a successful reply, as {"error": "..."}. */
function reportedError(payload: unknown): string | undefined {
  if (payload === null || typeof payload !== 'object' || !('error' in payload)) return undefined;
  return String(payload.error);
}

/** Prefers structured output, then JSON carried in a text block, then the plain text. */
export function payloadOf(result: CallToolResult): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = textOf(result);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
