/**
 * Where a tool's session is stored. A window an agent's server started (`--fresh`) keeps its own
 * under `<key>.agent.<window>`: the shared session may be the only copy of something unsaved. It
 * writes it to the shared place too while no other BinEye runs and nobody else's unsaved work
 * stands there, so the next start brings it back. What such a window couldn't leave there stays under its own key, and a
 * later start of BinEye takes it in once it can (`takeLeft`). So does unsaved work that another document
 * took the place of in the shared session (`leave`).
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md.
 */
import type { Tool } from '@shared/domain/tools';
import { freshWindow } from '@utils/system';
import { desktop, hostStorage, type KeyValueStorage } from './host-storage';

interface PlaceOf {
  tool: Tool;
  key: string;
  /** Kept beside it, and goes with it */
  beside?: string;
  /** It names a document */
  hasDocument: (stored: string) => boolean;
  /** Writing over it loses changes that are nowhere else */
  isUnsaved: (stored: string) => boolean;
}

export interface SessionPlace {
  /** The keys this window reads and writes */
  key: string;
  beside: string;
  read: (storage?: KeyValueStorage) => string | null;
  write: (stored: string, storage?: KeyValueStorage) => void;
  /** Nobody else's unsaved work stands in the shared place */
  isFree: () => boolean;
  /** Puts it in the shared place, where the next start reads it, when that is free */
  share: () => void;
  /** Keeps unsaved work that has no other place for a later start; `id`: the document's */
  leave: (id: string, stored: string) => void;
  /** What was left and still waits, by its id */
  left: () => Map<string, string>;
  /** What was left by this id is saved or dropped by now */
  forgetLeft: (id: string) => void;
  /** A start of the user's: takes in what was left, an agent's window's when that window is gone */
  takeLeft: () => void;
  /**
   * The page stopped and the next one starts empty: what this window has open leaves its places, and
   * it writes no more there. What was in them. Work of another window that runs stays
   */
  clear: () => string[];
  /** `clear` was called: this page's session is no longer kept */
  isCleared: () => boolean;
  /** An agent's window closes: only unsaved work with no other place stays under its own key */
  forget: () => void;
}

const places = new Map<Tool, SessionPlace>();
export const sessionPlace = (tool: Tool): SessionPlace | undefined => places.get(tool);

/** No other BinEye runs, as far as it's known */
export const isAlone = (): boolean => window.bineye?.otherWindows?.()?.length === 0;

/** Set by `clear` for the page after it */
const EMPTY_KEY = 'bineye.startEmpty';
/** This start shows nothing of an earlier one: what was left waits for the next */
const startsEmpty = ((): boolean => {
  try {
    const isSet = sessionStorage.getItem(EMPTY_KEY) !== null;
    sessionStorage.removeItem(EMPTY_KEY);
    return isSet;
  } catch {
    // Blocked by the browser, or no browser at all (the documentation's build)
    return false;
  }
})();

const ownKey = (key: string, id: string) => `${key}.agent.${id}`;
const leftKey = (key: string, id: string) => `${key}.left.${id}`;

export function makeSessionPlace(of: PlaceOf): SessionPlace {
  const beside = of.beside ?? `${of.key}.beside`;
  const key = freshWindow === null ? of.key : ownKey(of.key, freshWindow);
  const besideKey = freshWindow === null ? beside : ownKey(beside, freshWindow);
  /** What this window wrote in the shared place: still there, it's its own to write over */
  let shared = freshWindow === null ? null : hostStorage.getItem(key);
  let forgotten = false;
  let cleared = false;
  /** The last this window wrote */
  let written: string | null = null;

  const move = (from: string, to: string) => {
    const value = hostStorage.getItem(from);
    if (value === null) hostStorage.removeItem(to);
    else hostStorage.setItem(to, value);
  };

  const isMine = (there: string | null) => there !== null && there === shared;

  const isFree = (): boolean => {
    desktop?.refresh();
    const there = hostStorage.getItem(of.key);
    return there === null || isMine(there) || !of.isUnsaved(there);
  };

  const share = (): void => {
    const own = hostStorage.getItem(key);
    if (freshWindow === null || own === null || !isFree()) return;
    // One that runs may have taken in what stands there, and writes it again only when it changes.
    // This window's own work there is followed all the same: it may be saved or discarded by now
    if (!isMine(hostStorage.getItem(of.key)) && (!of.hasDocument(own) || !isAlone())) return;
    hostStorage.setItem(of.key, own);
    move(besideKey, beside);
    shared = own;
  };

  const idsOf = (prefix: string) =>
    hostStorage.keys().flatMap(k => (k.startsWith(prefix) ? [k.slice(prefix.length)] : []));

  const place: SessionPlace = {
    key,
    beside: besideKey,
    read: (storage = hostStorage) => storage.getItem(key),
    write(stored, storage = hostStorage) {
      if (forgotten || cleared) return;
      storage.setItem(key, stored);
      written = stored;
      share();
    },
    isFree,
    share,
    takeLeft() {
      if (freshWindow !== null || startsEmpty) return;
      const take = (from: string, besideFrom: string) => {
        const own = hostStorage.getItem(from);
        if (own === null) return;
        const there = hostStorage.getItem(of.key);
        if (of.isUnsaved(own) && own !== there) {
          if (there !== null && of.isUnsaved(there)) return;
          move(from, of.key);
          move(besideFrom, beside);
        }
        hostStorage.removeItem(from);
        hostStorage.removeItem(besideFrom);
      };
      for (const id of idsOf(leftKey(of.key, ''))) take(leftKey(of.key, id), leftKey(beside, id));
      const agents = idsOf(ownKey(of.key, ''));
      const running = agents.length ? window.bineye?.otherWindows?.() : null;
      if (!running) return;
      for (const id of agents)
        if (!running.includes(id)) take(ownKey(of.key, id), ownKey(beside, id));
    },
    leave: (id, stored) => hostStorage.setItem(leftKey(of.key, id), stored),
    left: () =>
      new Map(
        idsOf(leftKey(of.key, '')).map(id => [id, hostStorage.getItem(leftKey(of.key, id)) ?? ''])
      ),
    forgetLeft(id) {
      // Another window may have left it
      desktop?.refresh();
      hostStorage.removeItem(leftKey(of.key, id));
    },
    clear() {
      desktop?.refresh();
      cleared = true;
      try {
        sessionStorage.setItem(EMPTY_KEY, '1');
      } catch {
        // Blocked by the browser
      }
      const were = new Set(written === null ? [] : [written]);
      const take = (from: string, besideFrom: string) => {
        const there = hostStorage.getItem(from);
        if (there !== null) were.add(there);
        hostStorage.removeItem(from);
        hostStorage.removeItem(besideFrom);
      };
      const there = hostStorage.getItem(key);
      const others = !!window.bineye?.otherWindows?.()?.length;
      // Another window's, when this one wrote something else, or nothing yet beside one that runs
      if (freshWindow !== null || there === written || isAlone() || (written === null && !others))
        take(key, besideKey);
      if (freshWindow !== null && isMine(hostStorage.getItem(of.key))) take(of.key, beside);
      return [...were];
    },
    isCleared: () => cleared,
    forget() {
      if (freshWindow === null) return;
      forgotten = true;
      const own = hostStorage.getItem(key);
      if (own !== null && of.isUnsaved(own) && own !== hostStorage.getItem(of.key)) return;
      hostStorage.removeItem(key);
      hostStorage.removeItem(besideKey);
    },
  };
  places.set(of.tool, place);
  return place;
}
