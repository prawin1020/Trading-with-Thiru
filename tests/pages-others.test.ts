import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { FILLERS, HEALTHCARE } from './demo-market.ts';
import { at, count, heading, lists, open, queryBox, run, serveDemoMarket } from './page-fixture.ts';

serveDemoMarket();

describe('an index and a sector label of the same name', () => {
  it('are told apart in the list of universes, and explained when both filter', async (context) => {
    const page = await open(context);
    const universe = page.getByRole('combobox', { name: 'Universe' });
    await universe.waitFor();
    const labels = await universe.locator('option').allTextContents();
    expect(labels).toContain(`Index: Nifty Healthcare (${HEALTHCARE.index}) · 1 stale`);
    expect(labels).toContain('Index: Nifty Pharma (1)');
    expect(labels).toContain(`Nifty 500 (${12 + FILLERS}) · 1 stale`);
    expect(labels.slice(0, 7).map((label) => label.replace(/ \(.*/, ''))).toEqual(['Nifty 50', 'Nifty 100', 'Nifty 200', 'Nifty 500', 'Nifty Midcap 150', 'Nifty Smallcap 250', "Every stock in NSE's index lists"]);
    expect(labels.filter((label) => /health|pharma/i.test(label)).every((label) => label.startsWith('Index: '))).toBe(true);

    await run(page, 'Sector = Healthcare');
    expect(await page.getByTestId('intersection').count()).toBe(0);
    await universe.selectOption('sector:Healthcare');
    await page.getByTestId('intersection').waitFor();
    expect(await page.getByTestId('intersection').textContent()).toBe(`Two filters apply at once. The universe keeps only members of Index: Nifty Healthcare (${HEALTHCARE.index}), and the query also tests Sector label: Healthcare. You get the stocks that pass both.`);
    expect(await heading(page, 'Sector label').count()).toBe(1);
  });

  it('the drill-down of Sector Leaders says which it shows, and switches between them', async (context) => {
    const page = await open(context, '/sector-leaders');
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
    await page.waitForURL((url) => url.pathname === '/screener');
    await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
    expect(await queryBox(page).inputValue()).toBe('Sector = Healthcare');
  });
});

it('the first addresses lead to the new ones, with all they carry', async (context) => {
  const page = await open(context, '/sectors?sector=Healthcare&stocks=label');
  await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
  expect(new URL(page.url()).pathname).toBe('/sector-leaders');
  expect(await page.getByRole('navigation').getByRole('link').allTextContents()).toEqual(['Screener', 'My Screens', 'Sector Leaders', 'Fields']);
});

it('Sector Leaders ranks the indices, with parts of a sector beneath it and without a rank', async (context) => {
  const page = await open(context, '/sector-leaders');
  const rows = page.getByRole('region', { name: /^Sector indices/ }).locator('tbody tr');
  await expect.poll(async () => (await rows.allTextContents()).map((row) => /^(\d*)Index: (.*?) \(\d+\)(?:1(?=-))?(-[\d.]+?\d\d)/.exec(row)?.slice(1))).toEqual([['1', 'Nifty Healthcare', '-1.10'], ['2', 'Nifty Financial Services', '-5.26'], ['', 'Nifty Bank', '-6.25'], ['3', 'Nifty IT', '-25.00']]);
  expect(await page.getByText('Not ranked: Media, no history loaded yet.').isVisible()).toBe(true);
  expect(await page.getByTestId('footnotes').textContent()).toBe("1 Index: Nifty IT: NSE's live feed disagreed on 24 Dec 2026. 52-week high: 120.00 from daily bars, 123.00 live. This page uses the daily prices.");
  expect(await page.getByRole('link', { name: 'Note 1' }).getAttribute('href')).toBe('#note-1');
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
    expect(await count(page, 'chart-dma_200')).toBe('—');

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
    const page = await open(context, '/screener?stock=broken');
    await page.getByTestId('price-chart').locator('canvas').first().waitFor();
    expect(await page.getByTestId('stock-notes').textContent()).toBe('UNADJUSTED Demerger on 1 Jun 2026. Earlier prices do not compare with later ones.');
    expect(await page.getByText('The averages are blank for as long as 1 Jun 2026 lies within their days').isVisible()).toBe(true);
  });

  it('copies the symbol, screens similar stocks, and leaves the watchlist to phase 6', async (context) => {
    const page = await open(context, '/screener?stock=ALPHA', { permissions: ['clipboard-read', 'clipboard-write'] });
    await drawer(page).getByRole('button', { name: 'Copy symbol' }).click();
    await drawer(page).getByRole('button', { name: 'Copied' }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('ALPHA');
    expect(await drawer(page).getByRole('button', { name: 'Add to watchlist (Phase 6)' }).isDisabled()).toBe(true);
    await drawer(page).getByRole('link', { name: 'Screen similar' }).click();
    await lists(page, 'ALPHA', 'HOTEL', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF');
    expect(await queryBox(page).inputValue()).toBe('Sector = Healthcare');
    expect(await drawer(page).count()).toBe(0);
  });

  it('opens a symbol with an ampersand', async (context) => {
    const page = await open(context);
    await page.getByRole('button', { name: 'M&M', exact: true }).click();
    await drawer(page).getByText('M&M Ltd. · Sector label: Automobiles').waitFor();
    expect(new URL(page.url()).searchParams.get('stock')).toBe('M&M');
  });

  it.for(['NOPE', "x'; DROP TABLE symbols; --", '<img src=x onerror=alert(1)>', '../../etc/passwd', '%', 'x'.repeat(3_000)])('survives the unknown symbol %j', async (symbol, context) => {
    const page = await open(context, `/screener?${new URLSearchParams({ stock: symbol })}`);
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
  expect(await page.getByRole('columnheader').allTextContents()).toEqual(['#', 'Symbol', 'Close', '% from 52w High', 'Return 1M', 'Return 3M', 'Return 6M', 'RSI 14', '% from DMA 200', 'Volume vs 20D Avg', 'DMA 200', 'Company', 'Sector label']);
  await page.getByRole('button', { name: 'Screens' }).click();
  await page.getByRole('dialog', { name: 'Screens' }).getByText('Golden Cross').click();
  await page.getByRole('main').getByRole('heading', { name: 'Golden Cross' }).waitFor();
  await page.getByRole('button', { name: 'Builder' }).click();
  await page.getByTestId('builder-line').first().waitFor();
  expect(await width()).toBe(390);
  await page.goto(at('/screener?stock=SPLIT'));
  await page.getByTestId('price-chart').locator('canvas').first().waitFor();
  expect(await width()).toBe(390);
  for (const path of ['/screens', '/fields']) {
    await page.goto(at(path));
    await page.getByRole('table').first().waitFor();
    expect(await width(), path).toBe(390);
  }
  await page.goto(at('/sector-leaders?sector=Healthcare'));
  await lists(page, 'ALPHA', 'DELTA', 'ECHO');
  expect(await width()).toBe(390);
});

it('follows the colours of the system until some are chosen, and remembers those', async (context) => {
  const page = await open(context, undefined, { colorScheme: 'dark' });
  const surface = () => page.evaluate(() => getComputedStyle(document.querySelector('header')!).backgroundColor);
  const [DARK, LIGHT] = ['rgb(25, 25, 25)', 'rgb(255, 255, 255)'];
  await page.getByRole('button', { name: 'Colours: as the system. Change to light' }).waitFor();
  expect(await surface()).toBe(DARK);
  await page.getByRole('button', { name: /^Colours/ }).click();
  expect(await surface()).toBe(LIGHT);
  await page.reload({ waitUntil: 'commit' });
  await page.locator('header').waitFor();
  expect(await surface()).toBe(LIGHT); // From the first moment on.
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Colours: light. Change to dark' }).click();
  expect(await surface()).toBe(DARK);
  await page.getByRole('button', { name: 'Colours: dark. Change to as the system' }).click();
  expect(await surface()).toBe(LIGHT);
});
