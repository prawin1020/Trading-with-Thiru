import type { FieldInfo } from '../api/types.ts';

/** The groups in which the lists of fields are shown, in this order. A field belongs to the first group that fits. */
const GROUPS: { name: string; fits: (field: Pick<FieldInfo, 'name' | 'type' | 'source'>) => boolean }[] = [
  { name: 'The stock', fits: ({ type }) => type === 'text' },
  { name: 'Fundamentals', fits: ({ source }) => source === 'Fundamental' },
  { name: 'Volume', fits: ({ name }) => /^(Volume|Avg Volume|Turnover)/.test(name) },
  { name: 'Averages', fits: ({ name }) => /[DE]MA \d/.test(name) },
  { name: 'Momentum and volatility', fits: ({ name }) => /^(RSI|ATR|Volatility)/.test(name) },
  { name: '52 weeks', fits: ({ name }) => /52w/.test(name) },
  { name: 'Returns', fits: ({ name }) => /^(Return|RS) /.test(name) },
  { name: 'Price', fits: () => true },
];
const SHOWN = ['The stock', 'Price', 'Volume', 'Averages', 'Momentum and volatility', '52 weeks', 'Returns', 'Fundamentals'];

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
  return /^(EPS|Book value|Face value)$/.test(name) ? `${name} > 10` : `Close > ${name}`; // Another price.
}
