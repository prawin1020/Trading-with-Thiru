/**
 * Phase 1 proof that the NSE data is usable. No trading, no advice.
 *
 *   npm run nse -- sector-rank
 *   npm run nse -- top-stocks "Nifty Bank"
 *   npm run nse -- snapshot RELIANCE
 */
import { NseApi } from '../market/nse-api.ts';
import { rankSectors } from '../market/sector-rank.ts';
import { findSector, SECTORS } from '../market/sectors.ts';
import { snapshot } from '../market/snapshot.ts';
import { BlockedError, topStocks } from '../market/top-stocks.ts';
import { NseClient } from '../mcp/nse.ts';
import { badge, day, pct, price, sourceLines, table, unadjusted } from './format.ts';

const USAGE = `Usage:
  npm run nse -- sector-rank
  npm run nse -- top-stocks <sector>
  npm run nse -- snapshot <symbol>`;

const client = new NseClient();
const api = new NseApi(client);
const [command, ...rest] = process.argv.slice(2);
const argument = rest.join(' ').trim();

let run: (() => Promise<void>) | undefined;
if (command === 'sector-rank') run = printSectorRank;
else if (command === 'top-stocks' && argument) run = () => printTopStocks(argument);
else if (command === 'snapshot' && argument) run = () => printSnapshot(argument.toUpperCase());

