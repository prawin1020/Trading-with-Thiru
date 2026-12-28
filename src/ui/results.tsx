'use client';
import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ApiError, FieldInfo, FieldValue, Labels, Row, ScreenAnswer, Sort } from '../api/types.ts';
import { errorsOf, fieldNamed, useFields, useScreen, useUniverses, type ScreenRequest } from './api.ts';
import { DataTable, type Column } from './data-table.tsx';
import { formatCount, formatDate, formatMoment, formatValue, plural, withReadableDates } from './format.ts';
import { cn } from './kit/cn.ts';
import { Badge, Banner, Button } from './kit/controls.tsx';
import { Popover } from './kit/overlays.tsx';
import { useMedia } from './kit/use-media.ts';

interface Props {
  screen: ScreenRequest;
  onSort: (sort: Sort) => void;
  onOpenStock: (symbol: string) => void;
  /** Shows the rows beyond the limit of a saved screen. */
  onShowAll?: () => void;
  /** Stands above the counts, for example to say that the query was edited since. */
  children?: ReactNode;
}

/** Runs a screen and shows all there is to know about the result. The numbers are the API's own. */
export function Results({ screen, onSort, onOpenStock, onShowAll, children }: Props) {
  const { data, error, isFetching, isPlaceholderData, isFetchingNextPage, fetchNextPage, hasNextPage } = useScreen(screen);
  const { data: known } = useFields();
  const isPhone = useMedia('(max-width: 639px)');
  const answer = data?.pages.at(-1);
  // After an error, old rows would look like an answer to the new query.
  if (error) return <Refusal errors={errorsOf(error)} />;
  if (!answer || !known) return <p className="p-6 text-[13px] text-ink-2">Running the query…</p>;

  const rows = data!.pages.flatMap((page) => page.rows);
  const rest = answer.total_matched - rows.length;
  return (
    <section aria-label="Results" className="flex min-h-0 flex-1 flex-col">
      {children}
      <Summary answer={answer} />
      {rows.length > 0 ? (
        <DataTable caption="Matching stocks" columns={columnsOf(answer, known.fields, isPhone, onSort, onOpenStock)} rows={rows} rowKey={(row) => row.symbol} busy={isFetching && isPlaceholderData} className="max-h-[85dvh] min-h-72 flex-1 border-y border-line lg:max-h-none" />
      ) : (
        <p className="border-y border-line bg-surface px-4 py-10 text-center text-[13px] text-ink-2">{answer.total_tested === 0 ? 'No stock could be tested, so this says nothing about the query.' : `None of the ${plural(answer.total_tested, 'stock')} tested matches.`}</p>
      )}
      {rest > 0 && (
        <p className="flex items-center gap-3 border-b border-line bg-surface px-4 py-2 text-[13px] text-ink-2">
          {formatCount(rows.length)} of {plural(answer.total_matched, 'match', 'matches')} shown.
          {hasNextPage ? (
            <Button disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>
              Show {formatCount(Math.min(rest, answer.limit))} more
            </Button>
          ) : (
            screen.limit !== null && onShowAll && <Button onClick={onShowAll}>Show all</Button>
          )}
        </p>
      )}
      <SmallPrint labels={answer} />
    </section>
  );
}

