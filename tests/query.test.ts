import { describe, expect, it } from 'vitest';
import type { Query } from '../src/query/ast.ts';
import { FIELDS, parseFieldList } from '../src/query/fields.ts';
import { LIMITS, parseQuery, unavailableFields } from '../src/query/parser.ts';
import { print } from '../src/query/print.ts';
import { and, between, calc, compare, failure, field, isIn, negate, not, num, or, parsed, randomNumbers, randomQueries, text, vocabulary } from './query-fixture.ts';

/** The tree without its version. */
const tree = (query: string) => {
  const { version, ...node } = parsed(query).ast;
  expect(version).toBe(1);
  return node;
};
const canonical = (query: string) => parsed(query).canonical;

const CLOSE = field('Close');
const RSI = field('RSI 14');
const DMA_200 = field('DMA 200');
const [a, b, c, d] = [compare(CLOSE, '>', num(1)), compare(RSI, '>', num(2)), compare(field('Volume'), '>', num(3)), compare(field('ATR 14'), '>', num(4))];

describe('the queries from the specification', () => {
  it.each([
    ['Market Capitalization > 500 AND Price to earning < 15 AND ROCE > 22', and(compare(field('Market Capitalization'), '>', num(500)), compare(field('Price to Earning'), '<', num(15)), compare(field('ROCE'), '>', num(22)))],
    ['Price > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70', and(compare(CLOSE, '>', DMA_200), compare(field('% from 52w High'), '>', num(-5)), between(RSI, num(50), num(70)))],
    [
      'Sector = Healthcare AND (Return 3M > 10 OR Volume > 2 * Avg Volume 20D)',
      and(compare(field('Sector'), '=', text('Healthcare')), or(compare(field('Return 3M'), '>', num(10)), compare(field('Volume'), '>', calc(num(2), '*', field('Avg Volume 20D'))))),
    ],
    ['Volume > 1.5 * Avg Volume 20D', compare(field('Volume'), '>', calc(num(1.5), '*', field('Avg Volume 20D')))],
    ['Sector IN (Healthcare, Pharma)', isIn(field('Sector'), text('Healthcare'), text('Pharma'))],
    ['Index = Nifty 500', compare(field('Index'), '=', text('Nifty 500'))],
  ])('%s', (query, expected) => {
    expect(tree(query)).toEqual(expected);
  });

  it('gives a tree that is plain JSON, with its version', () => {
    const { ast } = parsed('Close > 1 AND RSI > 2');
    expect(JSON.stringify(ast)).toBe(
      '{"version":1,"type":"and","children":[{"type":"compare","operator":">","left":{"type":"field","name":"Close"},"right":{"type":"number","value":1}},{"type":"compare","operator":">","left":{"type":"field","name":"RSI 14"},"right":{"type":"number","value":2}}]}',
    );
    expect(JSON.parse(JSON.stringify(ast))).toEqual(ast);
  });
});

describe('AND, OR, NOT and brackets', () => {
  it.each([
    ['Close > 1 OR RSI > 2 AND Volume > 3', or(a, and(b, c))],
    ['Close > 1 AND RSI > 2 OR Volume > 3 AND ATR > 4', or(and(a, b), and(c, d))],
    ['(Close > 1 OR RSI > 2) AND Volume > 3', and(or(a, b), c)],
    ['Close > 1 AND (RSI > 2 OR Volume > 3) AND ATR > 4', and(a, or(b, c), d)],
    ['(Close > 1 AND RSI > 2) AND Volume > 3', and(a, b, c)],
    ['Close > 1 OR (RSI > 2 OR (Volume > 3))', or(a, b, c)],
    ['((((Close > 1))))', a],
    ['NOT Close > 1 AND RSI > 2', and(not(a), b)],
    ['NOT (Close > 1 AND RSI > 2)', not(and(a, b))],
    ['NOT NOT Close > 1', not(not(a))],
    ['close > 1 and not rsi > 2 Or volume > 3', or(and(a, not(b)), c)],
  ])('%s', (query, expected) => {
    expect(tree(query)).toEqual(expected);
  });
});

