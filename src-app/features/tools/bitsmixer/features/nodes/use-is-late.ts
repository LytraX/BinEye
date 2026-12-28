import { useEffect, useState } from 'react';
import { OLD_RESULT_MS } from '@/bitsmixer/stores/old-results';

/**
 * Whether the value of today has been waited for so long that what the last one said goes, whatever the inputs
 * became meanwhile. Most values come at once, and what is shown would flicker. `isCurrent`: it's there
 */
export function useIsLate(isCurrent: boolean): boolean {
  const [isLate, setLate] = useState(false);
  useEffect(() => {
    if (isCurrent) return;
    const timer = setTimeout(() => setLate(true), OLD_RESULT_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [isCurrent]);
  return !isCurrent && isLate;
}
