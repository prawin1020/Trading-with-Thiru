import { expect, it } from 'vitest';
import type { FieldInfo } from '../src/api/types.ts';
import { FIELDS } from '../src/query/fields.ts';
import { suggestAt } from '../src/ui/screener/suggest.ts';

const VALUES: Record<string, string[]> = { Sector: ['Automobiles', 'Healthcare', 'Oil & Gas', 'Financials'], Index: ['Nifty 50', 'Nifty 500', 'Nifty Healthcare Index'] };
const fields = FIELDS.map(({ name, aliases, unit, source, meaning }): FieldInfo => ({ name, aliases, unit, source, meaning, type: unit === 'text' ? 'text' : 'number', available_now: source === 'DB', ...(source !== 'DB' && { unavailable_because: 'No data' }), ...(VALUES[name] && { values: VALUES[name] }) }));

/** The cursor stands at the |. */
function at(text: string) {
  const cursor = text.indexOf('|');
  const found = suggestAt(text.replace('|', ''), cursor, fields);
  return found && { ...found, labels: found.items.map(({ label }) => label), replaced: text.slice(found.start, cursor) };
}

it.each([
  ['avg|', 'avg', ['Avg Volume 20D', 'Volume vs 20D Avg', 'Avg Dividend Payout 3Years', 'Avg PAT 10Years', 'Avg ROCE 10Years', 'Avg ROE']],
  ['Close > dma|', 'dma', ['DMA 20', 'DMA 50', 'DMA 100', 'DMA 200', '% from DMA 200']],
  ['RSI > 5 AND avg vol|', 'avg vol', ['Avg Volume 20D']],
  ['Return |', 'Return ', ['Return 1D', 'Return 1W', 'Return 1M', 'Return 3M', 'Return 6M', 'Return YTD', 'Return 1Y', 'Return 3Y', 'Return 5Y', 'ROCE']], // Return on capital employed.
  ['%|', '%', ['% from 52w High', '% from 52w Low', '% from DMA 200', 'Delivery % 1M']],
  ['NOT (% from 5|', '% from 5', ['% from 52w High', '% from 52w Low']],
  ['Volume > 2 * av|', 'av', ['Avg Volume 20D', 'Volume vs 20D Avg', 'Avg Dividend Payout 3Years', 'Avg PAT 10Years', 'Avg ROCE 10Years', 'Avg ROE']],
  ['52w|', '52w', ['52w High', '52w Low', '% from 52w High', '% from 52w Low']],
])('%s: replaces "%s"', (text, replaced, labels) => {
  expect(at(text)).toMatchObject({ replaced, isComplete: false, labels });
});

it('finds a field by its other names, and by a later word of its name', () => {
  expect(at('mcap|')!.labels).toEqual(['Market Capitalization', 'Market Cap to Sales', 'Debt to Market Cap']);
  expect(at('spike|')!.labels).toEqual(['Volume vs 20D Avg']);
  expect(at('sales gr|')!.labels).toEqual(['Sales growth', 'Sales growth 3Years', 'Sales growth 5Years', 'YOY Quarterly sales growth']);
});

it('gives the unit, and why a field cannot be chosen, after those that can', () => {
  expect(at('pri|')!.items).toEqual([
    { text: 'Close', label: 'Close', unit: 'price', alias: 'Price' },
    { text: 'Open', label: 'Open', unit: 'price', alias: 'Open price' },
    { text: 'Price to Earning', label: 'Price to Earning', unit: 'x', unavailable: 'No data' },
    { text: 'Price to book value', label: 'Price to book value', unit: 'x', unavailable: 'No data' },
  ]);
});

it('says how many more there are than can be seen at once', () => {
  expect(at('Return |')).toMatchObject({ items: { length: 10 }, more: 4 });
  expect(at('avg|')).toMatchObject({ more: 0 });
});

it('leaves Enter alone where the name is complete already', () => {
  expect(at('RSI|')).toMatchObject({ isComplete: true, labels: ['RSI 14'] });
  expect(at('DMA 20|')).toMatchObject({ isComplete: true, labels: ['DMA 20', 'DMA 200', '% from DMA 200'] });
});

it.each(['|', 'C|', 'Close|', 'Close |', 'Close > |', 'RSI > 20|', 'RSI between 50 a|', 'RSI between 50 and|', '% from 52w High > -5%|', 'Clo|se', 'Symbol = REL|', 'Company Name = "Rel|', 'Close > 5) |', 'xyz|'])('%s: nothing', (text) => {
  expect(at(text)).toBeUndefined();
});

it.each([
  ['Sector = h|', 'h', ['Healthcare']],
  ['Sector = |', '', ['Automobiles', 'Healthcare', 'Oil & Gas', 'Financials']],
  ['Close > 5 AND sector != oil & g|', 'oil & g', ['Oil & Gas']],
  ['Sector IN (Healthcare, f|', 'f', ['Financials']],
  ['Sector NOT IN (|', '', ['Automobiles', 'Healthcare', 'Oil & Gas', 'Financials']],
  ['Index = nifty 50|', 'nifty 50', ['Nifty 50', 'Nifty 500']],
  ['Index membership = gas|', undefined, undefined],
])('%s: values and never fields', (text, replaced, values) => {
  if (!values) return expect(at(text)).toBeUndefined();
  const [name] = /sector|index/i.exec(text)!;
  expect(at(text)).toMatchObject({ replaced, labels: values.map((value) => (name.toLowerCase() === 'sector' ? `Sector label: ${value}` : `Index: ${value}`)) });
  expect(at(text)!.items.map((item) => item.text)).toEqual(values);
});

it('offers nothing more once a value is written', () => {
  expect(at('Sector = Healthcare|')).toBeUndefined();
  expect(at('Sector IN (Healthcare, Financials|')).toBeUndefined();
});
