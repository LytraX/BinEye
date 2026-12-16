/**
 * Where the reader is on a page, kept for the tab by the entry of its history: a reload finds it
 * again, another tab has its own. No React here: a static page's own script reads it too.
 */
import { nanoid } from 'nanoid';

/** The router's key of an entry it didn't make: an address typed, or come to from outside */
const NO_KEY = 'default';

interface EntryState {
  key?: string;
  docsEntry?: string;
}

const entryState = () => history.state as EntryState | null;

/**
 * The entry's own name. The router gives none to an address opened directly, so one is kept in the
 * entry's state: it's there again after a reload or Back, and the same address typed anew is an
 * entry without it.
 */
function entryKey(key: string): string {
  if (key !== NO_KEY) return key;
  const state = entryState();
  if (state?.docsEntry) return state.docsEntry;
  const docsEntry = nanoid();
  history.replaceState({ ...state, docsEntry }, '');
  return docsEntry;
}

export const placeKey = (key: string, address: string) =>
  `bineye-docs-place:${entryKey(key)}:${address}`;

/** The same for the entry the window is at, before there is a router */
export const presentPlaceKey = (address: string) => placeKey(entryState()?.key ?? NO_KEY, address);

export function readPlace(key: string): number | null {
  try {
    const kept = sessionStorage.getItem(key);
    return kept === null ? null : Number(kept);
  } catch {
    // sessionStorage throws where the browser blocks it: the page opens at its top or its heading
    return null;
  }
}

export function keepPlace(key: string, top: number) {
  try {
    sessionStorage.setItem(key, String(Math.round(top)));
  } catch {
    // Blocked, as in readPlace: a reload finds the top instead
  }
}
