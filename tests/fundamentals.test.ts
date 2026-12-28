import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client.ts';
import { LIMITS, readNumber } from '../src/fundamentals/check.ts';
import { fieldCoverage, universeCoverage } from '../src/fundamentals/coverage.ts';
import { planImport, removeImport, saveImport } from '../src/fundamentals/import.ts';
import { readSymbolMap, SymbolMap, writeUnmatched } from '../src/fundamentals/symbol-map.ts';
import { inProject } from '../src/paths.ts';
import { ScreenerCsv } from '../src/providers/screener-csv.ts';
import { newestImport } from '../src/screen/fundamentals.ts';
import { importLists } from '../src/universe/constituents.ts';
import { exportOf, importText, planOf } from './fundamentals-fixture.ts';
import { NOW, TODAY, YESTERDAY } from './screen-fixture.ts';
import { rawBar, temporaryDirectory, testDatabase } from './test-database.ts';

const NAMES: Record<string, string> = {
  COALINDIA: 'Coal India Ltd.', CHAMBLFERT: 'Chambal Fertilizers & Chemicals Ltd.', SUNTV: 'Sun TV Network Ltd.', SBIN: 'State Bank of India', TCS: 'Tata Consultancy Services Ltd.', TECHM: 'Tech Mahindra Ltd.',
  ICICILIFE: 'ICICI Life Insurance Company Ltd.', ICICIPRULI: 'ICICI Prudential Life Insurance Company Ltd.', MIDHANI: 'Mishra Dhatu Nigam Ltd.',
};
const ISIN: Record<string, string> = { ICICILIFE: 'INE726G01019', ICICIPRULI: 'INE726G01019' };

/** MIDHANI and ICICIPRULI are in a sector's list only, as in the real ones. */
async function market(): Promise<Db> {
  const db = await testDatabase();
  const list = (index: string, symbols: string[]) => ({ index, asOf: TODAY, members: symbols.map((symbol) => ({ symbol, name: NAMES[symbol]!, industry: 'Testing', isin: ISIN[symbol] ?? `INE${symbol}` })) });
  await importLists(db, [list('Nifty 500', ['COALINDIA', 'CHAMBLFERT', 'SUNTV', 'SBIN', 'TCS', 'TECHM', 'ICICILIFE']), list('Nifty 50', ['COALINDIA', 'SBIN', 'TCS']), list('Nifty India Defence', ['MIDHANI']), list('Nifty Financial Services 25/50', ['ICICIPRULI', 'SBIN'])]);
  return db;
}
/** The verdict on each line: its status, stock and reason. */
const verdicts = async (db: Db, text: string, options?: Parameters<typeof planOf>[2]) => (await planOf(db, text, options)).lines.map(({ status, symbol, reason }) => [status, symbol, reason]);
const stored = async (db: Db, field = 'ROCE') => Object.fromEntries((await db.fundamentalValue.findMany({ where: { field }, orderBy: { symbol: 'asc' } })).map(({ symbol, number, text }) => [symbol, number ?? text]));

