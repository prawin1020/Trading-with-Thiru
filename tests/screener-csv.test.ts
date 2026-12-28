import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { headingKey, readHeadings } from '../src/fundamentals/columns.ts';
import { FIELDS } from '../src/query/fields.ts';
import { inProject } from '../src/paths.ts';
import { parseExport, ScreenerCsv } from '../src/providers/screener-csv.ts';

/** What the importer makes of a heading, in one word. */
const uses = (...headings: string[]) => Object.fromEntries(readHeadings(headings).map(({ heading, role, field, ignored }) => [heading, role ? `<${role}>` : (field ?? `(${ignored})`)]));

describe('the headings of an export', () => {
  it('are all known for the columns of the list that will be ticked', () => {
    expect(uses(
      'Company', 'CMP', 'P/E', 'Mar Cap', 'Div Yld', 'NP Qtr', 'Qtr Profit Var', 'Sales Qtr', 'Qtr Sales Var', 'ROCE', 'Avg PAT 10Yrs', 'Avg Div Payout 3Yrs',
      'OPM', 'Profit after tax', 'Profit growth', 'FII holding', 'Current ratio', 'Industry PE', 'Average return on equity', 'Average return on capital employed 10 Years', 'Return on assets', 'Market Cap to Sales', 'Dividend Payout Ratio',
      'Altman Z Score', 'Credit rating', 'Sales growth', 'EPS growth 3 Years', 'EPS growth 5 Years', 'Debt', 'Equity capital', 'Face value', 'Number of equity shares', 'Cash from operations last year', 'Free cash flow',
      'Leverage', 'Financial leverage', 'Dilholding', 'Promoter holding', 'Change in FII holding', 'Traded value', 'Delivery percentage 1M',
    )).toEqual({
      Company: '<company>', CMP: '<price>', 'P/E': 'Price to Earning', 'Mar Cap': 'Market Capitalization', 'Div Yld': 'Dividend yield', 'NP Qtr': 'Net profit latest quarter', 'Qtr Profit Var': 'YOY Quarterly profit growth',
      'Sales Qtr': 'Sales latest quarter', 'Qtr Sales Var': 'YOY Quarterly sales growth', ROCE: 'ROCE', 'Avg PAT 10Yrs': 'Avg PAT 10Years', 'Avg Div Payout 3Yrs': 'Avg Dividend Payout 3Years',
      OPM: 'Operating margin', 'Profit after tax': 'Profit after tax', 'Profit growth': 'Profit growth', 'FII holding': 'FII holding', 'Current ratio': 'Current ratio', 'Industry PE': 'Industry PE', 'Average return on equity': 'Avg ROE',
      'Average return on capital employed 10 Years': 'Avg ROCE 10Years', 'Return on assets': 'ROA', 'Market Cap to Sales': 'Market Cap to Sales', 'Dividend Payout Ratio': 'Dividend Payout Ratio',
      'Altman Z Score': 'Altman Z Score', 'Credit rating': 'Credit rating', 'Sales growth': 'Sales growth', 'EPS growth 3 Years': 'EPS growth 3Years', 'EPS growth 5 Years': 'EPS growth 5Years', Debt: 'Debt', 'Equity capital': 'Equity capital',
      'Face value': 'Face value', 'Number of equity shares': 'Number of equity shares', 'Cash from operations last year': 'Cash from operations last year', 'Free cash flow': 'Free cash flow',
      Leverage: 'Leverage', 'Financial leverage': 'Financial leverage', Dilholding: 'Dilholding', 'Promoter holding': 'Promoter holding', 'Change in FII holding': 'Change in FII holding', 'Traded value': 'Traded value', 'Delivery percentage 1M': 'Delivery % 1M',
    });
  });

  it.each([
    ['the long ones of a CSV download', ['Name', 'BSE Code', 'NSE Code', 'ISIN Code', 'Industry Group', 'Industry', 'Current Price', 'Net Profit latest quarter', 'YOY Quarterly profit growth', 'Return on capital employed', 'Average Earnings 10Year', 'Average dividend payout 3years'],
      ['<company>', '<bse>', '<nse>', '<isin>', '(not needed)', '(not needed)', '<price>', 'Net profit latest quarter', 'YOY Quarterly profit growth', 'ROCE', 'Avg PAT 10Years', 'Avg Dividend Payout 3Years']],
    ['the short ones of a page, with their units', ['S.No.', 'Name', 'CMP Rs.', 'Mar Cap Rs.Cr.', 'Div Yld %', 'NP Qtr Rs.Cr.', 'ROCE %', 'PAT 12M Rs.Cr.', 'Prom. Hold. %', 'FII Hold %'],
      ['(not needed)', '<company>', '<price>', 'Market Capitalization', 'Dividend yield', 'Net profit latest quarter', 'ROCE', 'Profit after tax', 'Promoter holding', 'FII holding']],
    ['codes by other names', ['NSE', 'BSE', 'ISIN'], ['<nse>', '<bse>', '<isin>']],
    ['a symbol', ['Symbol', 'MAR CAP'], ['<nse>', 'Market Capitalization']],
    ['fields that the list does not offer, if a file has them after all', ['Debt / Eq', 'ROE %', 'Pledged percentage', 'DII holding', 'Price to book value', 'Book value', 'Sales growth 3Years', 'Sales growth 5Years', 'Profit growth 3Years', 'Profit growth 5Years'],
      ['Debt to equity', 'ROE', 'Pledged percentage', 'DII holding', 'Price to book value', 'Book value', 'Sales growth 3Years', 'Sales growth 5Years', 'Profit growth 3Years', 'Profit growth 5Years']],
  ])('are understood as well: %s', (_, headings, meanings) => {
    expect(Object.values(uses(...headings))).toEqual(meanings);
  });

  it('never take an average for the figure of the latest year', () => {
    for (const heading of ['Average return on equity', 'Average return on equity 5Years', 'Average return on equity 3 Years']) expect(uses(heading)).toEqual({ [heading]: 'Avg ROE' });
    expect(uses('Return on equity')).toEqual({ 'Return on equity': 'ROE' });
  });

  it('are used once for each purpose, and an unknown one is reported with what it resembles', () => {
    expect(uses('Name', 'Qtr Profit Var', 'YOY Quarterly profit growth', 'Average return on equity 3Years', 'Average return on equity 5Years', 'Altman Z Skore', 'Piotroski score', '')).toEqual({
      Name: '<company>', 'Qtr Profit Var': 'YOY Quarterly profit growth', 'YOY Quarterly profit growth': '("Qtr Profit Var" already gives YOY Quarterly profit growth)',
      'Average return on equity 3Years': 'Avg ROE', 'Average return on equity 5Years': '("Average return on equity 3Years" already gives Avg ROE)',
      'Altman Z Skore': '(unknown heading, similar to Altman Z Score)', 'Piotroski score': '(unknown heading)', '': '(unknown heading)',
    });
  });

  it('do not depend on capitals, spaces, punctuation or units', () => {
    expect(new Set(['Mar Cap Rs.Cr.', 'mar cap', 'MAR CAP (Rs Cr)', 'Mar. Cap ₹ Cr'].map(headingKey))).toEqual(new Set(['marcap']));
    expect(headingKey('Change in FII holding')).toBe('changeinfiiholding');
    for (const heading of ['Average return on capital employed 10Year', 'Average return on capital employed 10 yrs', 'AVG ROCE 10Y']) expect(uses(heading), heading).toEqual({ [heading]: 'Avg ROCE 10Years' });
    expect(uses('Delivery percentage 1 month', 'EPS growth 3 Year')).toEqual({ 'Delivery percentage 1 month': 'Delivery % 1M', 'EPS growth 3 Year': 'EPS growth 3Years' });
  });
});

