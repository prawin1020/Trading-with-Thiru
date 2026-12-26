import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkOverlaps, currentMembers, importLists, membersOn, parseList, type MemberList } from '../src/universe/constituents.ts';
import { Manifest } from '../src/universe/manifest.ts';
import { setMembers, testDatabase } from './test-database.ts';

const HEADER = 'Company Name,Industry,Symbol,Series,ISIN Code';
const row = (symbol: string, industry = 'Banks') => `${symbol} Ltd.,${industry},${symbol},EQ,INE${symbol}`;
const csv = (...rows: string[]) => `${[HEADER, ...rows].join('\r\n')}\r\n`;

describe('parseList', () => {
  it('reads NSE symbols, names with commas and a byte-order mark', () => {
    expect(parseList('Nifty Auto', `\uFEFF${csv('"Mahindra, Mahindra Ltd.",Automobile,M&M,EQ,INE101A01026', row('BAJAJ-AUTO'))}`)).toEqual([
      { symbol: 'M&M', name: 'Mahindra, Mahindra Ltd.', industry: 'Automobile', isin: 'INE101A01026' },
      { symbol: 'BAJAJ-AUTO', name: 'BAJAJ-AUTO Ltd.', industry: 'Banks', isin: 'INEBAJAJ-AUTO' },
    ]);
  });

  it.each([
    ['an error page saved as .csv', '<!DOCTYPE html><html>', 'web page'],
    ['a file without symbols', 'Company Name,Industry,Series,ISIN Code\nTCS,IT,EQ,X', 'Symbol column is missing'],
    ['a duplicate', csv(row('TCS'), row('TCS')), 'TCS is listed twice'],
    ['a total line', csv(row('TCS'), 'Total,,2 stocks,,'), '"2 stocks" is not an NSE symbol'],
    ['an empty list', csv(), 'it has 0 stocks'],
  ])('rejects %s', (_case, text, reason) => {
    expect(() => parseList('Nifty Auto', text)).toThrow(reason);
  });

  it('checks the number of stocks against the name of the index', () => {
    const stocks = (n: number) => csv(...Array.from({ length: n }, (_, i) => row(`S${i}`)));
    expect(parseList('Nifty 50', stocks(51))).toHaveLength(51);
    expect(() => parseList('Nifty 50', stocks(100))).toThrow('it has 100 stocks, which cannot be Nifty 50');
  });
});

const list = (index: string, asOf: string, symbols: string[], industry = 'From ' + index): MemberList => ({
  index, asOf, members: symbols.map((symbol) => ({ symbol, name: `${symbol} Ltd.`, industry, isin: `INE${symbol}` })),
});

