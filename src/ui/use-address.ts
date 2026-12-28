'use client';
import { useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

export type Go<State> = (change: Partial<State>, how?: 'push' | 'replace') => boolean;

/**
 * Keeps the state of a page in its address. So a copied link, a reload and the
 * Back button all bring back the same page. `go` gives false if nothing changed.
 */
export function useAddress<State extends object>(read: (params: Pick<URLSearchParams, 'get'>) => State, write: (state: State) => string): [State, Go<State>] {
  const params = useSearchParams();
  const state = useMemo(() => read(params), [params, read]);
  const go = useCallback<Go<State>>(
    (change, how = 'push') => {
      // From the address and not from `state`, which can be a step behind when two changes follow each other quickly.
      const now = read(new URLSearchParams(window.location.search));
      const search = write({ ...now, ...change });
      if (search === write(now)) return false;
      // Next.js follows both of these without asking the server for the page again.
      window.history[how === 'push' ? 'pushState' : 'replaceState'](null, '', window.location.pathname + search);
      return true;
    },
    [read, write],
  );
  return [state, go];
}
