/**
 * The 23 sector indices, by end-of-day name: the 21 NSE groups as "sectoral" in
 * its live feed, plus Nifty Bank and Nifty Financial Services, which it files
 * under "derivatives". They overlap: seven cover finance and four healthcare.
 */
export const SECTORS = [
  'Nifty Auto',
  'Nifty Bank',
  'Nifty Cement',
  'Nifty Chemicals',
  'Nifty Consumer Durables',
  'Nifty Financial Services',
  'Nifty Financial Services 25/50',
  'Nifty Financial Services Ex-Bank',
  'Nifty FMCG',
  'Nifty Healthcare Index',
  'Nifty IT',
  'Nifty Media',
  'Nifty Metal',
  'Nifty MidSmall Financial Services',
  'Nifty MidSmall Healthcare',
  'Nifty MidSmall IT & Telecom',
  'Nifty Oil & Gas',
  'Nifty Pharma',
  'Nifty Private Bank',
  'Nifty PSU Bank',
  'Nifty Realty',
  'Nifty REITs & Realty',
  'Nifty500 Healthcare',
] as const;

export type Sector = (typeof SECTORS)[number];

/** Accepts "bank", "nifty bank" or "Nifty Bank". */
export function findSector(query: string): Sector | undefined {
  const normalise = (name: string) => name.toLowerCase().replace(/^nifty\s*/, '').replace(/\s+index$/, '').trim();
  return SECTORS.find((sector) => normalise(sector) === normalise(query));
}
