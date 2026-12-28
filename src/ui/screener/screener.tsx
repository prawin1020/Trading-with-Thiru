'use client';
import { Blocks, Columns3, Download, Info, Library, Link2, Save } from 'lucide-react';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SavedScreenInfo } from '../../api/types.ts';
import { errorsOf, fetchAllRows, useFields, useScreen, useScreenChanges, useScreens, useUniverses, type ScreenRequest } from '../api.ts';
import { toCsv } from '../csv.ts';
import { Button, Checkbox } from '../kit/controls.tsx';
import { Drawer, Popover } from '../kit/overlays.tsx';
import { intersectionNote } from '../labels.ts';
import { Results } from '../results.tsx';
import { readState, writeState, type ScreenState } from '../screen-state.ts';
import { StockDrawer } from '../stock/stock-drawer.tsx';
import { useAddress, type Go } from '../use-address.ts';
import { Builder } from './builder.tsx';
import { FieldList } from './field-list.tsx';
import { QueryBox } from './query-box.tsx';
import { DetailsDialog } from './save-dialog.tsx';
import { findSaved, SavedScreens, StateBadge, stateOf } from './saved-screens.tsx';
import { UniverseSelect } from './universe-select.tsx';
import { useDraft } from './use-draft.ts';

const requestOf = ({ query, universe, columns, sort, limit, includeStale }: ScreenState): ScreenRequest => ({ query, universe, columns, sort, limit, includeStale });

/** Whether the page still shows what was saved. */
const isUnchanged = (saved: SavedScreenInfo, { query, universe, columns, sort, limit }: ScreenState) =>
  JSON.stringify([saved.query, saved.universe, saved.columns, saved.sort, saved.limit]) === JSON.stringify([query, universe, columns, sort, limit]);

export function Screener() {
  const [state, go] = useAddress(readState, writeState);
  const draft = useDraft(state.query);
  const { data: known } = useFields();
  const { data: universes } = useUniverses();
  const { data: saved } = useScreens();
  const client = useQueryClient();
  const [building, setBuilding] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  const screen = findSaved(saved?.screens, state.screen);
  const edited = draft.text !== state.query;
  const run = (change: Partial<ScreenState> = {}) => {
    // The limit of a saved screen belongs to its query, and a new one starts without it.
    const isNew = go({ query: draft.text, ...(edited && { limit: null }), ...change });
    if (!isNew) void client.invalidateQueries({ queryKey: ['screen'] }); // The same query once more, perhaps after a sync.
  };
  const open = (chosen: SavedScreenInfo) => {
    setBrowsing(false);
    draft.setText(chosen.query); // Also when it is the query that ran last, and the text was edited since.
    go(stateOf(chosen));
  };

  const universe = universes?.universes.find(({ id }) => id === state.universe);
  const note = universe && draft.tree && intersectionNote(universe, draft.tree);

  return (
    <div className="flex min-h-0 flex-1">
      <aside aria-label="Saved screens" className="hidden w-72 shrink-0 overflow-y-auto border-r border-line bg-surface lg:block">
        <SavedScreens open={state.screen} onOpen={open} />
      </aside>
      <Drawer side="left" open={browsing} onOpenChange={setBrowsing} title="Screens">
        <SavedScreens open={state.screen} onOpen={open} />
      </Drawer>

      <main className="flex min-w-0 flex-1 flex-col lg:overflow-y-auto">
        <div className="space-y-2.5 p-3 sm:p-4">
          <div className="flex min-h-8 flex-wrap items-center gap-2">
            <Button className="lg:hidden" onClick={() => setBrowsing(true)}>
              <Library aria-hidden /> Screens
            </Button>
            <h1 className="text-[15px] font-semibold">{screen?.name ?? 'Screener'}</h1>
            {screen && screen.query === state.query && <StateBadge screen={screen} />}
            {screen && !isUnchanged(screen, state) && <span className="text-[13px] text-ink-2">changed since it was opened</span>}
            {screen?.description && <p className="w-full text-[13px] text-ink-2 sm:w-auto">{screen.description}.</p>}
          </div>
          <QueryBox draft={draft} fields={known?.fields} onRun={run}>
            <div className="flex flex-wrap items-center gap-2">
              {universes && <UniverseSelect universes={universes.universes} value={state.universe} onChange={(id) => run({ universe: id })} className="w-full sm:w-72" />}
              <ColumnsPicker state={state} go={go} />
              <Button aria-expanded={building} aria-controls="builder" onClick={() => setBuilding(!building)}>
                <Blocks aria-hidden /> Builder
              </Button>
              <label className="flex h-8 items-center gap-2 px-1 text-[13px]">
                <Checkbox checked={state.includeStale} onCheckedChange={(checked) => go({ includeStale: checked === true })} />
                Include stale
              </label>
              <span className="flex flex-wrap gap-2 sm:ml-auto">
                <SaveButton state={{ ...state, query: draft.text }} screen={screen} onSaved={open} />
                <CopyLink />
                <ExportCsv key={JSON.stringify(requestOf(state))} screen={requestOf(state)} />
              </span>
            </div>
            {building && (
              // Until the text has been read, the builder shows the query before it. A change to that would undo what was typed.
              <div id="builder" inert={!draft.isRead} className="mt-2.5 border-t border-line pt-2.5">
                {draft.tree === undefined || !known ? <p className="text-[13px] text-ink-2">{draft.errors.length > 0 && 'The text above has a mistake. The builder shows the query again as soon as that is corrected.'}</p> : <Builder tree={draft.tree} fields={known.fields} onChange={draft.setTree} />}
              </div>
            )}
          </QueryBox>
          {note && (
            <p className="flex gap-1.5 text-[13px] text-ink-2" data-testid="intersection">
              <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
              {note}
            </p>
          )}
        </div>
        <div className="flex min-h-[28rem] flex-1 flex-col border-t border-line bg-page">
          <Results screen={requestOf(state)} onSort={(sort) => go({ sort })} onOpenStock={(stock) => go({ stock })} onShowAll={() => go({ limit: null })}>
            {edited && <p className="border-b border-line bg-accent-wash px-4 py-1.5 text-[13px] text-accent">The query above was edited. These are still the results of the last run.</p>}
          </Results>
        </div>
      </main>
      <StockDrawer symbol={state.stock} onClose={() => go({ stock: null })} />
    </div>
  );
}

