import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { FILLERS, HEALTHCARE } from './demo-market.ts';
import { at, count, heading, lists, open, PROOF, queryBox, run, serveDemoMarket } from './page-fixture.ts';

serveDemoMarket();

describe('saved screens', () => {
  const panel = (page: Page) => page.getByRole('complementary', { name: 'Saved screens' });
  const entry = (page: Page, name: string) => panel(page).getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });

  it('say what the pre-built ones leave out or wait for', async (context) => {
    const page = await open(context);
    const momentum = entry(page, 'Momentum 6M');
    await momentum.waitFor();
    expect(await momentum.textContent()).toBe('Momentum 6MModified: Market Cap condition pending Phase 5Return 6M > 20 AND Price > DMA 200');
    for (const name of ['Quality Compounders', 'Value', 'Low Debt Growth', 'Quality Momentum']) expect(await entry(page, name).textContent()).toMatch(new RegExp(`^${name}Pending Phase 5.*(ROCE|Debt to equity)`));
    await expect.poll(() => entry(page, 'Sector Leaders: Healthcare').textContent()).toBe('Sector Leaders: Healthcare% from 52w High >= -100On Index: Nifty Healthcare (4)');
    for (const name of ['Near 52W High Leaders', 'Golden Cross', 'Volume Breakout', 'Oversold Quality']) expect(await entry(page, name).textContent()).not.toContain('Phase 5');

    await momentum.getByRole('button').first().click();
    await page.getByRole('main').getByRole('heading', { name: 'Momentum 6M' }).waitFor();
    expect(await page.getByRole('main').getByText('Modified: Market Cap condition pending Phase 5').isVisible()).toBe(true);
    expect(await queryBox(page).inputValue()).toBe('Return 6M > 20 AND Price > DMA 200');
  });

  it('a pending one shows its query, an amber banner and no rows', async (context) => {
    const page = await open(context);
    await entry(page, 'Value').getByRole('button').first().click();
    await page.getByTestId('refusal').waitFor();
    expect(await queryBox(page).inputValue()).toBe('Price to Earning < 15 AND ROCE > 18 AND Debt to equity < 0.5 AND Market Capitalization > 500');
    expect(await page.getByTestId('refusal').textContent()).toContain('The query did not run: it needs data that is not loaded');
    expect(await page.getByTestId('no-data-warning').textContent()).toContain('Price to Earning (Phase 5 fundamentals), ROCE (Phase 5 fundamentals), Debt to equity (Phase 5 fundamentals), Market Capitalization (Phase 5 fundamentals)');
    expect(await page.getByRole('table').count()).toBe(0);
  });

  it('can be saved, changed, renamed, cloned and deleted', async (context) => {
    const page = await open(context);
    await run(page, 'RSI < 41');
    await page.getByRole('button', { name: 'Save as' }).click();
    await page.getByRole('dialog').getByRole('textbox', { name: /^Name/ }).fill('Tired');
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await page.getByRole('main').getByRole('heading', { name: 'Tired' }).waitFor();
    await lists(page, 'HOTEL', 'DELTA', 'FOXTROT', 'GOLF');

    await run(page, 'RSI < 36');
    await page.getByText('changed since it was opened').waitFor();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => entry(page, 'Tired').textContent()).toBe('TiredRSI < 36');

    await entry(page, 'Tired').getByRole('button', { name: 'More for Tired' }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await page.getByRole('dialog').getByRole('textbox', { name: /^Name/ }).fill('Exhausted');
    await page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click();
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

  it('opening one replaces a query that was only typed, even if the same one ran last', async (context) => {
    const page = await open(context);
    await entry(page, 'Oversold Quality').getByRole('button').first().click();
    await lists(page, 'FOXTROT');
    await queryBox(page).fill('something else');
    await entry(page, 'Oversold Quality').getByRole('button').first().click();
    await expect.poll(() => queryBox(page).inputValue()).toBe('RSI < 35 AND Price > DMA 200');
  });
});

