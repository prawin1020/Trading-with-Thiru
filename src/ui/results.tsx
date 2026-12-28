'use client';
import { Download, Info } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ApiError, FieldInfo, FieldValue, Labels, Row, ScreenAnswer, Sort } from '../api/types.ts';
import { errorsOf, fetchAllRows, fieldNamed, useFields, useScreen, useUniverses, type ScreenRequest } from './api.ts';
import { FIRST_COLUMNS } from './columns.ts';
import { csvName, toCsv } from './csv.ts';
import { DataTable, TableSkeleton, useDensity, type Column, type Density } from './data-table.tsx';
import { formatCount, formatDate, formatMoment, formatValue, plural, sentence, withReadableDates } from './format.ts';
import { cn } from './kit/cn.ts';
import { Badge, Banner, Button } from './kit/controls.tsx';
import { Popover } from './kit/overlays.tsx';
import { useMedia } from './kit/use-media.ts';
import { columnTitle, hintOf, universeLabel, usesFundamentals } from './labels.ts';
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group.tsx';

interface Props {
  /** Undefined while it is not yet clear which columns are needed. */
  screen: ScreenRequest | undefined;
  onSort: (sort: Sort) => void;
  onOpenStock: (symbol: string) => void;
  /** Shows the rows beyond the limit of a saved screen. */
  onShowAll?: () => void;
  /** Controls for the table, beside those that it always has. */
  toolbar?: ReactNode;
  /** Stands above the counts, for example to say that the query was edited since. */
  children?: ReactNode;
}

/** Runs a screen and shows all there is to know about the result. The numbers are the API's own. */
export function Results({ screen, onSort, onOpenStock, onShowAll, toolbar, children }: Props) {
  const { data, error, isFetching, isPlaceholderData, isFetchingNextPage, fetchNextPage, hasNextPage } = useScreen(screen);
  const { data: known } = useFields();
  const isPhone = useMedia('(max-width: 639px)');
  const answer = data?.pages.at(-1);
  // After an error, old rows would look like an answer to the new query.
  if (error) return <Refusal errors={errorsOf(error)} />;
  if (!answer || !known) return <TableSkeleton label="Running the query" />;

  const rows = data!.pages.flatMap((page) => page.rows);
  const rest = answer.total_matched - rows.length;
  return (
    <section aria-label="Results" className="flex min-h-0 flex-1 flex-col">
      {children}
      <Summary answer={answer} fields={known.fields} />
      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface px-3 py-2">
        {toolbar}
        <DensityToggle />
        <ExportCsv key={JSON.stringify(screen)} screen={screen} fields={known.fields} />
      </div>
      {rows.length > 0 ? (
        <DataTable
          caption="Matching stocks"
          columns={columnsOf(answer, known.fields, isPhone, onSort, onOpenStock)}
          rows={rows}
          rowKey={(row) => row.symbol}
          onRowClick={(row) => onOpenStock(row.symbol)}
          busy={isFetching && isPlaceholderData}
          className="max-h-[85dvh] min-h-72 flex-1 border-y border-line lg:max-h-none"
        />
      ) : (
        <Empty answer={answer} />
      )}
      {rest > 0 && (
        <p className="flex items-center gap-3 border-b border-line bg-surface px-4 py-2 text-[13px] text-ink-2">
          {formatCount(rows.length)} of {plural(answer.total_matched, 'match', 'matches')} shown.
          {hasNextPage ? (
            <Button disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>
              Show {formatCount(Math.min(rest, answer.limit))} more
            </Button>
          ) : (
            screen?.limit != null && onShowAll && <Button onClick={onShowAll}>Show all</Button>
          )}
        </p>
      )}
      <SmallPrint labels={answer} />
    </section>
  );
}

/** Why there are no rows, although the query ran. Three reasons, and only the first is an answer to the query. */
function Empty({ answer }: { answer: ScreenAnswer }) {
  const { total_tested, excluded, universe, data_as_of } = answer;
  const [title, text] =
    total_tested > 0
      ? ['No matches', `None of the ${plural(total_tested, 'stock')} tested meets the query.`]
      : excluded.stale === universe.stocks
        ? ['Every stock is stale', `None of the ${plural(universe.stocks, 'stock')} has its prices of ${formatDate(data_as_of)} yet. Tick "Include stale" to see them with older ones, or load the day with: npm run sync -- daily`]
        : ['No stock could be tested', 'Each lacks a figure that the query needs, so this says nothing about the query.'];
  return (
    <div className="border-y border-line bg-surface px-4 py-10 text-center text-[13px]" data-testid="empty">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 text-ink-2">{text}</p>
    </div>
  );
}