describe('comparisons', () => {
  it.each(['>', '<', '>=', '<=', '=', '!='] as const)('%s', (operator) => {
    expect(tree(`Close ${operator} 1`)).toEqual(compare(CLOSE, operator, num(1)));
    expect(tree(`Close${operator}1`)).toEqual(compare(CLOSE, operator, num(1)));
  });

  it.each([['==', '='], ['<>', '!='], ['≥', '>='], ['≤', '<='], ['≠', '!=']] as const)('takes %s for %s', (typed, operator) => {
    expect(tree(`Close ${typed} 1`)).toEqual(compare(CLOSE, operator, num(1)));
  });

  it.each([
    ['RSI BETWEEN 50 AND 70 AND Close > 1', and(between(RSI, num(50), num(70)), a)],
    ['RSI not between 50 and 70', not(between(RSI, num(50), num(70)))],
    ['Close between DMA 200 and 1.1 * DMA 200', between(CLOSE, DMA_200, calc(num(1.1), '*', DMA_200))],
    ['RSI between 50 and 50', between(RSI, num(50), num(50))],
    ['RSI IN (50, 60)', isIn(RSI, num(50), num(60))],
    ['RSI NOT IN (50)', not(isIn(RSI, num(50)))],
    ['Sector NOT IN (Pharma, Healthcare)', not(isIn(field('Sector'), text('Pharma'), text('Healthcare')))],
    ['100 < Close', compare(num(100), '<', CLOSE)],
  ])('%s', (query, expected) => {
    expect(tree(query)).toEqual(expected);
  });
});

describe('arithmetic', () => {
  const [open, high, low] = [field('Open'), field('High'), field('Low')];
  it.each([
    ['Close > Open + High * Low', calc(open, '+', calc(high, '*', low))],
    ['Close > (Open + High) * Low', calc(calc(open, '+', high), '*', low)],
    ['Close > Open - High - Low', calc(calc(open, '-', high), '-', low)],
    ['Close > Open - (High - Low)', calc(open, '-', calc(high, '-', low))],
    ['Close > Open / High * Low', calc(calc(open, '/', high), '*', low)],
    ['Close > Open / (High * Low)', calc(open, '/', calc(high, '*', low))],
    ['Close > -Open * High', calc(negate(open), '*', high)],
    ['Close > -(Open + High)', negate(calc(open, '+', high))],
    ['Close > Open - -5', calc(open, '-', num(-5))],
    ['Close > -(-5)', num(5)],
    ['Close > −5', num(-5)],
    ['Close > +5', num(5)],
    ['Close > .5', num(0.5)],
    ['Close > 100 / Price to Earning', calc(num(100), '/', field('Price to Earning'))],
  ])('%s', (query, right) => {
    expect(tree(query)).toEqual(compare(CLOSE, '>', right));
  });

  it('has no negative zero, which JSON would lose', () => {
    expect(tree('Close > -0')).toStrictEqual(compare(CLOSE, '>', num(0)));
  });
});

describe('field names', () => {
  it.each([
    ['DMA 200', 'DMA 200'], ['DMA200', 'DMA 200'], ['200 DMA', 'DMA 200'], ['200dma', 'DMA 200'], ['dma   200', 'DMA 200'],
    ['ROCE', 'ROCE'], ['Return on capital employed', 'ROCE'], ['PE', 'Price to Earning'], ['P/E', 'Price to Earning'], ['price to earning', 'Price to Earning'],
    ['Mcap', 'Market Capitalization'], ['MARKET CAP', 'Market Capitalization'], ['Price', 'Close'], ['Current Price', 'Close'], ['RSI', 'RSI 14'], ['RSI14', 'RSI 14'],
    ['% from 52w High', '% from 52w High'], ['%from52WHIGH', '% from 52w High'], ['52 week high', '52w High'], ['52-week high', '52w High'], ['Return 3 months', 'Return 3M'], ['Volume spike', 'Volume vs 20D Avg'],
  ])('%s is %s', (typed, name) => {
    expect(tree(`${typed} > 1`)).toEqual(compare(field(name), '>', num(1)));
    expect(tree(`1 < ${typed}`)).toEqual(compare(num(1), '<', field(name)));
  });

  it('knows every field of docs/FIELDS.md, by name and by alias', () => {
    for (const { name, aliases, unit } of FIELDS) {
      for (const spelling of [name, name.toUpperCase(), name.replaceAll(' ', ''), ...aliases]) {
        const known = vocabulary.values[name]?.entries[0]!.name;
        expect(tree(unit === 'text' ? `${spelling} = "${known}"` : `${spelling} > 1`)).toMatchObject({ left: { type: 'field', name } });
      }
    }
  });

  it('says where each field stands, as typed', () => {
    const query = 'price > 200dma AND PE < 5 * ROCE';
    expect(parsed(query).fields.map(({ field: { name }, position, length }) => [name, query.slice(position, position + length)])).toEqual([
      ['Close', 'price'], ['DMA 200', '200dma'], ['Price to Earning', 'PE'], ['ROCE', 'ROCE'],
    ]);
  });
});

