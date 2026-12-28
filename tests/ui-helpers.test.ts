import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { FieldInfo, Row, ScreenAnswer, UniverseInfo } from '../src/api/types.ts';
import type { Condition } from '../src/query/ast.ts';
import { proposalsIn } from '../src/query/errors.ts';
import { FIELDS, signOf } from '../src/query/fields.ts';
import { Names } from '../src/query/names.ts';
import { LIMITS, parseQuery, type Vocabulary } from '../src/query/parser.ts';
import { print } from '../src/query/print.ts';
import { csvName, toCsv } from '../src/ui/csv.ts';
import { exampleOf, grouped } from '../src/ui/field-groups.ts';
import { formatDate, formatMoment, formatValue, plural, withReadableDates } from '../src/ui/format.ts';
import { joined } from '../src/ui/handover.ts';
import { indexLabel, intersectionNote, sectorsIn, universeLabel, valueLabel } from '../src/ui/labels.ts';
import { FIRST_SCREEN, readState, writeState, type ScreenState } from '../src/ui/screen-state.ts';
import { conditionOf, lineOf, newCondition, newGroup, normal, textOf, treeOf, valueText, withAdded, withField, withOperator, type Operator } from '../src/ui/screener/edit-tree.ts';
import { and, between, compare, field, isIn, not, num, or, parsed, randomNumbers, randomQueries, text, vocabulary } from './query-fixture.ts';

describe('formatValue', () => {
  it.each([
    ['Close', 2916, '2,916.00'], ['Close', 123456.7, '1,23,456.70'], ['DMA 200', 1731.8315, '1,731.83'], ['Close', 0.5, '0.50'],
    ['% from 52w High', -0.522, '-0.52'], ['Return 1M', 11.813, '+11.81'], ['Return 1D', 0, '0.00'], ['Return 1D', -0.004, '0.00'], ['Return 1D', 0.004, '0.00'], ['RS vs Nifty 3M', 125.8469, '+125.85'],
    ['RSI 14', 68.6809, '68.7'], ['RSI 14', 70, '70.0'],
    ['Volume vs 20D Avg', 3.4557, '3.46x'], ['Volume', 16018617, '1,60,18,617'], ['Avg Volume 20D', 4635448.55, '46,35,449'],
    ['Volatility 30D', 32.1, '32.10'], ['ROCE', 22.224, '22.22'], ['ROCE', -4.5, '-4.50'], ['Promoter holding', -0.001, '0.00'], ['Sales growth', 11.1, '+11.10'], ['YOY Quarterly profit growth', -5, '-5.00'], ['Change in FII holding', 0.55, '+0.55'],
    ['Altman Z Score', 3.333, '3.33'], ['Number of equity shares', 1353.2, '1,353.20'], ['Credit rating', 'AA+', 'AA+'],
    ['Market Capitalization', 1234567.891, '12,34,567.89'], ['Price to Earning', 21.5, '21.50x'],
    ['Sector', 'Healthcare', 'Healthcare'], ['Index', ['Nifty 50', 'Nifty 100'], 'Nifty 50, Nifty 100'],
    ['Close', null, '—'], ['Return 5Y', null, '—'],
  ])('%s %j is shown as %s', (name, value, shown) => {
    const field = FIELDS.find((one) => one.name === name)!;
    expect(formatValue(value, { unit: field.unit, sign: signOf(field) })).toBe(shown);
  });
});

it('writes days and moments as India reads them', () => {
  expect(['2026-12-24', '2026-01-05'].map(formatDate)).toEqual(['24 Dec 2026', '5 Jan 2026']);
  expect(formatMoment('2026-12-26T21:09:14.163Z')).toBe('27 Dec 2026, 02:39 IST');
  expect(withReadableDates('Bonus 3:1 on 2026-12-23. Not a date: 12026-12-23 or 52-05.')).toBe('Bonus 3:1 on 23 Dec 2026. Not a date: 12026-12-23 or 52-05.');
  expect([plural(1, 'stock'), plural(0, 'stock'), plural(1234, 'match', 'matches')]).toEqual(['1 stock', '0 stocks', '1,234 matches']);
});

