import * as z from 'zod';
import config from '../../config/sectors.json' with { type: 'json' };

const schema = z
  .strictObject({
    /** Every sector index ranked in Phase 1. They overlap: seven cover finance and four healthcare. */
    research: z.array(z.string()).nonempty(),
    /** One index for each economic sector. Sub-sectors are shown beneath it but not ranked. `industry` is NSE's label for its stocks. */
    leaders: z
      .array(z.strictObject({ sector: z.string(), industry: z.string(), aliases: z.array(z.string()).default([]), index: z.string(), subSectors: z.array(z.string()).default([]) }))
      .nonempty(),
    /** Sectors that queries know besides NSE's industries, each made up of the members of an index. */
    narrower: z.array(z.strictObject({ sector: z.string(), index: z.string() })),
  })
  .refine(
    ({ research, leaders }) => leaders.every(({ index, subSectors }) => [index, ...subSectors].every((name) => research.includes(name))),
    'config/sectors.json: every leader and sub-sector must also be in "research"',
  );

/** The reasons for each choice are in docs/SECTORS.md. */
export const { research: RESEARCH_SECTORS, leaders: LEADER_SECTORS, narrower: NARROWER_SECTORS } = schema.parse(config);

/** The app's name for one of NSE's industries: Financials for Financial Services, and NSE's own for most. */
export const sectorOf = (industry: string): string => LEADER_SECTORS.find((leader) => leader.industry === industry)?.sector ?? industry;

/** The industry whose stocks make up a sector. The reverse of `sectorOf`. */
export const industryOf = (sector: string): string => LEADER_SECTORS.find((leader) => leader.sector === sector)?.industry ?? sector;

/** Accepts "healthcare", "nifty pharma" or "Nifty PSU Bank", and gives the index name. A plain sector name means its leader. */
export function findSector(query: string): string | undefined {
  const normalise = (name: string) => name.toLowerCase().replace(/^nifty\s*/, '').trim();
  const leader = LEADER_SECTORS.find(({ sector }) => normalise(sector) === normalise(query));
  return leader?.index ?? RESEARCH_SECTORS.find((index) => normalise(index) === normalise(query));
}