describe('which company a line is about', () => {
  it('is decided by the NSE code. The name only has to agree', async () => {
    const plan = await planOf(await market(), 'Name,NSE Code,ROCE\nSt Bk of India,SBIN,5\nWipro,techm,6');
    expect(plan.lines.map(({ status, symbol, reason }) => [status, symbol, reason])).toEqual([['matched', 'SBIN', 'NSE code SBIN'], ['matched', 'TECHM', 'NSE code TECHM']]);
    expect(plan.flags).toEqual([{ line: 3, symbol: 'TECHM', field: null, detail: 'The export calls it "Wipro", but TECHM is Tech Mahindra Ltd.' }]);
  });

  it('is found by the ISIN where the code is another one or missing', async () => {
    expect(await verdicts(await market(), 'Name,NSE Code,ISIN Code,ROCE\nState Bank,SBI,INESBIN,5\nTCS,,INETCS,6\nNobody,XYZ,INE000X01010,7')).toEqual([
      ['matched', 'SBIN', 'ISIN INESBIN, although its NSE code SBI is not in the database'], ['matched', 'TCS', 'ISIN INETCS'], ['outside', null, "NSE code XYZ is in none of NSE's index lists"],
    ]);
  });

  it('follows a company to its new symbol, which has the same ISIN', async () => {
    expect(await verdicts(await market(), 'Name,NSE Code,ROCE\nICICI Pru Life,ICICIPRULI,5')).toEqual([['matched', 'ICICILIFE', 'NSE code ICICIPRULI, now ICICILIFE by its ISIN']]);
  });

  it('is left to a person if the code is unknown but the name fits a stock without a line', async () => {
    const db = await market();
    expect(await verdicts(db, 'Name,NSE Code,ROCE\nChambal Fert.,CHAMBAL,5\nSun TV Network,,6\nKSE,,7')).toEqual([
      ['review', null, "NSE code CHAMBAL is in none of NSE's index lists, but the name fits CHAMBLFERT"], ['review', null, 'no NSE code, but the name fits SUNTV'], ['outside', null, 'no NSE code, so not listed on NSE'],
    ]);
    // With a line of its own under the right code, the other one is just another company.
    expect(await verdicts(db, 'Name,NSE Code,ROCE\nChambal Fert.,CHAMBAL,5\nChambal Fert.,CHAMBLFERT,6')).toEqual([['outside', null, "NSE code CHAMBAL is in none of NSE's index lists"], ['matched', 'CHAMBLFERT', 'NSE code CHAMBLFERT']]);
  });

  it('is found by the name if there are no codes at all, but only if that is certain', async () => {
    expect(await verdicts(await market(), 'Company,BSE Code,ROCE\nCoal India,533278,5\nChambal Fert.,,6\nSt Bk of India,,7\nTaparia Tools,,8')).toEqual([
      ['matched', 'COALINDIA', 'same name'], ['matched', 'CHAMBLFERT', 'shortened name (0.95)'], ['review', null, 'the name is not close enough to be sure'], ['unmatched', null, "no company of NSE's index lists has a name like this"],
    ]);
  });

  it('is doubted if the price in the file is not near that of the stock', async () => {
    const db = await market();
    await db.dailyBar.create({ data: { ...rawBar(YESTERDAY, 100), symbol: 'COALINDIA', source: 'test', fetchedAt: new Date(NOW) } });
    expect(await verdicts(db, 'Company,CMP,ROCE\nCoal India,119,5')).toMatchObject([['matched', 'COALINDIA', 'same name']]);
    expect(await verdicts(db, 'Company,CMP,ROCE\nCoal India,121,5')).toMatchObject([['review', null, 'the name fits COALINDIA, but that one closed at 100 on 2026-12-23 and not near 121']]);
    expect(await verdicts(db, 'Company,CMP,ROCE\nCoal India,121,5', { asOf: '2027-01-15' })).toMatchObject([['matched', 'COALINDIA', 'same name']]); // No price from the week before to compare with.
    // A code is certain. The price is then only something to look at.
    expect(await planOf(db, 'Company,NSE Code,CMP,ROCE\nCoal India,COALINDIA,50,5')).toMatchObject({ lines: [{ status: 'matched' }], flags: [{ symbol: 'COALINDIA', field: null, detail: 'The export has a price of 50, but COALINDIA closed at 100 on 2026-12-23. It may be another company or another day' }] });
  });

  it('is what symbol_map.csv says, by name or by code, unless the code is known', async () => {
    const map = new SymbolMap([['St Bk of India', 'sbin'], ['CHAMBAL', 'CHAMBLFERT'], ['Taparia Tools', '-'], ['Sun Television', 'SUN'], ['Wrong', 'TCS']]);
    expect(await verdicts(await market(), 'Company,ROCE\nSt  Bk of india,7\nTaparia Tools,8\nSun Television,9', { map })).toEqual([
      ['matched', 'SBIN', 'SBIN by symbol_map.csv'], ['outside', null, 'left out by symbol_map.csv'], ['review', null, 'symbol_map.csv says SUN, which is not in the database'],
    ]);
    expect(await verdicts(await market(), 'Company,NSE Code,ROCE\nX,CHAMBAL,7\nWrong,SBIN,5', { map })).toEqual([['matched', 'CHAMBLFERT', 'CHAMBLFERT by symbol_map.csv'], ['matched', 'SBIN', 'NSE code SBIN']]);
  });

  it('is unclear if two lines give the same stock other figures', async () => {
    expect(await verdicts(await market(), 'Company,NSE Code,ROCE\nSBI,SBIN,5\nSBI,SBIN,6\nTCS,TCS,1\nTCS,TCS,1')).toEqual([
      ['review', 'SBIN', 'SBIN stands in line 3 as well, with other figures'], ['review', 'SBIN', 'SBIN stands in line 2 as well, with other figures'], ['matched', 'TCS', 'NSE code TCS'], ['outside', 'TCS', 'the same as line 4'],
    ]);
  });
});

