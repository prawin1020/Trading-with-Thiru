import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import type { Locator, Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import type { FieldsAnswer } from '../src/api/types.ts';
import { DEFAULT_COLUMNS } from '../src/ui/columns.ts';
import { FILLERS } from './demo-market.ts';
import { at, count, heading, lists, open, queryBox, run, serveDemoMarket, symbols } from './page-fixture.ts';

serveDemoMarket();

const PROOF_ROWS = ['ALPHA', 'M&M', 'SPLIT', 'BRAVO'];
const table = (page: Page) => page.getByRole('region', { name: 'Matching stocks' });
const FIRST = ['#', 'Symbol', 'Company', 'Sector label'];
const columns = (page: Page) => expect.poll(async () => (await page.getByRole('columnheader').allTextContents()).slice(FIRST.length), { timeout: 8_000 });

describe('the table', () => {
  it('shows only as many rows as a saved screen asks for, until all are wanted or another query runs', async (context) => {
    const page = await open(context, '/screener?limit=2');
    await lists(page, 'ALPHA', 'M&M');
    await page.getByText('2 of 4 matches shown.').waitFor();
    await page.getByRole('button', { name: 'Show all' }).click();
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    await page.goBack();
    await lists(page, 'ALPHA', 'M&M');
    await run(page, 'RSI < 41');
    await lists(page, 'HOTEL', 'DELTA', 'FOXTROT', 'GOLF');
  });

  it('draws only the rows in sight, fetches more than 500 in steps, and still reaches the last one', async (context) => {
    const page = await open(context);
    await run(page, 'Close > 0');
    await expect.poll(() => count(page, 'total-matched')).toBe(String(11 + FILLERS));
    expect((await symbols(page)).length).toBeLessThan(60);
    await page.getByRole('button', { name: `Show ${11 + FILLERS - 500} more` }).click();
    await expect.poll(() => page.getByText('matches shown').count()).toBe(0);
    await table(page).evaluate((box) => box.scrollTo(0, box.scrollHeight));
    await expect.poll(async () => (await symbols(page)).at(-1)).toBe('BROKEN'); // Without a distance from its high, so it comes last.
    await table(page).evaluate((box) => box.scrollTo(box.scrollWidth, box.scrollHeight));
    const left = async (locator: Locator) => Math.round((await locator.boundingBox())!.x);
    const edge = await left(table(page));
    // Both the heading and the symbols stay in sight, however far the rest is scrolled.
    expect([await left(heading(page, 'Symbol')), await left(table(page).locator('tbody tr').last().locator('td').nth(1))]).toEqual([edge, edge]);
    expect((await heading(page, 'Symbol').boundingBox())!.y).toBe((await table(page).boundingBox())!.y + 1);
  });

  it('shows stale stocks only when asked, each with its own day', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    await queryBox(page).fill('Symbol IN (BEHIND, SPLIT)');
    // Both at the same instant: the second change must not undo the first.
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[role=checkbox]')!.click();
      document.querySelector('form')!.requestSubmit();
    });
    await lists(page, 'BEHIND', 'SPLIT');
    expect(await page.getByText('Stale 23 Dec', { exact: true }).isVisible()).toBe(true);
    expect(await page.getByText('1 row of 2 STALE. Their figures are from older days, so this order compares prices of different days.').isVisible()).toBe(true);
    await page.getByRole('checkbox', { name: 'Include stale' }).click();
    await lists(page, 'SPLIT');
  });

  it('puts the notes of the API behind a sign beside the symbol', async (context) => {
    const page = await open(context);
    expect(await page.getByRole('button', { name: 'Notes on ALPHA' }).count()).toBe(0);
    await page.getByRole('button', { name: 'Notes on SPLIT' }).click();
    await page.getByText("ADJUSTED: Bonus 1:1 on 22 Dec 2026. Earlier prices are multiplied by 0.5, so they compare with today's.").waitFor();
  });

  it('stands close or wide, and remembers which', async (context) => {
    const page = await open(context);
    await lists(page, ...PROOF_ROWS);
    const height = async () => Math.round((await table(page).locator('tbody tr').first().boundingBox())!.height);
    expect(await height()).toBe(26);
    await page.getByRole('radio', { name: 'Comfortable' }).click();
    expect(await height()).toBe(36);
    await page.reload();
    await lists(page, ...PROOF_ROWS);
    expect(await height()).toBe(36);
    expect(await page.getByRole('radio', { name: 'Comfortable' }).isChecked()).toBe(true);
  });

  it('opens a stock with a click anywhere on its row, and Escape leads back to the row', async (context) => {
    const page = await open(context);
    await lists(page, ...PROOF_ROWS);
    await page.getByRole('cell', { name: 'M&M Ltd.' }).click();
    await page.getByRole('dialog', { name: 'M&M' }).waitFor();
    await page.keyboard.press('Escape');
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0);
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('M&M');
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'M&M' }).waitFor();
  });

  it('exports the columns on the page and every match, after lines that say where they come from', async (context) => {
    const page = await open(context);
    await lists(page, ...PROOF_ROWS);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^screen-\d{8}-\d{4}\.csv$/);
    const text = readFileSync(await download.path(), 'utf8');
    expect(text.split('\r\n').slice(0, 4)).toEqual(['\uFEFF# Query: Close > DMA 200 AND % from 52w High > -5 AND RSI 14 BETWEEN 50 AND 70', `# Universe: Nifty 500 (${12 + FILLERS} stocks)`, `# Result: 4 matched of ${9 + FILLERS} tested, 1 stale left out`, '# Prices as of: 2026-12-24, end of day, from test']);
    const rows = parse<Record<string, string>>(text, { bom: true, columns: true, comment: '#', comment_no_infix: true });
    expect(rows.map((row) => row.Symbol)).toEqual(PROOF_ROWS);
    expect(Object.keys(rows[0]!)).toEqual(['Symbol', 'Company', 'Sector label', 'As of', 'Stale', ...(await page.getByRole('columnheader').allTextContents()).slice(FIRST.length), 'Notes']);
    expect(rows[0]).toMatchObject({ Symbol: 'ALPHA', 'As of': '2026-12-24', Close: '123456.7', '% from 52w High': '-0.522', 'Return 6M': '' });
  });

  it('copies a link to the screen, with the columns that this browser remembers', async (context) => {
    const page = await open(context, undefined, { permissions: ['clipboard-read', 'clipboard-write'] });
    await run(page, 'RSI > 1');
    const link = async () => {
      await page.getByRole('button', { name: 'Copy link' }).click();
      await page.getByRole('button', { name: 'Copied' }).waitFor();
      return page.evaluate(() => navigator.clipboard.readText());
    };
    expect(await link()).toBe(page.url());
    await page.evaluate(() => localStorage.setItem('columns', 'Close,ATR 14'));
    await page.reload();
    await columns(page).toEqual(['Close', 'ATR 14', 'RSI 14']);
    expect(new URL(await link()).searchParams.get('cols')).toBe('Close,ATR 14,RSI 14');
  });
});