function DensityToggle() {
  const [density, setDensity] = useDensity();
  return (
    <ToggleGroup type="single" variant="outline" size="sm" aria-label="Density" value={density} onValueChange={(chosen) => chosen && setDensity(chosen as Density)} className="ml-auto">
      <ToggleGroupItem value="compact" className="data-[state=on]:bg-line">Compact</ToggleGroupItem>
      <ToggleGroupItem value="comfortable" className="data-[state=on]:bg-line">Comfortable</ToggleGroupItem>
    </ToggleGroup>
  );
}

/** Saves every matching row, not only those on the page. */
function ExportCsv({ screen, fields }: { screen: ScreenRequest | undefined; fields: FieldInfo[] }) {
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  const save = async () => {
    if (!screen) return;
    setState('busy');
    try {
      const { first, rows } = await fetchAllRows(screen);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([toCsv(rows, first, fields)], { type: 'text/csv;charset=utf-8' }));
      link.download = csvName(new Date());
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000); // Some browsers only then begin to save it.
      setState('ready');
    } catch {
      setState('failed');
    }
  };
  return (
    <Button disabled={state === 'busy'} onClick={save}>
      <Download aria-hidden /> {state === 'failed' ? 'Export failed. Try again' : 'Export CSV'}
    </Button>
  );
}

/** What the API says instead of an answer. A field without data is no mistake, so it gets the milder colour. */
export function Refusal({ errors }: { errors: ApiError[] }) {
  const noData = errors.every((error) => error.code === 'FIELD_NOT_AVAILABLE');
  const { data: labels } = useUniverses(); // A refusal has none of its own.
  return (
    <section aria-label="Results">
      <div className="p-4 pb-3">
        <Banner tone={noData ? 'warn' : 'bad'} title={noData ? 'The query did not run: it needs data that is not loaded' : 'The query did not run'} data-testid="refusal">
          <ul className="space-y-1">
            {errors.map((error, i) => (
              <li key={i}>
                {'position' in error && !noData && `At position ${error.position}: `}
                {error.message} {error.suggestion && <span className="opacity-85">{sentence(error.suggestion)}</span>}
              </li>
            ))}
          </ul>
        </Banner>
      </div>
      <p className="px-4 text-[13px] text-ink-2">No stock was tested, so there are no rows.</p>
      {labels && <SmallPrint labels={labels} />}
    </section>
  );
}

const Figure = ({ name, children, className }: { name: string; children: ReactNode; className?: string }) => (
  <div className={cn('min-w-0', className)}>
    <dt className="text-[11px] text-ink-2">{name}</dt>
    <dd className="font-medium">{children}</dd>
  </div>
);

/**
 * How many stocks lack what. A stock without a line in the export lacks every
 * fundamental figure, so it counts once under that reason. Blank cells and
 * figures from prices are counted field by field.
 */
function missingData({ missing_data, missing_data_reasons }: ScreenAnswer['excluded'], fields: FieldInfo[]): string[] {
  const names = Object.keys(missing_data);
  const [accounts, prices] = [true, false].map((wanted) => names.filter((name) => (fieldNamed(fields, name)?.source === 'Fundamental') === wanted)) as [string[], string[]];
  const byReason = new Map<string, { field: string; count: number }[]>();
  for (const field of accounts) for (const [reason, count] of Object.entries(missing_data_reasons[field]!)) byReason.set(reason, [...(byReason.get(reason) ?? []), { field, count }]);
  const inWords = [...byReason].map(([reason, all]) => {
    const what = reason.charAt(0).toUpperCase() + reason.slice(1);
    return /export$/.test(reason) && !reason.includes('blank') ? `${what}: ${formatCount(Math.max(...all.map(({ count }) => count)))}` : `${what}: ${all.map(({ field, count }) => `${field} ${formatCount(count)}`).join(', ')}`;
  });
  return [...prices.map((field) => `${field}: ${formatCount(missing_data[field]!)}`), ...inWords];
}

