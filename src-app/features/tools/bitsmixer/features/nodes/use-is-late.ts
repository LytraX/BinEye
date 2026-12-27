import { useEffect, useState } from 'react';

/** How long what the last value said stays while the next is made, in ms */
const HOLD = 300;

/**
 * Whether the value of `key` has been waited for so long that what the last one said goes. Most
 * values come at once, and what is shown would flicker. `current`: it's there
 */
export function useIsLate(key: string | undefined, current: boolean): boolean {
  const [late, setLate] = useState<string>();
  useEffect(() => {
    if (current || key === undefined) return;
    const timer = setTimeout(() => setLate(key), HOLD);
    return () => clearTimeout(timer);
  }, [current, key]);
  return !current && key !== undefined && key === late;
}
