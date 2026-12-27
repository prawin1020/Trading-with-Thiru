import type { NextConfig } from 'next';

export default {
  distDir: process.env.NEXT_DIST_DIR ?? '.next', // The tests build into a folder of their own.
  // Otherwise Next.js writes an AGENTS.md into the project, and looks for newer versions of itself.
  agentRules: false,
  experimental: { agentUpgrade: false },
} satisfies NextConfig;
