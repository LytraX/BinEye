/**
 * Side effects of the document and view state, as store subscribers. Actions never touch storage
 * or VS Code; these do:
 * - **Session:** the session (`bineye.session`) is written 250 ms after the document or the
 *   persisted view state last changed, and right away when the page is hidden or closed. On the
 *   desktop the storage file's write is flushed too, and the host waits for it before closing the
 *   window (`window.bineye.beforeClose`). In VS Code it is the view state only
 *   (`bineye.vscode.view`, `vscode-view-storage.ts`): the document is the text document.
 * - **VS Code sync:** the document is sent to the extension (`documentChanged`) when a step of the
 *   history closes (`history.ts`): once for a gesture, at its end, so it's one entry of VS Code's
 *   undo. Not for a view change or a load. (Views write nothing on their own after a load: there
 *   is no settle time.)
 * - **Unsaved flag:** set by a document change after a load or save, and cleared again when the
 *   document is back to what was saved (`history.ts`); never in VS Code (the text document tracks
 *   unsaved changes there).
 * - **Looking around isn't an edit**: a calculator sheet's pan and zoom live in
 *   the document, but a change of only those (`isViewOnlyChange`) neither sets the unsaved flag
 *   nor sends the document to VS Code. It is kept in the document, so the next save, or the next
 *   real change's update, writes it; the session keeps it too.
 *
 * The session (in VS Code, the view state) is restored when this module loads, before the
 * subscribers start. After a crash, `startEmptyAfterCrash` stops all session writes until the
 * reload.
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md.
 */
import debounce from 'lodash.debounce';
import { sendDocumentChanged } from '@features/tools/words/vscode/channel';
import { registerBeforeClose } from '@utils/before-close';
import { flushHostStorage } from '@utils/store/host-storage';
import { isCppBackend, isVSCode } from '@utils/system';
import { DocumentData, useDocumentStore } from './document-store';
import { VIEW_FIELDS } from './document/change';
import { useViewStateStore } from './view-state-store';
import { useViewChangesStore } from './view-changes-store';
import { flushHistory, onStepClosed, resetHistory } from './history';
import { flushPendingViews, onBeforeSessionFlush } from './pending-views';
import {
  disownSession,
  isReplaced,
  keepCrashedSession,
  keepUnsavedSession,
  restoreSession,
  wordsPlace,
  writeSession,
} from './session-storage';
import { restoreVscodeView, writeVscodeView } from './vscode-view-storage';

export const SESSION_WRITE_DELAY = 250;

/** Set by `startEmptyAfterCrash`: the session is no longer written */
let sessionStopped = false;

const sessionWrite = debounce(() => {
  if (sessionStopped) return;
  if (isVSCode) {
    writeVscodeView();
  } else if (!isStale()) {
    writeSession();
  }
}, SESSION_WRITE_DELAY);

/**
 * Whether what this window shows is unsaved work it only restored, which another one may have too: a
 * look around here would put it in the place of what became of it there
 */
const isStale = (): boolean =>
  onlyRestored &&
  useViewStateStore.getState().isUnsaved &&
  (!!window.bineye?.otherWindows?.()?.length || isReplaced());

/** Set while a load replaces the document */
let loading = false;

/**
 * Run a load: the document changes it makes are not edits (no unsaved flag, no step, nothing sent
 * to VS Code). The history starts empty, and what was open in it is dropped.
 */
export function runAsLoad(load: () => void): void {
  loading = true;
  try {
    load();
  } finally {
    loading = false;
    resetHistory({ unsaved: useViewStateStore.getState().isUnsaved });
  }
}

export { disownSession, onBeforeSessionFlush };

/**
 * Write a pending session now, after the pending writes registered with `onBeforeSessionFlush`,
 * and flush the host storage. Resolves when the desktop's storage file is written.
 */
export function flushSession(): Promise<void> {
  flushPendingViews();
  // What a gesture has made so far goes to VS Code before the page does
  if (isVSCode) flushHistory();
  sessionWrite.flush();
  return flushHostStorage();
}

/**
 * After a render error, before a reload: keep the stored session under a crashed key, store an
 * empty one, and stop writing the session (a pending write, or the one when the page is hidden,
 * would store the state that crashed again). Not for VS Code, where the file is the source.
 * Resolves when the desktop's storage file is written: reload after that.
 */
export function startEmptyAfterCrash(): Promise<void> {
  sessionStopped = true;
  sessionWrite.cancel();
  keepCrashedSession();
  return flushHostStorage();
}

function documentChanged(state: DocumentData, previous: DocumentData): boolean {
  return state.sheets !== previous.sheets || state.sheetOrder !== previous.sheetOrder;
}

/**
 * Whether a document change is only of calculator sheets' pan and zoom: every other field of every
 * sheet is the same object, and the sheets and their order are the same
 */
export function isViewOnlyChange(state: DocumentData, previous: DocumentData): boolean {
  if (state.sheetOrder !== previous.sheetOrder) return false;
  const ids = new Set([...Object.keys(state.sheets), ...Object.keys(previous.sheets)]);
  for (const id of ids) {
    const a = previous.sheets[id] as unknown as Record<string, unknown> | undefined;
    const b = state.sheets[id] as unknown as Record<string, unknown> | undefined;
    if (a === b) continue;
    if (!a || !b || a.type !== 'calculator' || b.type !== 'calculator') return false;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if (!VIEW_FIELDS.has(k) && a[k] !== b[k]) return false;
    }
  }
  return true;
}

if (isVSCode) {
  restoreVscodeView();
} else {
  wordsPlace.takeLeft();
  restoreSession();
}

/**
 * What was restored may be open in another window, or finished there since: only a window that changed
 * it, or opened something itself, keeps what it has at its close
 */
let onlyRestored = true;

useDocumentStore.subscribe((state, previous) => {
  if (!documentChanged(state, previous)) return;

  sessionWrite();
  if (loading || !isViewOnlyChange(state, previous)) onlyRestored = false;

  if (loading) return;
  // Looking around (a pan, a zoom) is kept, but isn't an edit: Save is offered for it, no more
  if (isViewOnlyChange(state, previous)) {
    useViewChangesStore.getState().setViewChanged(true);
    return;
  }

  if (!isVSCode) useViewStateStore.getState().setUnsaved(true);
});

// What was restored is where the history starts
resetHistory({ unsaved: useViewStateStore.getState().isUnsaved });

if (isVSCode) {
  onStepClosed(changed => {
    if (changed) sendDocumentChanged(useDocumentStore.getState().getDocument());
  });
}

useViewStateStore.subscribe(() => sessionWrite());

// Not where the documentation's static pages are drawn: no page there to be left
if (typeof document !== 'undefined') {
  window.addEventListener('pagehide', () => void flushSession());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flushSession();
    }
  });

  // The desktop host asks before closing the window and waits for the storage file's write
  if (isCppBackend) {
    registerBeforeClose(() => {
      sessionWrite.flush();
      if (!sessionStopped && !onlyRestored) keepUnsavedSession();
      return flushSession();
    });
  }
}
