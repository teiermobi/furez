import { useEffect } from 'react';

const leaving = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Whoever leaves a page has seen what is new on it: calls `seen` then, if there is anything. React mounts twice while
 * developing, so only the end counts.
 */
export function useSeen(page: string, seen: (() => void) | undefined): void {
  useEffect(() => {
    clearTimeout(leaving.get(page));
    if (!seen) return;
    return () => {
      leaving.set(page, setTimeout(seen, 0));
    };
  }, [page, seen]);
}
