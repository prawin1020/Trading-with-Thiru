'use client';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import type { IndexInfo, SectorInfo, SectorLeadersAnswer, Sort, UniverseInfo } from '../../api/types.ts';
import { errorsOf, useFields, useScreen, useSectorLabelCount, useSectorLeaders, useUniverses, type ScreenRequest } from '../api.ts';
import { DataTable, TableSkeleton, type Column } from '../data-table.tsx';
import { BLANK, formatCount, formatDate, formatPercent, formatValue, withReadableDates } from '../format.ts';
import { cn } from '../kit/cn.ts';
import { indexLabel, sectorLabel, universeLabel } from '../labels.ts';
import { Refusal, Results } from '../results.tsx';
import { FIRST_SCREEN, writeState } from '../screen-state.ts';
import { textOf } from '../screener/edit-tree.ts';
import { ToggleGroup, ToggleGroupItem } from '../shadcn/toggle-group.tsx';
import { StockDrawer } from '../stock/stock-drawer.tsx';
import { useAddress, type Go } from '../use-address.ts';

/** `index`: the members of the index by which the sector is ranked. `label`: every stock of the Nifty 500 with the sector label. */
type Which = 'index' | 'label';

interface State {
  sector: string | null;
  stocks: Which;
  sort: Sort | null;
  stock: string | null;
}

const read = (params: Pick<URLSearchParams, 'get'>): State => {
  const field = params.get('sort');
  return {
    sector: params.get('sector'),
    stocks: params.get('stocks') === 'label' ? 'label' : 'index',
    sort: field ? { field, direction: params.get('direction') === 'asc' ? 'asc' : 'desc' } : null,
    stock: params.get('stock'),
  };
};

const write = ({ sector, stocks, sort, stock }: State): string => {
  const params = new URLSearchParams();
  if (sector) params.set('sector', sector);
  if (stocks === 'label') params.set('stocks', stocks);
  if (sort) params.set('sort', sort.field);
  if (sort?.direction === 'asc') params.set('direction', 'asc');
  if (stock) params.set('stock', stock);
  return params.size > 0 ? `?${params}` : '';
};

export function SectorLeaders() {
  const [state, go] = useAddress(read, write);
  const { data, error } = useSectorLeaders();
  const { data: universes } = useUniverses();
  if (error) return <Refusal errors={errorsOf(error)} />;
  if (!data || !universes) return <TableSkeleton label="Ranking the sectors" />;
  const universe = universes.universes.find(({ id }) => id === `sector:${state.sector}`);
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col lg:overflow-y-auto">
      {state.sector && universe ? <OneSector state={state} go={go} universe={universe} leaders={data} /> : <Ranking leaders={data} universes={universes.universes} go={go} />}
      <StockDrawer symbol={state.stock} onClose={() => go({ stock: null })} />
    </main>
  );
}

/** A sector, or a part of one that is shown beneath it and takes no rank. */
type Line = IndexInfo & { sector?: SectorInfo };

