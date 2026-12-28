'use client';
import { useState } from 'react';
import type { ApiError, SavedScreenInfo } from '../../api/types.ts';
import { Banner, Button, Input } from '../kit/controls.tsx';
import { Dialog } from '../kit/overlays.tsx';
import { DialogFooter } from '../shadcn/dialog.tsx';
import { Textarea } from '../shadcn/textarea.tsx';

interface Details {
  name: string;
  description: string | null;
  query?: string;
}

interface Props {
  title: string;
  action: string;
  /** What is there already. With a query, that can be changed too. */
  start?: Details & { id?: number };
  /** All saved screens, to warn about a name in use. */
  screens: SavedScreenInfo[];
  busy: boolean;
  errors: ApiError[];
  onSubmit: (details: Details) => void;
  onClose: () => void;
}

/** Asks for the name of a screen, and for a few words about it if wanted. */
export function DetailsDialog({ title, action, start, screens, busy, errors, onSubmit, onClose }: Props) {
  const [name, setName] = useState(start?.name ?? '');
  const [description, setDescription] = useState(start?.description ?? '');
  const [query, setQuery] = useState(start?.query);
  const same = (text: string) => text.trim().toLowerCase();
  const namesake = screens.find((screen) => screen.id !== start?.id && same(screen.name) === same(name));
  return (
    <Dialog open onOpenChange={onClose} title={title}>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit({ name, description: description.trim() || null, ...(query !== undefined && { query }) });
        }}
      >
        <label className="block space-y-1 text-[13px]">
          <span className="font-medium">Name</span>
          <Input required maxLength={100} autoFocus value={name} onChange={(event) => setName(event.target.value)} className="w-full" />
        </label>
        {namesake && (
          <p role="status" className="rounded-md border border-warn-line bg-warn-wash px-2.5 py-1.5 text-[13px] text-warn">
            There is already a {namesake.prebuilt ? 'pre-built screen' : 'screen'} called "{namesake.name}". You will have two of that name.
          </p>
        )}
        <label className="block space-y-1 text-[13px]">
          <span className="font-medium">Description</span> <span className="text-ink-2">(optional)</span>
          <Textarea maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} />
        </label>
        {query !== undefined && (
          <label className="block space-y-1 text-[13px]">
            <span className="font-medium">Query</span>
            <Textarea required spellCheck={false} value={query} onChange={(event) => setQuery(event.target.value)} className="font-mono md:text-xs" />
          </label>
        )}
        {errors.length > 0 && (
          <Banner tone="bad" title="It could not be saved">
            {errors.map((error, i) => (
              <p key={i}>
                {error.message}. {error.suggestion}
              </p>
            ))}
          </Banner>
        )}
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="default" disabled={busy || name.trim() === ''}>
            {action}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