/** The counts of the API, under its own names. */
function Summary({ answer, fields }: { answer: ScreenAnswer; fields: FieldInfo[] }) {
  const { excluded } = answer;
  const missing = missingData(excluded, fields);
  const fundamentals = usesFundamentals(answer, fields) ? answer.fundamentals : null;
  const untested = answer.universe.stocks - answer.total_tested;
  return (
    <div className="space-y-2 bg-surface px-4 py-3" data-testid="summary">
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
      <dl className="flex flex-wrap items-start gap-x-6 gap-y-2">
        <Figure name="Universe">
          <span className="leading-6" data-testid="universe">{universeLabel(answer.universe)}</span>
        </Figure>
        <Figure name="Total matched">
          <span className="text-base font-semibold" data-testid="total-matched">{formatCount(answer.total_matched)}</span>
        </Figure>
        <Figure name="Total tested">
          <span className="text-base" data-testid="total-tested">{formatCount(answer.total_tested)}</span>
        </Figure>
        <Figure name="Excluded: stale">
          <span className="text-base" data-testid="excluded-stale">{formatCount(excluded.stale)}</span>
        </Figure>
        <Figure name="Excluded: missing data">
          <span className="leading-6" data-testid="excluded-missing">{missing.length === 0 ? 'None' : missing.join(' · ')}</span>
        </Figure>
        <Figure name="Took">
          <span className="leading-6">{answer.took_ms} ms</span>
        </Figure>
      </dl>
      {/* A list of its own, so that both dates stay together on a narrow page. */}
      <dl className={cn('flex flex-wrap items-start gap-x-6 gap-y-2', !fundamentals && 'sm:ml-auto sm:text-right')}>
        <Figure name="Prices as of">
          <span className="text-base font-semibold" data-testid="data-as-of">{formatDate(answer.data_as_of)}</span> <Badge className="align-[2px]">EOD</Badge>
        </Figure>
        {fundamentals && (
          <Figure name="Fundamentals as of">
            <span className="text-base font-semibold" data-testid="fundamentals-as-of">{formatDate(fundamentals.as_of)}</span>{' '}
            <Badge tone={fundamentals.synthetic ? 'warn' : 'plain'} className="align-[2px] font-semibold">{fundamentals.badge}</Badge>
          </Figure>
        )}
      </dl>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
      <details className="text-[13px] open:w-full">
        <summary className="w-fit rounded text-ink-2 hover:text-ink">How this was interpreted</summary>
        <p className="mt-1 rounded-md bg-hover px-2.5 py-1.5 font-mono text-xs break-words" data-testid="canonical">{answer.query_canonical}</p>
      </details>
      {untested > 0 && (
        <details className="text-[13px] open:w-full">
          <summary className="w-fit rounded text-ink-2 hover:text-ink">Why {plural(untested, 'stock was', 'stocks were')} not tested</summary>
          <ul className="mt-1 max-h-56 space-y-1 overflow-y-auto rounded-md bg-hover px-2.5 py-1.5 text-xs">
            {excluded.details.map(({ reason, symbols }) => (
              <li key={reason}>
                <span className="text-ink-2">{withReadableDates(reason)}:</span> {symbols.join(', ')}
              </li>
            ))}
          </ul>
        </details>
      )}
      </div>
      {answer.warnings.length > 0 && (
        <ul className="space-y-0.5 text-xs text-ink-2">
          {answer.warnings.map((warning) => (
            <li key={warning} className="flex gap-1.5">
              <Info aria-hidden className="mt-px size-3.5 shrink-0" />
              {withReadableDates(warning)}.
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Where the numbers come from and what they must not be used for. Always in sight below the results. */
export function SmallPrint({ labels, className }: { labels: Labels; className?: string }) {
  const { members_known_since, note } = labels.survivorship_bias;
  const { fundamentals } = labels;
  return (
    <footer className={cn('space-y-1 px-4 py-3 text-xs text-ink-2', className)}>
      <p data-testid="survivorship">
        <span className="font-medium text-ink">Index members known only from {formatDate(members_known_since)}.</span> {withReadableDates(note.replace(/^[^.]*\. /, ''))}
      </p>
      {labels.sources.map(({ provider, as_of_date, first_fetched_at, last_fetched_at }) => (
        <p key={provider}>
          Source: {provider}, end-of-day prices of {formatDate(as_of_date)}, fetched {formatMoment(first_fetched_at)} to {formatMoment(last_fetched_at)}.
        </p>
      ))}
      {fundamentals && (
        <p data-testid="fundamentals-source">
          {fundamentals.synthetic ? <span className="font-medium text-warn">SYNTHETIC FIXTURE: the fundamentals are made up. Do not use them for decisions.</span> : `Fundamentals: ${fundamentals.source} of ${formatDate(fundamentals.as_of)}, ${plural(fundamentals.stocks, 'stock')}. They stay as they are until the next export.`}
        </p>
      )}
      <p>{labels.disclaimer}</p>
    </footer>
  );
}

/** Wide enough for the heading and for the longest number of its kind, such as 1,23,456.70 or 12,34,56,789. */
const widthOf = (title: string, field: FieldInfo | undefined): number => Math.max(field?.name === 'Credit rating' ? 0 : ({ text: 260, shares: 116, price: 104, 'Rs cr': 116 }[field?.unit ?? 'text'] ?? 84), 34 + title.length * 6.7);

function columnsOf(answer: ScreenAnswer, fields: FieldInfo[], isPhone: boolean, onSort: (sort: Sort) => void, onOpenStock: (symbol: string) => void): Column<Row>[] {
  const { sort } = answer;
  const sortable = (name: string, first: Sort['direction']) => ({
    ...(sort.field === name && { sorted: sort.direction }),
    onSort: () => onSort({ field: name, direction: sort.field !== name ? first : sort.direction === 'desc' ? 'asc' : 'desc' }),
  });
  const number: Column<Row> = { id: '#', title: '#', width: isPhone ? 38 : 46, align: 'right', cell: (_, i) => <span className="text-ink-2">{i + 1}</span> };
  const symbol: Column<Row> = { id: 'Symbol', title: 'Symbol', width: isPhone ? 140 : 168, pinned: true, ...sortable('Symbol', 'asc'), cell: (row) => <SymbolCell row={row} onOpen={onOpenStock} /> };
  const about: Column<Row>[] = [
    { id: 'Company Name', title: 'Company', width: 212, ...sortable('Company Name', 'asc'), cell: (row) => <span title={row.company ?? undefined}>{row.company}</span> },
    { id: 'Sector', title: 'Sector label', hint: 'What a condition such as Sector = Healthcare tests. Not the members of an index', width: 156, ...sortable('Sector', 'asc'), cell: (row) => row.sector },
  ];
  const figures = answer.columns.filter((name) => !FIRST_COLUMNS.includes(name)).map((name): Column<Row> => {
      const field = fieldNamed(fields, name);
      const isText = field?.type === 'text';
      const title = field ? columnTitle(field) : name;
      return {
        id: name,
        title,
        hint: field && hintOf(field),
        width: widthOf(title, field),
        align: isText ? 'left' : 'right',
        ...(name !== 'Index' && sortable(name, isText ? 'asc' : 'desc')), // A list of names has no order.
        cell: (row) => <ValueCell value={row.values[name] ?? null} field={field ?? { unit: 'text' }} />,
      };
    });
  return isPhone ? [number, symbol, ...figures, ...about] : [number, symbol, ...about, ...figures]; // A phone has room for one more column, and that should be a figure.
}

/** Changes are green or red as well as signed. A distance from the high is not good or bad news. */
function ValueCell({ value, field }: { value: FieldValue; field: Pick<FieldInfo, 'unit' | 'sign'> }) {
  const shown = formatValue(value, field);
  if (value === null) return <span aria-label="No value" className="text-ink-2">{shown}</span>;
  const isChange = field.sign === 'change' && typeof value === 'number';
  return <span title={Array.isArray(value) ? shown : undefined} className={cn(isChange && value > 0 && 'text-up', isChange && value < 0 && 'text-down')}>{shown}</span>;
}

function SymbolCell({ row, onOpen }: { row: Row; onOpen: (symbol: string) => void }) {
  return (
    <span className="flex items-center gap-1.5">
      <button type="button" onClick={() => onOpen(row.symbol)} className="min-w-0 truncate rounded font-medium text-link hover:underline">
        {row.symbol}
      </button>
      {row.stale && <Badge tone="warn" title={row.as_of_date ? `Its newest price is from ${formatDate(row.as_of_date)}` : undefined}>{row.as_of_date ? `Stale ${formatDate(row.as_of_date).replace(/ \d{4}$/, '')}` : 'No price'}</Badge>}
      {row.notes.length > 0 && <Notes symbol={row.symbol} notes={row.notes} />}
    </span>
  );
}

/** The API's remarks on one stock, such as a split that changed its older prices. */
function Notes({ symbol, notes }: { symbol: string; notes: string[] }) {
  return (
    <Popover
      label={`Notes on ${symbol}`}
      className="w-80 p-3"
      trigger={
        <button type="button" aria-label={`Notes on ${symbol}`} className="shrink-0 rounded p-0.5 text-ink-2 hover:text-ink">
          <Info className="size-3.5" />
        </button>
      }
    >
      <ul className="space-y-2 text-[13px]">
        {notes.map((note) => (
          <li key={note}>{withReadableDates(note)}.</li>
        ))}
      </ul>
    </Popover>
  );
}