describe('the stocks that an export is for', () => {
  it('are those of the Nifty 500. Others are found, reported and left out', async () => {
    const db = await market();
    const plan = await planOf(db, 'Name,NSE Code,ROCE\nMishra Dhatu Nig,MIDHANI,5\nState Bank,SBIN,6\nTiny,TINYCO,7');
    expect(plan.lines.map(({ status, symbol, reason }) => [status, symbol, reason])).toEqual([
      ['outside', 'MIDHANI', 'NSE code MIDHANI, but it is not in the Nifty 500'], ['matched', 'SBIN', 'NSE code SBIN'], ['outside', null, "NSE code TINYCO is in none of NSE's index lists"],
    ]);
    expect(plan).toMatchObject({ expected: 7, missing: ['CHAMBLFERT', 'COALINDIA', 'ICICILIFE', 'SUNTV', 'TCS', 'TECHM'] });
    await saveImport(db, plan, NOW);
    expect(await stored(db)).toEqual({ SBIN: 6 });
  });

  it('can be all in the database, by code as well as by name', async () => {
    const db = await market();
    await importText(db, 'Name,NSE Code,ROCE\nMishra Dhatu Nig,MIDHANI,5\nState Bank,SBIN,6', { scope: null });
    expect(await stored(db)).toEqual({ MIDHANI: 5, SBIN: 6 });
    expect((await planOf(db, 'Company,ROCE\nMishra Dhatu Nig,5', { scope: null })).lines).toMatchObject([{ status: 'matched', symbol: 'MIDHANI', reason: 'shortened name (0.98)' }]);
  });

  it('can stand among any number of other companies', async () => {
    const db = await market();
    const others = Array.from({ length: 5_000 }, (_, i) => ({ Name: `Company ${i}`, 'NSE Code': i % 3 === 0 ? '' : `OTHER${i}`, ROCE: i }));
    const plan = await planOf(db, exportOf([...others, { Name: 'State Bank', 'NSE Code': 'SBIN', ROCE: 6 }]));
    expect(plan.lines).toHaveLength(5_001);
    expect(plan.lines.filter(({ status }) => status !== 'outside')).toMatchObject([{ symbol: 'SBIN', status: 'matched' }]);
    await saveImport(db, plan, NOW);
    expect(await stored(db)).toEqual({ SBIN: 6 });
    expect(await db.fundamentalRow.count()).toBe(5_001); // Every line is kept as it was, also those that nobody asks for now.
  });
});

