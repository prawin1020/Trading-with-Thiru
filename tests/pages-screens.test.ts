import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import type { FieldsAnswer } from '../src/api/types.ts';
import { FILLERS } from './demo-market.ts';
import { at, lists, open, queryBox, run, serveDemoMarket } from './page-fixture.ts';

serveDemoMarket();

describe('saved screens', () => {
  const panel = (page: Page) => page.getByRole('complementary', { name: 'Saved screens' });
  const entry = (page: Page, name: string) => panel(page).getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });

  it('say what the pre-built ones leave out or wait for', async (context) => {
    const page = await open(context);
    const momentum = entry(page, 'Momentum 6M');
    await momentum.waitFor();
    expect(await momentum.textContent()).toBe('Momentum 6MModified: Market Cap condition pending an import of fundamentalsReturn 6M > 20 AND Price > DMA 200');
    for (const name of ['Quality Compounders (available data)', 'Value Quality', 'High Dividend Quality', 'Promoter + FII Accumulation', 'Cash Generators']) expect(await entry(page, name).textContent()).toMatch(/Needs an import of fundamentals.*ROCE/);
    await expect.poll(() => entry(page, 'Sector Leaders: Healthcare').textContent()).toBe('Sector Leaders: Healthcare% from 52w High >= -100On Index: Nifty Healthcare (4)');
    for (const name of ['Near 52W High Leaders', 'Golden Cross', 'Volume Breakout', 'Oversold Quality']) expect(await entry(page, name).textContent()).not.toContain('fundamentals');

    await momentum.getByRole('button').first().click();
    await page.getByRole('main').getByRole('heading', { name: 'Momentum 6M' }).waitFor();
    expect(await page.getByRole('main').getByText('Modified: Market Cap condition pending an import of fundamentals').isVisible()).toBe(true);
    expect(await queryBox(page).inputValue()).toBe('Return 6M > 20 AND Price > DMA 200');
  });

  it('a pending one shows its query, an amber banner and no rows', async (context) => {
    const page = await open(context);
    await entry(page, 'Value Quality').getByRole('button').first().click();
    await page.getByTestId('refusal').waitFor();
    expect(await queryBox(page).inputValue()).toBe('Price to Earning < Industry PE AND Price to Earning > 0 AND ROCE > 18 AND Debt to Market Cap < 0.5 AND Market Capitalization > 500');
    expect(await page.getByTestId('refusal').textContent()).toContain('The query did not run: it needs data that is not loaded');
    expect(await page.getByTestId('no-data-warning').textContent()).toContain(['Price to Earning', 'Industry PE', 'ROCE', 'Debt to Market Cap', 'Market Capitalization'].map((name) => `${name} (No fundamentals imported yet)`).join(', '));
    expect(await page.getByRole('table').count()).toBe(0);
  });

  it('can be saved, changed, edited, cloned and deleted', async (context) => {
    const page = await open(context);
    await run(page, 'RSI < 41');
    await page.getByRole('button', { name: 'Save screen' }).click();
    await page.getByRole('dialog').getByRole('textbox', { name: /^Name/ }).fill('Tired');
    await page.getByRole('dialog').getByRole('textbox', { name: /^Description/ }).fill('Not much strength left');
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await page.getByRole('main').getByRole('heading', { name: 'Tired' }).waitFor();
    expect(await page.getByText('Not much strength left.').isVisible()).toBe(true);
    await lists(page, 'HOTEL', 'DELTA', 'FOXTROT', 'GOLF');

    await run(page, 'RSI < 36');
    await page.getByText('changed since it was opened').waitFor();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect.poll(() => entry(page, 'Tired').textContent()).toBe('TiredRSI < 36');
    expect(await page.getByRole('button', { name: 'Save changes' }).count()).toBe(0);

    await entry(page, 'Tired').getByRole('button', { name: 'More for Tired' }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    await page.getByRole('dialog').getByRole('textbox', { name: /^Name/ }).fill('Exhausted');
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await entry(page, 'Exhausted').getByRole('button', { name: 'More for Exhausted' }).click();
    await page.getByRole('menuitem', { name: 'Clone' }).click();
    await page.getByRole('main').getByRole('heading', { name: 'Exhausted (copy)' }).waitFor();

    for (const name of ['Exhausted (copy)', 'Exhausted']) {
      await entry(page, name).getByRole('button', { name: `More for ${name}` }).click();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
      await expect.poll(() => entry(page, name).count()).toBe(0);
    }
    await page.getByText('None yet.').waitFor();
    await entry(page, 'Golden Cross').getByRole('button', { name: 'More for Golden Cross' }).click();
    expect(await page.getByRole('menuitem').allTextContents()).toEqual(['Clone']);
  });

  it('warn about a name that is in use, but allow it', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    await page.getByRole('button', { name: 'Save screen' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: /^Name/ }).fill('My own');
    expect(await dialog.getByRole('status').count()).toBe(0);
    await dialog.getByRole('textbox', { name: /^Name/ }).fill(' golden cross ');
    expect(await dialog.getByRole('status').textContent()).toBe('There is already a pre-built screen called "Golden Cross". You will have two of that name.');
    expect(await dialog.getByRole('button', { name: 'Save' }).isEnabled()).toBe(true);
  });

  it('opening one replaces a query that was only typed, even if the same one ran last', async (context) => {
    const page = await open(context);
    await entry(page, 'Oversold Quality').getByRole('button').first().click();
    await lists(page, 'FOXTROT');
    await queryBox(page).fill('something else');
    await entry(page, 'Oversold Quality').getByRole('button').first().click();
    await expect.poll(() => queryBox(page).inputValue()).toBe('RSI < 35 AND Price > DMA 200');
  });
});