describe('importLists', () => {
  it('takes names and industries from Nifty 500, and marks stocks that only a sector list has', async () => {
    const db = await testDatabase();
    await importLists(db, [list('Nifty India Defence', '2026-12-27', ['HAL', 'SMALLCO']), list('Nifty 500', '2026-12-27', ['HAL', 'TCS'])]);
    const stocks = await db.stock.findMany({ orderBy: { symbol: 'asc' }, select: { symbol: true, industry: true, industrySource: true } });
    expect(stocks).toEqual([
      { symbol: 'HAL', industry: 'From Nifty 500', industrySource: 'Nifty 500' },
      { symbol: 'SMALLCO', industry: 'From Nifty India Defence', industrySource: 'Nifty India Defence' },
      { symbol: 'TCS', industry: 'From Nifty 500', industrySource: 'Nifty 500' },
    ]);
    // Later a sector list alone, and then SMALLCO is promoted.
    await importLists(db, [list('Nifty India Defence', '2027-01-05', ['HAL', 'SMALLCO'], 'Renamed')]);
    expect((await db.stock.findUniqueOrThrow({ where: { symbol: 'HAL' } })).industry).toBe('From Nifty 500');
    await importLists(db, [list('Nifty 500', '2027-04-01', ['HAL', 'SMALLCO'])]);
    expect((await db.stock.findUniqueOrThrow({ where: { symbol: 'SMALLCO' } })).industrySource).toBe('Nifty 500');
  });

  it('changes nothing when the same list is imported again', async () => {
    const db = await testDatabase();
    const lists = [list('Nifty Bank', '2026-12-27', ['HDFCBANK', 'SBIN'])];
    expect(await importLists(db, lists)).toMatchObject([{ members: 2, joined: ['HDFCBANK', 'SBIN'], left: [] }]);
    const before = await db.constituentMembership.findMany();
    expect(await importLists(db, lists)).toMatchObject([{ members: 2, joined: [], left: [] }]);
    expect(await importLists(db, [{ ...lists[0]!, asOf: '2027-01-15' }])).toMatchObject([{ joined: [], left: [] }]);
    expect(await db.constituentMembership.findMany()).toEqual(before);
  });

  it('keeps every past membership through rebalances', async () => {
    const db = await testDatabase();
    await importLists(db, [list('Nifty Bank', '2026-12-27', ['HDFCBANK', 'YESBANK'])]);
    expect(await importLists(db, [list('Nifty Bank', '2027-03-31', ['HDFCBANK', 'AUBANK'])])).toMatchObject([{ joined: ['AUBANK'], left: ['YESBANK'] }]);
    await importLists(db, [list('Nifty Bank', '2027-09-30', ['HDFCBANK', 'YESBANK'])]);

    expect(await currentMembers(db, 'Nifty Bank')).toEqual(['HDFCBANK', 'YESBANK']);
    // A backtest gets the members of the day, losers included.
    expect(await membersOn(db, 'Nifty Bank', '2026-12-27')).toEqual(['HDFCBANK', 'YESBANK']);
    expect(await membersOn(db, 'Nifty Bank', '2027-03-30')).toEqual(['HDFCBANK', 'YESBANK']);
    expect(await membersOn(db, 'Nifty Bank', '2027-03-31')).toEqual(['AUBANK', 'HDFCBANK']);
    expect(await membersOn(db, 'Nifty Bank', '2027-12-01')).toEqual(['HDFCBANK', 'YESBANK']);
    const rows = await db.constituentMembership.findMany({ where: { symbol: 'YESBANK' }, orderBy: { validFrom: 'asc' }, select: { validFrom: true, validTo: true } });
    expect(rows).toEqual([{ validFrom: '2026-12-27', validTo: '2027-03-31' }, { validFrom: '2027-09-30', validTo: null }]);
  });

  it('does not pretend to know who was in an index before the first list', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['TCS'] }, '2026-12-27');
    await expect(membersOn(db, 'Nifty 50', '2026-01-02')).rejects.toThrow('not known: the first list is from 2026-12-27');
    await expect(membersOn(db, 'Nifty 100', '2026-12-28')).rejects.toThrow('not known');
  });

  it('refuses a list older than the newest one', async () => {
    const db = await testDatabase();
    await setMembers(db, { 'Nifty 50': ['TCS'] }, '2026-12-27');
    await expect(importLists(db, [list('Nifty 50', '2026-12-01', ['INFY'])])).rejects.toThrow('would rewrite history');
    expect(await currentMembers(db, 'Nifty 50')).toEqual(['TCS']);
  });

  it('lets a corrected list of the same day replace a wrong one', async () => {
    const db = await testDatabase();
    for (const symbols of [['TCS', 'INFY'], ['TCS'], ['TCS', 'INFY']]) await setMembers(db, { 'Nifty 50': symbols }, '2026-12-27');
    expect(await currentMembers(db, 'Nifty 50')).toEqual(['INFY', 'TCS']);
    expect(await db.constituentMembership.count()).toBe(2);
    // At a later rebalance too. The stock was a member all along.
    for (const symbols of [['TCS'], ['TCS', 'INFY'], ['TCS'], ['TCS', 'INFY']]) await setMembers(db, { 'Nifty 50': symbols }, '2027-03-31');
    for (const day of ['2026-12-27', '2027-03-30', '2027-03-31', '2027-04-01']) expect(await membersOn(db, 'Nifty 50', day)).toEqual(['INFY', 'TCS']);
  });
});