describe('labels', () => {
  const HEALTHCARE: UniverseInfo = { id: 'sector:Healthcare', name: 'Nifty Healthcare Index', stocks: 20, stale: 1, members_as_of: '2026-12-27' };
  const NIFTY_500: UniverseInfo = { id: 'nifty500', name: 'Nifty 500', stocks: 500, stale: 1, members_as_of: '2026-12-27' };

  it('never call an index and a sector label by the same name', () => {
    expect(universeLabel(HEALTHCARE)).toBe('Index: Nifty Healthcare (20)');
    expect(universeLabel({ id: 'sector:Pharma', name: 'Nifty Pharma', stocks: 20 })).toBe('Index: Nifty Pharma (20)');
    expect(universeLabel(NIFTY_500)).toBe('Nifty 500 (500)');
    expect([valueLabel('Sector', 'Healthcare'), valueLabel('Industry', 'Healthcare'), valueLabel('Index', 'Nifty Healthcare Index'), valueLabel('Symbol', 'CIPLA')]).toEqual(['Sector label: Healthcare', 'Industry label: Healthcare', 'Index: Nifty Healthcare', 'CIPLA']);
    expect(indexLabel('Nifty India Defence')).toBe('Index: Nifty India Defence');
  });

  it('explain when an index and a sector label both filter', () => {
    const query = parsed('Close > 5 AND NOT (Sector IN (Pharma, Healthcare) OR Sector != Healthcare) AND RSI between 1 and 2').ast;
    expect(sectorsIn(query)).toEqual(['Pharma', 'Healthcare']);
    expect(intersectionNote(HEALTHCARE, query)).toBe('Two filters apply at once. The universe keeps only members of Index: Nifty Healthcare (20), and the query also tests Sector label: Pharma, Sector label: Healthcare. You get the stocks that pass both.');
    expect(intersectionNote(NIFTY_500, query)).toBeUndefined();
    expect(intersectionNote(HEALTHCARE, parsed('Industry = Healthcare AND Index = Nifty 50').ast)).toBeUndefined();
  });
});

describe('the state in the address', () => {
  it('is empty for the first screen, which is the proof screen of Phase 3', () => {
    expect(writeState(FIRST_SCREEN)).toBe('');
    expect(readState(new URLSearchParams(''))).toEqual(FIRST_SCREEN);
    expect(FIRST_SCREEN).toMatchObject({ query: 'Close > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70', universe: 'nifty500' });
  });

  it.each<Partial<ScreenState>>([
    { query: 'Volume > 2 * Avg Volume 20D AND % from 52w High > -5% AND Sector != "Oil & Gas"' },
    { query: '' },
    { universe: 'sector:Oil & Gas', columns: ['% from 52w High', 'RSI 14'], sort: { field: '% from 52w High', direction: 'asc' }, limit: 10, includeStale: true, screen: 'momentum-6m', stock: 'M&M' },
    { sort: { field: 'Return 6M', direction: 'desc' } },
  ])('comes back from a link: %j', (change) => {
    const state = { ...FIRST_SCREEN, ...change };
    const address = new URL(`http://localhost/${writeState(state)}`);
    expect(readState(address.searchParams)).toEqual(state);
  });

  it('has the names of the specification, and still understands the first links', () => {
    const state = { ...FIRST_SCREEN, universe: 'nifty50', query: 'RSI > 5', sort: { field: 'Close', direction: 'desc' as const }, columns: ['Close', 'RSI 14'] };
    expect(writeState(state)).toBe('?universe=nifty50&q=RSI+%3E+5&sort=Close&cols=Close%2CRSI+14');
    expect(readState(new URLSearchParams('query=RSI > 5&universe=nifty50&sort=Close&columns=Close,RSI 14'))).toEqual(state);
  });

  it('takes no nonsense from a link', () => {
    expect(readState(new URLSearchParams('limit=9999&cols=,,&direction=asc&include_stale=1&stock=&screen='))).toEqual(FIRST_SCREEN);
    expect(readState(new URLSearchParams('limit=-1&sort=Close&direction=sideways'))).toEqual({ ...FIRST_SCREEN, sort: { field: 'Close', direction: 'desc' } });
  });
});