describe('My Screens', () => {
  const rows = (page: Page, label: string) => page.getByRole('region', { name: label, exact: true }).locator('tbody tr');

  it('lists every screen with what it finds today, and leaves the pre-built ones alone', async (context) => {
    const page = await open(context, '/screens');
    const prebuilt = rows(page, 'Pre-built screens');
    await expect.poll(() => prebuilt.count()).toBe(11);
    expect(await page.getByRole('region', { name: 'Pre-built screens' }).getByRole('columnheader').allTextContents()).toEqual(['Name', 'Universe', 'Query', 'Matched', 'Updated', 'Actions']);
    const cells = async (name: string) => (await prebuilt.filter({ hasText: name }).getByRole('cell').allTextContents()).slice(0, 5);
    await expect.poll(() => cells('Oversold Quality')).toEqual(['Oversold Quality', `Nifty 500 (${12 + FILLERS})`, 'RSI < 35 AND Price > DMA 200', '1', '—']);
    await expect.poll(async () => (await cells('Sector Leaders: Healthcare')).slice(1, 4)).toEqual(['Index: Nifty Healthcare (4)', '% from 52w High >= -100', '3']);
    expect((await cells('Momentum 6M'))[0]).toBe('Momentum 6MModified: Market Cap condition pending an import of fundamentals');
    expect((await cells('Cash Generators')).slice(0, 4)).toEqual(['Cash GeneratorsNeeds an import of fundamentals', `Nifty 500 (${12 + FILLERS})`, 'Cash from operations last year > 0 AND Free cash flow > 0 AND ROCE > 15 AND Debt to Market Cap < 1', '—']);
    expect(await page.getByRole('button', { name: /^(Edit|Delete) / }).count()).toBe(0);
    expect(await page.getByText('Not investment advice').isVisible()).toBe(true);
    await page.getByRole('link', { name: 'Run Oversold Quality' }).click();
    await lists(page, 'FOXTROT');
    expect(await page.getByRole('main').getByRole('heading', { name: 'Oversold Quality' }).isVisible()).toBe(true);
  });

  it('clones, edits and deletes, and says what is wrong with a query', async (context) => {
    const page = await open(context, '/screens');
    await page.getByRole('button', { name: 'Clone Golden Cross' }).click();
    const own = rows(page, 'My screens');
    await expect.poll(() => own.count()).toBe(1);
    await page.getByRole('button', { name: 'Edit Golden Cross (copy)' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: /^Name/ }).fill('Cheap');
    await dialog.getByRole('textbox', { name: 'Query' }).fill('Close < 50 AND');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.getByText('It could not be saved').waitFor();
    await dialog.getByRole('textbox', { name: 'Query' }).fill('Close < 50');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect.poll(async () => (await own.getByRole('cell').allTextContents()).slice(0, 4)).toEqual(['Cheap', `Nifty 500 (${12 + FILLERS})`, 'Close < 50', '1']);
    expect((await own.getByRole('cell').allTextContents())[4]).toMatch(/^\d+ \w{3} \d{4}, \d\d:\d\d IST$/);
    await page.getByRole('button', { name: 'Delete Cheap' }).click();
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await page.getByText('None yet. Save one in the Screener, or clone one of those below.').waitFor();
  });
});

