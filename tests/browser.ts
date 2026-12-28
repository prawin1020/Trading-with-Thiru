import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright-core';
import { expect, onTestFinished, type TestContext } from 'vitest';

let running: Promise<Browser | undefined> | undefined;

/** Playwright's own browser if there is one, and otherwise the Chrome or Edge of the computer. */
const browser = () => (running ??= (async () => {
  for (const channel of [undefined, 'chrome', 'msedge']) {
    const started = await chromium.launch({ channel, args: ['--disable-gpu'] }).catch(() => undefined); // Without a real one, imitating it costs more than all else.
    if (started) return started;
  }
  return undefined;
})());

export const closeBrowser = async (): Promise<void> => (await running)?.close();

/** Opens a page in a fresh window. The test fails if the page throws, logs an error or asks any other server for something. */
export async function openPage({ skip }: Pick<TestContext, 'skip'>, address: string, options: BrowserContextOptions = {}): Promise<Page> {
  const found = await browser();
  if (!found) return skip('There is no browser. Install Chrome, or run: npx playwright-core install chromium');
  const context = await found.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  // The browser logs every refusal of the API as an error of its own. The page has to show those, and the tests look for that.
  page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && problems.push(message.text()));
  page.on('request', (request) => !/^(data|blob):/.test(request.url()) && new URL(request.url()).origin !== new URL(address).origin && problems.push(`Request to ${request.url()}`));
  onTestFinished(async () => {
    await context.close();
    expect(problems).toEqual([]);
  });
  await page.goto(address);
  return page;
}
