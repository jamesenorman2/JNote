import { useCallback, useRef, useState } from 'react';

/**
 * Wrap an async click handler so a second click while it is running is ignored, and the button can show "busy".
 *   const [save, saving] = useAction(async () => {...});   <button disabled={saving} onClick={save}>
 */
export function useAction<A extends unknown[]>(fn: (...args: A) => Promise<unknown>): [(...args: A) => Promise<void>, boolean] {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const run = useCallback(async (...args: A) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await fnRef.current(...args);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return [run, busy];
}
