/**
 * Where a page is scrolled to: a new page opens at its top or at the heading its address names, and
 * one come back to (Back, Forward, a reload) where it was left.
 */
import { useLayoutEffect, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router';

/** Kept for the tab: a reload reads it, another tab has its own */
const placeKey = (key: string, address: string) => `bineye-docs-place:${key}:${address}`;

function readPlace(key: string): number | null {
  try {
    const kept = sessionStorage.getItem(key);
    return kept === null ? null : Number(kept);
  } catch {
    // Storage can be off: the page opens at its top or its heading
    return null;
  }
}

function keepPlace(key: string, top: number) {
  try {
    sessionStorage.setItem(key, String(Math.round(top)));
  } catch {
    // As above
  }
}

/** `address`: the page shown, or null while there is none to scroll */
export function usePagePlace(scroller: RefObject<HTMLElement | null>, address: string | null) {
  const { hash, key } = useLocation();
  // string, not the NavigationType union: the lint rule wants no enum-style comparison
  const navigationType: string = useNavigationType();

  useLayoutEffect(() => {
    const page = scroller.current;
    if (!page || !address) return;
    const place = placeKey(key, address);
    const kept = navigationType === 'POP' ? readPlace(place) : null;
    if (kept !== null) page.scrollTop = kept;
    else {
      const id = decodeURIComponent(hash.slice(1));
      const heading = id ? document.getElementById(id) : null;
      if (heading && page.contains(heading)) heading.scrollIntoView({ block: 'start' });
      else page.scrollTop = 0;
    }
    const keep = () => keepPlace(place, page.scrollTop);
    keep();
    page.addEventListener('scroll', keep, { passive: true });
    return () => page.removeEventListener('scroll', keep);
  }, [scroller, address, hash, key, navigationType]);
}