describe('percentages', () => {
  it.each(['% from 52w High > -5', '% from 52w High > -5%', '% from 52w High > - 5 %', '% from 52w High > -(5%)'])('%s stores -5', (query) => {
    expect(tree(query)).toEqual(compare(field('% from 52w High'), '>', num(-5)));
  });

  it('may stand in a sum, a range and a list of percentages', () => {
    expect(tree('Return 1M > Return 3M + 5%')).toEqual(compare(field('Return 1M'), '>', calc(field('Return 3M'), '+', num(5))));
    expect(canonical('Return 1M between -5% and 5% OR Return 1M in (7%, -7%)')).toBe('Return 1M BETWEEN -5 AND 5 OR Return 1M IN (7, -7)');
  });

  // 150% of the average volume would otherwise become 150 times the average volume.
  it.each([
    ['Volume > 150% * Avg Volume 20D', '150%', 'Write 1.5 for 150% of something'],
    ['Return 1M > (Return 3M + 5%) / 2', '5%', 'Write 0.05 for 5% of something'],
    ['Volume spike > 200%', '200%', 'Write 2, since the unit of Volume vs 20D Avg is "x"'],
    ['RSI > 50 %', '50 %', 'Write 50, since the unit of RSI 14 is "0-100"'],
    ['Close > DMA 200 + 5%', '5%', 'Write a plain number, or a share of another field such as 0.05 * Close'],
    ['Return 1M > 5 AND RSI between 30% and 70%', '30%', 'Write 30, since the unit of RSI 14 is "0-100"'],
    ['RSI in (50, -7%)', '-7%', 'Write -7, since the unit of RSI 14 is "0-100"'],
  ])('%s is refused', (query, place, suggestion) => {
    const error = failure(query);
    expect(error).toMatchObject({ code: 'TYPE_MISMATCH', suggestion });
    expect(query.slice(error.position, error.position + error.length)).toBe(place);
  });
});

describe('text fields', () => {
  it.each([
    ['Sector = healthcare', 'Sector', 'Healthcare'], ['Sector = "Healthcare"', 'Sector', 'Healthcare'], ["Sector = 'healthcare'", 'Sector', 'Healthcare'], ['Sector = “Healthcare”', 'Sector', 'Healthcare'],
    ['Sector = Oil and Gas', 'Sector', 'Oil & Gas'], ['Sector = Oil&Gas', 'Sector', 'Oil & Gas'], ['Sector = Financial Services', 'Sector', 'Financials'], ['Sector = IT', 'Sector', 'Information Technology'],
    ['Industry = Automobile and Auto Components', 'Industry', 'Automobile and Auto Components'],
    ['Symbol = m&m', 'Symbol', 'M&M'], ['Symbol = M&MFIN', 'Symbol', 'M&MFIN'], ['Symbol = Bajaj-Auto', 'Symbol', 'BAJAJ-AUTO'], ['Symbol = 360ONE', 'Symbol', '360ONE'],
    ["Company Name = Divi's Laboratories Ltd.", 'Company Name', "Divi's Laboratories Ltd."], ['Name = Divi’s laboratories', 'Company Name', "Divi's Laboratories Ltd."],
    ['Company Name = E.I.D. Parry (India) Ltd.', 'Company Name', 'E.I.D. Parry (India) Ltd.'], ['Company Name = Transformers And Rectifiers (India) Ltd.', 'Company Name', 'Transformers And Rectifiers (India) Ltd.'],
    ['Index = nifty50', 'Index', 'Nifty 50'], ['Index = Nifty 500', 'Index', 'Nifty 500'], ['Index = Nifty Financial Services 25/50', 'Index', 'Nifty Financial Services 25/50'],
  ])('%s', (query, name, value) => {
    expect(tree(query)).toEqual(compare(field(name), '=', text(value)));
    expect(tree(`Close > 1 AND ${query} AND RSI > 2`)).toEqual(and(a, compare(field(name), '=', text(value)), b));
    expect(tree(`(${query.replace('=', 'IN (')}))`)).toEqual(isIn(field(name), text(value)));
  });

  it('does not take the apostrophe of a name for a quote', () => {
    expect(canonical("Name = Divi's Laboratories AND Symbol = 'M&M'")).toBe(`Company Name = "Divi's Laboratories Ltd." AND Symbol = M&M`);
  });

  it.each([
    ['Sector > 5', 'TYPE_MISMATCH', '>'], ['Sector between 1 and 5', 'TYPE_MISMATCH', 'between'], ['Sector + 5 > 3', 'TYPE_MISMATCH', '+'],
    ['5 > Sector', 'TYPE_MISMATCH', 'Sector'], ['Close * Sector > 5', 'TYPE_MISMATCH', 'Sector'], ['-Sector > 5', 'TYPE_MISMATCH', 'Sector'],
    ['Sector = Healtcare', 'UNKNOWN_VALUE', 'Healtcare'], ['Sector = 5', 'UNKNOWN_VALUE', '5'], ['Sector IN (Pharma, Healthcare Pharma)', 'UNKNOWN_VALUE', 'Healthcare Pharma'],
    ['Close > "DMA 200"', 'SYNTAX', '"DMA 200"'], ['Sector AND RSI > 5', 'SYNTAX', 'AND'], ['Sector = AND RSI > 5', 'SYNTAX', 'AND'],
  ])('%s is refused', (query, code, place) => {
    const error = failure(query);
    expect(error.code).toBe(code);
    expect(query.slice(error.position, error.position + error.length)).toBe(place);
  });

  it.each([
    ['Sector = Healtcare', 'Did you mean Healthcare?'], ['Symbol = RELIANSE', 'Did you mean RELIANCE?'], ['Symbol = HDFC', 'Did you mean HDFCBANK or HDFCLIFE?'],
    ['Sector = Zzz', 'Known are Healthcare, Pharma, Oil & Gas, Financials, Information Technology'],
    ['Sector = Healthcare OR Pharma', 'Did you mean Sector = Pharma?'],
  ])('%s: %s', (query, suggestion) => {
    expect(failure(query).suggestion).toBe(suggestion);
  });
});

