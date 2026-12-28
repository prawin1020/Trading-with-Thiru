'use client';
import { useSyncExternalStore } from 'react';

/** Whether a media query holds now. It follows a turned phone or a change to dark mode. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
