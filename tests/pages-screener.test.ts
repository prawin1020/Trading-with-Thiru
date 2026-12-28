import { describe, expect, it } from 'vitest';
import type { ScreenAnswer } from '../src/api/types.ts';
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
    expect(await count(page, 'universe')).toBe(`Nifty 500 (${answer.universe.stocks})`);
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

  it('has the usual columns, what the query tests, and numbers as India writes them', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    const row = await page.getByRole('row').filter({ hasText: 'ALPHA Ltd.' }).getByRole('cell').allTextContents();
    const headings = await page.getByRole('columnheader').allTextContents();
    expect(Object.fromEntries(headings.map((name, i) => [name, row[i]]))).toEqual({
      '#': '1', Symbol: 'ALPHA', Company: 'ALPHA Ltd.', 'Sector label': 'Healthcare', Close: '1,23,456.70', '% from 52w High': '-0.52',
      'Return 1M': '+4.00', 'Return 3M': '-3.00', 'Return 6M': '—', 'RSI 14': '60.0', '% from DMA 200': '+137074.11', 'Volume vs 20D Avg': '3.46x', 'DMA 200': '90.00',
    });
  });

  it('colours changes only, and never a whole row', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    const coloured = await page.getByRole('table').evaluate((table) => {
      const usual = getComputedStyle(table).color;
      const headings = [...table.querySelectorAll('th')].map((th) => th.textContent);
      const cells = [...table.querySelectorAll<HTMLTableCellElement>('tbody td')].filter((td) => td.textContent && td.cellIndex > 2 && getComputedStyle(td.querySelector('span') ?? td).color !== usual && td.textContent !== '—');
      return [...new Set(cells.map((td) => headings[td.cellIndex]))];
    });
    expect(coloured).toEqual(['Return 1M', 'Return 3M', 'Return 6M']);
    expect(await page.locator('tbody tr').first().evaluate((row) => getComputedStyle(row).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  });

  it('offers how the query was read, and why stocks were not tested', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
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

    expect(new URL(page.url()).search).toBe('?universe=sector%3AHealthcare&q=price+%3E+200dma+and+Sector+%3D+Healthcare&sort=Symbol');
    const other = await open(context, page.url().slice(at('').length));
    await lists(other, 'ECHO', 'DELTA', 'ALPHA');
    expect(await other.getByRole('combobox', { name: 'Universe' }).inputValue()).toBe('sector:Healthcare');

    for (let i = 0; i < 3; i++) await page.goBack();
    await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
    await page.goBack();
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    expect(await queryBox(page).inputValue()).toBe(PROOF);
  });

  it('still understands the first addresses', async (context) => {
    const page = await open(context, '/?query=RSI+%3C+36&columns=Close');
    await lists(page, 'FOXTROT', 'GOLF');
    expect(new URL(page.url()).pathname).toBe('/screener');
    expect(await page.getByRole('columnheader').allTextContents()).toEqual(['#', 'Symbol', 'Company', 'Sector label', 'Close']);
  });

  it('warns in amber before a run on ROCE, and shows a banner and no rows after it', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    await queryBox(page).fill('ROCE > 22 AND Close > DMA 200');
    const warning = page.getByTestId('no-data-warning');
    await warning.waitFor();
    expect(await warning.textContent()).toBe('No data yet for ROCE (No fundamentals imported yet)The query is right, but a run will answer FIELD_NOT_AVAILABLE and find no stocks. Leave out ROCE to get results now.');
    expect(await page.getByText('These are still the results of the last run.').isVisible()).toBe(true);
    expect(await symbols(page)).toHaveLength(4);

    await page.getByRole('button', { name: 'Run' }).click();
    const refusal = page.getByTestId('refusal');
    await refusal.waitFor();
    expect(await refusal.textContent()).toContain('FIELD_NOT_AVAILABLE: ROCE (no fundamentals imported yet)');
    expect(await page.getByRole('table').count()).toBe(0);
    expect(await page.getByText('No stock was tested, so there are no rows.').isVisible()).toBe(true);
    expect(await page.getByTestId('survivorship').isVisible()).toBe(true);
  });

  it('warns as well about a field that no stock has a value for yet', async (context) => {
    const page = await open(context);
    await run(page, 'Return 5Y > 100');
    await page.getByTestId('no-data-warning').waitFor();
    expect(await page.getByTestId('no-data-warning').textContent()).toBe('No data yet for Return 5Y (History not loaded yet)A run can test no stock on it.');
    await page.getByTestId('empty').waitFor();
    expect(await page.getByTestId('empty').textContent()).toBe('No stock could be testedEach lacks a figure that the query needs, so this says nothing about the query.');
    expect(await count(page, 'excluded-missing')).toBe(`Return 5Y: ${11 + FILLERS}`);
  });

  it('marks the place of a mistake, and a click on the proposal corrects it', async (context) => {
    const page = await open(context);
    await queryBox(page).fill('Close > 1000 AND ROCEE > 22');
    await page.getByText('Unknown field "ROCEE".').waitFor();
    expect(await page.locator('mark').textContent()).toBe('ROCEE');
    await queryBox(page).press('Control+Enter');
    await page.getByTestId('refusal').waitFor();
    expect(await page.getByTestId('refusal').textContent()).toBe('The query did not runAt position 17: Unknown field "ROCEE". Did you mean ROCE?');
    const asked = page.waitForRequest((request) => request.url().endsWith('/validate'), { timeout: 300 }); // Not only after the pause that typing gets.
    await page.getByRole('button', { name: 'ROCE', exact: true }).click();
    expect(await queryBox(page).inputValue()).toBe('Close > 1000 AND ROCE > 22');
    expect((await asked).postDataJSON()).toEqual({ query: 'Close > 1000 AND ROCE > 22' });
    await page.getByTestId('no-data-warning').waitFor();
    expect(await page.locator('mark').count()).toBe(0);
    await run(page, 'Close > 1000');
    await lists(page, 'ALPHA');
  });

  it('tells apart why a list is empty', async (context) => {
    const page = await open(context);
    await run(page, 'Close > 99999999');
    const empty = page.getByTestId('empty');
    await expect.poll(() => empty.textContent()).toMatch(/^No matchesNone of the \d+ stocks tested meets the query\.$/);
    expect(await page.getByTestId('refusal').count()).toBe(0);
    await page.getByRole('combobox', { name: 'Universe' }).selectOption('sector:Realty');
    await expect.poll(() => empty.textContent()).toBe('Every stock is staleNone of the 1 stock has its prices of 24 Dec 2026 yet. Tick "Include stale" to see them with older ones, or load the day with: npm run sync -- daily');
    await page.getByRole('checkbox', { name: 'Include stale' }).click();
    await run(page, 'Close > 5');
    await lists(page, 'BEHIND');
  });

  it('shows where the table will be while the first rows load', async (context) => {
    const page = await open(context, '/fields');
    let answer = () => {};
    const wait = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/api/screen', async (route) => {
      await wait;
      await route.continue();
    });
    await page.getByRole('link', { name: 'Screener' }).click();
    await page.getByTestId('skeleton').waitFor();
    expect(await page.getByRole('status').filter({ hasText: 'Running the query' }).count()).toBe(1);
    answer();
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    expect(await page.getByTestId('skeleton').count()).toBe(0);
  });
});