describe('toCsv', () => {
  const row = (more: Partial<Row>): Row => ({ symbol: 'SBIN', company: 'State Bank of India', sector: 'Financials', as_of_date: '2026-12-24', stale: false, values: { Close: 2916, Index: ['Nifty 50', 'Nifty Bank'], 'DMA 200': null }, notes: [], ...more });
  const answer = (columns: string[]) =>
    ({ ast: { version: 1, type: 'compare', operator: '>', left: { type: 'field', name: 'Close' }, right: { type: 'number', value: 5 } }, sort: { field: 'Close', direction: 'desc' }, fundamentals: { as_of: '2026-12-28', source: 'Screener.in CSV export', synthetic: true }, query_canonical: 'Sector IN (Financials, "Oil & Gas") AND Close > 5', universe: { id: 'nifty500', name: 'Nifty 500', stocks: 500 }, columns, total_matched: 2, total_tested: 488, excluded: { stale: 1 }, data_as_of: '2026-12-24', sources: [{ provider: 'NSE MCP' }], disclaimer: 'Educational use only.' }) as unknown as ScreenAnswer;
  const ABOUT = ['# Query: Sector IN (Financials, "Oil & Gas") AND Close > 5', '# Universe: Nifty 500 (500 stocks)', '# Result: 2 matched of 488 tested, 1 stale left out', '# Prices as of: 2026-12-24, end of day, from NSE MCP', '# Educational use only.'];
  const FUNDAMENTAL = [{ name: 'ROCE', source: 'Fundamental' }, { name: 'Traded value', source: 'Fundamental', label: 'snapshot' }] as FieldInfo[];

  it('begins with how the list came about, in lines that other programs can skip', () => {
    const lines = toCsv([row({})], answer(['Close']), FUNDAMENTAL).split('\r\n');
    expect(lines.slice(0, 6)).toEqual([`\uFEFF${ABOUT[0]}`, ...ABOUT.slice(1), 'Symbol,Company,Sector label,As of,Stale,Close,Notes']);
  });

  it('gives plain numbers and the date of each row', () => {
    const csv = toCsv([row({}), row({ symbol: 'OLD', stale: true, as_of_date: '2026-12-23', notes: ['STALE: a', 'b, "c"\nd'] })], answer(['Close', 'Index', 'DMA 200']), FUNDAMENTAL);
    expect(parse(csv, { bom: true, columns: true, comment: '#', comment_no_infix: true })).toEqual([
      { Symbol: 'SBIN', Company: 'State Bank of India', 'Sector label': 'Financials', 'As of': '2026-12-24', Stale: 'no', Close: '2916', Index: 'Nifty 50; Nifty Bank', 'DMA 200': '', Notes: '' },
      { Symbol: 'OLD', Company: 'State Bank of India', 'Sector label': 'Financials', 'As of': '2026-12-23', Stale: 'yes', Close: '2916', Index: 'Nifty 50; Nifty Bank', 'DMA 200': '', Notes: 'STALE: a | b, "c"\nd' },
    ]);
  });

  it('never lets a name run as a formula, and leaves negative numbers alone', () => {
    const csv = toCsv([row({ company: '=HYPERLINK("http://x")', sector: '@x', values: { Close: -5.25 } })], answer(['Close']), FUNDAMENTAL);
    expect(csv.split('\r\n').at(-2)).toBe('SBIN,"\'=HYPERLINK(""http://x"")",\'@x,2026-12-24,no,-5.25,');
  });

  it('gives fundamentals their own date, marks a snapshot, and says first if the figures are made up', () => {
    const made = answer(['Close', 'Traded value']);
    const [first, ...lines] = toCsv([row({ values: { Close: 1, 'Traded value': 2 } })], made, FUNDAMENTAL).split('\r\n');
    expect(first).toBe('\uFEFF# SYNTHETIC FIXTURE - NOT REAL FUNDAMENTALS - DO NOT USE FOR DECISIONS');
    expect(lines).toContain('# Fundamentals as of: 2026-12-28, from Screener.in CSV export');
    expect(lines).toContain('Symbol,Company,Sector label,As of,Stale,Close,Traded value (snapshot),Notes');
    const real = toCsv([row({})], { ...made, fundamentals: { ...made.fundamentals!, synthetic: false } }, FUNDAMENTAL);
    expect(real).not.toContain('SYNTHETIC');
    expect(real).toContain('Fundamentals as of');
  });

  it('is named after the minute of the export', () => {
    expect(csvName(new Date(2026, 0, 5, 9, 7))).toBe('screen-20260105-0907.csv');
  });
});

