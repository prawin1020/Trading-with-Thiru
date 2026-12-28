import { execFile, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import { inProject } from '../src/paths.ts';
import { addStocks, addTradingDays, TODAY, YESTERDAY } from './screen-fixture.ts';
import { temporaryDirectory, testDatabase } from './test-database.ts';

const PROGRAM = inProject('src', 'cli', 'next.ts');

/** The server as `npm run build` and `npm start` make it, but cut off from the network. */
async function startServer(database: string, networkLog: string): Promise<string> {
  const options = { cwd: inProject(), env: { ...process.env, NODE_ENV: 'production' as const, NEXT_DIST_DIR: '.next-test', DATABASE_URL: `file:${database}` } };
  const { stdout } = await promisify(execFile)(process.execPath, [PROGRAM, 'build'], options);
  expect(stdout).not.toMatch(/○ +\/api/); // It would mean an answer that is made once, while building.

  const guard = `--import ${pathToFileURL(inProject('tests', 'block-network.ts'))}`;
  const server = spawn(process.execPath, [PROGRAM, 'start', '-H', '127.0.0.1', '-p', '0'], { ...options, env: { ...options.env, NODE_OPTIONS: guard, BLOCKED_NETWORK_LOG: networkLog } });
  onTestFinished(() => void server.kill());
  let output = '';
  server.stderr.on('data', (chunk) => (output += chunk));
  for await (const chunk of server.stdout) {
    output += chunk;
    const address = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
    if (address && output.includes('Ready')) return address;
  }
  throw new Error(`The server ended: ${output}`);
}

it('the built server has every endpoint, and needs no network for them', { timeout: 120_000 }, async () => {
  const dir = temporaryDirectory();
  const db = await testDatabase(join(dir, 'server.db'));
  await addTradingDays(db, YESTERDAY, TODAY);
  await addStocks(db, { LAURUSLABS: { figures: { close: 110, dma200: 90, pctFrom52wHigh: -0.52 } }, SBIN: { figures: { close: 100, dma200: 120, pctFrom52wHigh: -3 } }, BEHIND: { figures: { dma200: 90 }, date: YESTERDAY }, 'M&M': { figures: { close: 7 } } });
  const log = join(dir, 'network.log');
  const address = await startServer(join(dir, 'server.db'), log);

  const send = async (method: string, path: string, body?: object) => {
    const response = await fetch(address + path, { method, ...(body && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });
    const text = await response.text();
    return { status: response.status, json: text.startsWith('{') ? JSON.parse(text) : text };
  };

  expect(await send('POST', '/api/screen', { query: 'Close > DMA 200' })).toMatchObject({ status: 200, json: { rows: [{ symbol: 'LAURUSLABS' }], total_matched: 1, total_tested: 2, excluded: { stale: 1, missing_data: { 'DMA 200': 1 } }, data_as_of: TODAY } });
  expect(await send('POST', '/api/screen?include_stale=true', { query: 'Close > DMA 200' })).toMatchObject({ status: 200, json: { total_matched: 2, rows: [{ stale: false }, { symbol: 'BEHIND', stale: true, as_of_date: YESTERDAY }] } });
  expect(await send('POST', '/api/screen', { query: 'ROCE > 22' })).toMatchObject({ status: 422, json: { errors: [{ code: 'FIELD_NOT_AVAILABLE' }] } });
  expect(await send('POST', '/api/screen/validate', { query: 'ROCEE > 22' })).toMatchObject({ status: 200, json: { valid: false, errors: [{ suggestion: 'Did you mean ROCE?' }] } });
  expect(await send('GET', '/api/fields')).toMatchObject({ status: 200, json: { fields: { length: 60 } } });
  expect(await send('GET', '/api/universes')).toMatchObject({ status: 200, json: { universes: { 3: { id: 'nifty500', stocks: 4, stale: 1 } } } });
  expect(await send('GET', '/api/sector-leaders?top=3')).toMatchObject({ status: 200, json: { top: 3, sectors: [], not_ranked: { length: 11 } } });

  expect(await send('GET', '/api/stock/M%26M/history?days=5')).toMatchObject({ status: 200, json: { symbol: 'M&M', prices: [{ date: YESTERDAY }, { date: TODAY, close: 7 }] } });
  for (const unknown of ['NOPE', '%25', "x'%3B%20DROP%20TABLE%20symbols", '..%2F..%2Fpackage.json']) expect(await send('GET', `/api/stock/${unknown}/history`)).toMatchObject({ status: 404, json: { errors: [{ code: 'NOT_FOUND' }] } });

  const { status, json: saved } = await send('POST', '/api/screens', { name: 'Mine', query: 'Close > 5' });
  expect(status).toBe(201);
  const one = `/api/screens/${saved.id}`;
  expect(await send('GET', '/api/screens')).toEqual({ status: 200, json: { screens: [saved] } });
  expect(await send('GET', one)).toEqual({ status: 200, json: saved });
  expect(await send('PATCH', one, { name: 'Ours' })).toMatchObject({ status: 200, json: { name: 'Ours', query: 'Close > 5' } });
  expect(await send('POST', `${one}/clone`, {})).toMatchObject({ status: 201, json: { name: 'Ours (copy)' } });
  expect(await send('DELETE', one)).toEqual({ status: 204, json: '' });
  expect(await send('GET', one)).toMatchObject({ status: 404, json: { errors: [{ code: 'NOT_FOUND' }] } });

  for (const [method, path] of [['GET', '/api/screen'], ['POST', '/api/fields'], ['PUT', '/api/screens']] as const) expect((await send(method, path)).status).toBe(405);
  expect(readFileSync(log, 'utf8')).toBe('blocked\n'); // The guard was on, and had nothing to report.
});
