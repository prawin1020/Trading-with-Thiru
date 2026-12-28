'use client';
import { Copy, Pencil, Play, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import type { SavedScreenInfo } from '../../api/types.ts';
import { errorsOf, useMatchCount, useScreenChanges, useScreens, useUniverses } from '../api.ts';
import { TableSkeleton } from '../data-table.tsx';
import { BLANK, formatCount, formatMoment } from '../format.ts';
import { Button, buttonLook } from '../kit/controls.tsx';
import { universeLabel } from '../labels.ts';
import { Refusal, SmallPrint } from '../results.tsx';
import { FIRST_SCREEN, writeState } from '../screen-state.ts';
import { DeleteDialog, EditDialog, StateBadge, stateOf } from '../screener/saved-screens.tsx';

/** Every saved screen with what it finds today. */
export function MyScreens() {
  const { data, error } = useScreens();
  const { data: labels } = useUniverses();
  const [editing, setEditing] = useState<SavedScreenInfo>();
  const [deleting, setDeleting] = useState<SavedScreenInfo>();
  if (error) return <Refusal errors={errorsOf(error)} />;
  if (!data) return <TableSkeleton label="Loading the screens" />;
  const own = data.screens.filter((screen) => !screen.prebuilt);
  return (
    <main className="space-y-6 p-3 sm:p-4">
      <div className="space-y-2">
        <h1 className="text-[15px] font-semibold">
          My Screens
        </h1>
        {own.length > 0 ? <ScreensTable label="My screens" screens={own} onEdit={setEditing} onDelete={setDeleting} /> : <p className="rounded-md border border-line bg-surface px-4 py-6 text-[13px] text-ink-2">None yet. Save one in the Screener, or clone one of those below.</p>}
      </div>
      <div className="space-y-2">
        <h2 className="text-[15px] font-semibold">
          Pre-built screens
        </h2>
        <p className="text-[13px] text-ink-2">They stay as they are. Clone one to change it.</p>
        <ScreensTable label="Pre-built screens" screens={data.screens.filter((screen) => screen.prebuilt)} />
      </div>
      {labels && <SmallPrint labels={labels} className="px-0 py-0" />}
      {editing && <EditDialog screen={editing} screens={data.screens} onClose={() => setEditing(undefined)} />}
      {deleting && <DeleteDialog screen={deleting} onClose={() => setDeleting(undefined)} />}
    </main>
  );
}

function ScreensTable({ label, screens, onEdit, onDelete }: { label: string; screens: SavedScreenInfo[]; onEdit?: (screen: SavedScreenInfo) => void; onDelete?: (screen: SavedScreenInfo) => void }) {
  const { data: universes } = useUniverses();
  const { clone } = useScreenChanges();
  const universeOf = (id: string) => {
    const universe = universes?.universes.find((one) => one.id === id);
    return universe ? universeLabel(universe) : id;
  };
  const head = 'px-3 py-2 font-medium';
  const cell = 'border-t border-line px-3 py-2 align-top';
  return (
    <div role="region" aria-label={label} tabIndex={0} className="relative overflow-x-auto rounded-md border border-line bg-surface">
      <table className="w-full min-w-[960px] text-[13px]">
        <thead className="text-left text-xs text-ink-2">
          <tr>
            <th className={`${head} w-60`}>Name</th>
            <th className={`${head} w-44`}>Universe</th>
            <th className={head}>Query</th>
            <th className={`${head} w-20 text-right`}>Matched</th>
            <th className={`${head} w-40`}>Updated</th>
            <th className={`${head} w-72`}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {screens.map((screen) => (
            <tr key={screen.id}>
              <td className={cell}>
                <span className="block font-medium">{screen.name}</span>
                <StateBadge screen={screen} />
              </td>
              <td className={cell}>{universeOf(screen.universe)}</td>
              <td className={`${cell} font-mono text-xs leading-5 break-words`}>{screen.query}</td>
              <td className={`${cell} text-right tabular-nums`}>
                <Matched screen={screen} />
              </td>
              <td className={`${cell} text-ink-2`}>{screen.prebuilt ? BLANK : formatMoment(screen.updated_at)}</td>
              <td className={cell}>
                <span className="flex flex-wrap justify-end gap-1">
                  <Link href={`/screener${writeState({ ...FIRST_SCREEN, ...stateOf(screen) })}`} aria-label={`Run ${screen.name}`} className={buttonLook('outline', SMALL)}>
                    <Play aria-hidden /> Run
                  </Link>
                  <Button look="ghost" className={SMALL} aria-label={`Clone ${screen.name}`} disabled={clone.isPending} onClick={() => clone.mutate(screen.id)}>
                    <Copy aria-hidden /> Clone
                  </Button>
                  {onEdit && (
                    <Button look="ghost" className={SMALL} aria-label={`Edit ${screen.name}`} onClick={() => onEdit(screen)}>
                      <Pencil aria-hidden /> Edit
                    </Button>
                  )}
                  {onDelete && (
                    <Button look="ghost" className={`${SMALL} text-bad`} aria-label={`Delete ${screen.name}`} onClick={() => onDelete(screen)}>
                      <Trash2 aria-hidden /> Delete
                    </Button>
                  )}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SMALL = 'h-7 px-2 text-xs [&_svg]:size-3.5';

/** How many stocks the screen finds on the newest prices. */
function Matched({ screen }: { screen: SavedScreenInfo }) {
  const { data: count, error } = useMatchCount(screen);
  if (!screen.runnable) return <span aria-label="Not known yet">{BLANK}</span>;
  if (error) return <span title={errorsOf(error)[0]!.message}>{BLANK}</span>;
  return count === undefined ? <span aria-label="Counting" className="inline-block h-2.5 w-8 animate-pulse rounded bg-line motion-reduce:animate-none" /> : formatCount(count);
}
