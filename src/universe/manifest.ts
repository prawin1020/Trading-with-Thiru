import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as z from 'zod';
import { istDate, type IsoDate } from '../market/dates.ts';
import { parseList, type MemberList } from './constituents.ts';

const schema = z.array(
  z.strictObject({
    /** NSE's end-of-day name, so that members and index values belong together. */
    index: z.string(),
    source_url: z.url(),
    downloaded_on: z.iso.date().nullable(),
    row_count: z.int().nullable(),
    sha256: z.string().nullable(),
  }),
);
export type ManifestEntry = z.infer<typeof schema>[number];

/** The index lists the app knows, with where each came from. The CSV files themselves lie in raw/. */
export class Manifest {
  readonly entries: ManifestEntry[];
  private readonly file: string;

  constructor(private readonly dir = fileURLToPath(new URL('../../data/constituents', import.meta.url))) {
    this.file = join(dir, 'manifest.json');
    this.entries = schema.parse(JSON.parse(readFileSync(this.file, 'utf8')));
  }

  /** Keeps the name NSE gave the file, so that one saved by hand needs no renaming. */
  pathOf(entry: Pick<ManifestEntry, 'source_url'>): string {
    return join(this.dir, 'raw', basename(new URL(entry.source_url).pathname));
  }

  /** Checks the text before saving it, so a bad download never replaces a good list. */
  store(entry: Pick<ManifestEntry, 'index' | 'source_url'>, csv: string, day: IsoDate): ManifestEntry {
    const row_count = parseList(entry.index, csv).length;
    writeFileSync(this.pathOf(entry), csv);
    return this.record({ index: entry.index, source_url: entry.source_url, downloaded_on: day, row_count, sha256: sha256(csv) });
  }

  /**
   * Every list present in raw/. A file that is not the one on record was put
   * there by hand, and is dated by the day it was saved unless `day` says otherwise.
   */
  readLists(day?: IsoDate): { lists: MemberList[]; missing: ManifestEntry[] } {
    const missing = this.entries.filter((entry) => !existsSync(this.pathOf(entry)));
    const lists = this.entries.filter((entry) => !missing.includes(entry)).map((entry): MemberList => {
      const path = this.pathOf(entry);
      const csv = readFileSync(path, 'utf8');
      let members;
      try {
        members = parseList(entry.index, csv);
      } catch (error) {
        throw new Error(`${path} cannot be used: ${(error as Error).message}`);
      }
      const onRecord = entry.sha256 === sha256(csv) && entry.downloaded_on;
      const asOf = onRecord || (day ?? istDate(statSync(path).mtimeMs));
      if (!onRecord) this.record({ ...entry, downloaded_on: asOf, row_count: members.length, sha256: sha256(csv) });
      return { index: entry.index, asOf, members };
    });
    return { lists, missing };
  }

  private record(entry: ManifestEntry): ManifestEntry {
    const at = this.entries.findIndex((known) => known.index === entry.index);
    if (at === -1) this.entries.push(entry);
    else this.entries[at] = entry;
    writeFileSync(this.file, `${JSON.stringify(this.entries, null, 2)}\n`);
    return entry;
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
