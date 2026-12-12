/**
 * The picker's list as it scrolls: whether there's more of it below what's shown.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export function useMoreBelow(open: boolean) {
  // The list scrolls inside the column, with the app's scrollbar shown while it overflows and a
  // fade at its bottom while there's more below
  const listRef = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const measure = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    setMoreBelow(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  }, []);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [measure, open]);
  return { listRef, moreBelow, measure };
}
