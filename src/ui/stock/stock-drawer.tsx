'use client';
import { ListFilter, SlidersHorizontal, Star } from 'lucide-react';
import Link from 'next/link';
import type { FieldInfo, FundamentalsInfo, HistoryAnswer, Row } from '../../api/types.ts';
import { errorsOf, useFields, useHistory, useScreen } from '../api.ts';
import { formatDate, formatMoment, formatPercent, formatPrice, formatValue, plural, withReadableDates } from '../format.ts';
import { cn } from '../kit/cn.ts';
import { Badge, Banner, Button } from '../kit/controls.tsx';
import { CopyButton } from '../kit/copy-button.tsx';
import { Drawer } from '../kit/overlays.tsx';
import { columnTitle, hintOf, indexLabel, sectorLabel } from '../labels.ts';
import { FIRST_SCREEN, writeState } from '../screen-state.ts';
import { textOf } from '../screener/edit-tree.ts';
import { PriceChart } from './price-chart.tsx';

/** One stock in detail, beside the list it was found in. */
export function StockDrawer({ symbol, onClose }: { symbol: string | null; onClose: () => void }) {
  return (
    <Drawer open={symbol !== null} onOpenChange={(open) => !open && onClose()} title={symbol?.toUpperCase().slice(0, 40)}>
      {symbol !== null && <Stock key={symbol} symbol={symbol} />}
    </Drawer>
  );
}

const DAYS = 366; // A year with its 29 February, so that the 1Y range always has its first day.

function Stock({ symbol }: { symbol: string }) {
  const { data: history, error } = useHistory(symbol, DAYS);
  if (error) {
    const [first] = errorsOf(error);
    return (
      <div className="p-4 sm:p-5">
        <Banner tone="bad" title={first!.message}>
          {first!.suggestion && <p>{first!.suggestion}.</p>}
        </Banner>
      </div>
    );
  }
  if (!history) return <p className="p-5 text-[13px] text-ink-2">Loading…</p>;
  return <Details history={history} />;
}

