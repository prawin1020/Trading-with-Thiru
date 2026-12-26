import { ToolError } from '../mcp/connection.ts';
import { unadjustableActions, type CorporateAction } from './adjust.ts';
import { addMonths } from './dates.ts';
import type { NseApi, Quote, Source } from './nse-api.ts';
import type { Sector } from './sectors.ts';

export interface StockRow {
  symbol: string;
  quote: Quote;
  pctFromHigh: number;
  /** Splits and bonuses inside the 52 weeks. NSE's live range already allows for them. */
  shareChanges: CorporateAction[];
}

export interface TopStocks {
  sector: Sector;
  memberCount: number;
  /** Nearest to its 52-week high first. */
  rows: StockRow[];
  unranked: { symbol: string; reason: string }[];
  sources: Source[];
}

/** The feature needs data that no NSE tool provides. */
export class BlockedError extends Error {
  override readonly name = 'BlockedError';
}

export async function topStocks(api: NseApi, sector: Sector, limit = 10): Promise<TopStocks> {
  if (sector !== 'Nifty Bank') {
    throw new BlockedError(
      `No NSE MCP tool lists the stocks in ${sector}. Only Nifty Bank's members can be read from NSE's data.`,
    );
  }
  const members = await api.bankNiftyMembers();
  const to = await api.latestTradingDate();
  const from = addMonths(to, -12);
  const result: TopStocks = { sector, memberCount: members.data.length, rows: [], unranked: [], sources: [members.source] };

  for (const symbol of members.data) {
    try {
      const { data: quote, source } = await api.quote(symbol);
      const actions = await api.corporateActions(symbol, from, to);
      result.sources.push(source, actions.source);

      const [distortion] = unadjustableActions(actions.data);
      if (distortion) {
        result.unranked.push({ symbol, reason: `UNADJUSTED 52-week range: ${distortion.reason} on ${distortion.date}` });
        continue;
      }
      result.rows.push({
        symbol,
        quote,
        pctFromHigh: (quote.lastTradedPrice / quote.fiftyTwoWeekHigh - 1) * 100,
        shareChanges: actions.data.filter((a) => a.adjustmentFactor !== 1),
      });
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      result.unranked.push({ symbol, reason: error.message });
    }
  }

  result.rows.sort((a, b) => b.pctFromHigh - a.pctFromHigh);
  result.rows = result.rows.slice(0, limit);
  return result;
}
