import { useEffect, useState } from 'react';
import { OLD_RESULT_MS, STALE_MS } from '@/bitsmixer/stores/old-results';

/**
 * Whether the value of today has been waited for so long that what the last one said goes, whatever the inputs
 * became meanwhile. Most values come at once, and what is shown would flicker. `isCurrent`: it's there
 */
export function useIsLate(isCurrent: boolean, ms = STALE_MS): boolean {
  const [isLate, setLate] = useState(false);
  useEffect(() => {
    if (isCurrent) return;
    const timer = setTimeout(() => setLate(true), ms);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [isCurrent, ms]);
  return !isCurrent && isLate;
}

/** Whether what the last value said is shown as old by now, until it goes */
export const useIsOld = (isCurrent: boolean): boolean => useIsLate(isCurrent, OLD_RESULT_MS);
