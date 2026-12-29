/**
 * What the save notice says (save-notice.tsx), one for each window the app draws into: a save's
 * progress, its offer and its failure show in the window it was asked in. A window that closes
 * hands its saves to the page's notice (`saveNoticeWindowClosed`), where they go on.
 */
import { create } from 'zustand';

/** A save running: the bytes written, of the total when known */
export interface SaveRun {
  id: number;
  /** Writing the value into the file, or (on the web) copying that file into the chosen one */
  stage: 'fill' | 'copy';
  /** `written` and `total` count files, not bytes: a list's save into a folder */
  files?: boolean;
  written: number;
  total: number | null;
  /** Shown once it has run long enough */
  shown: boolean;
  cancel: () => void;
}

/** A save waiting for a click to choose its file (the web's picker wants one) */
export interface SaveOffer {
  name: string;
  save: () => void;
}

interface SaveNoticeState {
  /** Why the last save failed, in words, or null */
  failed: string | null;
  /** Counts the notices, so the same reason twice shows again for its full time */
  seq: number;
  /** The saves running, oldest first */
  runs: SaveRun[];
  /** A save waiting for a click, or null */
  offer: SaveOffer | null;
  show: (why: string) => void;
  hide: () => void;
  offerSave: (offer: SaveOffer) => void;
  /** The offer closed: its save isn't made */
  closeOffer: () => void;
  put: (run: SaveRun) => void;
  end: (id: number) => void;
}

const createNotice = () =>
  create<SaveNoticeState>()(set => ({
    failed: null,
    seq: 0,
    runs: [],
    offer: null,
    show: why => set(s => ({ failed: why, offer: null, seq: s.seq + 1 })),
    hide: () => set({ failed: null }),
    offerSave: offer => set({ offer, failed: null }),
    closeOffer: () => set({ offer: null }),
    // A save starting puts away what an earlier one said: the notice is the current save's
    put: run =>
      set(s =>
        s.runs.some(r => r.id === run.id)
          ? { runs: s.runs.map(r => (r.id === run.id ? run : r)) }
          : { runs: [...s.runs, run], failed: null, offer: null }
      ),
    end: id => set(s => ({ runs: s.runs.filter(r => r.id !== id) })),
  }));

type SaveNoticeStore = ReturnType<typeof createNotice>;

/** The page's own notice */
export const useSaveNotice = createNotice();

const others = new Map<Window, SaveNoticeStore>();
const closed = new WeakSet<Window>();

/** A window's notice; the page's for a window that closed, so a save asks for it at each use */
export function saveNoticeOf(win: Window): SaveNoticeStore {
  if (win === window || closed.has(win)) return useSaveNotice;
  let notice = others.get(win);
  if (!notice) others.set(win, (notice = createNotice()));
  return notice;
}

/**
 * A window closed for good (not one loading again): its saves running, its offer and the
 * failure it says go to the page's notice. What the page says already stays
 */
export function saveNoticeWindowClosed(win: Window): void {
  if (win === window) return;
  const notice = others.get(win);
  closed.add(win);
  others.delete(win);
  if (!notice) return;
  const { runs, offer, failed } = notice.getState();
  useSaveNotice.setState(s => ({
    runs: [...s.runs, ...runs],
    offer: s.offer ?? offer,
    ...(failed !== null && s.failed === null && { failed, seq: s.seq + 1 }),
  }));
  // What still listens here looks again, and finds the page's
  notice.setState({ runs: [], offer: null, failed: null });
}