/** What the API says instead of an answer. A field without data is no mistake, so it gets the milder colour. */
export function Refusal({ errors }: { errors: ApiError[] }) {
  const noData = errors.every((error) => error.code === 'FIELD_NOT_AVAILABLE');
  const { data: labels } = useUniverses(); // A refusal has none of its own.
  return (
    <section aria-label="Results">
      <div role="alert" className="p-4 pb-3">
        <Banner tone={noData ? 'warn' : 'bad'} title={noData ? 'The query did not run: it needs data that is not loaded' : 'The query did not run'} data-testid="refusal">
          <ul className="space-y-1">
            {errors.map((error, i) => (
              <li key={i}>
                {error.message} {error.suggestion && <span className="opacity-85">{error.suggestion}.</span>}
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

/** The counts of the API, under its own names. */
function Summary({ answer }: { answer: ScreenAnswer }) {
  const { excluded } = answer;
  const missing = Object.entries(excluded.missing_data);
  const untested = answer.universe.stocks - answer.total_tested;
  return (
    <div className="space-y-2 bg-surface px-4 py-3" data-testid="summary">
      <dl className="flex flex-wrap items-start gap-x-6 gap-y-2 text-[13px]">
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
          <span className="leading-6" data-testid="excluded-missing">{missing.length === 0 ? 'None' : missing.map(([field, count]) => `${field}: ${formatCount(count)}`).join(' · ')}</span>
        </Figure>
        <Figure name="Took">
          <span className="leading-6">{answer.took_ms} ms</span>
        </Figure>
        <Figure name="Data as of" className="sm:ml-auto sm:text-right">
          <span className="text-base font-semibold" data-testid="data-as-of">{formatDate(answer.data_as_of)}</span> <Badge className="align-[2px]">EOD</Badge>
        </Figure>
      </dl>
      <details className="text-[13px]">
        <summary className="w-fit rounded text-ink-2 hover:text-ink">How this was interpreted</summary>
        <p className="mt-1 rounded-md bg-hover px-2.5 py-1.5 font-mono text-xs break-words" data-testid="canonical">{answer.query_canonical}</p>
      </details>
      {untested > 0 && (
        <details className="text-[13px]">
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
export function SmallPrint({ labels }: { labels: Labels }) {
  const { members_known_since, note } = labels.survivorship_bias;
  return (
    <footer className="space-y-1 px-4 py-3 text-xs text-ink-2">
      <p data-testid="survivorship">
        <span className="font-medium text-ink">Index members known only from {formatDate(members_known_since)}.</span> {withReadableDates(note.replace(/^[^.]*\. /, ''))}
      </p>
      {labels.sources.map(({ provider, as_of_date, first_fetched_at, last_fetched_at }) => (
        <p key={provider}>
          Source: {provider}, end-of-day prices of {formatDate(as_of_date)}, fetched {formatMoment(first_fetched_at)} to {formatMoment(last_fetched_at)}.
        </p>
      ))}
      <p>{labels.disclaimer}</p>
    </footer>
  );
}

const FIRST_COLUMNS = ['Symbol', 'Company Name', 'Sector'];

/** Wide enough for the heading and for the longest number of its kind, such as 1,23,456.70 or 12,34,56,789. */
const widthOf = (name: string, unit: string | undefined): number => Math.max({ text: 260, shares: 124, price: 112, 'Rs cr': 124 }[unit ?? 'text'] ?? 92, 40 + name.length * 6.7);

function columnsOf(answer: ScreenAnswer, fields: FieldInfo[], isPhone: boolean, onSort: (sort: Sort) => void, onOpenStock: (symbol: string) => void): Column<Row>[] {
  const { sort } = answer;
  const sortable = (name: string, first: Sort['direction']) => ({
    ...(sort.field === name && { sorted: sort.direction }),
    onSort: () => onSort({ field: name, direction: sort.field !== name ? first : sort.direction === 'desc' ? 'asc' : 'desc' }),
  });
  const symbol: Column<Row> = { id: 'Symbol', title: 'Symbol', width: isPhone ? 140 : 168, pinned: true, ...sortable('Symbol', 'asc'), cell: (row) => <SymbolCell row={row} onOpen={onOpenStock} /> };
  const about: Column<Row>[] = [
    { id: 'Company Name', title: 'Company', width: 212, ...sortable('Company Name', 'asc'), cell: (row) => <span title={row.company ?? undefined}>{row.company}</span> },
    { id: 'Sector', title: 'Sector label', hint: 'What a condition such as Sector = Healthcare tests. Not the members of an index', width: 156, ...sortable('Sector', 'asc'), cell: (row) => row.sector },
  ];
  const figures = answer.columns.filter((name) => !FIRST_COLUMNS.includes(name)).map((name): Column<Row> => {
      const field = fieldNamed(fields, name);
      const isText = field?.type === 'text';
      return {
        id: name,
        title: name,
        hint: [field?.meaning, field && !isText ? `Unit: ${field.unit}` : ''].filter(Boolean).join('. '),
        width: widthOf(name, field?.unit),
        align: isText ? 'left' : 'right',
        ...(name !== 'Index' && sortable(name, isText ? 'asc' : 'desc')), // A list of names has no order.
        cell: (row) => <ValueCell value={row.values[name] ?? null} field={field ?? { name, unit: 'text' }} />,
      };
    });
  return isPhone ? [symbol, ...figures, ...about] : [symbol, ...about, ...figures]; // A phone has room for one more column, and that should be a figure.
}

/** Changes are green or red as well as signed. A distance from the high is not good or bad news. */
function ValueCell({ value, field }: { value: FieldValue; field: Pick<FieldInfo, 'name' | 'unit'> }) {
  const shown = formatValue(value, field);
  if (value === null) return <span aria-label="No value" className="text-ink-2">{shown}</span>;
  const isChange = /^(Return|RS) /.test(field.name) && typeof value === 'number';
  return <span title={Array.isArray(value) ? shown : undefined} className={cn(isChange && value > 0 && 'text-up', isChange && value < 0 && 'text-down')}>{shown}</span>;
}

function SymbolCell({ row, onOpen }: { row: Row; onOpen: (symbol: string) => void }) {
  return (
    <span className="flex items-center gap-1.5">
      <button type="button" onClick={() => onOpen(row.symbol)} className="min-w-0 truncate rounded font-medium text-accent hover:underline">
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
