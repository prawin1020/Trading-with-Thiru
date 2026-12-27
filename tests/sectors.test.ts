import { describe, expect, it } from 'vitest';
import { findSector, industryOf, LEADER_SECTORS, NARROWER_SECTORS, RESEARCH_SECTORS, sectorOf } from '../src/market/sectors.ts';

describe('the sector lists', () => {
  it('hold the 21 indices of Phase 1, and 11 sectors without overlap', () => {
    expect(new Set(RESEARCH_SECTORS).size).toBe(21);
    const used = LEADER_SECTORS.flatMap(({ index, subSectors }) => [index, ...subSectors]);
    expect(new Set(used).size).toBe(used.length);
    expect(LEADER_SECTORS).toHaveLength(11);
  });

  it('have one index for healthcare and one for finance, with the banks beneath it', () => {
    const matching = (pattern: RegExp) => LEADER_SECTORS.filter(({ index }) => pattern.test(index));
    expect(matching(/health|pharma/i).map(({ index }) => index)).toEqual(['Nifty Healthcare Index']);
    expect(matching(/bank|financ/i)).toMatchObject([{ sector: 'Financials', index: 'Nifty Financial Services', subSectors: ['Nifty Bank', 'Nifty Private Bank', 'Nifty PSU Bank'] }]);
  });
});

describe('sectors and industries', () => {
  it('belong together one to one, under NSE\'s name where the app has none of its own', () => {
    expect(['Financial Services', 'Metals & Mining', 'Healthcare', 'Power'].map(sectorOf)).toEqual(['Financials', 'Metals', 'Healthcare', 'Power']);
    expect(['Financials', 'Metals', 'Healthcare', 'Power'].map(industryOf)).toEqual(['Financial Services', 'Metals & Mining', 'Healthcare', 'Power']);
    expect(new Set(LEADER_SECTORS.map(({ industry }) => industry)).size).toBe(LEADER_SECTORS.length);
  });

  it('do not share a name with a narrower sector, which is made up of the members of an index', () => {
    const names = [...LEADER_SECTORS, ...NARROWER_SECTORS].map(({ sector }) => sector);
    expect(new Set(names).size).toBe(names.length);
    expect(NARROWER_SECTORS.find(({ sector }) => sector === 'Pharma')).toEqual({ sector: 'Pharma', index: 'Nifty Pharma' });
  });
});

describe('findSector', () => {
  it.each([
    ['healthcare', 'Nifty Healthcare Index'],
    ['Financials', 'Nifty Financial Services'],
    ['metals', 'Nifty Metal'],
    ['nifty pharma', 'Nifty Pharma'],
    ['bank', 'Nifty Bank'],
    ['NIFTY IT', 'Nifty IT'],
    ['oil & gas', 'Nifty Oil & Gas'],
  ])('%s -> %s', (query, index) => expect(findSector(query)).toBe(index));

  it('does not guess', () => expect(findSector('defence')).toBeUndefined());
});
