import { readFileSync } from 'node:fs';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { exportOf, importText, SYNTHETIC_LINE } from './fundamentals-fixture.ts';
import { count, heading, lists, open, queryBox, run, serveDemoMarket, symbols } from './page-fixture.ts';

/** Four stocks of the made-up market with fundamentals, one of them with a figure that cannot be right. */
const FILE = `${SYNTHETIC_LINE}\n${exportOf([
  { 'NSE Code': 'ALPHA', 'P/E': 11.11, 'Industry PE': 22.22, ROCE: 33.33, Debt: 111, 'Mar Cap': 1_110, 'Delivery percentage 1M': 44.44, Leverage: 2.22, 'Credit rating': 'AA+', 'Sales growth': -5.55, 'Return on equity': '' },
  { 'NSE Code': 'BRAVO', 'P/E': 22.22, 'Industry PE': 11.11, ROCE: 22.22, Debt: 5, 'Mar Cap': 2_222, 'Delivery percentage 1M': 55.55, Leverage: 3.33, 'Credit rating': 'AAA', 'Sales growth': 11.11 },
  { 'NSE Code': 'M&M', 'P/E': 0.11, 'Industry PE': 22.22, ROCE: 22.22, Debt: 0, 'Mar Cap': 3_333, 'Delivery percentage 1M': 66.66, Leverage: 1.11, 'Credit rating': 'AAA', 'Sales growth': 22.22 },
  { 'NSE Code': 'SPLIT', 'P/E': 22.22, 'Industry PE': 33.33, ROCE: '', Debt: 5, 'Mar Cap': 4_444, 'Delivery percentage 1M': 33.33, Leverage: 1.11, 'Credit rating': 'A', 'Sales growth': 0 },
])}`;
serveDemoMarket((db) => importText(db, FILE, { asOf: '2026-12-22' }));

const BADGE = 'SYNTHETIC FIXTURE';
const row = (page: Page, symbol: string) => page.getByRole('region', { name: 'Matching stocks' }).locator('tbody tr').filter({ has: page.getByRole('button', { name: symbol, exact: true }) });

it('every page has two dates at the top, and the badge for made-up figures', async (context) => {
  for (const path of ['/screener', '/screens', '/sector-leaders', '/fields']) {
    const page = await open(context, path);
    expect(await page.getByTestId('dates').innerText(), path).toBe(`EOD\nPrices of 24 Dec 2026\n${BADGE}\nFundamentals of 22 Dec 2026`);
    if (path !== '/sector-leaders') await expect.poll(() => page.getByTestId('fundamentals-source').textContent()).toBe('SYNTHETIC FIXTURE: the fundamentals are made up. Do not use them for decisions.'); // That page has prices only.
  }
});

describe('a screen on fundamentals', () => {
  it('compares two fields, shows both dates, and counts apart why stocks were not tested', async (context) => {
    const page = await open(context);
    await run(page, 'Price to Earning < Industry PE AND ROCE > 15');
    await lists(page, 'ALPHA', 'M&M');
    expect([await count(page, 'data-as-of'), await count(page, 'fundamentals-as-of')]).toEqual(['24 Dec 2026', '22 Dec 2026']);
    expect(await page.getByTestId('summary').getByText(BADGE, { exact: true }).isVisible()).toBe(true);
    expect(await count(page, 'excluded-missing')).toBe('No row in the export: 517 · Field blank in export: ROCE 1');
    expect((await page.getByRole('columnheader').allTextContents()).slice(4, 9)).toEqual(['Close', 'Price to Earning', 'Industry PE', 'ROCE', '% from 52w High']);
    expect((await row(page, 'ALPHA').locator('td').allTextContents()).slice(4, 8)).toEqual(['1,23,456.70', '11.11x', '22.22x', '33.33']);
    expect(await page.getByText('1 row of 2 with a figure that looks wrong. The notes say which.').isVisible()).toBe(true);
    await page.getByRole('button', { name: 'Notes on M&M' }).click();
    expect(await page.getByRole('dialog', { name: 'Notes on M&M' }).textContent()).toBe('CHECK: Price to Earning is 0.11, and below 1 is hardly possible.');
  });

  it('gives no second date beside the counts where fundamentals play no part', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    expect(await page.getByTestId('fundamentals-as-of').count()).toBe(0);
    expect(await count(page, 'excluded-missing')).toBe('DMA 200: 2 · % from 52w High: 1');
  });

  it('marks what is a snapshot and what is not verified, over the column and in the list', async (context) => {
    const page = await open(context);
    await run(page, 'Delivery % 1M > 40 AND Leverage > 2 AND Debt to Market Cap < 1');
    await lists(page, 'ALPHA', 'BRAVO');
    expect(await heading(page, 'Delivery % 1M (snapshot)').getAttribute('title')).toContain("A snapshot of the export's day, not a daily series");
    expect(await heading(page, 'Leverage (not verified)').getAttribute('title')).toContain("Screener's definition is not verified");
    expect(await heading(page, 'Debt to Market Cap').getAttribute('title')).toContain('Formula: Debt / Market Capitalization');
    expect(await page.getByText('What Screener means by Leverage is not verified.').isVisible()).toBe(true);
    await page.getByRole('button', { name: /^Columns/ }).click();
    await page.getByPlaceholder('Search fields, such as RSI or PE').fill('deliv');
    expect(await page.getByRole('option', { name: /^Delivery % 1M/ }).textContent()).toBe('Delivery % 1M, chosensnapshot%');
  });

  it('compares a rating as a text, and growth is green or red while ROCE has no sign', async (context) => {
    const page = await open(context);
    await run(page, 'Credit rating IN (AAA, "AA+") AND Sales growth != 0');
    await lists(page, 'ALPHA', 'M&M', 'BRAVO');
    const growth = (symbol: string) => row(page, symbol).locator('td').nth(6).locator('span');
    expect([await growth('ALPHA').textContent(), await growth('BRAVO').textContent()]).toEqual(['-5.55', '+11.11']);
    expect([await growth('ALPHA').getAttribute('class'), await growth('BRAVO').getAttribute('class')]).toEqual(['text-down', 'text-up']);
    await queryBox(page).fill('Credit rating > 5');
    await page.getByText('Credit rating is text, so > does not work with it.').waitFor();
  });

  it('refuses ROE and Debt to equity with the reason', async (context) => {
    const page = await open(context);
    await run(page, 'ROE > 15 AND Debt to equity < 1');
    const refusal = page.getByTestId('refusal');
    await refusal.waitFor();
    expect(await refusal.textContent()).toContain('FIELD_NOT_AVAILABLE: Debt to equity (not offered in Screener export columns)');
    expect(await refusal.textContent()).toContain('FIELD_NOT_AVAILABLE: ROE (blank for every stock in the export of 2026-12-22)');
    expect(await page.getByRole('table').count()).toBe(0);
  });

  it('saves a CSV file that says first that its figures are made up', async (context) => {
    const page = await open(context);
    await run(page, 'Delivery % 1M > 60');
    await lists(page, 'M&M');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
    const lines = readFileSync(await download.path(), 'utf8').split('\r\n');
    expect(lines[0]).toBe('\uFEFF# SYNTHETIC FIXTURE - NOT REAL FUNDAMENTALS - DO NOT USE FOR DECISIONS');
    expect(lines).toContain('# Prices as of: 2026-12-24, end of day, from test');
    expect(lines).toContain('# Fundamentals as of: 2026-12-22, from Screener.in CSV export');
    expect(lines.find((line) => line.startsWith('Symbol,'))).toContain('Close,Delivery % 1M (snapshot),% from 52w High');
  });
});

