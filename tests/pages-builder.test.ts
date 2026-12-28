import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { open, queryBox, serveDemoMarket } from './page-fixture.ts';

serveDemoMarket();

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
    expect(await page.getByRole('button', { name: 'NOT', pressed: true }).count()).toBe(1);
    expect(await lines(page).nth(1).getByRole('button', { name: 'NOT' }).count()).toBe(0); // Only the one in front of the line.

    await queryBox(page).fill('RSI > 1 AND (Volume > 2 * Avg Volume 20D OR Return 3M > 10) AND Sector IN (Healthcare, Pharma)');
    await expect.poll(() => lines(page).count()).toBe(4);
    expect(await lines(page).nth(1).getByRole('textbox', { name: 'Right side' }).inputValue()).toBe('2 * Avg Volume 20D');
    await lines(page).nth(1).getByRole('button', { name: 'Remove the condition' }).click(); // Its group of two dissolves.
    await text(page).toBe('RSI 14 > 1 AND Return 3M > 10 AND Sector IN (Healthcare, Pharma)');

    await page.getByRole('button', { name: 'Run' }).click();
    await page.waitForURL((url) => url.searchParams.get('q') === 'RSI 14 > 1 AND Return 3M > 10 AND Sector IN (Healthcare, Pharma)');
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
    const list = page.getByRole('listbox', { name: 'Fields' });
    expect(await list.getByRole('option', { name: 'ROCE No fundamentals imported yet' }).getAttribute('aria-disabled')).toBe('true');
    await list.getByRole('option', { name: /^Sector/ }).click();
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
    await expect.poll(() => lines(page).count(), { timeout: 8_000 }).toBe(1);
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
