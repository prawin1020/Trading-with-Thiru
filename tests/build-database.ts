import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  interface ProvidedContext {
    emptyDatabase: string;
  }
}

/** Runs the real migrations once. Every test then works on a copy of the result. */
export default function setup(project: TestProject): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'india-screener-'));
  const file = join(dir, 'empty.db');
  const prisma = createRequire(import.meta.url).resolve('prisma/build/index.js'); // Windows cannot start npx this way.
  execFileSync(process.execPath, [prisma, 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: `file:${file}` }, stdio: 'pipe' });
  project.provide('emptyDatabase', file);
  return () => rmSync(dir, { recursive: true });
}
