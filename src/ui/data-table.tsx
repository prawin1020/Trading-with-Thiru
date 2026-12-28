'use client';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { cn } from './kit/cn.ts';
import { useStored } from './kit/use-stored.ts';
import { Skeleton } from './shadcn/skeleton.tsx';

export interface Column<T> {
  id: string;
  title: string;
  /** Shown when the pointer rests on the heading. */
  hint?: string;
  width: number;
  align?: 'left' | 'right';
  /** Stays in sight while the rest scrolls sideways. */
  pinned?: boolean;
  sorted?: 'asc' | 'desc';
  onSort?: () => void;
  cell: (row: T, position: number) => ReactNode;
}

interface Props<T> {
  /** Read out by screen readers. */
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Does the same as the first button in the row, which is the way for the keyboard. */
  onRowClick?: (row: T) => void;
  /** New rows are on their way. The old ones stay, but pale. */
  busy?: boolean;
  className?: string;
}

export type Density = 'compact' | 'comfortable';
const ROW_HEIGHT: Record<Density, number> = { compact: 26, comfortable: 36 };

/** How close the rows of every table stand. The browser remembers it. */
export function useDensity(): [Density, (density: Density) => void] {
  const [stored, store] = useStored('density');
  return [stored === 'comfortable' ? stored : 'compact', store];
}

/** Draws only the rows in sight, so that a few hundred of them scroll smoothly. */
export function DataTable<T>({ caption, columns, rows, rowKey, onRowClick, busy, className }: Props<T>) {
  const box = useRef<HTMLDivElement>(null);
  const [density] = useDensity();
  const height = ROW_HEIGHT[density];
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => box.current, estimateSize: () => height, overscan: 12 });
  useEffect(() => {
    virtual.measure();
  }, [virtual, height]);
  const visible = virtual.getVirtualItems();
  const above = visible[0]?.start ?? 0;
  const below = virtual.getTotalSize() - (visible.at(-1)?.end ?? 0);
  const pinned = 'sticky left-0 z-10 border-r border-line';
  const click = (event: MouseEvent<HTMLTableRowElement>, row: T) => {
    if (!onRowClick || (event.target as Element).closest('button, a, input') || window.getSelection()?.toString()) return; // They do something of their own, or text was being selected.
    event.currentTarget.querySelector('button')?.focus(); // So that the focus is back here once whatever opens is closed.
    onRowClick(row);
  };

  return (
    <div ref={box} className={cn('relative overflow-auto overscroll-x-contain', className)} tabIndex={0} role="region" aria-label={caption}>
      <table aria-rowcount={rows.length + 1} aria-busy={busy} className="w-full table-fixed border-separate border-spacing-0 text-[13px] tabular-nums" style={{ minWidth: columns.reduce((sum, { width }) => sum + width, 0) }}>
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          {columns.map(({ id, width }) => (
            <col key={id} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr aria-rowindex={1}>
            {columns.map(({ id, title, hint, align, pinned: isPinned, sorted, onSort }) => (
              <th
                key={id}
                scope="col"
                title={hint}
                aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}
                className={cn('sticky top-0 z-10 h-8 border-b border-line-2 bg-surface px-2.5 text-left text-xs font-medium text-ink-2', align === 'right' && 'text-right', isPinned && `${pinned} z-20`)}
              >
                {onSort ? (
                  <button type="button" onClick={onSort} className={cn('flex w-full items-center gap-1 rounded hover:text-ink', align === 'right' && 'flex-row-reverse', sorted && 'text-ink')}>
                    <span className="truncate">{title}</span>
                    {sorted === 'asc' ? <ArrowUp aria-hidden className="size-3.5 shrink-0" /> : sorted === 'desc' ? <ArrowDown aria-hidden className="size-3.5 shrink-0" /> : null}
                  </button>
                ) : (
                  <span className="block truncate">{title}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={cn('transition-opacity', busy && 'opacity-50')}>
          {above > 0 && <tr aria-hidden style={{ height: above }} />}
          {visible.map(({ index }) => {
            const row = rows[index]!;
            return (
              <tr key={rowKey(row)} aria-rowindex={index + 2} onClick={(event) => click(event, row)} className={cn('group', onRowClick && 'cursor-pointer')} style={{ height }}>
                {columns.map(({ id, align, pinned: isPinned, cell }) => (
                  <td key={id} className={cn('truncate border-b border-line bg-surface px-2.5 group-hover:bg-hover', align === 'right' && 'text-right', isPinned && pinned)}>
                    {cell(row, index)}
                  </td>
                ))}
              </tr>
            );
          })}
          {below > 0 && <tr aria-hidden style={{ height: below }} />}
        </tbody>
      </table>
    </div>
  );
}

/** The place of a table that is on its way, in its size, so that nothing jumps when it comes. */
export function TableSkeleton({ label, rows = 14 }: { label: string; rows?: number }) {
  const [density] = useDensity();
  return (
    <div role="status" className="border-y border-line bg-surface" data-testid="skeleton">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="flex items-center gap-6 border-b border-line px-3 last:border-b-0" style={{ height: ROW_HEIGHT[density] }}>
          {[96, 170, 120, 70, 60, 60, 70].map((width, k) => (
            <Skeleton key={k} className="h-2.5 motion-reduce:animate-none" style={{ width }} />
          ))}
        </div>
      ))}
    </div>
  );
}