function Ranking({ leaders, universes, go }: { leaders: SectorLeadersAnswer; universes: UniverseInfo[]; go: Go<State> }) {
  const lines = leaders.sectors.flatMap((sector): Line[] => [{ ...sector, sector }, ...sector.sub_sectors]);
  const footnotes = lines.flatMap(({ index, notes }) => notes.map((note) => ({ index, note })));
  const percent = (id: string, name: string, width = 96): Column<Line> => ({
    id,
    title: name,
    width,
    align: 'right',
    cell: ({ values }) => {
      const value = values[name];
      return typeof value === 'number' ? <span className={cn(name.startsWith('Return') && (value > 0 ? 'text-up' : value < 0 && 'text-down'))}>{formatPercent(value)}</span> : BLANK;
    },
  });
  const columns: Column<Line>[] = [
    { id: 'rank', title: 'Rank', width: 56, align: 'right', cell: ({ sector }) => sector?.rank },
    {
      id: 'index',
      title: 'Ranked by this index',
      width: 262,
      cell: (line) => {
        const universe = universes.find(({ name }) => name === line.index);
        const name = universe ? universeLabel(universe) : indexLabel(line.index);
        return (
          <span className={cn(!line.sector && 'pl-5')}>
            {universe ? (
              <button type="button" className={cn('rounded text-link hover:underline', line.sector && 'font-medium')} onClick={() => go({ sector: universe.id.slice('sector:'.length), stocks: 'index', sort: null })}>
                {name}
              </button>
            ) : (
              name
            )}
            {footnotes.map(({ index }, i) => index === line.index && (
              <a key={i} href={`#note-${i + 1}`} aria-label={`Note ${i + 1}`} className="relative -top-1 -my-1 inline-flex size-6 items-center justify-center rounded align-middle text-[10px] text-ink-2 hover:text-ink">
                {i + 1}
              </a>
            ))}
          </span>
        );
      },
    },
    percent('distance', '% from 52w High', 132),
    { id: 'high', title: '52w High on', width: 108, align: 'right', cell: ({ high_52w_on }) => formatDate(high_52w_on) },
    { id: 'close', title: 'Close', width: 104, align: 'right', cell: ({ values }) => formatValue(values.Close ?? null, { name: 'Close', unit: 'price' }) },
    percent('1d', 'Return 1D'),
    percent('1m', 'Return 1M'),
    percent('3m', 'Return 3M'),
    percent('1y', 'Return 1Y'),
    { id: 'stocks', title: 'Its stocks nearest to their high', width: 380, cell: ({ sector }) => sector && (sector.blocked ?? sector.stocks.map((row) => `${row.symbol} ${formatPercent(row.values['% from 52w High'] as number)}`).join(', ')) },
  ];
  return (
    <>
      <div className="space-y-1 p-3 sm:p-4">
        <h1 className="text-[15px] font-semibold">Sector Leaders</h1>
        <p className="max-w-3xl text-[13px] text-ink-2">
          One NSE index stands for each sector. They are ranked by how near the index closed to its 52-week high on {formatDate(leaders.data_as_of)}. Choose one to see its stocks.
        </p>
      </div>
      <DataTable caption="Sector indices by distance from their 52-week high" columns={columns} rows={lines} rowKey={(line) => line.index} className="shrink-0 border-y border-line" />
      <footer className="space-y-1 px-4 py-3 text-xs text-ink-2">
        {footnotes.length > 0 && (
          <ol className="space-y-1" data-testid="footnotes">
            {footnotes.map(({ index, note }, i) => (
              <li key={i} id={`note-${i + 1}`}>
                <sup>{i + 1}</sup> {indexLabel(index)}: {withReadableDates(note)}. This page uses the daily prices.
              </li>
            ))}
          </ol>
        )}
        {leaders.not_ranked.map(({ sector, reason }) => (
          <p key={sector}>
            Not ranked: {sector}, {withReadableDates(reason)}.
          </p>
        ))}
        {leaders.warnings.map((warning) => (
          <p key={warning}>{withReadableDates(warning)}.</p>
        ))}
        <p>
          <span className="font-medium text-ink">Index members known only from {formatDate(leaders.survivorship_bias.members_known_since)}.</span> {leaders.disclaimer}
        </p>
      </footer>
    </>
  );
}

const COLUMNS = ['Close', '% from 52w High', '52w High', 'Return 1D', 'Return 1M', 'Return 3M', 'RSI 14', 'DMA 200'];
const MARKET = 'nifty500';

/**
 * The stocks of one sector. There are two answers to which those are, and the
 * page always says which one it shows, and how many stocks each has.
 */