describe('an import', () => {
  const FILE = 'Name,NSE Code,ISIN,CMP,ROCE,Credit rating,Piotroski score\nState Bank,SBIN,INESBIN,800,"1,234.5",AA+,7\nTCS,TCS,INETCS,-,,,8';

  it('keeps every line word for word, and only figures that there are', async () => {
    const db = await market();
    const id = await importText(db, FILE);
    expect(await db.fundamentalSnapshot.findUnique({ where: { id }, omit: { sha256: true } })).toEqual({
      id, asOf: TODAY, source: 'Screener.in CSV export', synthetic: false, scope: 'Nifty 500', file: 'test.csv', stocks: 1, importedAt: new Date(NOW),
      columns: [{ heading: 'Name', field: null, values: 0 }, { heading: 'NSE Code', field: null, values: 0 }, { heading: 'ISIN', field: null, values: 0 }, { heading: 'CMP', field: null, values: 0 }, { heading: 'ROCE', field: 'ROCE', values: 1 }, { heading: 'Credit rating', field: 'Credit rating', values: 1 }, { heading: 'Piotroski score', field: null, values: 0 }],
    });
    expect(await db.fundamentalRow.findMany({ select: { line: true, company: true, cells: true, symbol: true } })).toEqual([
      { line: 2, company: 'State Bank', symbol: 'SBIN', cells: { Name: 'State Bank', 'NSE Code': 'SBIN', ISIN: 'INESBIN', CMP: '800', ROCE: '1,234.5', 'Credit rating': 'AA+', 'Piotroski score': '7' } },
      { line: 3, company: 'TCS', symbol: 'TCS', cells: { Name: 'TCS', 'NSE Code': 'TCS', ISIN: 'INETCS', CMP: '-', ROCE: '', 'Credit rating': '', 'Piotroski score': '8' } },
    ]);
    expect(await db.fundamentalValue.findMany({ select: { symbol: true, field: true, number: true, text: true }, orderBy: { field: 'asc' } })).toEqual([{ symbol: 'SBIN', field: 'Credit rating', number: null, text: 'AA+' }, { symbol: 'SBIN', field: 'ROCE', number: 1234.5, text: null }]);
  });

  it('is added beside the earlier ones, and the newest date counts, whenever it was imported', async () => {
    const db = await market();
    const line = (roce: number) => `Name,NSE Code,ROCE\nState Bank,SBIN,${roce}`;
    const second = await importText(db, line(2), { asOf: '2026-12-20' });
    const first = await importText(db, line(1), { asOf: '2026-11-20' });
    expect((await newestImport(db))!.id).toBe(second);
    const third = await importText(db, line(3), { asOf: '2026-12-20' }); // Another file of the same day.
    expect((await newestImport(db))!.id).toBe(third);
    expect(await db.fundamentalValue.findMany({ orderBy: { snapshotId: 'asc' }, select: { snapshotId: true, number: true } })).toEqual([{ snapshotId: second, number: 2 }, { snapshotId: first, number: 1 }, { snapshotId: third, number: 3 }]);
    expect(await removeImport(db, third)).toBe(true);
    expect((await newestImport(db))!.id).toBe(second);
    expect(await removeImport(db, third)).toBe(false);
  });

  it('of the same file for the same day takes the place of the first, for example with a longer symbol map', async () => {
    const db = await market();
    const text = 'Company,ROCE\nCoal India,5\nSt Bk of India,6';
    await importText(db, text);
    expect(await stored(db)).toEqual({ COALINDIA: 5 });
    await importText(db, text, { map: new SymbolMap([['St Bk of India', 'SBIN']]) });
    expect(await stored(db)).toEqual({ COALINDIA: 5, SBIN: 6 });
    expect([await db.fundamentalSnapshot.count(), await db.fundamentalRow.count()]).toEqual([1, 2]);
  });

  it('stores nothing if no company was recognised, or none of them has a figure', async () => {
    const db = await market();
    await expect(importText(db, 'Company,ROCE\nTaparia Tools,5')).rejects.toThrow('No line could be matched to a stock, so nothing was stored');
    await expect(importText(db, 'Company,ROCE\nTaparia Tools,5\nCoal India,')).rejects.toThrow('The lines that were matched to a stock have no figures, so nothing was stored');
    expect(await db.fundamentalSnapshot.count()).toBe(0);
  });

  it('cannot be changed afterwards', async () => {
    const db = await market();
    const id = await importText(db, FILE);
    await expect(db.fundamentalValue.updateMany({ data: { number: 5 } })).rejects.toThrow('cannot be changed');
    await expect(db.fundamentalRow.updateMany({ data: { company: 'x' } })).rejects.toThrow('cannot be changed');
    await expect(db.fundamentalSnapshot.update({ where: { id }, data: { synthetic: true } })).rejects.toThrow('cannot be changed');
    expect(await stored(db)).toEqual({ SBIN: 1234.5 });
  });

  it('needs the index lists first', async () => {
    await expect(planOf(await testDatabase(), FILE)).rejects.toThrow('Load the index lists first: npm run constituents -- import');
    await expect(planOf(await market(), FILE, { scope: 'Nifty 200' })).rejects.toThrow('The member list of Nifty 200 is not loaded');
  });
});

