'use client';
import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import type { SavedScreenInfo } from '../../api/types.ts';
import { errorsOf, useScreenChanges, useScreens, useUniverses } from '../api.ts';
import { cn } from '../kit/cn.ts';
import { Badge, Button } from '../kit/controls.tsx';
import { Dialog, Menu, MenuItem } from '../kit/overlays.tsx';
import { DialogFooter } from '../shadcn/dialog.tsx';
import { universeLabel } from '../labels.ts';
import { FIRST_SCREEN, type ScreenState } from '../screen-state.ts';
import { DetailsDialog } from './save-dialog.tsx';

/** What a click on a saved screen puts on the page. */
export const stateOf = ({ id, slug, query, universe, columns, sort, limit }: SavedScreenInfo): Partial<ScreenState> => ({ screen: slug ?? String(id), query, universe, columns, sort, limit, includeStale: false });

export const findSaved = (screens: SavedScreenInfo[] | undefined, key: string | null) => screens?.find(({ id, slug }) => key !== null && (slug === key || String(id) === key));

/** Whether a screen is less than its name promises. Shown wherever the name is. */
export function StateBadge({ screen }: { screen: SavedScreenInfo }) {
  const { data: labels } = useUniverses();
  const { fields_without_data: missing } = screen;
  if (!screen.runnable) return <Badge tone="warn" title={`Needs ${missing.join(', ')}`}>{labels && !labels.fundamentals ? 'Needs an import of fundamentals' : `No data for ${missing.join(', ')}`}</Badge>;
  if (screen.pending === null) return null;
  const field = /^[^<>=!]+/.exec(screen.pending)![0].trim(); // "Market Cap" of "Market Cap > 1000"
  return <Badge tone="warn" title={`Left out for now: ${screen.pending}`}>Modified: {field} condition pending an import of fundamentals</Badge>;
}

export function SavedScreens({ open, onOpen }: { open: string | null; onOpen: (screen: SavedScreenInfo) => void }) {
  const { data, error } = useScreens();
  const { data: universes } = useUniverses();
  const [editing, setEditing] = useState<SavedScreenInfo>();
  const [deleting, setDeleting] = useState<SavedScreenInfo>();
  const { clone } = useScreenChanges();
  if (error) return <p className="p-4 text-[13px] text-bad">{errorsOf(error)[0]!.message}</p>;
  if (!data) return null;
  const current = findSaved(data.screens, open);
  const own = data.screens.filter((screen) => !screen.prebuilt);
  const universeOf = (screen: SavedScreenInfo) => (screen.universe === FIRST_SCREEN.universe ? undefined : universes?.universes.find(({ id }) => id === screen.universe));
  const item = (screen: SavedScreenInfo) => (
    <li key={screen.id} className={cn('group relative rounded-md border border-transparent hover:bg-hover', screen === current && 'border-line-2 bg-hover')}>
      <button type="button" aria-current={screen === current || undefined} onClick={() => onOpen(screen)} className="block w-full space-y-1 rounded-md px-2.5 py-2 pr-9 text-left">
        <span className="block text-[13px] font-medium">{screen.name}</span>
        <StateBadge screen={screen} />
        <span className="block font-mono text-[11px] leading-4 break-words text-ink-2">{screen.query}</span>
        {universeOf(screen) && <span className="block text-[11px] leading-4 text-ink-2">On {universeLabel(universeOf(screen)!)}</span>}
      </button>
      <Menu
        trigger={
          <button type="button" aria-label={`More for ${screen.name}`} className="absolute top-1.5 right-1.5 rounded p-1 text-ink-2 hover:bg-line hover:text-ink">
            <Ellipsis className="size-4" />
          </button>
        }
      >
        <MenuItem onSelect={() => clone.mutate(screen.id, { onSuccess: onOpen })}>Clone</MenuItem>
        {!screen.prebuilt && <MenuItem onSelect={() => setEditing(screen)}>Edit</MenuItem>}
        {!screen.prebuilt && (
          <MenuItem variant="destructive" onSelect={() => setDeleting(screen)}>
            Delete
          </MenuItem>
        )}
      </Menu>
    </li>
  );
  const heading = 'px-2.5 pb-1 text-xs font-medium text-ink-2';
  return (
    <div className="space-y-4 p-2.5">
      <section aria-labelledby="own-screens">
        <h2 id="own-screens" className={heading}>
          My screens
        </h2>
        {own.length > 0 ? <ul className="space-y-0.5">{own.map(item)}</ul> : <p className="px-2.5 text-[13px] text-ink-2">None yet. Save one, or clone one of those below.</p>}
      </section>
      <section aria-labelledby="prebuilt-screens">
        <h2 id="prebuilt-screens" className={heading}>
          Pre-built screens
        </h2>
        <ul className="space-y-0.5">{data.screens.filter((screen) => screen.prebuilt).map(item)}</ul>
      </section>

      {editing && <EditDialog screen={editing} screens={data.screens} onClose={() => setEditing(undefined)} />}
      {deleting && <DeleteDialog screen={deleting} onClose={() => setDeleting(undefined)} />}
    </div>
  );
}

export function EditDialog({ screen, screens, onClose }: { screen: SavedScreenInfo; screens: SavedScreenInfo[]; onClose: () => void }) {
  const { update } = useScreenChanges();
  const { id, name, description, query } = screen;
  return <DetailsDialog title="Edit the screen" action="Save" start={{ id, name, description, query }} screens={screens} busy={update.isPending} errors={update.error ? errorsOf(update.error) : []} onSubmit={(details) => update.mutate({ id, ...details }, { onSuccess: onClose })} onClose={onClose} />;
}

export function DeleteDialog({ screen, onClose }: { screen: SavedScreenInfo; onClose: () => void }) {
  const { remove } = useScreenChanges();
  return (
    <Dialog open onOpenChange={onClose} title={`Delete "${screen.name}"?`} description="This cannot be undone. The stocks and prices stay as they are.">
      <DialogFooter>
        <Button onClick={onClose}>Keep it</Button>
        <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(screen.id, { onSuccess: onClose })}>
          Delete
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
