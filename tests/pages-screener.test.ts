import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import type { Page } from 'playwright-core';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { FieldsAnswer, ScreenAnswer } from '../src/api/types.ts';
import { FILLERS } from './demo-market.ts';
import { at, count, heading, lists, open, PROOF, queryBox, run, serveDemoMarket, symbols } from './page-fixture.ts';

serveDemoMarket();

const ask = async (body: object): Promise<ScreenAnswer> => (await fetch(at('/api/screen'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

describe('the screener', () => {
  it('opens with the proof screen, and shows the counts of the API as they are', async (context) => {
    const page = await open(context);
    expect(await queryBox(page).inputValue()).toBe(PROOF);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    expect(new URL(page.url()).search).toBe('');

    const answer = await ask({ query: PROOF });
    expect(answer).toMatchObject({ total_matched: 4, excluded: { stale: 1, missing_data: { 'DMA 200': 2, '% from 52w High': 1 } } });
    expect(await count(page, 'total-matched')).toBe(String(answer.total_matched));
    expect(await count(page, 'total-tested')).toBe(String(answer.total_tested));
    expect(await count(page, 'excluded-stale')).toBe('1');
    expect(await count(page, 'excluded-missing')).toBe('DMA 200: 2 · % from 52w High: 1');
    expect(await count(page, 'data-as-of')).toBe('24 Dec 2026');
    expect(await page.getByTestId('survivorship').isVisible()).toBe(true);
    expect(await count(page, 'survivorship')).toMatch(/^Index members known only from 24 Dec 2026\. .*\(survivorship bias\)\.$/);
    expect(await page.getByText('Not investment advice').isVisible()).toBe(true);
    expect(await page.getByText('Source: test, end-of-day prices of 24 Dec 2026').isVisible()).toBe(true);
  });

  it('formats prices, percentages and RSI, and offers how the query was read', async (context) => {
    const page = await open(context);
    const cells = page.getByRole('row').filter({ hasText: 'ALPHA Ltd.' }).getByRole('cell');
    await expect.poll(() => cells.allTextContents()).toEqual(['ALPHA', 'ALPHA Ltd.', 'Healthcare', '1,23,456.70', '90.00', '-0.52', '60.0']);
    expect(await page.getByTestId('canonical').isVisible()).toBe(false);
    await page.getByText('How this was interpreted').click();
    expect(await page.getByTestId('canonical').textContent()).toBe('Close > DMA 200 AND % from 52w High > -5 AND RSI 14 BETWEEN 50 AND 70');
    await page.getByText('Why 3 stocks were not tested').click();
    expect(await page.getByText('UNADJUSTED: Demerger on 1 Jun 2026, so there is no DMA 200, % from 52w High: BROKEN').isVisible()).toBe(true);
  });

  it('keeps every screen in the address: a reload, a link and the Back button bring it back', async (context) => {
    const page = await open(context);
    await run(page, 'price > 200dma and Sector = Healthcare');
    await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
    await heading(page, 'Symbol').getByRole('button').click();
    await lists(page, 'ALPHA', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF', 'HOTEL');
    await heading(page, 'Symbol').getByRole('button').click();
    await lists(page, 'HOTEL', 'GOLF', 'FOXTROT', 'ECHO', 'DELTA', 'ALPHA');
    expect(await heading(page, 'Symbol').getAttribute('aria-sort')).toBe('descending');
    await page.getByRole('combobox', { name: 'Universe' }).selectOption('sector:Healthcare');
    await lists(page, 'ECHO', 'DELTA', 'ALPHA');

    await page.reload();
    await lists(page, 'ECHO', 'DELTA', 'ALPHA');
    expect(await queryBox(page).inputValue()).toBe('price > 200dma and Sector = Healthcare');

    const other = await open(context, page.url().slice(at('').length));
    await lists(other, 'ECHO', 'DELTA', 'ALPHA');
    expect(await other.getByRole('combobox', { name: 'Universe' }).inputValue()).toBe('sector:Healthcare');

    for (let i = 0; i < 3; i++) await page.goBack();
    await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
    await page.goBack();
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    expect(await queryBox(page).inputValue()).toBe(PROOF);
  });

  it('warns in amber before a run on ROCE, and shows a banner and no rows after it', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    await queryBox(page).fill('ROCE > 22 AND Close > DMA 200');
    const warning = page.getByTestId('no-data-warning');
    await warning.waitFor();
    expect(await warning.textContent()).toBe('No data yet for ROCE (Phase 5 fundamentals)The query is right, but a run will answer FIELD_NOT_AVAILABLE and find no stocks. Leave out ROCE to get results now.');
    expect(await page.getByText('These are still the results of the last run.').isVisible()).toBe(true);
    expect(await symbols(page)).toHaveLength(4);

    await page.getByRole('button', { name: 'Run' }).click();
    const refusal = page.getByTestId('refusal');
    await refusal.waitFor();
    expect(await refusal.textContent()).toContain('FIELD_NOT_AVAILABLE: ROCE (fundamentals not loaded, Phase 5)');
    expect(await page.getByRole('table').count()).toBe(0);
    expect(await page.getByText('No stock was tested, so there are no rows.').isVisible()).toBe(true);
    expect(await page.getByTestId('survivorship').isVisible()).toBe(true);
  });

  it('warns as well about a field that no stock has a value for yet', async (context) => {
    const page = await open(context);
    await run(page, 'Return 5Y > 100');
    await page.getByTestId('no-data-warning').waitFor();
    expect(await page.getByTestId('no-data-warning').textContent()).toBe('No data yet for Return 5Y (History not loaded yet)A run can test no stock on it.');
    await page.getByText('No stock could be tested, so this says nothing about the query.').waitFor();
    expect(await count(page, 'excluded-missing')).toBe(`Return 5Y: ${11 + FILLERS}`);
  });

  it('marks the place of a mistake and passes on the suggestion', async (context) => {
    const page = await open(context);
    await queryBox(page).fill('Close > DMA 200 AND ROCEE > 22');
    await page.getByText('Unknown field "ROCEE".').waitFor();
    expect(await page.getByText('Did you mean ROCE?').isVisible()).toBe(true);
    expect(await page.locator('mark').textContent()).toBe('ROCEE');
    await queryBox(page).press('Enter');
    await page.getByTestId('refusal').waitFor();
    expect(await page.getByTestId('refusal').textContent()).toContain('Unknown field "ROCEE". Did you mean ROCE?');
    await run(page, 'Close > 1000');
    await lists(page, 'ALPHA');
  });

  it('shows only as many rows as a saved screen asks for, until all are wanted or another query runs', async (context) => {
    const page = await open(context, '/?limit=2');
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
    const table = page.getByRole('region', { name: 'Matching stocks' });
    expect((await symbols(page)).length).toBeLessThan(60);
    await page.getByRole('button', { name: `Show ${11 + FILLERS - 500} more` }).click();
    await expect.poll(() => page.getByText('matches shown').count()).toBe(0);
    await table.evaluate((box) => box.scrollTo(0, box.scrollHeight));
    await expect.poll(async () => (await symbols(page)).at(-1)).toBe('BROKEN'); // Without a distance from its high, so it comes last.
    expect(await heading(page, 'Symbol').isVisible()).toBe(true);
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

  it('exports what the last run found, with plain numbers', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
    expect(download.suggestedFilename()).toBe('screen-nifty500-2026-12-24.csv');
    const rows = parse<Record<string, string>>(readFileSync(await download.path()), { bom: true, columns: true });
    expect(rows.map((row) => row.Symbol)).toEqual(['ALPHA', 'M&M', 'SPLIT', 'BRAVO']);
    expect(rows[0]).toEqual({ Symbol: 'ALPHA', Company: 'ALPHA Ltd.', 'Sector label': 'Healthcare', 'As of': '2026-12-24', Stale: 'no', Close: '123456.7', 'DMA 200': '90', '% from 52w High': '-0.522', 'RSI 14': '60', Notes: '', Source: 'test (EOD)' });
  });

  it('copies a link to the screen', async (context) => {
    const page = await open(context, '/', { permissions: ['clipboard-read', 'clipboard-write'] });
    await run(page, 'RSI > 1');
    await page.getByRole('button', { name: 'Copy link' }).click();
    await page.getByRole('button', { name: 'Copied' }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  });
});

describe('the lists of fields', () => {
  it('show every field without data grey, with the reason of the API, and do not let it be chosen', async (context) => {
    const { fields } = (await (await fetch(at('/api/fields'))).json()) as FieldsAnswer;
    const page = await open(context);
    await page.getByRole('button', { name: 'Columns (4)' }).click();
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

  it('add and remove columns, found by any of their names', async (context) => {
    const page = await open(context);
    await page.getByRole('button', { name: 'Columns (4)' }).click();
    await page.getByPlaceholder(/Search fields/).fill('volume spike');
    await page.getByRole('option', { name: /^Volume vs 20D Avg/ }).click();
    await heading(page, 'Volume vs 20D Avg').waitFor();
    await expect.poll(() => page.getByRole('row').filter({ hasText: 'ALPHA' }).getByRole('cell').last().textContent()).toBe('3.46x');
    await page.getByPlaceholder(/Search fields/).fill('dma 200');
    await page.getByRole('option', { name: /^DMA 200/ }).click();
    await expect.poll(() => heading(page, 'DMA 200').count()).toBe(0);
    await page.getByRole('button', { name: 'Back to the columns that fit the query' }).click();
    await expect.poll(() => new URL(page.url()).search).toBe('');
    await heading(page, 'DMA 200').waitFor();
  });
});

describe('the builder', () => {
  const lines = (page: Page) => page.getByTestId('builder-line');
  const build = async (page: Page, query: string) => {
    await queryBox(page).fill(query);
    await page.getByRole('button', { name: 'Builder' }).click();
  };
  const text = (page: Page) => expect.poll(() => queryBox(page).inputValue());

  it('follows the text, and the text follows it', async (context) => {
    const page = await open(context);
    await build(page, 'rsi > 50 and price > 200 dma');
    await expect.poll(() => lines(page).count()).toBe(2);
    expect(await queryBox(page).inputValue()).toBe('rsi > 50 and price > 200 dma'); // Opening it changes nothing.

    await lines(page).nth(0).getByRole('textbox', { name: 'Right side' }).fill('55.5');
    await text(page).toBe('RSI 14 > 55.5 AND Close > DMA 200');
    await lines(page).nth(0).getByRole('combobox', { name: 'Operator' }).selectOption('BETWEEN');
    await text(page).toBe('RSI 14 BETWEEN 55.5 AND 55.5 AND Close > DMA 200');
    await lines(page).nth(0).getByRole('textbox', { name: 'Right side' }).nth(1).fill('70');
    await page.getByRole('combobox', { name: 'How the lines are joined' }).selectOption('or');
    await lines(page).nth(1).getByRole('button', { name: 'NOT' }).click();
    await text(page).toBe('RSI 14 BETWEEN 55.5 AND 70 OR NOT Close > DMA 200');

    await queryBox(page).fill('RSI > 1 AND (Volume > 2 * Avg Volume 20D OR Return 3M > 10) AND Sector IN (Healthcare, Pharma)');
    await expect.poll(() => lines(page).count()).toBe(4);
    expect(await lines(page).nth(1).getByRole('textbox', { name: 'Right side' }).inputValue()).toBe('2 * Avg Volume 20D');
    await lines(page).nth(1).getByRole('button', { name: 'Remove the condition' }).click(); // Its group of two dissolves.
    await text(page).toBe('RSI 14 > 1 AND Return 3M > 10 AND Sector IN (Healthcare, Pharma)');

    await page.getByRole('button', { name: 'Run' }).click();
    await page.waitForURL((url) => url.searchParams.get('query') === 'RSI 14 > 1 AND Return 3M > 10 AND Sector IN (Healthcare, Pharma)');
  });

  it('adds conditions and groups, and takes formulas', async (context) => {
    const page = await open(context);
    await build(page, '');
    await page.getByRole('button', { name: 'Condition', exact: true }).click();
    await text(page).toBe('RSI 14 > 50');
    await page.getByRole('button', { name: 'Group', exact: true }).click();
    await text(page).toBe('RSI 14 > 50 AND (RSI 14 > 50 OR RSI 14 > 50)');
    const line = lines(page).nth(0);
    await line.getByRole('combobox', { name: 'Right side: kind' }).selectOption('formula');
    const formula = line.getByRole('textbox', { name: 'Right side' });
    await formula.fill('1.5 * Clse');
    await formula.press('Enter');
    await line.getByText('Unknown field "Clse".').waitFor();
    await formula.fill('(open + close) / 2');
    await formula.press('Enter');
    await text(page).toBe('RSI 14 > (Open + Close) / 2 AND (RSI 14 > 50 OR RSI 14 > 50)');
    expect(new URL(page.url()).search).toBe(''); // Enter in a formula does not run the query.
  });

  it('calls a sector label by that name, and greys fields without data', async (context) => {
    const page = await open(context);
    await build(page, 'Close > 1');
    await lines(page).getByRole('button', { name: 'Left side: Close' }).click();
    expect(await page.getByRole('option', { name: 'ROCE Phase 5 fundamentals' }).getAttribute('aria-disabled')).toBe('true');
    await page.getByRole('option', { name: /^Sector/ }).click();
    const value = lines(page).getByRole('combobox', { name: 'Sector' });
    await value.selectOption({ label: 'Sector label: Healthcare' });
    await text(page).toBe('Sector = Healthcare');
    expect((await value.locator('option').allTextContents()).every((label) => label.startsWith('Sector label: '))).toBe(true);
    await lines(page).getByRole('combobox', { name: 'Operator' }).selectOption('NOT IN');
    await lines(page).getByRole('button', { name: 'Value' }).click();
    await text(page).toMatch(/^Sector NOT IN \(Healthcare, \w+\)$/);
  });

  it('cannot be used in the moment before new text has been read, or it would bring back the old query', async (context) => {
    const page = await open(context);
    await page.getByRole('button', { name: 'Builder' }).click();
    await expect.poll(() => lines(page).count()).toBe(3);
    await page.route('**/api/screen/validate', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    });
    await queryBox(page).fill('Close > 1');
    expect(await page.locator('#builder').getAttribute('inert')).toBe('');
    await expect.poll(() => lines(page).count()).toBe(1);
    expect(await page.locator('#builder').getAttribute('inert')).toBeNull();
    expect(await queryBox(page).inputValue()).toBe('Close > 1');
  });

  it('waits while the text has a mistake, and stays usable when a range is backwards for a moment', async (context) => {
    const page = await open(context);
    await build(page, 'RSI between 50 and');
    await page.getByText('The builder shows the query again as soon as that is corrected.').waitFor();
    await queryBox(page).fill('RSI between 50 and 70');
    await expect.poll(() => lines(page).count()).toBe(1);
    await lines(page).getByRole('textbox', { name: 'Right side' }).nth(0).fill('80');
    await page.getByText('Nothing lies between 80 and 70').waitFor();
    await lines(page).getByRole('textbox', { name: 'Right side' }).nth(1).fill('90');
    await text(page).toBe('RSI 14 BETWEEN 80 AND 90');
    await expect.poll(() => page.getByText('Nothing lies between').count()).toBe(0);
  });
});

it('says so when the server does not answer', async (context) => {
  const page = await open(context);
  await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
  await page.route('**/api/screen', (route) => route.abort());
  onTestFinished(() => page.unrouteAll());
  await queryBox(page).fill('Close > 5');
  await queryBox(page).press('Enter');
  await expect.poll(() => page.getByTestId('refusal').textContent({ timeout: 8_000 }), { timeout: 12_000 }).toContain('The server does not answer. Is it still running?');
});