describe('figures that look wrong', () => {
  /** The remarks on the only company of a file. */
  const flags = async (company: Record<string, string | number>) => (await planOf(await market(), exportOf([{ 'NSE Code': 'SBIN', ...company }]))).flags.map(({ field, detail }) => [field, detail]);

  it('are flagged for Taparia Tools, although no stock could be found for it', async () => {
    const db = await market();
    const provider = new ScreenerCsv(inProject('data', 'fundamentals', 'fixtures', 'screener_sample_10.csv'));
    const plan = await planImport(db, provider.name, await provider.read(), { asOf: TODAY, scope: 'Nifty 500', map: new SymbolMap() });
    const taparia = plan.lines.find(({ company }) => company === 'Taparia Tools')!;
    expect(taparia).toMatchObject({ status: 'unmatched', symbol: null });
    expect(plan.flags.filter(({ line }) => line === taparia.line)).toEqual([
      { line: taparia.line, symbol: null, field: 'Price to Earning', detail: 'Price to Earning is 0.1, and below 1 is hardly possible' },
      { line: taparia.line, symbol: null, field: 'Dividend yield', detail: 'Dividend yield is 415.9, and above 20 is hardly possible' },
    ]);
    expect(plan.lines.filter(({ status }) => status === 'matched').map(({ company, symbol }) => [company, symbol])).toEqual([['Coal India', 'COALINDIA'], ['Chambal Fert.', 'CHAMBLFERT'], ['Sun TV Network', 'SUNTV']]);
  });

  it('are flagged at limits that a sound figure does not cross, and used all the same', async () => {
    expect(await flags({ 'P/E': 1, 'Div Yld': 20, 'Promoter holding': 60, 'FII holding': 40, 'Mar Cap': 1, Debt: 0 })).toEqual([]);
    expect(await flags({ 'P/E': -4, 'Mar Cap': 0, Debt: -1 })).toEqual([['Market Capitalization', expect.any(String)], ['Price to Earning', 'Price to Earning is -4, and below 1 is hardly possible'], ['Debt', expect.any(String)]]);
    expect(await flags({ 'Promoter holding': 100.1 })).toEqual([['Promoter holding', 'Promoter holding is 100.1, and above 100 is hardly possible']]);
    expect(await flags({ 'FII holding': -1 })).toEqual([['FII holding', 'FII holding is -1, and below 0 is hardly possible']]);
    expect(await flags({ 'Promoter holding': 77.7, 'FII holding': 33.3 })).toEqual([['Promoter holding + FII holding', 'Promoter holding and FII holding add up to 111%']]);
    const db = await market();
    await importText(db, 'Name,NSE Code,Div Yld\nState Bank,SBIN,415.90');
    expect(await stored(db, 'Dividend yield')).toEqual({ SBIN: 415.9 });
    expect(await db.fundamentalFlag.count({ where: { symbol: 'SBIN' } })).toBe(1);
  });

  it('are flagged if a cell is no number. It counts as blank then', async () => {
    const db = await market();
    await importText(db, 'Name,NSE Code,ROCE\nState Bank,SBIN,n.m.\nTCS,TCS,"1,23,456.70%"');
    expect(await stored(db)).toEqual({ TCS: 123456.7 });
    expect(await db.fundamentalFlag.findMany({ select: { symbol: true, field: true, detail: true } })).toEqual([{ symbol: 'SBIN', field: 'ROCE', detail: 'ROCE says "n.m.", which is no number and counts as blank' }]);
    expect(['', ' ', '-', '—', 'NA', 'n/a', 'NaN'].map(readNumber)).toEqual(Array(7).fill(null));
    expect(['5', '-5.5', '−5', '.5', '1e3', '₹ 5', 'x', '5 cr', '1.2.3'].map(readNumber)).toEqual([5, -5.5, -5, 0.5, 1000, 5, undefined, undefined, undefined]);
  });

  it('are flagged if they are far from those of all other companies, where nobody knows a limit', async () => {
    const db = await market();
    const file = (field: string, last: number, others = 24) => exportOf([...Array.from({ length: others }, (_, i) => ({ 'NSE Code': `X${i}`, [field]: 2 + (i % 5) / 2 })), { 'NSE Code': 'SBIN', [field]: last }]);
    for (const field of ['Altman Z Score', 'Current ratio', 'Leverage', 'Financial leverage']) {
      expect((await planOf(db, file(field, 999))).flags, field).toEqual([{ line: 26, symbol: 'SBIN', field, detail: `${field} is 999, far from the usual 3` }]);
      expect((await planOf(db, file(field, -99))).flags, field).toHaveLength(1);
      expect((await planOf(db, file(field, 9))).flags, field).toEqual([]);
      expect((await planOf(db, file(field, 999, 5))).flags, field).toEqual([]); // Too few to say what is usual.
    }
  });

  it('are flagged if the ISIN belongs to another company', async () => {
    expect(await flags({ ISIN: 'INETCS', ROCE: 5 })).toEqual([[null, 'The export gives the ISIN INETCS, but SBIN has INESBIN']]);
  });

  it('are the shares that do not fit the price. They are stored in crores, however the file counts them', async () => {
    const db = await market();
    const file = (shares: (cap: number, price: number) => number) => exportOf([['SBIN', 800, 720_000], ['TCS', 3_000, 1_100_000], ['TECHM', 1_500, 150_000]].map(([code, price, cap]) => ({ 'NSE Code': code!, CMP: price!, 'Mar Cap': cap!, 'Number of equity shares': code === 'TECHM' ? 1 : shares(cap as number, price as number) })));
    for (const [scale, remark] of [[1, 'in crores'], [1e7, 'counted one by one in the file, stored in crores']] as const) {
      const plan = await planOf(db, file((cap, price) => (cap / price) * scale));
      expect(plan.remarks).toEqual([`Number of equity shares: ${remark}, as shares times price shows`]);
      expect(plan.flags).toMatchObject([{ symbol: 'TECHM', field: 'Number of equity shares' }]);
      await saveImport(db, plan, NOW);
      expect(await stored(db, 'Number of equity shares')).toMatchObject({ SBIN: 900, TCS: expect.closeTo(366.67, 2) });
      await removeImport(db, (await newestImport(db))!.id);
    }
  });

  it('have the limits that docs/FUNDAMENTALS.md tells', () => {
    const doc = readFileSync(inProject('docs', 'FUNDAMENTALS.md'), 'utf8');
    const show = (limit: number) => (Number.isFinite(limit) ? limit.toLocaleString('en-IN') : '');
    for (const [field, { from, to }] of Object.entries(LIMITS)) expect(doc).toContain(`| ${field} | ${show(from)} | ${show(to)} |`);
  });
});

