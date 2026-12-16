/**
 * Where a page is scrolled to: a new page opens at its top or at the heading its address names, and
 * one come back to (Back, Forward, a reload) where it was left. Each entry of the tab's history has
 * a place of its own.
 */
import { useLayoutEffect, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { keepPlace, placeKey, readPlace } from './page-place';

/** The heading's id an address ends with; one that can't be read names none */
function headingIn(hash: string): string | null {
  try {
    return decodeURIComponent(hash.slice(1)) || null;
  } catch {
    return null;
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
      const id = headingIn(hash);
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
