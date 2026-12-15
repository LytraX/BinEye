/**
 * Where a page is scrolled to: a new page opens at its top or at the heading its address names, and
 * one come back to (Back, Forward, a reload) where it was left. Each entry of the tab's history has
 * a place of its own.
 */
import { useLayoutEffect, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { nanoid } from 'nanoid';

/** The router's key of an entry it didn't make: an address typed, or come to from outside */
const NO_KEY = 'default';

/**
 * The entry's own name. The router gives none to an address opened directly, so one is kept in the
 * entry's state: it's there again after a reload or Back, and the same address typed anew is an
 * entry without it.
 */
function entryKey(key: string): string {
  if (key !== NO_KEY) return key;
  const state = history.state as { docsEntry?: string } | null;
  if (state?.docsEntry) return state.docsEntry;
  const docsEntry = nanoid();
  history.replaceState({ ...state, docsEntry }, '');
  return docsEntry;
}

/** The heading's id an address ends with; one that can't be read names none */
function headingIn(hash: string): string | null {
  try {
    return decodeURIComponent(hash.slice(1)) || null;
  } catch {
    return null;
  }
}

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
    const place = placeKey(entryKey(key), address);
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