describe('errors', () => {
  it.each([
    // query, code, position, length, expected
    ['', 'EMPTY_QUERY', 0, 0, 'a condition'],
    ['  \n ', 'EMPTY_QUERY', 0, 4, 'a condition'],
    ['Close > 5 AND', 'SYNTAX', 13, 0, 'a condition'],
    ['Close > 5 OR  ', 'SYNTAX', 14, 0, 'a condition'],
    ['AND Close > 5', 'SYNTAX', 0, 3, 'a condition'],
    ['Close > 5 AND OR RSI > 5', 'SYNTAX', 14, 2, 'a condition'],
    ['(Close > 5 AND RSI > 50', 'SYNTAX', 23, 0, ')'],
    ['Close > 5) AND RSI > 50', 'SYNTAX', 9, 1, 'AND, OR or the end of the query'],
    ['()', 'SYNTAX', 1, 1, 'a condition'],
    ['Close >', 'SYNTAX', 7, 0, 'a field or a number'],
    ['Close > * 5', 'SYNTAX', 8, 1, 'a field or a number'],
    ['Close', 'SYNTAX', 5, 0, 'a comparison such as >, <, = or BETWEEN'],
    ['Close AND RSI > 5', 'SYNTAX', 6, 3, 'a comparison such as >, <, = or BETWEEN'],
    ['RSI 50', 'SYNTAX', 4, 2, 'a comparison such as >, <, = or BETWEEN'],
    ['Close DMA 200', 'SYNTAX', 6, 7, 'a comparison such as >, <, = or BETWEEN'],
    ['Close > 5 RSI > 50', 'SYNTAX', 10, 3, 'AND, OR or the end of the query'],
    ['(Close > 5 RSI > 50)', 'SYNTAX', 11, 3, 'AND, OR or )'],
    ['50 < RSI < 70', 'SYNTAX', 9, 1, 'AND, OR or the end of the query'],
    ['RSI between 50', 'SYNTAX', 14, 0, 'AND'],
    ['RSI between 50 to 70', 'SYNTAX', 15, 2, 'AND'],
    ['RSI between 70 and 50', 'INVALID_RANGE', 12, 9, 'the lower bound first'],
    ['Sector IN Healthcare', 'SYNTAX', 10, 10, '('],
    ['Sector IN (Healthcare', 'SYNTAX', 21, 0, ', or )'],
    ['Sector IN (Healthcare,)', 'SYNTAX', 22, 1, 'a value of Sector'],
    ['RSI IN (50 60)', 'SYNTAX', 11, 2, ', or )'],
    ['(Close > 5) > 3', 'TYPE_MISMATCH', 0, 11, 'a field or a number'],
    ['5 > 3', 'TYPE_MISMATCH', 0, 5, 'a field on at least one side'],
    ['Close > "5', 'SYNTAX', 8, 2, 'a closing quote'],
    ['Close > 5 && RSI > 5', 'SYNTAX', 10, 2, 'AND, OR or the end of the query'],
    ['Close > 5; DROP TABLE symbols', 'SYNTAX', 9, 1, 'AND, OR or the end of the query'],
    ['Market Cap > 1,000', 'SYNTAX', 14, 1, 'AND, OR or the end of the query'],
    [`Close > ${'9'.repeat(400)}`, 'LIMIT_EXCEEDED', 8, 400, 'a smaller number'],
  ])('%s: %s at %i', (query, code, position, length, expected) => {
    expect(failure(query)).toEqual({ code, position, length, expected, message: expect.stringMatching(/\w.*\.$/), suggestion: expect.stringMatching(/\w/) });
  });

  it.each([
    ['ROCEE > 22', 'ROCEE', 'Did you mean ROCE?'],
    ['Close > 5 AND ROEC > 22', 'ROEC', 'Did you mean ROCE or ROE?'],
    ['Price to earnings ratio < 15', 'Price to earnings ratio', 'Did you mean Price to Earning?'],
    ['Market Capitlization > 500', 'Market Capitlization', 'Did you mean Market Capitalization?'],
    ['Avg Vol 20D > 5', 'Avg Vol 20D', 'Did you mean Avg Volume 20D?'],
    ['Volume 20D Avg > 5', 'Volume 20D Avg', 'Did you mean Avg Volume 20D or Volume vs 20D Avg?'],
    ['% from 52w Hi > 5', '% from 52w Hi', 'Did you mean % from 52w High?'],
    ['MACD > 0', 'MACD', 'docs/FIELDS.md lists every field'],
    ['constructor > 0', 'constructor', 'docs/FIELDS.md lists every field'],
    ['Cash Yield = Free cash flow / Market Cap', 'Cash Yield', 'Write the formula itself, such as 100 / Price to Earning > 5. To give a ratio a name, add it to docs/FIELDS.md'],
  ])('%s names the unknown field %s', (query, unknown, suggestion) => {
    expect(failure(query)).toEqual({ code: 'UNKNOWN_FIELD', message: `Unknown field "${unknown}".`, position: query.indexOf(unknown), length: unknown.length, expected: 'a field name', suggestion });
  });

  it.each([
    ['Close above 5', 'Write > instead, as in Close > 100'], ['Close is below 5', 'Write < instead, as in Close < 100'], ['Close NOT > 5', 'Put it before the condition, as in NOT Close > 100'],
    ['Close > 5 || RSI > 5', 'Write OR'], ['!Close > 5', 'Write NOT, or != for "not equal"'], ['Market Cap > 1,000', 'Write numbers without commas: 1000 instead of 1,000'],
    ['Market Cap > 500 cr', 'Write the number without "cr". docs/FIELDS.md shows the unit of each field'], ['RSI between 70 and 50', 'Write BETWEEN 50 AND 70'],
  ])('%s: %s', (query, suggestion) => {
    expect(failure(query).suggestion).toBe(suggestion);
  });

  it('accepts a field without data, and says when asked that it cannot run', () => {
    const { fields, canonical: standard } = parsed('PE < 15 AND Close > 5 AND Debt to equity < 1 AND PE > 5');
    expect(standard).toBe('Price to Earning < 15 AND Close > 5 AND Debt to equity < 1 AND Price to Earning > 5');
    expect(unavailableFields(fields)).toMatchObject([
      { code: 'FIELD_NOT_AVAILABLE', message: 'FIELD_NOT_AVAILABLE: Price to Earning (no fundamentals imported yet)', position: 0, length: 2, suggestion: 'Leave out the condition on Price to Earning for now. docs/FUNDAMENTALS.md says how to import them' },
      { code: 'FIELD_NOT_AVAILABLE', message: 'FIELD_NOT_AVAILABLE: Debt to equity (not offered in Screener export columns)', position: 26, length: 14, suggestion: 'Leave out the condition on Debt to equity for now. docs/FIELDS.md shows what is available' },
    ]);
    expect(unavailableFields(parsed('Close > DMA 200').fields)).toEqual([]);
  });
});