describe('checkOverlaps', () => {
  const real = {
    'Nifty 50': ['A'], 'Nifty 100': ['A', 'B'], 'Nifty 200': ['A', 'B', 'M'], 'Nifty 500': ['A', 'B', 'M', 'S'], 'Nifty Midcap 150': ['M'], 'Nifty Smallcap 250': ['S'],
  };

  it('confirms the relations between the broad indices', async () => {
    const db = await testDatabase();
    await setMembers(db, real);
    expect((await checkOverlaps(db)).map((check) => check.holds)).toEqual([true, true, true, true, true, true]);
  });

  it('names what does not fit, and does not judge a list that is missing', async () => {
    const db = await testDatabase();
    const { 'Nifty 200': _, ...rest } = real;
    await setMembers(db, { ...rest, 'Nifty 50': ['A', 'X'], 'Nifty Smallcap 250': ['S', 'M'] });
    const checks = await checkOverlaps(db);
    expect(checks[0]).toMatchObject({ holds: false, exceptions: ['X'] });
    expect(checks[1]).toMatchObject({ holds: undefined, exceptions: [] });
    expect(checks[5]).toMatchObject({ holds: false, exceptions: ['M'] });
  });
});

describe('Manifest', () => {
  const url = 'https://nsearchives.nseindia.com/content/indices/ind_niftybanklist.csv';
  function folder() {
    const dir = mkdtempSync(join(tmpdir(), 'constituents-'));
    mkdirSync(join(dir, 'raw'));
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify([{ index: 'Nifty Bank', source_url: url, downloaded_on: null, row_count: null, sha256: null }]));
    return { dir, file: join(dir, 'raw', 'ind_niftybanklist.csv'), saved: () => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) };
  }

  it('records what a download contained', () => {
    const { dir, file, saved } = folder();
    new Manifest(dir).store({ index: 'Nifty Bank', source_url: url }, csv(row('SBIN')), '2026-12-27');
    expect(readFileSync(file, 'utf8')).toContain('SBIN');
    expect(saved()).toEqual([{ index: 'Nifty Bank', source_url: url, downloaded_on: '2026-12-27', row_count: 1, sha256: createHash('sha256').update(readFileSync(file)).digest('hex') }]);
  });

  it('keeps the good list when a download turns out to be something else', () => {
    const { dir, file } = folder();
    const manifest = new Manifest(dir);
    manifest.store({ index: 'Nifty Bank', source_url: url }, csv(row('SBIN')), '2026-12-27');
    expect(() => manifest.store({ index: 'Nifty Bank', source_url: url }, '<html>Access denied</html>', '2026-12-28')).toThrow('web page');
    expect(readFileSync(file, 'utf8')).toContain('SBIN');
  });

  it('dates a file saved by hand by the day it was saved', () => {
    const { dir, file, saved } = folder();
    writeFileSync(file, csv(row('SBIN'), row('AXISBANK')));
    utimesSync(file, new Date('2026-12-20T20:00:00Z'), new Date('2026-12-20T20:00:00Z')); // Already the 21st in India.
    expect(new Manifest(dir).readLists()).toMatchObject({ lists: [{ index: 'Nifty Bank', asOf: '2026-12-21', members: [{ symbol: 'SBIN' }, { symbol: 'AXISBANK' }] }], missing: [] });
    expect(saved()[0]).toMatchObject({ downloaded_on: '2026-12-21', row_count: 2 });

    // Touching it later changes nothing, because the content is the one on record.
    utimesSync(file, new Date(), new Date());
    expect(new Manifest(dir).readLists().lists[0]!.asOf).toBe('2026-12-21');
    writeFileSync(file, csv(row('SBIN')));
    expect(new Manifest(dir).readLists('2027-01-10').lists[0]!.asOf).toBe('2027-01-10');
  });

  it('reports lists that are missing, and names a file that is broken', () => {
    const { dir, file } = folder();
    expect(new Manifest(dir).readLists()).toMatchObject({ lists: [], missing: [{ index: 'Nifty Bank' }] });
    writeFileSync(file, 'nonsense');
    expect(() => new Manifest(dir).readLists()).toThrow(/ind_niftybanklist\.csv cannot be used/);
  });

  it('has a valid list of sources in the repository, all of them from NSE', () => {
    const { entries } = new Manifest();
    expect(entries.length).toBeGreaterThanOrEqual(15);
    for (const { source_url } of entries) expect(new URL(source_url).hostname).toBe('nsearchives.nseindia.com');
  });
});