describe('a file', () => {
  const read = (text: string) => parseExport(text, 'x.csv');
  const rows = (text: string) => read(text).rows.map(({ line, cells }) => [line, ...Object.values(cells)]);

  it('can have other lines above its headings, and blank ones anywhere', () => {
    expect(rows('Nifty 500 screen\n\n# exported by hand\nName,NSE Code,ROCE\n\nSBI,SBIN,5\n,,\nCipla,CIPLA,22\n')).toEqual([[6, 'SBI', 'SBIN', '5'], [8, 'Cipla', 'CIPLA', '22']]);
  });

  it.each([
    ['with the mark of Excel and its line ends', '\uFEFFName,NSE Code,ROCE\r\n"Larsen & Toubro, Ltd.",LT,"1,234.5"\r\n'],
    ['copied from a page, with tabs', 'Name\tNSE Code\tROCE\nLarsen & Toubro, Ltd.\tLT\t1,234.5\n'],
    ['with characters written as a web page does', 'Name,NSE Code,ROCE\n"Larsen &amp; Toubro, Ltd.",LT,"1,234.5"'],
    ['with semicolons', 'Name;NSE Code;ROCE\nLarsen & Toubro, Ltd.;LT;1,234.5'],
  ])('is read %s', (_, text) => {
    expect(rows(text)).toEqual([[2, 'Larsen & Toubro, Ltd.', 'LT', '1,234.5']]);
  });

  it('leaves out headings that come again and the median at the end, and says so', () => {
    const { rows: companies, skipped } = read('S.No.,Name,ROCE\n1,SBI,5\nS.No.,Name,ROCE\n2,Cipla,22\n,Median: 2 Co.,13.5\n');
    expect(companies.map(({ cells }) => cells.Name)).toEqual(['SBI', 'Cipla']);
    expect(skipped).toEqual([{ line: 3, text: 'S.No., Name, ROCE', reason: 'the headings once more' }, { line: 5, text: 'Median: 2 Co., 13.5', reason: 'a median and not a company' }]);
  });

  it.each([
    ['PK\u0003\u0004\u0014\0', 'it is not a text file. Open it in Excel and save it as CSV'],
    ['<!DOCTYPE html><title>Login</title>', 'it is a web page and not a CSV file'],
    ['Date,Price\n2026-12-24,5', 'no line has the headings of an export, such as Name, NSE Code and ROCE. Its first line is: Date, Price'],
    ['', 'Its first line is: nothing'],
    ['Name,ROCE', 'there is no company below its headings'],
    ['Name,ROCE\nLarsen & Toubro, Ltd.,5', 'line 2 has 3 cells, but there are only 2 headings'],
    ['Name,ROCE,ROCE\nSBI,5,6', 'the heading "ROCE" stands there twice'],
  ])('is refused if it cannot be one: %j', (text, message) => {
    expect(() => read(text)).toThrow(message);
  });

  it.each([
    ['as a comment', '# SYNTHETIC - NOT REAL\nName,ROCE\nSBI,5'],
    ['as a comment that Excel has put in quotes', '"# SYNTHETIC - NOT REAL",\nName,ROCE\nSBI,5'],
    ['as a cell, should the comment be lost', 'Name,ROCE,Note\nSBI,5,SYNTHETIC'],
  ])('is known to be made up by its mark: %s', (_, text) => {
    expect(read(text).synthetic).toBe(true);
  });

  it('is not made up only because a company is called so', () => {
    expect(read('Name,ROCE\nModern SYNTHETIC Yarns,5').synthetic).toBe(false);
  });
});

