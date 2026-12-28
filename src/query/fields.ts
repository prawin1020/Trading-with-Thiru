import { readFileSync } from 'node:fs';
import * as z from 'zod';
import { inProject } from '../paths.ts';
import { keyOf } from './names.ts';

const row = z
  .strictObject({
    name: z.string().min(1),
    aliases: z.array(z.string()),
    unit: z.enum(['price', '%', 'x', 'Rs cr', 'shares', '0-100', 'text']),
    source: z.enum(['DB', 'MCP', 'Fundamental']),
    availableNow: z.enum(['true', 'false']).transform((value) => value === 'true'),
    meaning: z.string(),
  })
  .refine(({ source, availableNow }) => availableNow === (source === 'DB'), 'only what is stored in the database can be available');

export type Field = z.output<typeof row>;

const HEADER = 'Field|Aliases|Unit|Source|Available now|Meaning';

/** Reads the tables of docs/FIELDS.md, which is the one place where fields are defined. */
export function parseFieldList(markdown: string): Field[] {
  const fields: Field[] = [];
  const taken = new Map<string, string>();
  let inTable = false;
  for (const [i, line] of markdown.split(/\r?\n/).entries()) {
    const cells = line.startsWith('|') ? line.split('|').slice(1, -1).map((cell) => cell.trim()) : [];
    if (cells.join('|') === HEADER) inTable = true;
    else if (cells.length === 0) inTable = false;
    else if (inTable && !/^-+$/.test(cells[0]!)) {
      const problem = (text: string) => new Error(`docs/FIELDS.md, line ${i + 1}: ${text}`);
      const [name, aliases = '', unit, source, availableNow, meaning] = cells;
      const parsed = row.safeParse({ name, aliases: aliases.split(',').map((alias) => alias.trim()).filter(Boolean), unit, source, availableNow, meaning });
      if (!parsed.success) throw problem(z.prettifyError(parsed.error));
      for (const used of [parsed.data.name, ...parsed.data.aliases]) {
        const owner = taken.get(keyOf(used));
        if (owner) throw problem(`"${used}" already stands for ${owner}`);
        taken.set(keyOf(used), parsed.data.name);
      }
      fields.push(parsed.data);
    }
  }
  if (fields.length === 0) throw new Error(`docs/FIELDS.md has no table with the header | ${HEADER.replaceAll('|', ' | ')} |`);
  return fields;
}

export const FIELDS: readonly Field[] = parseFieldList(readFileSync(inProject('docs', 'FIELDS.md'), 'utf8'));

/** Why a field that the language knows cannot be used yet: in a few words for a label, and as the reason in a message. */
export function whyNotAvailable({ source }: Field): { label: string; reason: string } {
  if (source === 'Fundamental') return { label: 'Phase 5 fundamentals', reason: 'fundamentals not loaded, Phase 5' };
  return { label: 'Not in nightly feed', reason: "not stored, because NSE's nightly bulk quote leaves it out" };
}
