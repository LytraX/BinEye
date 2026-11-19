/**
 * What the toolbar shows about the open document (document.ts keeps the rest): its name, where it
 * lives, whether it has changes the user's file doesn't, and the last save's numbers.
 */
import { create } from 'zustand';

export interface DocState {
  /** The manifest's id: it keys the working copy, web handles and approvals */
  docId: string;
  /** The file's name ("Untitled.bitsmixer.bineye" until saved) */
  name: string;
  /** The desktop: the user's file, when there is one */
  path: string | null;
  /** The user's file can be written (the desktop: opened writable; the web: a handle) */
  hasFile: boolean;
  /** Changes the user's file doesn't have (they're in the working copy, never lost) */
  dirty: boolean;
  /** Something is being written now */
  busy: 'saving' | 'opening' | null;
  /** Progress of a long save to the user's file (the web's, above 256 MiB): bytes done, total */
  progress: { done: number; total: number } | null;
  /** The last write to the working copy or the file: bytes and milliseconds (the task's checks) */
  lastWrite: { to: 'work' | 'file'; bytes: number; ms: number } | null;
  /** A failure to show (an Open refused, a save that failed) */
  message: { text: string; kind: 'error' | 'info' } | null;
  set(p: Partial<DocState>): void;
}

export const UNTITLED = 'Untitled.bitsmixer.bineye';

export const useDocStore = create<DocState>()(set => ({
  docId: '',
  name: UNTITLED,
  path: null,
  hasFile: false,
  dirty: false,
  busy: null,
  progress: null,
  lastWrite: null,
  message: null,
  set(p) {
    set(p);
  },
}));