it('Momentum 6M has its market cap again and no badge, and a screen without one of its columns says which', async (context) => {
  const page = await open(context, '/screens');
  const cells = (name: string) => page.getByRole('region', { name: 'Pre-built screens' }).locator('tbody tr').filter({ hasText: name }).getByRole('cell').allTextContents();
  await expect.poll(async () => (await cells('Momentum 6M')).slice(0, 4)).toEqual(['Momentum 6M', 'Nifty 500 (522)', 'Return 6M > 20 AND Price > DMA 200 AND Market Cap > 1000', '0']);
  expect((await cells('Value Quality'))[0]).toBe('Value Quality');
  expect((await cells('Quality Compounders'))[0]).toBe('Quality Compounders (available data)No data for Avg ROE, EPS growth 5Years');
  expect(await page.getByText(/Modified|Needs an import/).count()).toBe(0);
  await page.getByRole('link', { name: 'Run Value Quality' }).click();
  await lists(page, 'M&M', 'ALPHA'); // Cheapest first.
  expect(await symbols(page)).toHaveLength(2);
});

describe('the stock drawer', () => {
  it('has the fundamentals in a part of their own, with their date, the badge and what looks wrong', async (context) => {
    const page = await open(context, '/screener?stock=M%26M');
    const part = page.getByTestId('fundamentals');
    await part.getByText('Price to Earning').waitFor();
    expect(await part.getByRole('heading').innerText()).toMatch(/^Fundamentals\s+of 22 Dec 2026\s+SYNTHETIC FIXTURE$/);
    expect(await part.locator('dl > div').allTextContents()).toEqual(['Market Capitalization3,333.00', 'Price to Earning0.11x', 'Industry PE22.22x', 'Sales growth %+22.22', 'ROCE %22.22', 'Debt0.00', 'Credit ratingAAA', 'Leverage (not verified)1.11x', 'Delivery % 1M (snapshot)66.66', 'Debt to Market Cap0.00x', 'Earnings Yield %909.09']);
    expect(await page.getByTestId('stock-notes').textContent()).toBe('CHECK Price to Earning is 0.11, and below 1 is hardly possible.');
    expect(await page.getByRole('heading', { name: /^Figures/ }).textContent()).toBe('Figures of 24 Dec 2026');
  });

  it('says so if the export has nothing on the stock', async (context) => {
    const page = await open(context, '/screener?stock=GOLF');
    await expect.poll(() => page.getByTestId('fundamentals').locator('p').textContent()).toBe('The export has no figures for this stock. It covers 4 stocks of the Nifty 500.');
  });
});

it('nothing sticks out on a phone, and both dates are in sight', async (context) => {
  const page = await open(context, '/screener?q=ROCE+%3E+15', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await lists(page, 'ALPHA', 'M&M', 'BRAVO');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(await page.getByTestId('dates').innerText()).toContain('Fundamentals of 22 Dec 2026');
});
