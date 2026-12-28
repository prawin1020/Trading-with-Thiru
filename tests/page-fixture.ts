import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContextOptions, Page } from 'playwright-core';
import { afterAll, beforeAll, expect, type TestContext } from 'vitest';
import { openDatabase, type Db } from '../src/db/client.ts';
import { closeBrowser, openPage } from './browser.ts';
import { demoMarket } from './demo-market.ts';
import { temporaryDirectory } from './test-database.ts';
import { startServer } from './web-server.ts';

export const PROOF = 'Close > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70';

let address: string;
/** Where the server of this test file answers. */
export const at = (path = '/screener'): string => address + path;

/** Starts the real server on the made-up market. All tests of a file share it, and one browser. */
export function serveDemoMarket(prepare?: (db: Db) => Promise<unknown>): void {
  const cleanUps: (() => unknown)[] = []; // Done in reverse.
  beforeAll(async () => {
    const later = (task: () => unknown) => void cleanUps.unshift(task);
    const dir = temporaryDirectory(later);
    await demoMarket(join(dir, 'demo.db'), later);
    if (prepare) {
      const db = await openDatabase(`file:${join(dir, 'demo.db')}`);
      await prepare(db);
      await db.$disconnect();
    }
    const networkLog = join(dir, 'network.log');
    const server = await startServer(join(dir, 'demo.db'), networkLog);
    address = server.address;
    later(() => expect(readFileSync(networkLog, 'utf8')).toBe('blocked\n')); // Nothing that a page did made the server use the network.
    later(server.stop);
    later(closeBrowser);
  }, 120_000);
  afterAll(async () => {
    for (const task of cleanUps) await task();
  });
}

/** Opens a page and waits until it is alive: the date at the top comes from the API, so the page's own code has started by then. */
export async function open(context: Pick<TestContext, 'skip'>, path?: string, options?: BrowserContextOptions): Promise<Page> {
  const page = await openPage(context, at(path), options);
  await page.locator('header p').waitFor();
  return page;
}

export const queryBox = (page: Page) => page.getByRole('textbox', { name: 'Query' });
export const symbols = (page: Page) => page.getByRole('region', { name: 'Matching stocks' }).locator('tbody tr td:nth-child(2) button:first-child').allTextContents();
export const heading = (page: Page, name: string) => page.getByRole('columnheader', { name, exact: true });
export const count = (page: Page, id: string) => page.getByTestId(id).textContent();

/** Types a query and runs it with Ctrl+Enter. */
export async function run(page: Page, query: string): Promise<void> {
  await queryBox(page).fill(query);
  await queryBox(page).press('Control+Enter');
  await page.waitForURL((url) => url.searchParams.get('q') === query);
}

/** Waits until the list holds just these stocks, in this order. */
export const lists = (page: Page, ...expected: string[]) => expect.poll(() => symbols(page), { timeout: 8_000 }).toEqual(expected);
