import { useCallback, useEffect, useState } from 'react';
import { learn, useApp } from '../state/library';

export type HintId = 'swipe' | 'hold' | 'reset';

/** The page comes to rest first. */
const WAIT_MS = 1200;
const READ_MS = 5000;

/** A hint that is given once: until it has been read, or somebody does what it says. */
export function useHint(id: HintId, when: boolean): { shown: boolean; done: () => void } {
  const known = useApp((state) => state.preferences.hinted.includes(id));
  const [due, setDue] = useState(false);
  const wanted = when && !known;
  useEffect(() => {
    if (!wanted) return;
    const come = setTimeout(() => {
      setDue(true);
    }, WAIT_MS);
    const go = setTimeout(() => {
      learn(id);
    }, WAIT_MS + READ_MS);
    return () => {
      clearTimeout(come);
      clearTimeout(go);
      setDue(false);
    };
  }, [wanted, id]);
  const done = useCallback(() => {
    learn(id);
  }, [id]);
  return { shown: due && wanted, done };
}
