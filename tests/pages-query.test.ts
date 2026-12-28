import { describe, expect, it, onTestFinished } from 'vitest';
import type { ValidationAnswer } from '../src/api/types.ts';
import { at, lists, open, PROOF, queryBox, serveDemoMarket } from './page-fixture.ts';

serveDemoMarket();

const send = async <T>(path: string, body: object): Promise<T> => (await fetch(at(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

describe('the query box', () => {
  it('runs with Ctrl+Enter, while Enter makes a new line', async (context) => {
    const page = await open(context);
    await queryBox(page).fill('Close > 1000');
    await queryBox(page).press('Enter');
    await queryBox(page).pressSequentially('AND RSI > 1');
    expect(await queryBox(page).inputValue()).toBe('Close > 1000\nAND RSI > 1');
    expect(new URL(page.url()).search).toBe('');
    await queryBox(page).press('Control+Enter');
    await lists(page, 'ALPHA');
  });

  it('gets the focus with /, except where a / is being typed', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    await page.keyboard.press('/');
    expect(await queryBox(page).evaluate((box) => box === document.activeElement)).toBe(true);
    await page.keyboard.type(' / 2');
    expect(await queryBox(page).inputValue()).toBe(`${PROOF} / 2`);
    await page.getByRole('button', { name: /^Columns/ }).click();
    await page.keyboard.type('/x');
    expect(await page.getByPlaceholder(/Search fields/).inputValue()).toBe('/x');
  });

  it('asks the API about a text only once typing pauses', async (context) => {
    const page = await open(context);
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
    const asked: string[] = [];
    page.on('request', (request) => request.url().endsWith('/validate') && asked.push(request.postDataJSON().query));
    await queryBox(page).fill('');
    await queryBox(page).pressSequentially('RSI > 55 AND Close > 7', { delay: 25 });
    await expect.poll(() => asked).toEqual(['RSI > 55 AND Close > 7']);
  });

  it('formats, copies and clears the query, and Ctrl+Z takes it back', async (context) => {
    const page = await open(context, undefined, { permissions: ['clipboard-read', 'clipboard-write'] });
    await queryBox(page).fill('price>200dma and rsi<70');
    await page.getByRole('button', { name: 'Format query' }).click();
    expect(await queryBox(page).inputValue()).toBe('Close > DMA 200 AND RSI 14 < 70');
    expect(await page.getByRole('button', { name: 'Format query' }).isDisabled()).toBe(true);
    await page.getByRole('button', { name: 'Copy query' }).click();
    await page.getByRole('button', { name: 'Copied' }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Close > DMA 200 AND RSI 14 < 70');
    await page.getByRole('button', { name: 'Clear' }).click();
    expect(await queryBox(page).inputValue()).toBe('');
    await page.keyboard.press('Control+z');
    expect(await queryBox(page).inputValue()).toBe('Close > DMA 200 AND RSI 14 < 70');
    await page.keyboard.press('Control+z');
    expect(await queryBox(page).inputValue()).toBe('price>200dma and rsi<70');
    expect(new URL(page.url()).search).toBe('');
  });

  it('puts in an example without running it, and every example works', async (context) => {
    const page = await open(context);
    const examples = page.getByRole('combobox', { name: 'Example queries' });
    const texts = (await examples.locator('option:not([disabled])').allTextContents()).filter(Boolean);
    expect(texts.length).toBeGreaterThan(4);
    for (const query of texts) expect(await send<ValidationAnswer>('/api/screen/validate', { query }), query).toMatchObject({ valid: true, runnable: true });
    await examples.selectOption(texts[1]!);
    expect(await queryBox(page).inputValue()).toBe(texts[1]);
    expect(new URL(page.url()).search).toBe('');
    await page.getByText('These are still the results of the last run.').waitFor();
  });

  it('completes field names from the list of the API', async (context) => {
    const page = await open(context);
    const list = page.getByRole('listbox', { name: 'Suggestions' });
    await queryBox(page).fill('');
    await queryBox(page).pressSequentially('close > dm');
    await expect.poll(() => list.getByRole('option').allTextContents()).toEqual(['DMA 20price', 'DMA 50price', 'DMA 100price', 'DMA 200price', '% from DMA 200%']);
    await queryBox(page).press('ArrowDown');
    expect(await list.getByRole('option', { selected: true }).textContent()).toBe('DMA 50price');
    await queryBox(page).press('Enter');
    expect(await queryBox(page).inputValue()).toBe('close > DMA 50 ');
    expect(await list.count()).toBe(0);

    await queryBox(page).pressSequentially('AND roc');
    expect(await list.getByRole('option').allTextContents()).toEqual(['ROCENo fundamentals imported yet', 'Avg ROCE 10YearsNo fundamentals imported yet']);
    expect(await list.getByRole('option').first().getAttribute('aria-disabled')).toBe('true');
    await list.getByRole('option').first().click({ force: true });
    expect(await queryBox(page).inputValue()).toBe('close > DMA 50 AND roc');
    await queryBox(page).press('Escape');
    expect(await list.count()).toBe(0);

    await queryBox(page).fill('');
    await queryBox(page).pressSequentially('Sector = hea');
    expect(await list.getByRole('option').allTextContents()).toEqual(['Sector label: Healthcare']);
    await queryBox(page).press('Tab');
    expect(await queryBox(page).inputValue()).toBe('Sector = Healthcare');
    expect(new URL(page.url()).search).toBe('');
    await queryBox(page).press('Control+Enter');
    await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
  });
});

it('says so when the server does not answer', async (context) => {
  const page = await open(context);
  await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
  await page.route('**/api/screen', (route) => route.abort());
  onTestFinished(() => page.unrouteAll());
  await queryBox(page).fill('Close > 5');
  await queryBox(page).press('Control+Enter');
  await expect.poll(() => page.getByTestId('refusal').textContent({ timeout: 8_000 }), { timeout: 12_000 }).toContain('The server does not answer. Is it still running?');
});