describe('limits', () => {
  const conditions = (n: number, joint = ' AND ') => Array.from({ length: n }, () => 'Close > 5').join(joint);
  const nested = (n: number) => `${'('.repeat(n)}Close > 5${')'.repeat(n)}`;

  it('allows 50 conditions and refuses the 51st, pointing at it', () => {
    expect(tree(conditions(LIMITS.conditions))).toMatchObject({ children: { length: 50 } });
    expect(failure(conditions(51))).toMatchObject({ code: 'LIMIT_EXCEEDED', message: 'The query has more than 50 conditions.', position: 50 * 'Close > 5 AND '.length });
    expect(failure(conditions(51, ' AND NOT '))).toMatchObject({ code: 'LIMIT_EXCEEDED' });
    expect(failure(Array.from({ length: 51 }, () => 'Sector = Pharma').join(' OR '))).toMatchObject({ code: 'LIMIT_EXCEEDED' });
  });

  it.each([
    ['brackets', nested],
    ['NOT', (n: number) => `${'NOT '.repeat(n)}Close > 5`],
    ['minus signs', (n: number) => `Close > ${'-'.repeat(n)}Open`],
    ['plus signs', (n: number) => `Close > ${'+'.repeat(n)}5`],
    ['brackets around numbers', (n: number) => `Close > ${'('.repeat(n)}5${')'.repeat(n)}`],
  ])('allows %s 10 levels deep and refuses an 11th', (_, query) => {
    expect(parseQuery(query(LIMITS.depth), vocabulary).ok).toBe(true);
    expect(failure(query(11))).toMatchObject({ code: 'LIMIT_EXCEEDED', message: 'Brackets, NOT and minus signs lie more than 10 levels inside each other.', expected: 'at most 10 levels' });
    expect(failure(query(4_000))).toMatchObject({ code: 'LIMIT_EXCEEDED' });
  });

  it('counts the brackets that the standard form adds', () => {
    const deep = (n: number): string => (n === 0 ? 'Close > 1' : `RSI > 1 AND Volume > 1 OR ATR > 1 AND (${deep(n - 1)})`); // Each level gains one more.
    expect(canonical(canonical(deep(5)))).toBe(canonical(deep(5)));
    expect(failure(deep(6))).toMatchObject({ code: 'LIMIT_EXCEEDED', position: 0, length: deep(6).length });
    const negated = (n: number) => `${'NOT '.repeat(n)}(Close > 1 AND RSI > 1 OR Volume > 1)`;
    expect(canonical(canonical(negated(8)))).toBe(canonical(negated(8)));
    expect(failure(negated(9))).toMatchObject({ code: 'LIMIT_EXCEEDED', position: 0 });
  });

  it('refuses very long queries, also when only the standard form is too long', () => {
    expect(failure(' '.repeat(LIMITS.characters) + 'x')).toMatchObject({ code: 'LIMIT_EXCEEDED', position: LIMITS.characters, length: 1 });
    const operands = (n: number) => `Close > ${Array.from({ length: n - 1 }, () => 1).join('+')}`;
    expect(parseQuery(operands(LIMITS.operands), vocabulary).ok).toBe(true);
    expect(failure(operands(501))).toMatchObject({ code: 'LIMIT_EXCEEDED', message: 'The query has more than 500 fields, numbers and texts.' });
    const short = `Close > ${Array.from({ length: 499 }, () => 'Mcap').join('+')}`;
    expect(short.length).toBeLessThan(LIMITS.characters);
    expect(failure(short)).toMatchObject({ code: 'LIMIT_EXCEEDED', message: expect.stringContaining('Written out with full field names') });
  });
});

