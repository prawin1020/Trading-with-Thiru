import type { FieldInfo } from '../api/types.ts';

/** The groups in which the lists of fields are shown, in this order. A field belongs to the first group that fits. */
const GROUPS: { name: string; fits: (field: Pick<FieldInfo, 'name' | 'type' | 'source'>) => boolean }[] = [
  { name: 'The stock', fits: ({ type, source }) => type === 'text' && source === 'DB' },
  { name: 'Shareholders and trading', fits: ({ name, source }) => source === 'Fundamental' && /holding|^Pledged|^Delivery|^Traded/.test(name) },
  { name: 'Valuation and dividend', fits: ({ name, source }) => source === 'Fundamental' && /^(Market Cap|Price to|Industry PE|Earnings Yield|Dividend|Avg Dividend|Book value)/.test(name) },
  { name: 'Sales and profit', fits: ({ name, source }) => source === 'Fundamental' && /^(Sales|Net|Profit|YOY|EPS|Avg PAT|Operating)/.test(name) },
  { name: 'Returns on capital', fits: ({ name, source }) => source === 'Fundamental' && /RO(CE|E|A)\b/.test(name) },
  { name: 'Debt, cash and shares', fits: ({ source }) => source === 'Fundamental' },
  { name: 'Volume', fits: ({ name }) => /^(Volume|Avg Volume|Turnover)/.test(name) },
  { name: 'Averages', fits: ({ name }) => /[DE]MA \d/.test(name) },
  { name: 'Momentum and volatility', fits: ({ name }) => /^(RSI|ATR|Volatility)/.test(name) },
  { name: '52 weeks', fits: ({ name }) => /52w/.test(name) },
  { name: 'Returns', fits: ({ name }) => /^(Return|RS) /.test(name) },
  { name: 'Price', fits: () => true },
];
const SHOWN = ['The stock', 'Price', 'Volume', 'Averages', 'Momentum and volatility', '52 weeks', 'Returns', 'Valuation and dividend', 'Sales and profit', 'Returns on capital', 'Debt, cash and shares', 'Shareholders and trading'];

/** The fields group by group. Groups without a field are left out. */
export function grouped(fields: FieldInfo[]): { name: string; fields: FieldInfo[] }[] {
  const groupOf = (field: FieldInfo) => GROUPS.find(({ fits }) => fits(field))!.name;
  return SHOWN.map((name) => ({ name, fields: fields.filter((field) => groupOf(field) === name) })).filter((group) => group.fields.length > 0);
}

/** For fields to which the rules below do not fit. No close lies above the high of its own day, for instance. */
const EXAMPLES: Record<string, string> = {
  Symbol: 'Symbol IN (RELIANCE, TCS)',
  'Company Name': 'Company Name = "Reliance Industries Ltd."',
  Close: 'Close > DMA 200',
  High: 'Close = High',
  Low: 'Open = Low',
  Volume: 'Volume > 2 * Avg Volume 20D',
  'ATR 14': 'ATR 14 > 0.03 * Close',
  '52w High': 'Close > 0.95 * 52w High',
  '52w Low': 'Close < 1.1 * 52w Low',
  '% from 52w High': '% from 52w High > -5',
  'Price to Earning': 'Price to Earning < Industry PE',
  'Industry PE': 'Industry PE > 1.5 * Price to Earning',
  'Dividend yield': 'Dividend yield > 3',
  'Dividend Payout Ratio': 'Dividend Payout Ratio < 80',
  'Avg Dividend Payout 3Years': 'Avg Dividend Payout 3Years < 80',
  'Debt to Market Cap': 'Debt to Market Cap < 0.5',
  'Debt to equity': 'Debt to equity < 0.5',
  Debt: 'Debt < Market Capitalization',
  'Credit rating': 'Credit rating IN (AAA, "AA+")',
  'Altman Z Score': 'Altman Z Score > 1.8',
  'Cash from operations last year': 'Cash from operations last year > 0',
  'Free cash flow': 'Free cash flow > 0',
  'Promoter holding': 'Promoter holding > 50',
  'Change in FII holding': 'Change in FII holding > 0',
  'Pledged percentage': 'Pledged percentage < 5',
  'Delivery % 1M': 'Delivery % 1M > 50',
  'Traded value': 'Traded value > 10',
};

/** A condition that uses the field and makes sense for it. */
export function exampleOf({ name, type, unit, values }: Pick<FieldInfo, 'name' | 'type' | 'unit' | 'values'>): string {
  if (EXAMPLES[name]) return EXAMPLES[name];
  if (type === 'text') return `${name} = ${values?.[0] ?? '...'}`;
  if (unit === '0-100') return `${name} BETWEEN 50 AND 70`;
  if (unit === 'x') return `${name} > 2`;
  if (unit === '%') return `${name} > 10`;
  if (unit === 'shares') return `${name} > 500000`;
  if (unit === 'Rs cr') return `${name} > 1000`;
  if (unit === 'cr' || unit === 'score') return `${name} > 1`;
  return /^(EPS|Book value|Face value)$/.test(name) ? `${name} > 10` : `Close > ${name}`; // Another price.
}
