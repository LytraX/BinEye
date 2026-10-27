/**
 * Side effects of the document and view state, as store subscribers. Actions never touch storage
 * or VS Code; these do:
 * - **Session:** the session (`bineye.session`) is written 250 ms after the document or the
 *   persisted view state last changed, and right away when the page is hidden or closed.
 * - **VS Code sync:** after a document change (not a view change), the document is sent to the
 *   extension (`updateDocument`), 300 ms after the last change. Not for a load, nor for what the
 *   views write while a loaded document settles (the first 500 ms after a load in VS Code).
 * - **Unsaved flag:** set by a document change after a load or save; never in VS Code (the text
 *   document tracks unsaved changes there).
 *
 * The session is restored when this module loads, before the subscribers start.
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md.
 */
import debounce from 'lodash.debounce';
import { toDocumentJson } from '@shared/format/document';
import { isVSCode, vscodeApi } from '@utils/system';
import { DocumentData, useDocumentStore } from './document-store';
import { useViewStateStore } from './view-state-store';
import { restoreSession, writeSession } from './session-storage';

export const SESSION_WRITE_DELAY = 250;
export const VSCODE_UPDATE_DELAY = 300;
/** In VS Code, document changes this soon after a load come from the views settling */
export const VSCODE_LOAD_SETTLE_TIME = 500;

const sessionWrite = debounce(() => writeSession(), SESSION_WRITE_DELAY);

const vscodeUpdate = debounce(() => {
  vscodeApi?.postMessage({
    type: 'updateDocument',
    data: toDocumentJson(useDocumentStore.getState().getDocument()),
  });
}, VSCODE_UPDATE_DELAY);

/** Set while a load replaces the document */
let loading = false;
/** VS Code: document changes are not sent before this time (`Date.now()`) */
let vscodeSuppressedUntil = 0;

/**
 * Run a load: the document changes it makes are not edits (no unsaved flag, nothing sent to VS
 * Code), and a pending VS Code update is dropped.
 */
export function runAsLoad(load: () => void): void {
  vscodeUpdate.cancel();
  loading = true;
  try {
    load();
  } finally {
    loading = false;
  }
  if (isVSCode) {
    vscodeSuppressedUntil = Date.now() + VSCODE_LOAD_SETTLE_TIME;
  }
}

/** Write a pending session now */
export function flushSession(): void {
  sessionWrite.flush();
}

function documentChanged(state: DocumentData, previous: DocumentData): boolean {
  return state.sheets !== previous.sheets || state.sheetOrder !== previous.sheetOrder;
}

restoreSession();

useDocumentStore.subscribe((state, previous) => {
  if (!documentChanged(state, previous)) return;

  sessionWrite();

  if (loading) return;

  if (isVSCode) {
    if (Date.now() >= vscodeSuppressedUntil) {
      vscodeUpdate();
    }
  } else {
    useViewStateStore.getState().setUnsaved(true);
  }
});

useViewStateStore.subscribe(() => sessionWrite());

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushSession);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushSession();
    }
  });
}