describe('the lists of fields', () => {
  // Without ratios that someone has added to docs/FIELDS.md.
  const known = FIELDS.filter(({ name, formula }) => !formula || ['% from DMA 200', 'Debt to Market Cap', 'Earnings Yield'].includes(name));
  const infos = known.map(({ name, aliases, unit, source }) => ({ name, aliases, unit, source, type: unit === 'text' ? 'text' : 'number', available_now: true, meaning: '', ...(name === 'Sector' && { values: ['Healthcare'] }), ...(name === 'Industry' && { values: ['Power'] }), ...(name === 'Index' && { values: ['Nifty 50'] }) }) as FieldInfo);

  it('have every field in one group', () => {
    const groups = grouped(infos);
    expect(groups.flatMap(({ fields }) => fields.map(({ name }) => name)).sort()).toEqual(known.map(({ name }) => name).sort());
    const names = Object.fromEntries(groups.map(({ name, fields }) => [name, fields.map((field) => field.name)]));
    expect(names).toMatchObject({
      'The stock': ['Symbol', 'Company Name', 'Sector', 'Industry', 'Index'],
      Price: ['Close', 'Open', 'High', 'Low'],
      Volume: ['Volume', 'Avg Volume 20D', 'Volume vs 20D Avg', 'Turnover'],
      Averages: ['DMA 20', 'DMA 50', 'DMA 100', 'DMA 200', 'EMA 20', 'EMA 50', '% from DMA 200'],
      'Momentum and volatility': ['RSI 14', 'ATR 14', 'Volatility 30D'],
      '52 weeks': ['52w High', '52w Low', '% from 52w High', '% from 52w Low'],
    });
    expect(names).toMatchObject({
      'Valuation and dividend': ['Market Capitalization', 'Price to Earning', 'Industry PE', 'Market Cap to Sales', 'Dividend yield', 'Dividend Payout Ratio', 'Avg Dividend Payout 3Years', 'Price to book value', 'Book value', 'Earnings Yield'],
      'Sales and profit': ['Sales latest quarter', 'YOY Quarterly sales growth', 'Sales growth', 'Net profit latest quarter', 'YOY Quarterly profit growth', 'Profit after tax', 'Profit growth', 'Avg PAT 10Years', 'EPS', 'EPS growth 3Years', 'EPS growth 5Years', 'Operating margin', 'Net margin', 'Sales growth 3Years', 'Sales growth 5Years', 'Profit growth 3Years', 'Profit growth 5Years'],
      'Returns on capital': ['ROCE', 'Avg ROCE 10Years', 'Avg ROE', 'ROA', 'ROE'],
      'Debt, cash and shares': ['Debt', 'Equity capital', 'Number of equity shares', 'Face value', 'Current ratio', 'Interest coverage', 'Altman Z Score', 'Credit rating', 'Cash from operations last year', 'Free cash flow', 'Leverage', 'Financial leverage', 'Debt to equity', 'Debt to Market Cap'],
      'Shareholders and trading': ['Promoter holding', 'FII holding', 'Change in FII holding', 'Dilholding', 'Delivery % 1M', 'Traded value', 'Pledged percentage', 'DII holding'],
    });
  });

  it('give each field an example that is a valid query and uses it', () => {
    const real: Vocabulary = { ...vocabulary, values: { ...vocabulary.values, Symbol: new Names([{ name: 'RELIANCE' }, { name: 'TCS' }]), 'Company Name': new Names([{ name: 'Reliance Industries Ltd.' }]) } };
    for (const field of infos) {
      const result = parseQuery(exampleOf(field), real);
      if (!result.ok) throw new Error(`${exampleOf(field)}: ${result.errors[0]!.message}`);
      expect(result.query.fields.map((use) => use.field.name), field.name).toContain(field.name);
    }
  });
});

it('a condition from the list of fields is added without changing what the query means', () => {
  expect(joined('', 'RSI 14 > 50')).toBe('RSI 14 > 50');
  expect(joined(' Close > 5 ', 'RSI 14 > 50')).toBe('Close > 5 AND RSI 14 > 50');
  expect(joined('Close > 5 or RSI < 3', 'ATR 14 > 1')).toBe('(Close > 5 or RSI < 3) AND ATR 14 > 1');
});

it('every proposal of an error can be taken over', () => {
  expect([proposalsIn('Did you mean ROCE?'), proposalsIn('Did you mean HDFCBANK or HDFCLIFE?'), proposalsIn('Did you mean A, B or Nifty 50?'), proposalsIn('docs/FIELDS.md lists every field'), proposalsIn('')]).toEqual([['ROCE'], ['HDFCBANK', 'HDFCLIFE'], ['A', 'B', 'Nifty 50'], [], []]);
});

