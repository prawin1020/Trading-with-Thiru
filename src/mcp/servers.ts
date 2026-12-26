/**
 * NSE's two official MCP servers.
 *
 * Both reject cross-origin browser requests, so they may only be called from
 * server-side code: API routes, jobs and the CLI, never from a React component.
 */
export const SERVERS = {
  'nse-bhavcopy': {
    url: 'https://mcp.nseindia.in/bhavcopy/cm/mcp',
    freshness: 'EOD',
  },
  'cm-market': {
    url: 'https://mcp.nseindia.in/cmmkt/mcp',
    freshness: 'DELAYED',
  },
} as const satisfies Record<string, { url: string; freshness: Freshness }>;

/** EOD: final figures after the close. DELAYED: live session data, 1-3 minutes behind. */
export type Freshness = 'EOD' | 'DELAYED';

export type ServerId = keyof typeof SERVERS;

export const SERVER_IDS = Object.keys(SERVERS) as ServerId[];
