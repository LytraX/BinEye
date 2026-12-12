import { useState } from 'react';

/**
 * A value as of the last time it wasn't held. A paused view reads by it: nothing new is asked
 * there, what was read stays, and a change made meanwhile is read once the view is shown again
 */
export function useHeld<T>(live: T, held: boolean): T {
  const [kept, setKept] = useState(live);
  if (!held && !Object.is(kept, live)) setKept(live);
  return held ? kept : live;
}
