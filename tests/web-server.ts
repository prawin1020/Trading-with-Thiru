import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { inProject } from '../src/paths.ts';
import { acquireLock } from '../src/sync/lock.ts';

const PROGRAM = inProject('src', 'cli', 'next.ts');
const BUILD = '.next-test'; // So that a server you are running keeps its own.
const options = { cwd: inProject(), env: { ...process.env, NODE_ENV: 'production' as const, NEXT_DIST_DIR: BUILD } };

/** Everything that the build is made from. */
function fingerprint(): string {
  const hash = createHash('sha256');
  const files = ['src', 'config'].flatMap((folder) => readdirSync(inProject(folder), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)));
  for (const file of [...files.sort(), ...['package-lock.json', 'next.config.ts', 'postcss.config.mjs', 'tsconfig.json', 'tsconfig.test-build.json', 'docs/FIELDS.md'].map((name) => inProject(name))]) hash.update(file).update(readFileSync(file));
  return hash.digest('hex');
}

/** Runs `npm run build` unless nothing has changed since the last time. Test files that run at once wait for each other. */
async function build(): Promise<void> {
  const stamp = inProject(BUILD, 'made-from');
  let release: (() => void) | undefined;
  while (!release) {
    try {
      release = acquireLock(inProject(`${BUILD}.lock`));
    } catch {
      await sleep(200);
    }
  }
  try {
    const wanted = fingerprint();
    if (existsSync(stamp) && readFileSync(stamp, 'utf8') === wanted) return;
    const { stdout } = await promisify(execFile)(process.execPath, [PROGRAM, 'build'], options).catch((error) => Promise.reject(new Error(`npm run build fails:\n${error.stdout}\n${error.stderr}`)));
    // Such an answer would be made once, while building, and never change.
    if (/○ +\/api/.test(stdout)) throw new Error(`An answer of the API is static:\n${stdout}`);
    mkdirSync(inProject(BUILD), { recursive: true });
    writeFileSync(stamp, wanted);
  } finally {
    release();
  }
}

/** The server as `npm start` makes it, but cut off from the network. Any attempt to use it goes to the log. */
export async function startServer(database: string, networkLog: string): Promise<{ address: string; stop: () => void }> {
  await build();
  const guard = `--import ${pathToFileURL(inProject('tests', 'block-network.ts'))}`;
  const server = spawn(process.execPath, [PROGRAM, 'start', '-H', '127.0.0.1', '-p', '0'], { ...options, env: { ...options.env, DATABASE_URL: `file:${database}`, NODE_OPTIONS: guard, BLOCKED_NETWORK_LOG: networkLog } });
  const stop = () => void server.kill();
  let output = '';
  server.stderr.on('data', (chunk) => (output += chunk));
  for await (const chunk of server.stdout) {
    output += chunk;
    const address = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
    if (address && output.includes('Ready')) return { address, stop };
  }
  throw new Error(`The server ended: ${output}`);
}