describe('Fields', () => {
  it('lists every field of the API with its names, unit, source, reason and an example, and can be searched', async (context) => {
    const { fields } = (await (await fetch(at('/api/fields'))).json()) as FieldsAnswer;
    const page = await open(context, '/fields');
    const rows = page.getByRole('region', { name: 'Fields' }).locator('tbody tr:has(td)');
    await expect.poll(() => rows.count()).toBe(fields.length);
    expect(await page.getByRole('columnheader').allTextContents()).toEqual(['Field', 'Aliases', 'Unit', 'Source', 'Available', 'Example', 'Actions']);
    const search = page.getByRole('searchbox', { name: 'Search the fields' });
    await search.fill('debt to');
    expect((await rows.filter({ hasText: 'Debt to Market Cap= ' }).locator('td').allTextContents()).slice(0, 6)).toEqual(['Debt to Market Cap= Debt / Market CapitalizationDebt against what the stock market pays for the company', 'Debt to Mcap', 'x', 'Screener.in export', 'No fundamentals imported yet', 'Debt to Market Cap < 0.5']);
    expect((await rows.filter({ has: page.getByText('Debt to equity', { exact: true }) }).locator('td').allTextContents())[4]).toBe('Not offered in Screener export columns');
    await search.fill('rsi');
    expect((await rows.first().locator('td').allTextContents()).slice(1, 6)).toEqual(['RSI', '0-100', 'Local database', 'Yes', 'RSI 14 BETWEEN 50 AND 70']);
    await search.fill('nothing like it');
    await page.getByText('No field is called or described like that.').waitFor();
    expect(await page.getByText('Not investment advice').isVisible()).toBe(true);
  });

  it('copies a name, and inserts an example into the last query without running it', async (context) => {
    const page = await open(context, undefined, { permissions: ['clipboard-read', 'clipboard-write'] });
    await run(page, 'RSI < 41');
    await lists(page, 'HOTEL', 'DELTA', 'FOXTROT', 'GOLF');
    await queryBox(page).fill('RSI < 41 or Close > 1000');
    await page.getByRole('link', { name: 'Fields' }).click();
    await page.getByRole('button', { name: 'Copy ATR 14' }).click();
    await page.getByText('Copied').waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('ATR 14');
    await page.getByRole('button', { name: 'Insert Volume > 2 * Avg Volume 20D into the query' }).click();
    await expect.poll(() => queryBox(page).inputValue()).toBe('(RSI < 41 or Close > 1000) AND Volume > 2 * Avg Volume 20D');
    await lists(page, 'HOTEL', 'DELTA', 'FOXTROT', 'GOLF');
    expect(new URL(page.url()).search).toBe('?q=RSI+%3C+41');
    await page.reload();
    expect(await queryBox(page).inputValue()).toBe('RSI < 41');
  });
});
