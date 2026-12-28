'use client';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { cn } from './kit/cn.ts';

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
  /** New rows are on their way. The old ones stay, but pale. */
  busy?: boolean;
  className?: string;
}

const ROW_HEIGHT = 34;

/** Draws only the rows in sight, so that a few hundred of them scroll smoothly. */
export function DataTable<T>({ caption, columns, rows, rowKey, busy, className }: Props<T>) {
  const box = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => box.current, estimateSize: () => ROW_HEIGHT, overscan: 12 });
  const visible = virtual.getVirtualItems();
  const above = visible[0]?.start ?? 0;
  const below = virtual.getTotalSize() - (visible.at(-1)?.end ?? 0);
  const pinned = 'sticky left-0 z-10 border-r border-line';

  return (
    <div ref={box} className={cn('overflow-auto overscroll-x-contain', className)} tabIndex={0} role="region" aria-label={caption}>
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
                className={cn('sticky top-0 z-10 h-9 border-b border-line-2 bg-surface px-3 text-left text-xs font-medium text-ink-2', align === 'right' && 'text-right', isPinned && `${pinned} z-20`)}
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
              <tr key={rowKey(row)} aria-rowindex={index + 2} className="group" style={{ height: ROW_HEIGHT }}>
                {columns.map(({ id, align, pinned: isPinned, cell }) => (
                  <td key={id} className={cn('truncate border-b border-line bg-surface px-3 group-hover:bg-hover', align === 'right' && 'text-right', isPinned && pinned)}>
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
