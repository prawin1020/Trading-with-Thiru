import { describe, expect, it } from 'vitest';
import { findSector, LEADER_SECTORS, RESEARCH_SECTORS } from '../src/market/sectors.ts';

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
    expect(matching(/bank|financ/i)).toEqual([{ sector: 'Financials', index: 'Nifty Financial Services', subSectors: ['Nifty Bank', 'Nifty Private Bank', 'Nifty PSU Bank'] }]);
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
