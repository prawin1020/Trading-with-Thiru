'use client';
import { ArrowDown, ArrowUp, Columns3, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useFields } from '../api.ts';
import { FIRST_COLUMNS, type Columns } from '../columns.ts';
import { cn } from '../kit/cn.ts';
import { Button } from '../kit/controls.tsx';
import { Popover } from '../kit/overlays.tsx';
import { FieldList, LIST_HEIGHT } from './field-list.tsx';

interface Props {
  columns: Columns;
  /** Null goes back to the usual columns. */
  onChange: (columns: string[] | null) => void;
}

/** Which columns the table has, and in which order. */
export function ColumnsPicker({ columns: { shown = [], areChosen }, onChange }: Props) {
  const { data: known } = useFields();
  if (!known) return null;
  const choosable = known.fields.filter(({ name }) => !FIRST_COLUMNS.includes(name)); // Every row has these.
  const toggle = (name: string) => {
    const next = shown.includes(name) ? shown.filter((column) => column !== name) : [...shown, name];
    onChange(next.length > 0 ? next : null);
  };
  return (
    <Popover
      label="Columns"
      className="flex max-h-[var(--radix-popover-content-available-height)] flex-col overflow-y-auto sm:max-h-none sm:flex-row sm:overflow-visible"
      trigger={
        <Button>
          <Columns3 aria-hidden /> Columns ({shown.length})
        </Button>
      }
    >
      <FieldList multiple fields={choosable} selected={shown} onSelect={toggle} />
      <div className={cn('flex w-full flex-col border-t border-line sm:w-60 sm:border-t-0 sm:border-l', LIST_HEIGHT, 'max-sm:max-h-none')}>
        <h2 className="px-3 pt-3 pb-1.5 text-[11px] font-medium text-ink-2">Shown, in this order</h2>
        <Order names={shown} onChange={onChange} onRemove={toggle} />
        <p className="mt-auto border-t border-line px-3 py-2 text-xs text-ink-2">
          {areChosen ? (
            <Button look="ghost" className="-ml-2 h-7 px-2 text-xs" onClick={() => onChange(null)}>
              Back to the usual columns
            </Button>
          ) : (
            'The usual columns and the fields of the query. Your own choice is remembered.'
          )}
        </p>
      </div>
    </Popover>
  );
}

function Order({ names, onChange, onRemove }: { names: string[]; onChange: (names: string[]) => void; onRemove: (name: string) => void }) {
  const list = useRef<HTMLOListElement>(null);
  const [moved, setMoved] = useState<{ name: string; by: number }>();
  // The browser drops the focus from a line that changes its place. It belongs on the same button there.
  useEffect(() => {
    if (moved) list.current?.querySelector<HTMLButtonElement>(`[data-name="${CSS.escape(moved.name)}"] [data-by="${moved.by}"]`)?.focus();
  }, [moved, names]);
  const move = (i: number, by: number) => {
    const name = names[i]!;
    onChange(names.with(i, names[i + by]!).with(i + by, name));
    setMoved({ name, by });
  };
  const button = 'flex size-6 shrink-0 items-center justify-center rounded text-ink-2 hover:bg-line hover:text-ink aria-disabled:opacity-30';
  return (
    <ol ref={list} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
      {names.map((name, i) => (
        <li key={name} data-name={name} className="flex items-center rounded pl-1.5 text-[13px] hover:bg-hover">
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <button type="button" data-by={-1} aria-label={`Move ${name} up`} aria-disabled={i === 0} onClick={() => i > 0 && move(i, -1)} className={button}>
            <ArrowUp className="size-3.5" />
          </button>
          <button type="button" data-by={1} aria-label={`Move ${name} down`} aria-disabled={i === names.length - 1} onClick={() => i < names.length - 1 && move(i, 1)} className={button}>
            <ArrowDown className="size-3.5" />
          </button>
          <button type="button" aria-label={`Remove ${name}`} onClick={() => onRemove(name)} className={button}>
            <X className="size-3.5" />
          </button>
        </li>
      ))}
    </ol>
  );
}