describe('the columns', () => {
  it('show every field without data grey, with the reason of the API, and do not let it be chosen', async (context) => {
    const { fields } = (await (await fetch(at('/api/fields'))).json()) as FieldsAnswer;
    const page = await open(context);
    await page.getByRole('button', { name: 'Columns (9)' }).click();
    const lacking = fields.filter((field) => field.unavailable_because);
    expect(lacking.map(({ name }) => name)).toEqual(expect.arrayContaining(['ROCE', 'Turnover', 'Return 3Y', 'Return 5Y', 'Market Capitalization']));
    for (const { name, unavailable_because } of lacking) {
      const option = page.getByRole('option', { name: `${name} ${unavailable_because}`, exact: true });
      expect(await option.getAttribute('aria-disabled'), name).toBe('true');
    }
    const list = page.getByRole('listbox');
    expect(await list.getByRole('option', { disabled: true }).count()).toBe(lacking.length);
    expect(await list.getByRole('option').count()).toBe(fields.length - 3); // Symbol, company and sector stand in every row.

    await page.getByRole('option', { name: /^ROCE/ }).click({ force: true });
    expect(new URL(page.url()).search).toBe('');
    await page.getByRole('option', { name: /^Turnover/ }).hover();
    await page.getByRole('tooltip', { name: /^Not in nightly feed\. Value of the shares traded\./ }).waitFor();
  });

  it('are listed in groups, and found by any of their names', async (context) => {
    const page = await open(context);
    await page.getByRole('button', { name: 'Columns (9)' }).click();
    expect(await page.locator('[cmdk-group-heading]').allTextContents()).toEqual(['The stock', 'Price', 'Volume', 'Averages', 'Momentum and volatility', '52 weeks', 'Returns', 'Valuation and dividend', 'Sales and profit', 'Returns on capital', 'Debt, cash and shares', 'Shareholders and trading']);
    await page.getByPlaceholder(/Search fields/).fill('sma 50');
    await page.getByRole('listbox', { name: 'Fields' }).getByRole('option', { name: /^DMA 50/ }).click();
    await heading(page, 'DMA 50').waitFor();
  });

  it('change their order, also with the keyboard, and stay that way for the next visit', async (context) => {
    const page = await open(context);
    await columns(page).toEqual([...DEFAULT_COLUMNS, 'DMA 200']);
    await page.getByRole('button', { name: 'Columns (9)' }).click();
    for (const name of ['Return 1M', 'Return 3M', 'Return 6M', 'RSI 14', '% from DMA 200']) await page.getByRole('button', { name: `Remove ${name}` }).click();
    await columns(page).toEqual(['Close', '% from 52w High', 'Volume vs 20D Avg', 'DMA 200']);
    await page.getByRole('button', { name: 'Move DMA 200 up' }).click();
    await columns(page).toEqual(['Close', '% from 52w High', 'DMA 200', 'Volume vs 20D Avg']);
    await page.keyboard.press('Enter'); // The focus is still on the same button, which has moved along.
    await columns(page).toEqual(['Close', 'DMA 200', '% from 52w High', 'Volume vs 20D Avg']);
    await page.getByRole('button', { name: 'Move Close down' }).click();
    await columns(page).toEqual(['DMA 200', 'Close', '% from 52w High', 'Volume vs 20D Avg']);
    expect(new URL(page.url()).searchParams.get('cols')).toBe('DMA 200,Close,% from 52w High,Volume vs 20D Avg');

    await page.goto(at('/screener?q=RSI+%3C+36')); // The query's own field joins those that were chosen.
    await columns(page).toEqual(['DMA 200', 'Close', '% from 52w High', 'Volume vs 20D Avg', 'RSI 14']);
    await page.getByRole('button', { name: 'Columns (5)' }).click();
    await page.getByRole('button', { name: 'Back to the usual columns' }).click();
    await columns(page).toEqual(DEFAULT_COLUMNS);
    await page.reload();
    await columns(page).toEqual(DEFAULT_COLUMNS);
  });
});
