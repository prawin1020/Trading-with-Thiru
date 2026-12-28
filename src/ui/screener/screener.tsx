'use client';
import { Blocks, Info, Library, Link2, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SavedScreenInfo } from '../../api/types.ts';
import { errorsOf, useFields, useScreenChanges, useScreens, useUniverses, type ScreenRequest } from '../api.ts';
import { useColumns } from '../columns.ts';
import { rememberScreen, takeInserted } from '../handover.ts';
import { Button } from '../kit/controls.tsx';
import { CopyButton } from '../kit/copy-button.tsx';
import { Drawer } from '../kit/overlays.tsx';
import { intersectionNote } from '../labels.ts';
import { Results } from '../results.tsx';
import { readState, writeState, type ScreenState } from '../screen-state.ts';
import { Checkbox } from '../shadcn/checkbox.tsx';
import { StockDrawer } from '../stock/stock-drawer.tsx';
import { useAddress } from '../use-address.ts';
import { Builder } from './builder.tsx';
import { ColumnsPicker } from './columns-picker.tsx';
import { QueryBox } from './query-box.tsx';
import { DetailsDialog } from './save-dialog.tsx';
import { findSaved, SavedScreens, StateBadge, stateOf } from './saved-screens.tsx';
import { UniverseSelect } from './universe-select.tsx';
import { useDraft } from './use-draft.ts';

/** Whether the page still shows what was saved. */
const isUnchanged = (saved: SavedScreenInfo, { query, universe, columns, sort, limit }: ScreenState) =>
  JSON.stringify([saved.query, saved.universe, saved.columns, saved.sort, saved.limit]) === JSON.stringify([query, universe, columns, sort, limit]);

export function Screener() {
  const [state, go] = useAddress(readState, writeState);
  const draft = useDraft(state.query);
  const columns = useColumns(state);
  const { data: known } = useFields();
  const { data: universes } = useUniverses();
  const { data: saved } = useScreens();
  const client = useQueryClient();
  const [building, setBuilding] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  const { setText } = draft;
  useEffect(() => {
    const inserted = takeInserted(); // From the page of all fields.
    if (inserted) setText(inserted);
  }, [setText]);
  useEffect(() => {
    rememberScreen(writeState({ ...state, stock: null }), draft.text);
  }, [state, draft.text]);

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

  const chooseColumns = (chosen: string[] | null) => {
    columns.remember(chosen);
    go({ columns: chosen }, 'replace');
  };
  // Columns that this browser remembers belong into whatever leaves it: a link or a saved screen.
  const kept = { ...state, columns: columns.areChosen && columns.shown ? columns.shown : null };
  const { query, sort, limit, includeStale } = state;
  const request: ScreenRequest | undefined = columns.shown && { query, universe: state.universe, columns: columns.shown, sort, limit, includeStale };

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
              <Button aria-expanded={building} aria-controls="builder" onClick={() => setBuilding(!building)}>
                <Blocks aria-hidden /> Builder
              </Button>
              <span className="flex flex-wrap gap-2 sm:ml-auto">
                <SaveButton state={{ ...kept, query: draft.text }} canUpdate={screen !== undefined && !screen.prebuilt && !isUnchanged(screen, { ...state, query: draft.text })} screen={screen} screens={saved?.screens ?? []} onSaved={open} />
                <CopyButton text={() => window.location.origin + window.location.pathname + writeState({ ...kept, stock: null })} icon={<Link2 aria-hidden />}>
                  Copy link
                </CopyButton>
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
          <Results
            screen={request}
            onSort={(sort) => go({ sort })}
            onOpenStock={(stock) => go({ stock })}
            onShowAll={() => go({ limit: null })}
            toolbar={
              <>
                <ColumnsPicker columns={columns} onChange={chooseColumns} />
                <label className="flex h-8 items-center gap-2 px-1 text-[13px]">
                  <Checkbox checked={state.includeStale} onCheckedChange={(checked) => go({ includeStale: checked === true })} />
                  Include stale
                </label>
              </>
            }
          >
            {edited && <p className="border-b border-line bg-link-wash px-4 py-1.5 text-[13px] text-link">The query above was edited. These are still the results of the last run.</p>}
          </Results>
        </div>
      </main>
      <StockDrawer symbol={state.stock} onClose={() => go({ stock: null })} />
    </div>
  );
}

interface SaveProps {
  /** What is to be saved. */
  state: ScreenState;
  /** Whether the open screen is one's own and was changed. */
  canUpdate: boolean;
  screen: SavedScreenInfo | undefined;
  screens: SavedScreenInfo[];
  onSaved: (screen: SavedScreenInfo) => void;
}

function SaveButton({ state, canUpdate, screen, screens, onSaved }: SaveProps) {
  const [asking, setAsking] = useState(false);
  const { create, update } = useScreenChanges();
  const { query, universe, columns, sort, limit } = state;
  const parts = { query, universe, columns, sort, limit };
  return (
    <>
      {canUpdate && screen && (
        <Button disabled={update.isPending} onClick={() => update.mutate({ id: screen.id, ...parts }, { onSuccess: onSaved })}>
          <Save aria-hidden /> Save changes
        </Button>
      )}
      <Button onClick={() => setAsking(true)}>
        {canUpdate ? 'Save as new' : (
          <>
            <Save aria-hidden /> Save screen
          </>
        )}
      </Button>
      {update.error && <span role="alert" className="self-center text-[13px] text-bad">{errorsOf(update.error)[0]!.message}</span>}
      {asking && (
        <DetailsDialog
          title="Save the screen"
          action="Save"
          screens={screens}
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
