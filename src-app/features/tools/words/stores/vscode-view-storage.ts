/**
 * The view state of a BinEye editor in VS Code (docs/en/architecture/formats/VSCODE_VIEW.md),
 * kept in the webview state under `bineye.vscode.view`. The document isn't stored there: it always
 * comes from the text document (`loadDocument`).
 *
 * On the first start of an editor without it, the view part of an older state is read once: the
 * unreleased `bineye.session` (2.0 development builds, removed then) or the legacy
 * `bits-sheets-storage` (1.x, never written). A stored value that can't be read is kept under
 * `bineye.vscode.view.unreadable.<ISO timestamp>`.
 */
import {
  LEGACY_SESSION_KEY,
  parseLegacySession,
  parseSession,
  SESSION_KEY,
} from '@shared/format/session';
import {
  parseVscodeView,
  serializeVscodeView,
  VSCODE_VIEW_KEY,
  VscodeViewV1,
  vscodeViewFromSession,
} from '@shared/format/vscode-view';
import { hostStorage, keepUnreadable, KeyValueStorage } from '@utils/store/host-storage';
import { useDocumentStore } from './document-store';
import { useViewStateStore } from './view-state-store';

/** The stored view state, or the view part of an older state read once, or null */
export function readVscodeView(storage: KeyValueStorage = hostStorage): VscodeViewV1 | null {
  const raw = storage.getItem(VSCODE_VIEW_KEY);

  if (raw !== null) {
    const result = parseVscodeView(raw);
    if (result.success) {
      return result.view;
    }
    keepUnreadable(storage, VSCODE_VIEW_KEY, raw);
    return null;
  }

  const session = storage.getItem(SESSION_KEY);
  const legacy = storage.getItem(LEGACY_SESSION_KEY);
  const read =
    session !== null ? parseSession(session) : legacy !== null ? parseLegacySession(legacy) : null;

  if (!read?.success) {
    return null;
  }

  const view = vscodeViewFromSession(read.session);
  storage.setItem(VSCODE_VIEW_KEY, serializeVscodeView(view));
  if (session !== null) {
    storage.removeItem(SESSION_KEY);
  }
  return view;
}

/** The view state to store: the active sheet, and the number sheets of the document */
export function vscodeViewFromStores(): VscodeViewV1 {
  const { sheets } = useDocumentStore.getState();
  const view = useViewStateStore.getState();

  return {
    activeSheetId: view.activeSheetId,
    sheets: Object.fromEntries(
      Object.entries(view.sheets).filter(([id]) => sheets[id]?.type === 'number')
    ),
  };
}

export function writeVscodeView(storage: KeyValueStorage = hostStorage): void {
  storage.setItem(VSCODE_VIEW_KEY, serializeVscodeView(vscodeViewFromStores()));
}

/**
 * Restore the stored view state into the view-state store (on start, before the document
 * arrives). Returns whether there was one.
 */
export function restoreVscodeView(storage: KeyValueStorage = hostStorage): boolean {
  const view = readVscodeView(storage);

  if (!view) {
    return false;
  }

  useViewStateStore.getState().load({ ...view, file: null, isUnsaved: false });
  return true;
}
