'use client';
import { useState } from 'react';
import type { ApiError } from '../../api/types.ts';
import { Banner, Button, Input, inputLook } from '../kit/controls.tsx';
import { cn } from '../kit/cn.ts';
import { Dialog } from '../kit/overlays.tsx';

interface Details {
  name: string;
  description: string | null;
}

interface Props {
  title: string;
  action: string;
  start?: Details;
  busy: boolean;
  errors: ApiError[];
  onSubmit: (details: Details) => void;
  onClose: () => void;
}

/** Asks for the name of a screen, and for a few words about it if wanted. */
export function DetailsDialog({ title, action, start, busy, errors, onSubmit, onClose }: Props) {
  const [name, setName] = useState(start?.name ?? '');
  const [description, setDescription] = useState(start?.description ?? '');
  return (
    <Dialog open onOpenChange={onClose} title={title}>
      <form
        className="mt-4 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit({ name, description: description.trim() || null });
        }}
      >
        <label className="block space-y-1 text-[13px]">
          <span className="font-medium">Name</span>
          <Input required maxLength={100} autoFocus value={name} onChange={(event) => setName(event.target.value)} className="w-full" />
        </label>
        <label className="block space-y-1 text-[13px]">
          <span className="font-medium">Description</span> <span className="text-ink-2">(optional)</span>
          <textarea rows={2} maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} className={cn(inputLook, 'h-auto w-full py-1.5')} />
        </label>
        {errors.length > 0 && (
          <Banner tone="bad" title="It could not be saved">
            {errors.map((error, i) => (
              <p key={i}>
                {error.message}. {error.suggestion}
              </p>
            ))}
          </Banner>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" look="primary" disabled={busy || name.trim() === ''}>
            {action}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
