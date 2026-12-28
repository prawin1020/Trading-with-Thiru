import { FIELDS, FURTHER_HEADINGS } from '../query/fields.ts';
import { Names } from '../query/names.ts';

/** Columns that name the company or serve to check it. None of them is a field, and `price` is never taken for the close. */
const ABOUT_THE_COMPANY = {
  company: ['Company', 'Company Name', 'Name'],
  nse: ['NSE Code', 'NSE', 'Symbol', 'NSE Symbol'],
  isin: ['ISIN Code', 'ISIN'],
  bse: ['BSE Code', 'BSE'],
  price: ['CMP', 'Current Price'],
} as const;
export type Role = keyof typeof ABOUT_THE_COMPANY;

/** Columns that are left out on purpose. NSE's own classification is used for the industry, and SYNTHETIC only marks a test file. */
const NOT_NEEDED = ['SYNTHETIC', 'S.No.', 'S No', 'Sr No', '#', 'Industry', 'Industry Group', 'Sector', 'Sub Industry'];

/** What one column of an export was taken for. */
export interface Column {
  heading: string;
  /** Set for a column that says which company it is. */
  role: Role | null;
  /** Set for a field of docs/FIELDS.md. */
  field: string | null;
  /** Why nothing was made of it, if so. */
  ignored: string | null;
}

/** "Mar Cap Rs.Cr." and "mar cap" are the same heading: units and punctuation do not count. Neither does the difference between "10 Year", "10Yrs" and "10Y". */
export const headingKey = (text: string): string =>
  text.toLowerCase().replace(/(\d) *(?:years?|yrs?|y)\b/g, '$1y').replace(/(\d) *(?:months?|mths?|m)\b/g, '$1m').replace(/₹|%|\brs\b\.?|\bcr\b\.?/g, ' ').replace(/[^a-z0-9#]+/g, '');

const stored = FIELDS.filter(({ source, formula }) => source === 'Fundamental' && !formula);
const fieldNames = new Names(stored);

/** Every known heading. Two meanings for one would be a mistake in docs/FIELDS.md, so that stops the program. */
const KNOWN = new Map<string, Omit<Column, 'heading'>>();
const learn = (heading: string, meaning: Partial<Omit<Column, 'heading'>>) => {
  const [key, known] = [headingKey(heading), { role: null, field: null, ignored: null, ...meaning }];
  const before = KNOWN.get(key);
  if (before && JSON.stringify(before) !== JSON.stringify(known)) throw new Error(`The heading "${heading}" has two meanings: ${JSON.stringify(before)} and ${JSON.stringify(known)}`);
  KNOWN.set(key, known);
};
for (const [role, headings] of Object.entries(ABOUT_THE_COMPANY)) for (const heading of headings) learn(heading, { role: role as Role });
for (const heading of NOT_NEEDED) learn(heading, { ignored: 'not needed' });
for (const { name, aliases } of stored) for (const heading of [name, ...aliases, ...(FURTHER_HEADINGS.get(name) ?? [])]) learn(heading, { field: name });

/** Finds out what each column is. The first one for a purpose is used, and others for the same are only reported. */
export function readHeadings(headings: string[]): Column[] {
  const used = new Map<string, string>();
  return headings.map((heading): Column => {
    const known = KNOWN.get(headingKey(heading));
    if (!known) {
      const similar = fieldNames.closest(heading);
      return { heading, role: null, field: null, ignored: `unknown heading${similar.length > 0 ? `, similar to ${similar.join(' and ')}` : ''}` };
    }
    const purpose = known.role ?? known.field;
    const first = purpose === null ? undefined : used.get(purpose);
    if (first !== undefined) return { heading, role: null, field: null, ignored: `"${first}" already gives ${known.field ?? 'the same'}` };
    if (purpose !== null) used.set(purpose, heading);
    return { heading, ...known };
  });
}

/** Whether a line can be the headings of an export: it names the company and at least one more thing that is known. */
export function isHeadingLine(cells: string[]): boolean {
  const known = cells.map((cell) => KNOWN.get(headingKey(cell))).filter((column) => column !== undefined);
  return known.some(({ role }) => role === 'company' || role === 'nse' || role === 'isin') && known.filter(({ role, field }) => role !== null || field !== null).length >= 2;
}

/** A column's heading by what it is for. */
export const headingOf = (columns: Column[], role: Role): string | undefined => columns.find((column) => column.role === role)?.heading;