describe('the files for a person', () => {
  it('unmatched.csv lists what is open, and a finished line works in symbol_map.csv as it is', async () => {
    const db = await market();
    const dir = temporaryDirectory();
    const [open, map] = [join(dir, 'unmatched.csv'), join(dir, 'symbol_map.csv')];
    const text = 'Company,ROCE\nSt Bk of India,5\nTaparia Tools,6\n"Tools, and more",7\nCoal India,8';
    expect(writeUnmatched((await planOf(db, text)).lines, open)).toBe(3);
    const lines = readFileSync(open, 'utf8').trim().split('\n');
    expect(lines).toEqual([
      'In the export,NSE symbol,Status,Line,Could be,Why', '"St Bk of India",,review,2,"SBIN (State Bank of India, 0.83)",the name is not close enough to be sure'.replace('"St Bk of India"', 'St Bk of India'),
      "Taparia Tools,,unmatched,3,,no company of NSE's index lists has a name like this", '"Tools, and more",,unmatched,4,,no company of NSE\'s index lists has a name like this',
    ]);
    writeFileSync(map, `# mine\nIn the export,NSE symbol\n${lines[1]!.replace(',,', ',SBIN,')}\n${lines[3]!.replace(',,', ',-,')}\n`);
    expect((await planOf(db, text, { map: readSymbolMap(map) })).lines.map(({ status, symbol }) => [status, symbol])).toEqual([['matched', 'SBIN'], ['unmatched', null], ['outside', null], ['matched', 'COALINDIA']]);
  });

  it('symbol_map.csv may be missing, but must not be ambiguous', () => {
    const dir = temporaryDirectory();
    const file = join(dir, 'symbol_map.csv');
    expect(readSymbolMap(file).size).toBe(0);
    for (const [text, message] of [['In the export,NSE symbol\nSBI,', 'line 2: expected a company and its NSE symbol, or - to leave it out, but it says "SBI" and ""'], ['SBI,SBIN\n sbi ,TCS', 'line 2: "sbi" stands in line 1 already'], ['SBI,State Bank', 'line 1: expected']] as const) {
      writeFileSync(file, text);
      expect(() => readSymbolMap(file)).toThrow(message);
    }
    expect(readSymbolMap().size).toBeGreaterThanOrEqual(0); // The one of this project can be read.
  });
});

