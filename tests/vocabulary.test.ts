import { describe, expect, it } from 'vitest';
import { parseQuery } from '../src/query/parser.ts';
import { loadVocabulary } from '../src/screen/vocabulary.ts';
import { importLists } from '../src/universe/constituents.ts';
import { testDatabase } from './test-database.ts';

const names = (entries: readonly { name: string }[]) => entries.map(({ name }) => name);

describe('the names that a query can use', () => {
  it('come from the database: its stocks, their companies and industries', async () => {
    const db = await testDatabase();
    const member = (symbol: string, name: string, industry: string) => ({ symbol, name, industry, isin: `INE${symbol}` });
    await importLists(db, [{ index: 'Nifty 500', asOf: '2026-12-24', members: [member('M&M', 'Mahindra & Mahindra Ltd.', 'Automobile and Auto Components'), member('NTPC', 'NTPC Ltd.', 'Power')] }]);
    const vocabulary = await loadVocabulary(db);
    expect(names(vocabulary.values.Symbol!.entries)).toEqual(['M&M', 'NTPC']);
    expect(vocabulary.values.Industry!.get('power')?.name).toBe('Power');

    const canonical = (text: string) => {
      const result = parseQuery(text, vocabulary);
      return result.ok ? result.query.canonical : result.errors[0]!.message;
    };
    expect(canonical('name = mahindra and mahindra')).toBe('Company Name = "Mahindra & Mahindra Ltd."');
    expect(canonical('sector = auto')).toBe('Sector = Automobiles');
    expect(canonical('sector = automobile and auto components')).toBe('Sector = Automobiles');
    expect(canonical('sector = power')).toBe('Sector = Power');
    expect(canonical('sector = textiles')).toBe('Unknown Sector "textiles".');
  });

  it('include every leader sector and index list before any stock is loaded', async () => {
    const { values } = await loadVocabulary(await testDatabase());
    expect(names(values.Sector!.entries)).toEqual([
      'Automobiles', 'Bank', 'Cement', 'Chemicals', 'Consumer Durables', 'Defence', 'FMCG', 'Financials', 'Healthcare', 'Information Technology', 'Media', 'Metals', 'Oil & Gas', 'PSU Bank', 'Pharma', 'Private Bank', 'Realty',
    ]);
    expect(values.Sector!.get('financial services')?.name).toBe('Financials');
    expect(values.Index!.get('NIFTY500')?.name).toBe('Nifty 500');
    expect(values.Index!.entries).toHaveLength(30);
  });
});
