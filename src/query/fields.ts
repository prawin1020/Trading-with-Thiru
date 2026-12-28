import { readFileSync } from 'node:fs';
import * as z from 'zod';
import { inProject } from '../paths.ts';
import { keyOf } from './names.ts';

const row = z
  .strictObject({
    name: z.string().min(1),
    aliases: z.array(z.string()).default([]),
    unit: z.enum(['price', '%', 'x', 'Rs cr', 'cr', 'shares', 'score', '0-100', 'text']),
    source: z.enum(['DB', 'MCP', 'Fundamental']),
    available: z.enum(['true', 'false', 'import', 'not offered']),
    /** What to know about it before using it. The page explains each. */
    label: z.enum(['', 'snapshot', 'period unknown', 'not verified']).default(''),
    /** For a field that is not stored, but worked out from others. */
    formula: z.string().min(1).optional(),
    meaning: z.string(),
  })
  .refine(({ source, available }) => ({ DB: ['true'], MCP: ['false'], Fundamental: ['import', 'not offered'] })[source].includes(available), 'this source cannot be available in this way');

export type FieldDefinition = z.output<typeof row>;

/** A field, and what stands in the way of using it at the moment. */
export interface Field extends FieldDefinition {
  missing: Missing | null;
}

/** Why a field cannot be used: in a few words for a label, as the reason in a message, and what helps. */
export interface Missing {
  label: string;
  reason: string;
  help: string;
}

/**
 * What the sign of a percentage says. A change is up or down, and so is a
 * distance, but only the first is good or bad news. A share of something, such
 * as ROCE, has no direction at all.
 */
export function signOf({ name, unit }: Pick<FieldDefinition, 'name' | 'unit'>): 'change' | 'distance' | undefined {
  if (unit !== '%') return undefined;
  if (/^(Return|RS|Change in) |growth/.test(name)) return 'change';
  return name.startsWith('% from ') ? 'distance' : undefined;
}

/** The columns of the tables of fields. Label and Formula stand only where they are needed. */
const COLUMNS = { Field: 'name', Aliases: 'aliases', Unit: 'unit', Source: 'source', 'Available now': 'available', Label: 'label', Formula: 'formula', Meaning: 'meaning' } as const;
const HEADINGS = ['Field', 'Further headings'];

export interface FieldList {
  fields: FieldDefinition[];
  /** Headings by which an export names a field, besides its name and aliases. */
  headings: ReadonlyMap<string, string[]>;
}

/** Reads the tables of docs/FIELDS.md, which is the one place where fields are defined. */
export function parseFieldList(markdown: string): FieldList {
  const fields: FieldDefinition[] = [];
  const headings = new Map<string, string[]>();
  const taken = new Map<string, string>();
  let columns: string[] | undefined;
  for (const [i, line] of markdown.split(/\r?\n/).entries()) {
    const cells = line.startsWith('|') ? line.split('|').slice(1, -1).map((cell) => cell.trim()) : [];
    const list = (text: string) => text.split(',').map((part) => part.trim()).filter(Boolean);
    const problem = (text: string) => new Error(`docs/FIELDS.md, line ${i + 1}: ${text}`);
    if (cells.length === 0) columns = undefined;
    else if (cells[0] === 'Field') {
      columns = cells;
      const unknown = cells.filter((name) => !(name in COLUMNS) && !HEADINGS.includes(name));
      if (unknown.length > 0) throw problem(`a table of fields has no column "${unknown[0]}"`);
    } else if (columns && !/^-+$/.test(cells[0]!)) {
      const [name] = cells;
      if (columns.includes(HEADINGS[1]!)) {
        if (!fields.some((field) => field.name === name)) throw problem(`there is no field "${name}" above`);
        headings.set(name!, list(cells[1] ?? ''));
        continue;
      }
      const parsed = row.safeParse(Object.fromEntries(columns.map((column, k) => [COLUMNS[column as keyof typeof COLUMNS], column === 'Aliases' ? list(cells[k] ?? '') : cells[k]])));
      if (!parsed.success) throw problem(z.prettifyError(parsed.error));
      for (const used of [parsed.data.name, ...parsed.data.aliases]) {
        const owner = taken.get(keyOf(used));
        if (owner) throw problem(`"${used}" already stands for ${owner}`);
        taken.set(keyOf(used), parsed.data.name);
      }
      fields.push(parsed.data);
    }
  }
  if (fields.length === 0) throw new Error(`docs/FIELDS.md has no table with the columns ${Object.keys(COLUMNS).join(', ')}`);
  return { fields, headings };
}

export const { fields: FIELDS, headings: FURTHER_HEADINGS }: FieldList = parseFieldList(readFileSync(inProject('docs', 'FIELDS.md'), 'utf8'));