function OneSector({ state, go, universe, leaders }: { state: State; go: Go<State>; universe: UniverseInfo; leaders: SectorLeadersAnswer }) {
  const { data: known } = useFields();
  const { data: universes } = useUniverses();
  const sector = state.sector!;
  const hasLabel = known?.fields.find(({ name }) => name === 'Sector')?.values?.includes(sector) ?? false;
  const labelQuery = textOf({ type: 'compare', operator: '=', left: { type: 'field', name: 'Sector' }, right: { type: 'text', value: sector } });
  const { data: labelled } = useSectorLabelCount(labelQuery, MARKET);
  const market = universes?.universes.find(({ id }) => id === MARKET);
  const which: Which = hasLabel ? state.stocks : 'index';

  const screen: ScreenRequest = { query: which === 'index' ? leaders.query_canonical : labelQuery, universe: which === 'index' ? universe.id : MARKET, columns: COLUMNS, sort: state.sort, limit: null, includeStale: false };
  const { data: answers, isPlaceholderData } = useScreen(screen);
  const total = which === 'index' ? universe.stocks : labelled;
  const listed = isPlaceholderData ? undefined : answers?.pages[0]?.total_matched;
  // Those that are stale or lack the figure are missing from the list, and the list says why.
  const howMany = total === undefined || listed === undefined ? 'the' : listed === total ? `all ${formatCount(total)}` : `${formatCount(listed)} of the ${formatCount(total)}`;
  const rank = leaders.sectors.find((one) => one.sector === sector);
  const choices = [
    { which: 'index' as const, name: `Index members (${formatCount(universe.stocks)})` },
    { which: 'label' as const, name: `All sector stocks in Nifty 500${labelled === undefined ? '' : ` (${formatCount(labelled)})`}` },
  ];
  return (
    <>
      <div className="space-y-2.5 p-3 sm:p-4">
        <button type="button" onClick={() => go({ sector: null, stocks: 'index', sort: null })} className="flex items-center gap-1 rounded text-[13px] text-ink-2 hover:text-ink">
          <ArrowLeft aria-hidden className="size-4" /> All sectors
        </button>
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-[15px] font-semibold">{indexLabel(universe.name)}</h1>
          {rank && (
            <p className="text-[13px] text-ink-2">
              Rank {rank.rank} of {leaders.sectors.length}, {formatPercent(rank.values['% from 52w High'] as number)}% from its 52-week high
            </p>
          )}
        </div>
        {hasLabel && (
          <ToggleGroup type="single" variant="outline" size="sm" aria-label="Which stocks" value={which} onValueChange={(chosen) => chosen && go({ stocks: chosen as Which })} className="bg-surface">
            {choices.map((choice) => (
              <ToggleGroupItem key={choice.which} value={choice.which} className="data-[state=on]:bg-primary data-[state=on]:text-primary-foreground">
                {choice.name}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        <p className="max-w-3xl text-[13px]" data-testid="which-stocks">
          {which === 'index' ? (
            <>
              Showing <strong>{howMany} members</strong> of {indexLabel(universe.name)}, the index that this ranking uses.
            </>
          ) : (
            <>
              Showing <strong>{howMany} stocks</strong> of the Nifty 500 with {sectorLabel(sector)}, whether in the index or not.
            </>
          )}
        </p>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
          <dl className="contents">
            <div className="flex gap-1.5">
              <dt className="text-ink-2">Universe</dt>
              <dd data-testid="drill-universe">{which === 'index' ? universeLabel(universe) : market ? universeLabel(market) : MARKET}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-ink-2">Query</dt>
              <dd className="font-mono text-xs leading-5" data-testid="drill-query">{screen.query}</dd>
            </div>
          </dl>
          <Link href={`/screener${writeState({ ...FIRST_SCREEN, ...screen })}`} className="flex items-center gap-0.5 rounded text-link hover:underline">
            Open in the screener <ArrowUpRight aria-hidden className="size-3.5" />
          </Link>
        </div>
      </div>
      <div className="flex min-h-[28rem] flex-1 flex-col border-t border-line bg-page">
        <Results screen={screen} onSort={(sort) => go({ sort })} onOpenStock={(stock) => go({ stock })} />
      </div>
    </>
  );
}