describe('an index and a sector label of the same name', () => {
  it('are told apart in the list of universes, and explained when both filter', async (context) => {
    const page = await open(context);
    const universe = page.getByRole('combobox', { name: 'Universe' });
    await universe.waitFor();
    const labels = await universe.locator('option').allTextContents();
    expect(labels).toContain(`Index: Nifty Healthcare (${HEALTHCARE.index})`);
    expect(labels).toContain('Index: Nifty Pharma (1)');
    expect(labels).toContain(`Nifty 500 (${12 + FILLERS})`);
    expect(labels.filter((label) => /health|pharma/i.test(label)).every((label) => label.startsWith('Index: '))).toBe(true);

    await run(page, 'Sector = Healthcare');
    expect(await page.getByTestId('intersection').count()).toBe(0);
    await universe.selectOption('sector:Healthcare');
    await page.getByTestId('intersection').waitFor();
    expect(await page.getByTestId('intersection').textContent()).toBe(`Two filters apply at once. The universe keeps only members of Index: Nifty Healthcare (${HEALTHCARE.index}), and the query also tests Sector label: Healthcare. You get the stocks that pass both.`);
    expect(await heading(page, 'Sector label').count()).toBe(1);
  });

  it('the drill-down of Sector Leaders says which it shows, and switches between them', async (context) => {
    const page = await open(context, '/sectors');
    await page.getByRole('button', { name: `Index: Nifty Healthcare (${HEALTHCARE.index})` }).click();
    const [members, stocks] = [page.getByRole('button', { name: `Index members (${HEALTHCARE.index})` }), page.getByRole('button', { name: `All sector stocks in Nifty 500 (${HEALTHCARE.label})` })];
    await stocks.waitFor();
    expect([await members.getAttribute('aria-pressed'), await stocks.getAttribute('aria-pressed')]).toEqual(['true', 'false']);
    await lists(page, 'ALPHA', 'DELTA', 'ECHO');
    await expect.poll(() => page.getByTestId('which-stocks').textContent()).toBe('Showing 3 of the 4 members of Index: Nifty Healthcare, the index that this ranking uses.');
    expect(await count(page, 'drill-universe')).toBe('Index: Nifty Healthcare (4)');
    expect(await count(page, 'drill-query')).toBe('% from 52w High >= -100');

    await stocks.click();
    await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
    await expect.poll(() => page.getByTestId('which-stocks').textContent()).toBe('Showing 6 of the 7 stocks of the Nifty 500 with Sector label: Healthcare, whether in the index or not.');
    expect([await members.getAttribute('aria-pressed'), await stocks.getAttribute('aria-pressed')]).toEqual(['false', 'true']);
    expect(await count(page, 'drill-universe')).toBe(`Nifty 500 (${12 + FILLERS})`);
    expect(await count(page, 'drill-query')).toBe('Sector = Healthcare');
    expect(await count(page, 'total-matched')).toBe('6');

    await page.reload();
    await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
    await page.getByRole('link', { name: 'Open in the screener' }).click();
    await page.waitForURL((url) => url.pathname === '/');
    await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
    expect(await queryBox(page).inputValue()).toBe('Sector = Healthcare');
  });
});

it('Sector Leaders ranks the indices, with parts of a sector beneath it and without a rank', async (context) => {
  const page = await open(context, '/sectors');
  const rows = page.getByRole('region', { name: /^Sector indices/ }).locator('tbody tr');
  await expect.poll(async () => (await rows.allTextContents()).map((row) => /^(\d*)Index: (.*?) \(\d+\)(-[\d.]+?\d\d)/.exec(row)?.slice(1))).toEqual([['1', 'Nifty Healthcare', '-1.10'], ['2', 'Nifty Financial Services', '-5.26'], ['', 'Nifty Bank', '-6.25'], ['3', 'Nifty IT', '-25.00']]);
  expect(await page.getByText('Not ranked: Media, no history loaded yet.').isVisible()).toBe(true);
  await page.getByRole('button', { name: 'Index: Nifty Bank (1)' }).click();
  await lists(page, 'BRAVO');
  await page.getByRole('button', { name: 'All sectors' }).click();
  await expect.poll(() => rows.count()).toBe(4);
});