describe('the standard form', () => {
  const QUERIES = [
    ['price>200dma and rsi between 50 and 70', 'Close > DMA 200 AND RSI 14 BETWEEN 50 AND 70'],
    ['Close > 1 OR RSI > 2 AND Volume > 3', 'Close > 1 OR (RSI 14 > 2 AND Volume > 3)'],
    ['(Close > 1 OR RSI > 2) AND Volume > 3', '(Close > 1 OR RSI 14 > 2) AND Volume > 3'],
    ['(Close > 1 AND RSI > 2) AND Volume > 3', 'Close > 1 AND RSI 14 > 2 AND Volume > 3'],
    ['NOT (Close > 1 OR RSI > 2)', 'NOT (Close > 1 OR RSI 14 > 2)'],
    ['NOT Close > 1 OR RSI > 2', 'NOT Close > 1 OR RSI 14 > 2'],
    ['not (not (Close > 1))', 'NOT NOT Close > 1'],
    ['NOT RSI between 30 and 70', 'RSI 14 NOT BETWEEN 30 AND 70'],
    ['NOT Sector IN (it, pharma)', 'Sector NOT IN (Information Technology, Pharma)'],
    ['NOT (Sector NOT IN (it))', 'NOT Sector NOT IN (Information Technology)'],
    ['sector != oil and gas', 'Sector != Oil & Gas'],
    ['Industry = automobile AND auto components', 'Industry = "Automobile and Auto Components"'],
    ["name = divi's laboratories", `Company Name = "Divi's Laboratories Ltd."`],
    ['name in (E.I.D. Parry (India) Ltd., Transformers And Rectifiers (India) Ltd.)', 'Company Name IN ("E.I.D. Parry (India) Ltd.", "Transformers And Rectifiers (India) Ltd.")'],
    ['index = nifty financial services 25/50', 'Index = "Nifty Financial Services 25/50"'],
    ['symbol in (m&m, bajaj-auto, 360one)', 'Symbol IN (M&M, BAJAJ-AUTO, 360ONE)'],
    ['% from 52w high>-5%', '% from 52w High > -5'],
    ['Return 1M > Return 3M + 5%', 'Return 1M > Return 3M + 5'],
    ['Volume > 2 * Avg Volume 20D', 'Volume > 2 * Avg Volume 20D'],
    ['Close > (Open + High) / 2', 'Close > (Open + High) / 2'],
    ['Close > Open + (High / 2)', 'Close > Open + High / 2'],
    ['Close > (Open - High) - Low', 'Close > Open - High - Low'],
    ['Close > Open - (High - Low)', 'Close > Open - (High - Low)'],
    ['Close > Open - (High + Low)', 'Close > Open - (High + Low)'],
    ['Close > Open + (High + Low)', 'Close > Open + (High + Low)'],
    ['Close > Open / (High * Low)', 'Close > Open / (High * Low)'],
    ['Close > Open * (High / Low)', 'Close > Open * (High / Low)'],
    ['Close > (Open * High) / Low', 'Close > Open * High / Low'],
    ['Close > -(Open)', 'Close > -Open'],
    ['Close > -(Open * High)', 'Close > -(Open * High)'],
    ['Close > -Open * High', 'Close > -Open * High'],
    ['Close > - - Open', 'Close > --Open'],
    ['Close > Open - -5', 'Close > Open - -5'],
    ['Close > Open * -.5', 'Close > Open * -0.5'],
    ['Close > 0.0000001', 'Close > 0.0000001'],
    ['Close < 1234567890123456789012345', 'Close < 1234567890123456800000000'],
    ['Close > 10.50', 'Close > 10.5'],
    ['RSI in (30, -0, 70)', 'RSI 14 IN (30, 0, 70)'],
    ['100 / PE > 5 AND Mcap > 500', '100 / Price to Earning > 5 AND Market Capitalization > 500'],
    ['RSI > 1 AND (Close > 1 OR (Close > 2 AND (RSI > 3 OR NOT (Volume > 4 AND ATR > 5))))', 'RSI 14 > 1 AND (Close > 1 OR (Close > 2 AND (RSI 14 > 3 OR NOT (Volume > 4 AND ATR 14 > 5))))'],
  ] as const;

  it.each(QUERIES)('%s', (query, standard) => {
    const first = parsed(query);
    expect(first.canonical).toBe(standard);
    const second = parsed(standard);
    expect(second.ast).toStrictEqual(first.ast);
    expect(second.canonical).toBe(standard);
  });

  it('gives back the same tree for 2,000 random ones', () => {
    const next = randomQueries(randomNumbers(20261227), FIELDS.filter(({ unit }) => unit !== 'text').map(({ name }) => name));
    let accepted = 0;
    for (let i = 0; i < 2_000; i++) {
      const query: Query = next();
      const { text: standard, depth } = print(query);
      if (depth > LIMITS.depth) continue;
      accepted++;
      expect(parsed(standard).ast, standard).toStrictEqual(query);
      expect(parsed(standard).canonical).toBe(standard);
    }
    expect(accepted).toBeGreaterThan(1_900);
  });

  it('keeps every digit of a number', () => {
    const random = randomNumbers(1);
    for (let i = 0; i < 1_000; i++) {
      const value = random() * 10 ** Math.floor(random() * 40 - 20);
      expect(parsed(print({ version: 1, ...compare(CLOSE, '>', num(value)) }).text).ast).toMatchObject({ right: { value } });
    }
  });
});

