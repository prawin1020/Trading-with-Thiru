'use client';
import { Copy, Pencil, Play, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import type { SavedScreenInfo } from '../../api/types.ts';
import { errorsOf, useMatchCount, useScreenChanges, useScreens, useUniverses } from '../api.ts';
import { TableSkeleton } from '../data-table.tsx';
import { BLANK, formatCount, formatMoment } from '../format.ts';
import { Button } from '../kit/controls.tsx';
import { universeLabel } from '../labels.ts';
import { Refusal, SmallPrint } from '../results.tsx';
import { FIRST_SCREEN, writeState } from '../screen-state.ts';
import { DeleteDialog, EditDialog, StateBadge, stateOf } from '../screener/saved-screens.tsx';
import { Skeleton } from '../shadcn/skeleton.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../shadcn/table.tsx';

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
  const cell = 'px-3 align-top whitespace-normal';
  return (
    <div role="region" aria-label={label} tabIndex={0} className="rounded-md border border-line bg-surface">
      <Table className="min-w-[960px]">
        <TableHeader className="text-xs">
          <TableRow className="border-line hover:bg-transparent">
            <TableHead className="h-9 px-3 text-ink-2 w-60">Name</TableHead>
            <TableHead className="h-9 px-3 text-ink-2 w-44">Universe</TableHead>
            <TableHead className="h-9 px-3 text-ink-2">Query</TableHead>
            <TableHead className="h-9 px-3 text-ink-2 w-20 text-right">Matched</TableHead>
            <TableHead className="h-9 px-3 text-ink-2 w-40">Updated</TableHead>
            <TableHead className="h-9 px-3 text-ink-2 w-72">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {screens.map((screen) => (
            <TableRow key={screen.id} className="border-line">
              <TableCell className={cell}>
                <span className="block font-medium">{screen.name}</span>
                <StateBadge screen={screen} />
              </TableCell>
              <TableCell className={cell}>{universeOf(screen.universe)}</TableCell>
              <TableCell className={`${cell} font-mono text-xs leading-5 break-words`}>{screen.query}</TableCell>
              <TableCell className={`${cell} text-right tabular-nums`}>
                <Matched screen={screen} />
              </TableCell>
              <TableCell className={`${cell} text-ink-2`}>{screen.prebuilt ? BLANK : formatMoment(screen.updated_at)}</TableCell>
              <TableCell className={cell}>
                <span className="flex flex-wrap justify-end gap-1">
                  <Button asChild size="xs">
                    <Link href={`/screener${writeState({ ...FIRST_SCREEN, ...stateOf(screen) })}`} aria-label={`Run ${screen.name}`}>
                      <Play aria-hidden /> Run
                    </Link>
                  </Button>
                  <Button variant="ghost" size="xs" aria-label={`Clone ${screen.name}`} disabled={clone.isPending} onClick={() => clone.mutate(screen.id)}>
                    <Copy aria-hidden /> Clone
                  </Button>
                  {onEdit && (
                    <Button variant="ghost" size="xs" aria-label={`Edit ${screen.name}`} onClick={() => onEdit(screen)}>
                      <Pencil aria-hidden /> Edit
                    </Button>
                  )}
                  {onDelete && (
                    <Button variant="ghost" size="xs" className="text-bad" aria-label={`Delete ${screen.name}`} onClick={() => onDelete(screen)}>
                      <Trash2 aria-hidden /> Delete
                    </Button>
                  )}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** How many stocks the screen finds on the newest prices. */
function Matched({ screen }: { screen: SavedScreenInfo }) {
  const { data: count, error } = useMatchCount(screen);
  if (!screen.runnable) return <span aria-label="Not known yet">{BLANK}</span>;
  if (error) return <span title={errorsOf(error)[0]!.message}>{BLANK}</span>;
  if (count !== undefined) return formatCount(count);
  return (
    <>
      <span className="sr-only">Counting</span>
      <Skeleton aria-hidden className="ml-auto h-3 w-8 motion-reduce:animate-none" />
    </>
  );
}