describe('the stock drawer', () => {
  const drawer = (page: Page) => page.getByRole('dialog');

  it('draws the adjusted prices, marks the bonus and explains it', async (context) => {
    const page = await open(context);
    await page.getByRole('button', { name: 'SPLIT', exact: true }).click();
    await page.getByTestId('price-chart').locator('canvas').first().waitFor();
    expect(new URL(page.url()).searchParams.get('stock')).toBe('SPLIT');
    expect(await page.getByTestId('stock-notes').textContent()).toBe("ADJUSTED Bonus 1:1 on 22 Dec 2026. Earlier prices are multiplied by 0.5, so they compare with today's.");
    expect(await drawer(page).getByText('Close of 24 Dec 2026').isVisible()).toBe(true);
    expect([await count(page, 'chart-date'), await count(page, 'chart-close')]).toEqual(['24 Dec 2026', '200.00']);

    const chart = (await page.getByTestId('price-chart').boundingBox())!;
    await page.mouse.move(chart.x + 5, chart.y + 100);
    await expect.poll(() => count(page, 'chart-date')).toMatch(/Dec 2025/);
    expect(await count(page, 'chart-dma_200')).toBe('–');

    await page.getByRole('button', { name: 'DMA 50' }).click();
    expect(await page.getByRole('button', { name: 'DMA 50' }).getAttribute('aria-pressed')).toBe('false');
    await page.getByRole('button', { name: '6M', exact: true }).click();
    await page.getByText('Show as a table').click();
    const table = page.getByRole('region', { name: 'Prices as a table' });
    await expect.poll(() => table.locator('tbody tr').last().textContent()).toMatch(/^24 Jun 2026/);
    expect(await table.locator('tbody tr').filter({ hasText: 'Bonus' }).textContent()).toMatch(/^22 Dec 2026/);

    const figures = drawer(page).getByRole('region', { name: 'Figures of 24 Dec 2026' });
    await expect.poll(() => figures.textContent()).toContain('RSI 1460.0');
    expect(await figures.textContent()).toContain('In the lists of Nifty 500');
    await page.keyboard.press('Escape');
    await expect.poll(() => drawer(page).count()).toBe(0);
    expect(new URL(page.url()).search).toBe('');
  });

  it('says why averages are missing after a demerger', async (context) => {
    const page = await open(context, '/?stock=broken');
    await page.getByTestId('price-chart').locator('canvas').first().waitFor();
    expect(await page.getByTestId('stock-notes').textContent()).toBe('UNADJUSTED Demerger on 1 Jun 2026. Earlier prices do not compare with later ones.');
    expect(await page.getByText('The averages are blank for as long as 1 Jun 2026 lies within their days').isVisible()).toBe(true);
  });

  it('opens a symbol with an ampersand', async (context) => {
    const page = await open(context);
    await page.getByRole('button', { name: 'M&M', exact: true }).click();
    await drawer(page).getByText('M&M Ltd. · Sector label: Automobiles').waitFor();
    expect(new URL(page.url()).searchParams.get('stock')).toBe('M&M');
  });

  it.for(['NOPE', "x'; DROP TABLE symbols; --", '<img src=x onerror=alert(1)>', '../../etc/passwd', '%', 'x'.repeat(3_000)])('survives the unknown symbol %j', async (symbol, context) => {
    const page = await open(context, `/?${new URLSearchParams({ stock: symbol })}`);
    await drawer(page).getByRole('alert').waitFor();
    expect(await drawer(page).getByRole('alert').textContent()).toContain(`There is no stock "${symbol.toUpperCase()}"`);
    expect(await page.locator('img').count()).toBe(0);
    await page.keyboard.press('Escape');
    await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
  });
});

it('fits a phone: nothing is wider than the screen, and the saved screens slide in', async (context) => {
  const page = await open(context, '/', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await lists(page, 'ALPHA', 'M&M', 'SPLIT', 'BRAVO');
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await width()).toBe(390);
  expect(await page.getByRole('columnheader').allTextContents()).toEqual(['Symbol', 'Close', 'DMA 200', '% from 52w High', 'RSI 14', 'Company', 'Sector label']);
  await page.getByRole('button', { name: 'Screens' }).click();
  await page.getByRole('dialog', { name: 'Screens' }).getByText('Golden Cross').click();
  await page.getByRole('main').getByRole('heading', { name: 'Golden Cross' }).waitFor();
  await page.getByRole('button', { name: 'Builder' }).click();
  await page.getByTestId('builder-line').first().waitFor();
  expect(await width()).toBe(390);
  await page.goto(at('/?stock=SPLIT'));
  await page.getByTestId('price-chart').locator('canvas').first().waitFor();
  expect(await width()).toBe(390);
  await page.goto(at('/sectors?sector=Healthcare'));
  await lists(page, 'ALPHA', 'DELTA', 'ECHO');
  expect(await width()).toBe(390);
});

