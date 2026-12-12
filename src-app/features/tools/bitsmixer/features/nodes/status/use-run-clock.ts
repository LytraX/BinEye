/**
 * The time of a node's run, for what shows only once the run has lasted.
 */
import { useEffect, useState } from 'react';

/** A run shows its bar and ring only after this long, so a fast one never flickers (4.5) */
export const RUNNING_DELAY_MS = 300;

/** Re-renders when a run passes 300 ms, then every second (the time left) while it runs */
export function useRunClock(since: number | undefined): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (since === undefined) return;
    const elapsed = performance.now() - since;
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(
      () => {
        setNow(performance.now());
        interval = setInterval(() => setNow(performance.now()), 500);
      },
      Math.max(0, RUNNING_DELAY_MS - elapsed)
    );
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [since]);
  return now;
}
