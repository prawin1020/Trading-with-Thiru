import { expect, it } from 'vitest';
import { companiesLike, companyNamed, SURE_FROM } from '../src/fundamentals/company-names.ts';

const COMPANIES = Object.entries({
  RELIANCE: 'Reliance Industries Ltd.', TCS: 'Tata Consultancy Services Ltd.', SBIN: 'State Bank of India', KOTAKBANK: 'Kotak Mahindra Bank Ltd.', ONGC: 'Oil & Natural Gas Corporation Ltd.', 'M&M': 'Mahindra & Mahindra Ltd.', 'M&MFIN': 'Mahindra & Mahindra Financial Services Ltd.',
  LT: 'Larsen & Toubro Ltd.', LTF: 'L&T Finance Ltd.', LTTS: 'L&T Technology Services Ltd.', ITC: 'ITC Ltd.', ITCHOTELS: 'ITC Hotels Ltd.', DRREDDY: "Dr. Reddy's Laboratories Ltd.", DIVISLAB: "Divi's Laboratories Ltd.", CHOLAFIN: 'Cholamandalam Investment and Finance Company Ltd.',
  HINDPETRO: 'Hindustan Petroleum Corporation Ltd.', HINDUNILVR: 'Hindustan Unilever Ltd.', HINDZINC: 'Hindustan Zinc Ltd.', CHAMBLFERT: 'Chambal Fertilizers & Chemicals Ltd.', COALINDIA: 'Coal India Ltd.', SUNTV: 'Sun TV Network Ltd.', SUNPHARMA: 'Sun Pharmaceutical Industries Ltd.',
  ADANIPORTS: 'Adani Ports and Special Economic Zone Ltd.', INDIANB: 'Indian Bank', IOB: 'Indian Overseas Bank', PNB: 'Punjab National Bank', PSB: 'Punjab & Sind Bank', UNIONBANK: 'Union Bank of India', BANKINDIA: 'Bank of India', TMCV: 'Tata Motors Ltd.', TMPV: 'Tata Motors Passenger Vehicles Ltd.',
  PIIND: 'PI Industries Ltd.', RAILTEL: 'Railtel Corporation Of India Ltd.', KIRLFER: 'Kirloskar Ferrous Industries Ltd.', TATAINVEST: 'Tata Investment Corporation Ltd.', ABCAPITAL: 'Aditya Birla Capital Ltd.',
}).map(([symbol, name]) => ({ symbol, name }));
const named = (name: string) => companyNamed(companiesLike(name, COMPANIES))?.symbol;

it.each([
  ['Coal India', 'COALINDIA'], ['Chambal Fert.', 'CHAMBLFERT'], ['Sun TV Network', 'SUNTV'], // From the ten real rows.
  ['Reliance Industr', 'RELIANCE'], ['TCS', 'TCS'], ['Kotak Mah. Bank', 'KOTAKBANK'], ['O N G C', 'ONGC'], ['M & M', 'M&M'], ['M & M Fin. Serv.', 'M&MFIN'], ['Larsen & Toubro', 'LT'], ['L&T Finance Ltd', 'LTF'], ['L&T Technology', 'LTTS'],
  ['ITC', 'ITC'], ['ITC Hotels', 'ITCHOTELS'], ["Dr Reddy's Labs", 'DRREDDY'], ["Divi's Lab.", 'DIVISLAB'], ['Cholaman.Inv.&Fn', 'CHOLAFIN'], ['Hind. Unilever', 'HINDUNILVR'], ['Hindustan Zinc', 'HINDZINC'], ['Sun Pharma.Inds.', 'SUNPHARMA'],
  ['Adani Ports', 'ADANIPORTS'], ['Indian Bank', 'INDIANB'], ['Indian Overseas', 'IOB'], ['Punjab Natl.Bank', 'PNB'], ['Punjab & Sind Bank', 'PSB'], ['Union Bank (I)', 'UNIONBANK'], ['Bank of India', 'BANKINDIA'], ['Tata Motors', 'TMCV'], ['P I Industries', 'PIIND'],
  ['Chambal Fertilisers', 'CHAMBLFERT'], ['Tata Inv.Corpn.', 'TATAINVEST'], ['A B Capital', 'ABCAPITAL'], ['Railtel Corpn. O', 'RAILTEL'], ['HINDUSTAN ZINC LIMITED', 'HINDZINC'],
])('%s is %s', (name, symbol) => {
  expect(named(name)).toBe(symbol);
});

/** Taking a stranger for another company would put its figures under a real symbol. */
it.each([
  'Route Mobile', 'KSE', 'Manali Petrochem', 'TCI Express', 'Taparia Tools', 'VST Industries', 'Accelya Solution', // The others of the ten.
  'Reliance Infra.', 'Reliance Power', 'Kirloskar Indus.', 'Sun Pharma Adv.', 'Tata Steel', 'Hindustan Motors', 'Hind.Oil Explor.', 'Bank of Baroda', 'Adani Power', 'Punjab Chemicals', 'India Cements', 'ITD Cementation', 'Industries', 'Ltd.', '&', '',
])('%s is nobody here', (name) => {
  expect(named(name)).toBeUndefined();
});

it.each([
  ['St Bk of India', 'SBIN'], ['H P C L', 'HINDPETRO'], ['Kirloskar Indus.', 'KIRLFER'], ['Tata Motors PVeh', 'TMCV'],
])('%s is not certain, but %s is worth a look', (name, symbol) => {
  expect(named(name)).toBeUndefined();
  const [best] = companiesLike(name, COMPANIES);
  expect(best!.symbol).toBe(symbol);
  expect(best!.likeness).toBeLessThan(SURE_FROM);
});

it('does not choose between two that fit as well', () => {
  const twins = [{ symbol: 'A', name: 'Star Cement Ltd.' }, { symbol: 'B', name: 'Star Cement Works Ltd.' }];
  expect(companyNamed(companiesLike('Star Cem.', twins))).toBeUndefined();
  expect(companyNamed(companiesLike('Star Cement', twins))?.symbol).toBe('A'); // Word for word the same.
});