try {
  if (run) {
    console.error('Asking NSE at most once every 3 seconds, so a first run can take a minute or two. Repeat runs use the cache.\n');
    await run();
    console.log('\nEducational use only. Not investment advice. Not for order execution.');
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
  console.error(`${error instanceof BlockedError ? 'BLOCKED' : 'Error'}: ${error instanceof Error ? error.message : error}${cause}`);
  process.exitCode = 1;
} finally {
  await client.close();
}

async function printSectorRank(): Promise<void> {
  const { date, rows, unranked, sources } = await rankSectors(api);
  console.log(`Sectors ranked by distance from 52-week high   [EOD ${day(date)}]\n`);
  console.log(
    table(
      [{ title: '#' }, { title: 'Sector', align: 'left' }, { title: 'From 52W high %' }, { title: '52W high' }, { title: 'High date' }, { title: 'Close' }, { title: '1D %' }, { title: '1M %' }, { title: '3M %' }, { title: '1Y %' }, { title: '', align: 'left' }],
      rows.map(({ sector, performance: p }, i) => [
        String(i + 1),
        sector,
        pct(p.high_low_52w.pct_below_high),
        price(p.high_low_52w.high),
        day(p.high_low_52w.high_date),
        price(p.close),
        pct(p.returns['1D']?.return_pct),
        pct(p.returns['1M']?.return_pct),
        pct(p.returns['3M']?.return_pct),
        pct(p.returns['1Y']?.return_pct),
        p.high_low_52w.complete_52_weeks ? '' : 'less than 52 weeks of data',
      ]),
    ),
  );
  for (const { sector, reason } of unranked) console.log(`Not ranked: ${sector}: ${reason}`);
  console.log(`\nSource:\n${sourceLines(sources)}`);
}

async function printTopStocks(query: string): Promise<void> {
  const sector = findSector(query);
  if (!sector) throw new Error(`Unknown sector "${query}". Known sectors: ${SECTORS.join(', ')}`);
  const { memberCount, rows, unranked, sources } = await topStocks(api, sector);
  console.log(`Top ${rows.length} of ${memberCount} stocks in ${sector} by distance from 52-week high\n`);
  console.log(
    table(
      [{ title: '#' }, { title: 'Symbol', align: 'left' }, { title: 'From 52W high %' }, { title: 'Last price' }, { title: '52W high' }, { title: '52W low' }, { title: '1D %' }, { title: 'Split or bonus since', align: 'left' }],
      rows.map(({ symbol, quote, pctFromHigh, shareChanges }, i) => [
        String(i + 1),
        symbol,
        pct(pctFromHigh),
        price(quote.lastTradedPrice),
        price(quote.fiftyTwoWeekHigh),
        price(quote.fiftyTwoWeekLow),
        pct(quote.perChange),
        shareChanges.map((a) => `${a.actionType} ${day(a.exDate)}`).join(', '),
      ]),
    ),
  );
  for (const { symbol, reason } of unranked) console.log(`Not ranked: ${symbol}: ${reason}`);
  console.log(`\nSources:\n${sourceLines(sources)}`);
  console.log(`
NSE adjusts these 52-week ranges for splits and bonuses. A stock with a demerger is left out of the ranking.
Members are read from NSE's Bank Nifty gainers and losers lists, so a stock whose price is exactly unchanged would be missing.`);
}

async function printSnapshot(symbol: string): Promise<void> {
  const s = await snapshot(api, symbol);
  const { quote: q } = s;
  console.log(`${q.symbol} (${q.series})   ${price(q.lastTradedPrice)}   ${pct(q.perChange)} %   ${badge(s.sources.quote)}`);
  console.log(`Open ${price(q.openPrice)}   High ${price(q.highPrice)}   Low ${price(q.lowPrice)}   Volume ${q.volume.toLocaleString('en-IN')}`);
  console.log(`52W high ${price(q.fiftyTwoWeekHigh)} (${pct(s.fiftyTwoWeek.pctFromHigh)} %)   52W low ${price(q.fiftyTwoWeekLow)} (${pct(s.fiftyTwoWeek.pctFromLow)} %)   ${unadjusted(s.fiftyTwoWeek.distortedBy)}`.trimEnd());

  console.log(`\nReturns to the official close of ${price(s.close)}, adjusted for splits and bonuses   ${badge(s.sources.history)}\n`);
  console.log(
    table(
      [{ title: 'Period', align: 'left' }, { title: 'Return %' }, { title: 'Since' }, { title: '', align: 'left' }],
      Object.entries(s.returns).map(([period, figure]) => [
        period,
        pct(figure?.value),
        figure ? day(figure.from) : '',
        figure ? unadjusted(figure.distortedBy) : 'starts before the history does',
      ]),
    ),
  );

  if (s.historyStart) {
    console.log(`\nNSE's history for ${q.symbol} starts on ${day(s.historyStart)}: a new listing, or an older company renamed.`);
  }

  console.log(`\nMoving averages, adjusted for splits and bonuses   ${badge(s.sources.history)}\n`);
  console.log(
    table(
      [{ title: 'Average', align: 'left' }, { title: 'Value' }, { title: 'Close vs average %' }, { title: '', align: 'left' }],
      Object.entries(s.averages).map(([name, figure]) => [
        name,
        figure ? price(figure.value) : 'n/a',
        pct(figure && (s.close / figure.value - 1) * 100),
        figure ? unadjusted(figure.distortedBy) : 'too few trading days',
      ]),
    ),
  );
  if (s.volumeVs20DayAverage !== undefined) console.log(`\nVolume is ${s.volumeVs20DayAverage.toFixed(2)} times its 20-day average   ${badge(s.sources.history)}`);

  if ('unavailable' in s.versusNifty) console.log(`\nVersus Nifty 50: ${s.versusNifty.unavailable}`);
  else {
    const v = s.versusNifty;
    console.log(`\nVersus Nifty 50 over 12 months: stock ${pct(v.stock.return_pct)} %, index ${pct(v.index.return_pct)} %, beta ${v.beta?.toFixed(2) ?? 'n/a'}   ${badge(s.sources.versusNifty!)}`);
    for (const warning of v.warnings ?? []) console.log(`  NSE warns: ${warning}`);
  }

  console.log(`\nCorporate actions in the last 13 months   ${badge(s.sources.actions)}`);
  for (const a of s.actions) {
    const factor = s.ignoredActions.includes(a)
      ? `  (NSE's factor ${a.adjustmentFactor} not applied: the price did not move by it)`
      : a.adjustmentFactor === 1 ? '' : `  (factor ${a.adjustmentFactor})`;
    console.log(`  ${day(a.exDate)}  ${a.actionType.padEnd(8)}  ${a.purpose}${factor}`);
  }
  if (s.actions.length === 0) console.log('  none');
  console.log(`\nSources:\n${sourceLines(Object.values(s.sources))}`);
}