describe('the test files', () => {
  const fixture = (name: string) => inProject('data', 'fundamentals', 'fixtures', name);

  it('the ten real rows are no made-up figures, but say that their date is unknown', async () => {
    const table = await new ScreenerCsv(fixture('screener_sample_10.csv')).read();
    expect(table).toMatchObject({ file: 'screener_sample_10.csv', synthetic: false });
    expect(table.rows.map(({ cells }) => cells.Company)).toEqual(['Coal India', 'Chambal Fert.', 'Route Mobile', 'Sun TV Network', 'KSE', 'Manali Petrochem', 'TCI Express', 'Taparia Tools', 'VST Industries', 'Accelya Solution']);
    expect(readFileSync(fixture('screener_sample_10.csv'), 'utf8')).toMatch(/^# REAL ROWS.*date is unknown/);
  });

  it('the synthetic file says so in its first line, in every row and in the README, and has every column', async () => {
    const table = await new ScreenerCsv(fixture('synthetic_30.csv')).read();
    expect(table.synthetic).toBe(true);
    expect(readFileSync(fixture('synthetic_30.csv'), 'utf8').split('\n')[0]).toBe('# SYNTHETIC - NOT REAL FUNDAMENTALS - DO NOT USE FOR DECISIONS');
    expect(table.rows.every(({ cells }) => cells.SYNTHETIC === 'SYNTHETIC')).toBe(true);
    expect(readFileSync(fixture('README.md'), 'utf8')).toContain('SYNTHETIC - NOT REAL FUNDAMENTALS - DO NOT USE FOR DECISIONS');
    const found = readHeadings(table.headings).flatMap(({ field }) => field ?? []);
    const NOT_IN_THE_LIST = ['EPS', 'Net margin', 'Interest coverage', 'Dilholding'];
    expect(found).toHaveLength(38);
    expect(FIELDS.filter(({ available, formula }) => available === 'import' && !formula).map(({ name }) => name)).toEqual(expect.arrayContaining([...found, ...NOT_IN_THE_LIST]));
  });

  it('a file that is not there is named', async () => {
    await expect(new ScreenerCsv('/nowhere/x.csv').read()).rejects.toThrow(/^\/nowhere\/x\.csv cannot be used: ENOENT/);
  });
});