describe('docs/FIELDS.md', () => {
  const table = (...rows: string[]) => ['| Field | Aliases | Unit | Source | Available now | Meaning |', '|---|---|---|---|---|---|', ...rows].join('\n');
  const row = '| Close | Price, Last price | price | DB | true | Closing price |';

  it('has every field that was asked for, with the right availability', () => {
    const those = (wanted: (typeof FIELDS)[number]['available']) => FIELDS.filter(({ available }) => available === wanted).map(({ name }) => name).sort();
    expect(those('true')).toEqual([
      'Symbol', 'Company Name', 'Sector', 'Industry', 'Index', 'Close', 'Open', 'High', 'Low', 'Volume', 'Avg Volume 20D', 'Volume vs 20D Avg',
      'DMA 20', 'DMA 50', 'DMA 100', 'DMA 200', '% from DMA 200', 'EMA 20', 'EMA 50', 'RSI 14', 'ATR 14', 'Volatility 30D', '52w High', '52w Low', '% from 52w High', '% from 52w Low',
      'Return 1D', 'Return 1W', 'Return 1M', 'Return 3M', 'Return 6M', 'Return YTD', 'Return 1Y', 'Return 3Y', 'Return 5Y', 'RS vs Nifty 3M', 'RS vs Nifty 6M',
    ].sort());
    expect(those('false')).toEqual(['Turnover']);
    // The columns that can be ticked for an export, and three more that were asked for in Phase 3. A ratio of your own may come on top.
    expect(those('import')).toEqual(expect.arrayContaining([
      'Price to Earning', 'Market Capitalization', 'Dividend yield', 'Net profit latest quarter', 'YOY Quarterly profit growth', 'Sales latest quarter', 'YOY Quarterly sales growth', 'ROCE', 'Avg PAT 10Years', 'Avg Dividend Payout 3Years',
      'Operating margin', 'Profit after tax', 'Profit growth', 'FII holding', 'Current ratio', 'Industry PE', 'Avg ROE', 'Avg ROCE 10Years', 'ROA', 'Market Cap to Sales', 'Dividend Payout Ratio', 'Altman Z Score', 'Credit rating', 'Sales growth',
      'EPS growth 3Years', 'EPS growth 5Years', 'Debt', 'Equity capital', 'Face value', 'Number of equity shares', 'Cash from operations last year', 'Free cash flow', 'Leverage', 'Financial leverage', 'Promoter holding', 'Change in FII holding',
      'Traded value', 'Delivery % 1M', 'Dilholding', 'Net margin', 'EPS', 'Interest coverage', 'Debt to Market Cap', 'Earnings Yield',
    ]));
    expect(those('not offered')).toEqual([
      'Debt to equity', 'ROE', 'Pledged percentage', 'DII holding', 'Sales growth 3Years', 'Sales growth 5Years', 'Profit growth 3Years', 'Profit growth 5Years', 'Price to book value', 'Book value',
    ].sort());
  });

  it('says what to beware of, and never calls an average the figure of the latest year', () => {
    const labelled = (wanted: string) => FIELDS.filter(({ label }) => label === wanted).map(({ name }) => name);
    expect(labelled('snapshot')).toEqual(['Delivery % 1M', 'Traded value']);
    expect(labelled('not verified')).toEqual(['Leverage', 'Financial leverage', 'Dilholding']);
    expect(labelled('period unknown')).toEqual(['Sales growth', 'Profit growth', 'Avg ROE', 'Change in FII holding']);
    expect(FIELDS.find(({ name }) => name === 'Avg ROE')).toMatchObject({ aliases: ['Average return on equity'], meaning: expect.stringMatching(/average.*not the return on equity of the latest year/i) });
  });

  it('is read from its tables, whatever else the page says', () => {
    expect(parseFieldList(`# Fields\n\n| Unit | Meaning |\n|---|---|\n| price | Rupees |\n\n${table(row)}\n\nMore text\n\n${table('| ROCE | | % | Fundamental | import | |')}`)).toEqual({
      fields: [
        { name: 'Close', aliases: ['Price', 'Last price'], unit: 'price', source: 'DB', available: 'true', label: '', meaning: 'Closing price' },
        { name: 'ROCE', aliases: [], unit: '%', source: 'Fundamental', available: 'import', label: '', meaning: '' },
      ],
      headings: new Map(),
    });
  });

  it('has labels, formulas and further headings where they are needed', () => {
    const more = '| Field | Unit | Source | Available now | Label | Formula | Meaning |\n|---|---|---|---|---|---|---|\n| Twice | x | Fundamental | import | snapshot | 2 * Close | |';
    const { fields, headings } = parseFieldList(`${table(row)}\n\n${more}\n\n| Field | Further headings |\n|---|---|\n| Twice | Two times, 2x |`);
    expect(fields[1]).toEqual({ name: 'Twice', aliases: [], unit: 'x', source: 'Fundamental', available: 'import', label: 'snapshot', formula: '2 * Close', meaning: '' });
    expect([...headings]).toEqual([['Twice', ['Two times', '2x']]]);
  });

  it.each([
    [table(row, '| Open | last  PRICE | price | DB | true | |'), 'line 4: "last  PRICE" already stands for Close'],
    [table('| Open | | rupees | DB | true | |'), 'line 3'],
    [table('| Open | | price | DB | yes | |'), 'line 3'],
    [table('| ROCE | | % | Fundamental | true | |'), 'this source cannot be available in this way'],
    ['| Field | Unit | Colour |\n|---|---|---|', 'line 1: a table of fields has no column "Colour"'],
    [`${table(row)}\n\n| Field | Further headings |\n|---|---|\n| Open | First |`, 'line 7: there is no field "Open" above'],
    [table('| Open | | price |'), 'line 3'],
    ['# Fields', 'has no table with the columns Field, Aliases, Unit'],
  ])('is refused with the line that is wrong', (markdown, message) => {
    expect(() => parseFieldList(markdown)).toThrow(message);
  });
});
