/**
 * What the toolbar shows about the open document (document.ts keeps the rest): its name, where it
 * lives, whether it has changes the user's file doesn't, and the last save's numbers.
 */
import { create } from 'zustand';
import type { HostMatch } from '@shared/tools/bitsmixer/client/desktop';

export interface DocState {
  /** The manifest's id: it keys the working copy, web handles and approvals */
  docId: string;
  /** The file's name ("Untitled.bitsmixer.bineye" until saved) */
  name: string;
  /** The desktop: the user's file, when there is one */
  path: string | null;
  /** The user's file can be written (the desktop: opened writable; the web: a handle) */
  hasFile: boolean;
  /** The size of the document when last opened or saved as a file */
  savedFileBytes: number | null;
  /** Changes the user's file doesn't have (they're in the working copy, never lost) */
  dirty: boolean;
  /**
   * View changes the user's file doesn't have (a pan, a zoom, another sheet shown): no star, no
   * question before a discard, but Save is offered and writes them. Cleared with `dirty` whenever
   * that's set false (a save, an open, a new document).
   */
  viewChanged: boolean;
  /** The document has no file yet: New made it, or it came from an example. Save is offered */
  isNew: boolean;
  /** Something is being written now */
  busy: 'saving' | 'opening' | null;
  /** Progress of what takes long: bytes done, total; `cancel` stops it */
  progress: { done: number; total: number; cancel?: () => void } | null;
  /** The last write to the working copy or the file: bytes and milliseconds (the task's checks) */
  lastWrite: { to: 'work' | 'file'; bytes: number; ms: number } | null;
  /** A failure to show (an Open refused, a save that failed) */
  message: {
    text: string;
    kind: 'error' | 'info';
    /** The untitled document it's about, kept for later: the message offers to open it */
    waiting?: string;
    /** The name of the document that waits, when the message offers to discard its work too */
    discards?: string;
    /** It offers to unlock the document's secrets */
    unlocks?: boolean;
  } | null;
  /**
   * The session's document couldn't be reopened at start (its file, or its working copy). The session's
   * record and its working copy stay until the user decides
   * (features/sheets/bitsmixer-sheet/reopen-notice.tsx); meanwhile the sheet is empty and nothing
   * is written. In VS Code, the editor's document couldn't be opened.
   */
  reopen: ReopenFailure | null;
  /**
   * The desktop: the host's bindings against the page's (HOST.md, "The page and the
   * host"). Other than 'same', nothing about documents runs (New, Open, Save, the working copy),
   * and the sheet says why once (features/sheets/bitsmixer-sheet/host-notice.tsx)
   */
  hostMatch: HostMatch;
  /**
   * The document was closed, and a new one is on its way to take its place: no tool shows it and no
   * question is about it any more
   */
  closing: boolean;
  /** False in VS Code's Restricted Mode, where no link and no secret of this computer's is read */
  isTrusted: boolean;
  set(p: Partial<DocState>): void;
}

export interface ReopenFailure {
  name: string;
  path: string;
  /** Why, in a word: the file is gone, another program holds it, access is denied, it's another
   * document, its unsaved changes can't be read (or only by a newer BinEye), the VS Code extension
   * is of another version, it's no file on this computer (VS Code's older version of one), or
   * anything else (`detail` says these) */
  reason:
    | 'missing'
    | 'locked'
    | 'denied'
    | 'otherDocument'
    | 'keptUnread'
    | 'keptNewer'
    | 'protocol'
    | 'notOnDisk'
    | 'other';
  detail: string;
  /** The working copy holds edits the file doesn't have */
  hasWork: boolean;
}

export const UNTITLED = 'Untitled.bitsmixer.bineye';

export const useDocStore = create<DocState>()(set => ({
  docId: '',
  name: UNTITLED,
  path: null,
  hasFile: false,
  savedFileBytes: null,
  dirty: false,
  viewChanged: false,
  isNew: true,
  busy: null,
  progress: null,
  lastWrite: null,
  message: null,
  reopen: null,
  hostMatch: 'same',
  closing: false,
  isTrusted: true,
  set(p) {
    // The file has everything now (a save), or another document is shown: no view change left
    set(p.dirty === false && p.viewChanged === undefined ? { ...p, viewChanged: false } : p);
  },
}));
