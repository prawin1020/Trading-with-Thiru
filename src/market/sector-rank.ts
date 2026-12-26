import { ToolError } from '../mcp/connection.ts';
import type { IsoDate } from './dates.ts';
import type { IndexPerformance, NseApi, Source } from './nse-api.ts';
import { SECTORS, type Sector } from './sectors.ts';

export interface SectorRow {
  sector: Sector;
  performance: IndexPerformance;
}

export interface SectorRanking {
  date: IsoDate;
  /** Nearest to its 52-week high first. */
  rows: SectorRow[];
  unranked: { sector: Sector; reason: string }[];
  sources: Source[];
}

export async function rankSectors(api: NseApi): Promise<SectorRanking> {
  const date = await api.latestTradingDate();
  const ranking: SectorRanking = { date, rows: [], unranked: [], sources: [] };

  for (const sector of SECTORS) {
    try {
      const { data, source } = await api.indexPerformance(sector, date);
      if (data.date === date) {
        ranking.rows.push({ sector, performance: data });
        ranking.sources.push(source);
      } else {
        // NSE falls back to an earlier day; ranking that against today's values would be wrong.
        ranking.unranked.push({ sector, reason: `newest data is from ${data.date}` });
      }
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      ranking.unranked.push({ sector, reason: error.message });
    }
  }

  ranking.rows.sort((a, b) => b.performance.high_low_52w.pct_below_high - a.performance.high_low_52w.pct_below_high);
  return ranking;
}
