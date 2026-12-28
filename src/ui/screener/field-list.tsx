'use client';
import { Check } from 'lucide-react';
import type { FieldInfo } from '../../api/types.ts';
import { grouped } from '../field-groups.ts';
import { cn } from '../kit/cn.ts';
import { Badge } from '../kit/controls.tsx';
import { Tooltip } from '../kit/overlays.tsx';
import { hintOf } from '../labels.ts';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '../shadcn/command.tsx';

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
  const item = (field: FieldInfo) => {
    const chosen = selected.includes(field.name);
    const reason = field.unavailable_because;
    const content = (
      <span className={cn('flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5', reason && 'pointer-events-auto cursor-not-allowed')}>
        {multiple ? (
          <span aria-hidden className={cn('flex size-4 shrink-0 items-center justify-center rounded border border-line-2', chosen && 'border-link bg-link text-page', reason && 'bg-hover')}>
            {chosen && <Check className="size-3 text-page" strokeWidth={3} />}
          </span>
        ) : (
          <Check aria-hidden className={cn('size-4 shrink-0 text-link', !chosen && 'invisible')} />
        )}
        <span className="min-w-0 flex-1 truncate">{field.name}</span>
        {chosen && <span className="sr-only">, chosen</span>}
        {reason ? (
          <Badge>{reason}</Badge>
        ) : (
          <>
            {field.label && <Badge>{field.label}</Badge>}
            <span className="text-[11px] text-ink-2">{field.unit}</span>
          </>
        )}
      </span>
    );
    return (
      <CommandItem key={field.name} value={field.name} keywords={field.aliases} disabled={reason !== undefined} onSelect={() => onSelect(field.name)} className="p-0">
        {reason || field.label || field.formula ? <Tooltip text={`${reason ? `${reason}. ` : ''}${hintOf(field)}.`}>{content}</Tooltip> : content}
      </CommandItem>
    );
  };

  return (
    <Command label="Fields" className={cn('h-auto w-[24rem] max-w-full rounded-none bg-transparent', LIST_HEIGHT)}>
      <CommandInput placeholder="Search fields, such as RSI or PE" />
      <CommandList label="Fields" className="relative max-h-none min-h-0 flex-1 overscroll-contain">
        <CommandEmpty>No field is called that.</CommandEmpty>
        {grouped(fields).map((group) => (
          <CommandGroup key={group.name} heading={group.name}>
            {group.fields.map(item)}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}
