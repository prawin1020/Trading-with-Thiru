'use client';
import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();

/** Null until something is stored, and wherever the browser refuses to store anything. */
export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** A choice that the browser remembers. */
export function useStored(key: string): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      window.addEventListener('storage', changed); // Another window of the app made the choice.
      return () => {
        listeners.delete(changed);
        window.removeEventListener('storage', changed);
      };
    },
    () => readStored(key),
    () => null,
  );
  const write = (next: string | null) => {
    try {
      if (next === null) localStorage.removeItem(key);
      else localStorage.setItem(key, next);
    } catch {
      return; // Then the choice lasts only for this page.
    }
    for (const changed of listeners) changed();
  };
  return [value, write];
}
