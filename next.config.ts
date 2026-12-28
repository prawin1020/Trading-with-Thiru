import type { NextConfig } from 'next';

/**
 * What the pages may load: only what this server sends itself. So nothing in
 * NSE's data could make a page call another server, and no other site can put
 * a page in a frame. Next.js needs the inline scripts to start a page.
 */
const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const HEADERS = [
  { key: 'Content-Security-Policy', value: POLICY },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
];

export default {
  distDir: process.env.NEXT_DIST_DIR ?? '.next', // The tests build into a folder of their own.
  poweredByHeader: false,
  // The development server reloads pages in ways that the policy forbids.
  headers: async () => (process.env.NODE_ENV === 'production' ? [{ source: '/:path*', headers: HEADERS }] : []),
  // Otherwise Next.js writes an AGENTS.md into the project, and looks for newer versions of itself.
  agentRules: false,
  experimental: { agentUpgrade: false },
} satisfies NextConfig;
