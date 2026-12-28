'use client';
import { useState, type KeyboardEvent } from 'react';
import type { FieldInfo } from '../../api/types.ts';
import { suggestAt, type Suggestion } from './suggest.ts';

export interface SuggestionList {
  items: Suggestion[];
  more: number;
  /** The one that Enter and Tab take, or -1. */
  active: number;
  /** Call it after every change of the text. */
  open: (cursor: number) => void;
  close: () => void;
  take: (item: Suggestion) => void;
  /** Whether the key was meant for the list, and has done its work. */
  onKey: (event: KeyboardEvent) => boolean;
}

/** The list below the query while a name is being typed. `replace` puts a text in the place of the letters. */
export function useSuggestions(text: string, fields: FieldInfo[] | undefined, replace: (text: string, start: number, end: number) => void): SuggestionList {
  const [cursor, setCursor] = useState<number>();
  const [moved, setMoved] = useState<number>();
  const found = cursor === undefined || !fields ? undefined : suggestAt(text, cursor, fields);
  const items = found?.items ?? [];
  const canTake = items.flatMap((item, i) => (item.unavailable ? [] : i));
  const active = moved ?? (found && !found.isComplete ? (canTake[0] ?? -1) : -1);

  const close = () => setCursor(undefined);
  const take = (item: Suggestion) => {
    if (!found || cursor === undefined || item.unavailable) return;
    replace(item.text + (item.unit && cursor === text.length ? ' ' : ''), found.start, cursor);
    close();
  };
  const move = (by: number) => {
    const place = canTake.indexOf(active);
    setMoved(canTake[place < 0 ? (by > 0 ? 0 : canTake.length - 1) : (place + by + canTake.length) % canTake.length]);
  };
  const onKey = (event: KeyboardEvent) => {
    if (items.length === 0 || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (/^(ArrowLeft|ArrowRight|Home|End|PageUp|PageDown)$/.test(event.key)) {
      close(); // The cursor leaves the word, and the key does what it always does.
      return false;
    }
    if (event.key === 'Escape') close();
    else if (event.key === 'ArrowDown' && canTake.length > 0) move(1);
    else if (event.key === 'ArrowUp' && canTake.length > 0) move(-1);
    else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && active >= 0) take(items[active]!);
    else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };
  const open = (at: number) => {
    setCursor(at);
    setMoved(undefined);
  };
  return { items, more: found?.more ?? 0, active, open, close, take, onKey };
}
