'use client';
import { Command } from 'cmdk';
import { Check, Search } from 'lucide-react';
import type { FieldInfo } from '../../api/types.ts';
import { grouped } from '../field-groups.ts';
import { cn } from '../kit/cn.ts';
import { Badge } from '../kit/controls.tsx';
import { Tooltip } from '../kit/overlays.tsx';

/** Low enough to open below its button on a usual screen, so that the table stays in sight. */
export const LIST_HEIGHT = 'max-h-[min(24rem,42dvh)]';

interface Props {
  fields: FieldInfo[];
  selected: readonly string[];
  onSelect: (name: string) => void;
  /** Shows boxes to tick, since several can be chosen. */
  multiple?: boolean;
}

/**
 * Every field that the API knows, in groups and with a box to search. A field
 * without data cannot be chosen. It stays in its group, grey and with the API's
 * reason, so that nobody wonders where it is.
 */
export function FieldList({ fields, selected, onSelect, multiple }: Props) {
  const heading = '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-2';
  const item = (field: FieldInfo) => {
    const chosen = selected.includes(field.name);
    const reason = field.unavailable_because;
    const content = (
      <span className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5">
        {multiple ? (
          <span aria-hidden className={cn('flex size-4 shrink-0 items-center justify-center rounded border border-line-2', chosen && 'border-accent bg-accent text-on-accent', reason && 'bg-hover')}>
            {chosen && <Check className="size-3" strokeWidth={3} />}
          </span>
        ) : (
          <Check aria-hidden className={cn('size-4 shrink-0 text-accent', !chosen && 'invisible')} />
        )}
        <span className="min-w-0 flex-1 truncate">{field.name}</span>
        {chosen && <span className="sr-only">, chosen</span>}
        {reason ? <Badge>{reason}</Badge> : <span className="text-[11px] text-ink-2">{field.unit}</span>}
      </span>
    );
    return (
      <Command.Item
        key={field.name}
        value={field.name}
        keywords={field.aliases}
        disabled={reason !== undefined}
        onSelect={() => onSelect(field.name)}
        className={cn('flex rounded text-[13px]', reason ? 'cursor-not-allowed text-ink-2 opacity-70' : 'cursor-pointer data-[selected=true]:bg-hover')}
      >
        {reason ? <Tooltip text={`${reason}.${field.meaning ? ` ${field.meaning}.` : ''}`}>{content}</Tooltip> : content}
      </Command.Item>
    );
  };

  return (
    <Command label="Fields" className={cn('flex w-[24rem] max-w-full flex-col', LIST_HEIGHT)}>
      <div className="flex items-center gap-2 border-b border-line px-3">
        <Search aria-hidden className="size-4 text-ink-2" />
        <Command.Input placeholder="Search fields, such as RSI or PE" className="h-10 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-2" />
      </div>
      <Command.List label="Fields" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
        <Command.Empty className="px-2 py-6 text-center text-[13px] text-ink-2">No field is called that.</Command.Empty>
        {grouped(fields).map((group) => (
          <Command.Group key={group.name} heading={group.name} className={heading}>
            {group.fields.map(item)}
          </Command.Group>
        ))}
      </Command.List>
    </Command>
  );
}
