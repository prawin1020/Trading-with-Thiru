import { ToolError } from '../mcp/connection.ts';
import type { IsoDate } from './dates.ts';
import type { IndexPerformance, NseApi, Source } from './nse-api.ts';
import { RESEARCH_SECTORS } from './sectors.ts';

export interface SectorRow {
  sector: string;
  performance: IndexPerformance;
}

export interface SectorRanking {
  date: IsoDate;
  /** Nearest to its 52-week high first. */
  rows: SectorRow[];
  unranked: { sector: string; reason: string }[];
  sources: Source[];
}

export async function rankSectors(api: NseApi): Promise<SectorRanking> {
  const date = await api.latestTradingDate();
  const ranking: SectorRanking = { date, rows: [], unranked: [], sources: [] };

  for (const sector of RESEARCH_SECTORS) {
    try {
      const { data, source } = await api.indexPerformance(sector, date);
      const problem = whyNotRanked(data, date);
      if (problem) {
        ranking.unranked.push({ sector, reason: problem });
      } else {
        ranking.rows.push({ sector, performance: data });
        ranking.sources.push(source);
      }
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      ranking.unranked.push({ sector, reason: error.message });
    }
  }

  ranking.rows.sort((a, b) => b.performance.high_low_52w.pct_below_high - a.performance.high_low_52w.pct_below_high);
  return ranking;
}

function whyNotRanked({ date, high_low_52w }: IndexPerformance, today: IsoDate): string | undefined {
  // NSE falls back to an earlier day when it has nothing for this one.
  if (date !== today) return `newest data is from ${date}`;
  // Its high would be too low: Nifty Cement looked 20% off its peak when the live feed said 27%.
  if (!high_low_52w.complete_52_weeks) return `less than 52 weeks of data, starting ${high_low_52w.window_from}`;
  return undefined;
}