describe('the coverage', () => {
  it('is counted for each field within the index, and for each universe with the stocks that lack figures', async () => {
    const db = await market();
    await importText(db, 'Name,NSE Code,ROCE,Debt\nState Bank,SBIN,5,\nTCS,TCS,6,7\nMishra,MIDHANI,8,9\nCoal India,COALINDIA,,');
    const imported = (await newestImport(db))!;
    expect(imported).toMatchObject({ stocks: 2, counts: new Map([['ROCE', 2], ['Debt', 1]]) });
    expect(await fieldCoverage(db, imported, 'Nifty 500')).toEqual({ stocks: 7, fields: [{ field: 'Debt', known: 1, percent: 100 / 7 }, { field: 'ROCE', known: 2, percent: 200 / 7 }] });
    const universes = await universeCoverage(db, imported);
    expect(universes.find(({ id }) => id === 'nifty50')).toEqual({ id: 'nifty50', name: 'Nifty 50', stocks: 3, covered: 2, without: ['COALINDIA'] });
    expect(universes.find(({ id }) => id === 'sector:Defence')).toMatchObject({ stocks: 1, covered: 0, without: ['MIDHANI'] });
    expect(universes.find(({ id }) => id === 'all')).toMatchObject({ stocks: 9, covered: 2 });
    expect(universes.map(({ id }) => id)).not.toContain('nifty100'); // Its list is not loaded.
  });
});