describe('the builder', () => {
  const numberFields = FIELDS.filter(({ unit }) => unit !== 'text').map(({ name }) => name);
  const every = (node: Condition): Condition[] => [node, ...(node.type === 'and' || node.type === 'or' ? node.children.flatMap(every) : node.type === 'not' ? every(node.child) : [])];

  it('shows every condition as a line and gets the same condition back, for 500 random queries', () => {
    const next = randomQueries(randomNumbers(4), numberFields);
    let lines = 0;
    for (let i = 0; i < 500; i++) {
      const { version: _, ...query } = next();
      expect(normal(query)).toEqual(query);
      for (const node of every(query)) {
        const line = lineOf(node);
        expect(line === undefined).toBe(['and', 'or'].includes(node.type) || (node.type === 'not' && !['between', 'in'].includes(node.child.type)));
        if (!line) continue;
        lines++;
        expect(conditionOf(line)).toEqual(node);
      }
    }
    expect(lines).toBeGreaterThan(1_000);
  });

  it('makes text that reads back as the same tree, after any change', () => {
    const random = randomNumbers(9);
    const next = randomQueries(random, numberFields);
    const operators: Operator[] = ['>', '<', '>=', '<=', '=', '!=', 'BETWEEN', 'NOT BETWEEN', 'IN', 'NOT IN'];
    let changed = 0;
    for (let i = 0; i < 500; i++) {
      let { version: _, ...query } = next() as Condition & { version?: 1 };
      const line = lineOf(query);
      const isText = line?.right.some((value) => value.type === 'text');
      if (line && !isText) query = conditionOf(withOperator(line, operators[Math.floor(random() * operators.length)]!));
      query = normal(withAdded(query, random() < 0.5 ? newCondition() : newGroup('and'), random() < 0.5 ? 'and' : 'or'));
      const { depth } = print(treeOf(query));
      const backwards = every(query).some((node) => node.type === 'between' && node.low.type === 'number' && node.high.type === 'number' && node.low.value > node.high.value);
      if (depth > LIMITS.depth || backwards) continue;
      changed++;
      expect(parsed(textOf(query)).ast).toEqual(treeOf(query));
    }
    expect(changed).toBeGreaterThan(400);
  });

  it('dissolves a group with one line left, and one inside another of its kind', () => {
    const [a, b, c] = [1, 2, 3].map((n) => compare(field('Close'), '>', num(n))) as [Condition, Condition, Condition];
    expect(normal(and(or(a)))).toEqual(a);
    expect(normal(and(a, and(b, c)))).toEqual(and(a, b, c));
    expect(normal(or(a, and(or(b, c))))).toEqual(or(a, b, c));
    expect(normal(not(and(a)))).toEqual(not(a));
    expect(normal(and(a, or(b, c)))).toEqual(and(a, or(b, c)));
  });

  it('adds the first line, a second one, and more', () => {
    const first = withAdded(null, newCondition());
    expect(textOf(first)).toBe('RSI 14 > 50');
    expect(textOf(withAdded(first, newCondition()))).toBe('RSI 14 > 50 AND RSI 14 > 50');
    expect(textOf(withAdded(or(first, first), newGroup('or')))).toBe('RSI 14 > 50 OR RSI 14 > 50 OR (RSI 14 > 50 AND RSI 14 > 50)');
  });

  it('keeps what fits when the operator or the field changes', () => {
    const line = lineOf(between(field('RSI 14'), num(50), num(70)))!;
    const change = (operator: Operator) => textOf(conditionOf(withOperator(line, operator)));
    expect([change('NOT BETWEEN'), change('>='), change('IN')]).toEqual(['RSI 14 NOT BETWEEN 50 AND 70', 'RSI 14 >= 50', 'RSI 14 IN (50, 70)']);
    expect(textOf(conditionOf(withOperator(lineOf(compare(field('Close'), '>', num(5)))!, 'BETWEEN')))).toBe('Close BETWEEN 5 AND 5');
    expect(textOf(conditionOf(withField(line, { name: 'ATR 14', type: 'number' }, false)))).toBe('ATR 14 BETWEEN 50 AND 70');
    expect(textOf(conditionOf(withField(line, { name: 'Sector', type: 'text', values: ['Healthcare', 'Pharma'] }, false)))).toBe('Sector = Healthcare');
    expect(textOf(conditionOf(withField(lineOf(isIn(field('Sector'), text('Pharma')))!, { name: 'Close', type: 'number' }, true)))).toBe('Close > 0');
    expect(valueText(lineOf(parsed('Volume > 2 * Avg Volume 20D').ast)!.right[0]!)).toBe('2 * Avg Volume 20D');
  });
});