function Details({ history }: { history: HistoryAnswer }) {
  const { symbol, company, sector, as_of_date, stale, notes, prices, corporate_actions } = history;
  const { data: known } = useFields();
  const { data } = useScreen({
    query: textOf({ type: 'compare', operator: '=', left: { type: 'field', name: 'Symbol' }, right: { type: 'text', value: symbol } }),
    universe: 'all',
    columns: known ? known.fields.filter((field) => field.available_now && !field.unavailable_because).map(({ name }) => name) : null,
    sort: null,
    limit: 1,
    includeStale: true,
  });
  const row = data?.pages[0]?.rows.find((one) => one.symbol === symbol);
  const [source] = history.sources;
  // What the import of fundamentals found suspicious. The history knows only the prices.
  const remarks = [...notes, ...(row?.notes.filter((note) => note.startsWith('CHECK: ')) ?? [])];
  return (
    <div className="space-y-5 p-4 sm:p-5">
      <div className="space-y-1">
        <p className="text-[13px] text-ink-2">
          {company}
          {sector && ` · ${sectorLabel(sector)}`}
        </p>
        <p className="flex flex-wrap items-baseline gap-x-3">
          {prices.length > 0 && <span className="text-2xl font-semibold">{formatPrice(prices.at(-1)!.close)}</span>}
          {typeof row?.values['Return 1D'] === 'number' && <OneDay change={row.values['Return 1D']} />}
          <span className="flex items-center gap-1.5 self-center text-[13px] text-ink-2">
            <Badge tone={stale ? 'warn' : 'plain'}>{stale ? 'STALE' : 'EOD'}</Badge>
            {as_of_date ? `Close of ${formatDate(as_of_date)}` : 'No prices'}
          </span>
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <CopyButton text={() => symbol}>Copy symbol</CopyButton>
        {sector && (
          <Button asChild>
            <Link href={similarTo(sector)} title={`All stocks with ${sectorLabel(sector)}`}>
              <ListFilter aria-hidden /> Screen similar
            </Link>
          </Button>
        )}
        <Button disabled title="Watchlists come in phase 6">
          <Star aria-hidden /> Add to watchlist (Phase 6)
        </Button>
      </div>

      {remarks.length > 0 && (
        <ul className="space-y-2" data-testid="stock-notes">
          {remarks.map((note) => (
            <Note key={note} note={withReadableDates(note)} />
          ))}
        </ul>
      )}

      {prices.length > 1 && <PriceChart history={history} />}

      {row && known && <Figures row={row} fields={known.fields.filter(({ source }) => source !== 'Fundamental')} />}
      {row && known && <Fundamentals row={row} fields={known.fields.filter(({ source }) => source === 'Fundamental')} info={history.fundamentals} />}

      {corporate_actions.length > 0 && (
        <section aria-labelledby="actions" className="space-y-1.5">
          <h3 id="actions" className="text-[13px] font-semibold">
            Corporate actions of the past year
          </h3>
          <ul className="space-y-1 text-[13px]">
            {corporate_actions.toReversed().map(({ ex_date, purpose }) => (
              <li key={ex_date + purpose} className="flex gap-3">
                <span className="w-24 shrink-0 text-ink-2 tabular-nums">{formatDate(ex_date)}</span>
                <span className="min-w-0 break-words">{purpose}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="space-y-1 border-t border-line pt-3 text-xs text-ink-2">
        {source && (
          <p>
            Source: {source.provider}, end-of-day prices, last fetched {formatMoment(source.last_fetched_at)}. Adjusted for splits and bonuses, not for dividends.
          </p>
        )}
        <p>{history.disclaimer}</p>
      </footer>
    </div>
  );
}

/** The stocks with the same sector label, nearest to their 52-week high first. */
const similarTo = (sector: string): string =>
  `/screener${writeState({ ...FIRST_SCREEN, query: textOf({ type: 'compare', operator: '=', left: { type: 'field', name: 'Sector' }, right: { type: 'text', value: sector } }) })}`;

const OneDay = ({ change }: { change: number }) => (
  <span className={cn('font-medium tabular-nums', change > 0 && 'text-up', change < 0 && 'text-down')}>
    {formatPercent(change)}% <span className="text-[13px] font-normal text-ink-2">on the day</span>
  </span>
);

/** "ADJUSTED: ..." is information, everything else a warning. */
function Note({ note }: { note: string }) {
  const [kind, ...rest] = note.split(': ');
  const isInformation = kind === 'ADJUSTED';
  return (
    <li className={cn('flex gap-2.5 rounded-md border px-3 py-2 text-[13px]', isInformation ? 'border-line-2 bg-hover' : 'border-warn-line bg-warn-wash text-warn')}>
      <SlidersHorizontal aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>
        <span className="font-semibold">{kind}</span> {rest.join(': ')}.
      </span>
    </li>
  );
}

/** Names and values side by side. Longer names need wider columns. */
function Values({ row, fields, className }: { row: Row; fields: FieldInfo[]; className: string }) {
  return (
    <dl className={cn('grid gap-x-5 text-[13px] tabular-nums', className)}>
      {fields.map((field) => (
        <div key={field.name} className="flex justify-between gap-2 border-b border-line py-1">
          <dt className="truncate text-ink-2" title={`${columnTitle(field)}. ${hintOf(field)}`}>
            {columnTitle(field)}
            {field.unit === '%' && !field.name.includes('%') && ' %'}
          </dt>
          <dd>{formatValue(row.values[field.name]!, field)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What the newest export says about the company. It has a date of its own, and is never mixed with the prices. */
function Fundamentals({ row, fields, info }: { row: Row; fields: FieldInfo[]; info: FundamentalsInfo | null }) {
  const shown = fields.filter(({ name }) => name in row.values);
  const has = shown.some(({ name }) => row.values[name] !== null);
  return (
    <section aria-labelledby="fundamentals" className="space-y-1.5" data-testid="fundamentals">
      <h3 id="fundamentals" className="flex flex-wrap items-center gap-x-2 text-[13px] font-semibold">
        Fundamentals {info && <span className="font-normal text-ink-2">of {formatDate(info.as_of)}</span>}
        {info && (
          <Badge tone={info.synthetic ? 'warn' : 'plain'} className="font-semibold">
            {info.badge}
          </Badge>
        )}
      </h3>
      {has ? (
        <Values row={row} fields={shown} className="sm:grid-cols-2" />
      ) : (
        <p className="text-[13px] text-ink-2">{info ? `The export has no figures for this stock. It covers ${plural(info.stocks, 'stock')}${info.scope ? ` of the ${info.scope}` : ''}.` : 'None have been imported yet.'}</p>
      )}
    </section>
  );
}

/** Everything the screens know about the stock, from the same answer that a screen gives. */
function Figures({ row, fields }: { row: Row; fields: FieldInfo[] }) {
  const { Index: indices, ...values } = row.values;
  const shown = fields.filter(({ name, unit }) => name in values && unit !== 'text');
  return (
    <section aria-labelledby="figures" className="space-y-1.5">
      <h3 id="figures" className="text-[13px] font-semibold">
        Figures {row.as_of_date && <span className="font-normal text-ink-2">of {formatDate(row.as_of_date)}</span>}
      </h3>
      <Values row={row} fields={shown} className="grid-cols-2 sm:grid-cols-3" />
      {Array.isArray(indices) && indices.length > 0 && <p className="pt-1 text-[13px] text-ink-2">In the lists of {indices.map((index) => indexLabel(index).replace('Index: ', '')).join(', ')}</p>}
    </section>
  );
}