/** Which columns the table has. Until one is chosen, the API picks those that fit the query. */
function ColumnsPicker({ state, go }: { state: ScreenState; go: Go<ScreenState> }) {
  const { data: known } = useFields();
  const { data } = useScreen(requestOf(state));
  const columns = state.columns ?? data?.pages[0]?.columns ?? []; // None are known while the query is refused.
  if (!known) return null;
  const choosable = known.fields.filter(({ name }) => !['Symbol', 'Company Name', 'Sector'].includes(name)); // Every row has these.
  const toggle = (name: string) => {
    const next = columns.includes(name) ? columns.filter((column) => column !== name) : [...columns, name];
    go({ columns: next.length > 0 ? next : null }, 'replace');
  };
  return (
    <Popover
      label="Columns"
      className="flex flex-col"
      trigger={
        <Button>
          <Columns3 aria-hidden /> Columns {columns.length > 0 && `(${columns.length})`}
        </Button>
      }
    >
      <FieldList multiple fields={choosable} selected={columns} onSelect={toggle} />
      <p className="flex items-center gap-3 border-t border-line px-3 py-2 text-xs text-ink-2">
        {state.columns ? (
          <Button look="ghost" className="-ml-2 h-7 px-2 text-xs" onClick={() => go({ columns: null }, 'replace')}>
            Back to the columns that fit the query
          </Button>
        ) : (
          'Chosen to fit the query. Tick any to choose for yourself.'
        )}
      </p>
    </Popover>
  );
}

function SaveButton({ state, screen, onSaved }: { state: ScreenState; screen: SavedScreenInfo | undefined; onSaved: (screen: SavedScreenInfo) => void }) {
  const [asking, setAsking] = useState(false);
  const { create, update } = useScreenChanges();
  const { query, universe, columns, sort, limit } = state;
  const parts = { query, universe, columns, sort, limit };
  const canUpdate = screen && !screen.prebuilt && !isUnchanged(screen, state);
  return (
    <>
      {canUpdate && (
        <Button disabled={update.isPending} onClick={() => update.mutate({ id: screen.id, ...parts }, { onSuccess: onSaved })}>
          <Save aria-hidden /> Save
        </Button>
      )}
      <Button onClick={() => setAsking(true)}>
        {!canUpdate && <Save aria-hidden />} Save as
      </Button>
      {update.error && <span role="alert" className="self-center text-[13px] text-bad">{errorsOf(update.error)[0]!.message}</span>}
      {asking && (
        <DetailsDialog
          title="Save the screen"
          action="Save"
          busy={create.isPending}
          errors={create.error ? errorsOf(create.error) : []}
          onSubmit={(details) =>
            create.mutate({ ...details, ...parts }, {
              onSuccess: (created) => {
                setAsking(false);
                onSaved(created);
              },
            })
          }
          onClose={() => {
            setAsking(false);
            create.reset();
          }}
        />
      )}
    </>
  );
}

function CopyLink() {
  const [text, setText] = useState('Copy link');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setText('Copied');
    } catch {
      setText('Copy it from the address bar'); // The browser can forbid it.
    }
    setTimeout(() => setText('Copy link'), 3_000);
  };
  return (
    <Button onClick={copy}>
      <Link2 aria-hidden /> <span aria-live="polite">{text}</span>
    </Button>
  );
}

/** Saves every matching row, not only those on the page. */
function ExportCsv({ screen }: { screen: ScreenRequest }) {
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  const save = async () => {
    setState('busy');
    try {
      const { first, rows } = await fetchAllRows(screen);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([toCsv(rows, first.columns, first)], { type: 'text/csv;charset=utf-8' }));
      link.download = `screen-${first.universe.id.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${first.data_as_of}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000); // Some browsers only then begin to save it.
      setState('ready');
    } catch {
      setState('failed'); // The results below say why.
    }
  };
  return (
    <Button disabled={state === 'busy'} onClick={save}>
      <Download aria-hidden /> {state === 'failed' ? 'Nothing to export' : 'Export CSV'}
    </Button>
  );
}

