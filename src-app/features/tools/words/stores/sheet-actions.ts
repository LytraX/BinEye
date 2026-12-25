/**
 * Document-level actions that change both the document and the view state: opening, creating
 * and closing a document, and adding, removing, renaming and activating sheets. Like every
 * action, they don't persist anything: the subscribers in `persistence.ts` do.
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md.
 */
import { nanoid } from 'nanoid';
import { DocumentV2, Resolution } from '@shared/format/words';
import { defaultSheetView } from '@shared/format/session';
import { SheetId, SheetType, SheetTypes } from '@shared/tools/words/domain/sheet';
import { noteRecent } from '@features/recent/recent-documents';
import { useDocumentStore } from './document-store';
import {
  createCalculatorSheet,
  createNumberSheet,
  nextSheetName,
} from '@shared/tools/words/edit/sheets';
import { DocumentFile, isUntouched, useViewStateStore } from './view-state-store';
import { useViewChangesStore } from './view-changes-store';
import { useBitsStore } from './bits-store';
import { useCalculatorStore } from './calculator-store';
import { closedSheetView, forgetClosedViews, keepClosedView } from './closed-views';
import {
  closeWhatIsGone,
  dropLostFocus,
  flushHistory,
  historySnapshot,
  markHistorySaved,
  resetHistory,
  seenAsNow,
  showSheet,
} from './history';
import { flushPendingViews } from './pending-views';
import { runAsLoad } from './persistence';
import { sheetFit } from './sheet-fit';

export const UNTITLED: DocumentFile = { name: 'Untitled.words.bineye' };

let loads = 0;

/** Changes with every document opened or closed, also when the same file is opened again */
export const wordsDocumentLoad = (): number => loads;

let opens = 0;

/**
 * Changes when a document is opened or closed, but not when VS Code sends the open one again after a
 * change: what a view keeps for the session starts afresh with it
 */
export const wordsDocumentOpen = (): number => opens;

/**
 * Replace the document. The active sheet stays when the document has it, otherwise the first
 * sheet is active. With `keepViewState`, number sheets that were already open keep their focus,
 * scroll and flags (VS Code sends the document after the view state has been restored, and again
 * after every change); otherwise they start from the defaults. A file without a path (or no file)
 * is unsaved, unless `unsaved` says otherwise (VS Code: the text document tracks that).
 */
export function openDocument(
  document: DocumentV2,
  file?: DocumentFile,
  {
    keepViewState = false,
    unsaved = !file?.path,
  }: { keepViewState?: boolean; unsaved?: boolean } = {}
): void {
  sheetFit.cancel();
  // A scroll that still waits is part of the view to keep
  if (keepViewState) flushPendingViews();
  const previous = useViewStateStore.getState();
  const { sheets: previousSheets } = useDocumentStore.getState();
  const ids = document.sheets.map(sheet => sheet.id);
  if (keepViewState) document = keepSeenAsNow(document);
  else forgetClosedViews();
  const activeSheetId =
    previous.activeSheetId !== null && ids.includes(previous.activeSheetId)
      ? previous.activeSheetId
      : (ids[0] ?? null);

  loads++;
  if (!keepViewState) opens++;
  runAsLoad(() => {
    useViewChangesStore.getState().setViewChanged(false);
    useDocumentStore.getState().load(document);
    useViewStateStore.getState().load({
      activeSheetId,
      file: file ?? UNTITLED,
      isUnsaved: unsaved,
      isNew: !file,
      sheets: Object.fromEntries(
        document.sheets.flatMap(sheet =>
          sheet.type === 'number'
            ? [
                [
                  sheet.id,
                  (keepViewState
                    ? (previous.sheets[sheet.id] ?? closedSheetView(sheet.id))
                    : undefined) ?? defaultSheetView(),
                ],
              ]
            : []
        )
      ),
    });
  });

  // The active sheet is shown with its new view state; the stores follow the rest of the document.
  // One that is on the screen already stays as it is there: its scroll, its nodes' order
  if (keepViewState) dropLostFocus(previousSheets);
  showActiveSheet({ reload: !keepViewState });
  if (keepViewState) closeWhatIsGone();
  if (file?.path) noteRecent('words', file.path);
}

/**
 * The document with the pan and zoom its calculators have on the screen, or had when they were
 * closed. The file's are for the first load: each text holds the pan and zoom of its time, so
 * an undo in VS Code would move the view, and so would a pan in the other editor of a split.
 */
function keepSeenAsNow(document: DocumentV2): DocumentV2 {
  const { sheets: live } = useDocumentStore.getState();
  const ids = new Set(document.sheets.map(sheet => sheet.id));
  for (const id of Object.keys(live)) if (!ids.has(id)) keepClosedView(id);
  return { ...document, sheets: document.sheets.map(sheet => seenAsNow(sheet, live[sheet.id])) };
}

/** Close the document: no sheets, no file */
export function closeDocument(): void {
  forgetClosedViews();
  loads++;
  opens++;
  runAsLoad(() => {
    useViewChangesStore.getState().setViewChanged(false);
    useDocumentStore.getState().reset();
    useViewStateStore.getState().reset();
  });
}

/** The document New makes, with nothing in it and changed by nobody: it stands where none is open */
export function isBlankDocument(): boolean {
  const { sheets, sheetOrder } = useDocumentStore.getState();
  if (!isUntouched(useViewStateStore.getState()) || sheetOrder.length > 1) return false;
  return sheetOrder.every(id => {
    const sheet = sheets[id];
    return sheet.type === SheetTypes.Calculator ? !sheet.nodes.length : sheet.int === 0n;
  });
}

/** A new document with one sheet of a type */
export function newDocument(type: SheetType = SheetTypes.Number): void {
  closeDocument();
  addSheet(type);
}

/**
 * Words shows a document as soon as it opens, as a spreadsheet does: a new one when there is none.
 * A document whose sheets were all closed is still one
 */
export function ensureDocument(): void {
  if (useViewStateStore.getState().file || useDocumentStore.getState().sheetOrder.length) return;
  newDocument();
}

/** An example, as a document of its own: untitled, and with no changes until one is made */
export function openExampleDocument(document: DocumentV2): void {
  // An example has the same sheets each time: nothing of the one opened before stays
  closeDocument();
  openDocument(document, undefined, { unsaved: false });
  showWhole(document);
}

export function showWhole(document: DocumentV2): void {
  // Only a calculator has a canvas to fit
  if (document.sheets[0]?.type === SheetTypes.Calculator) sheetFit.request();
}

/** Add a sheet of a type, with the next free default name, and make it active */
export function addSheet(type: SheetType): SheetId {
  const id = nanoid();
  const name = nextSheetName(useDocumentStore.getState(), type);
  const view = useViewStateStore.getState();

  if (type === SheetTypes.Number) {
    useDocumentStore.getState().addSheet(createNumberSheet(id, name));
    view.setSheetView(id, {
      ...defaultSheetView(),
      focusedBlock: { type: 'integer', bits: 64, index: 0 },
    });
  } else {
    useDocumentStore.getState().addSheet(createCalculatorSheet(id, name));
  }

  view.setActiveSheet(id);
  if (!view.file) {
    view.setFile(UNTITLED, true);
    // This is the new document, not an edit of one
    view.setUnsaved(false);
    resetHistory({ unsaved: false });
  }

  return id;
}

/** Remove a sheet; the last remaining sheet becomes active */
export function removeSheet(id: SheetId): void {
  flushPendingViews();
  keepClosedView(id);
  useDocumentStore.getState().removeSheet(id);
  useViewStateStore.getState().removeSheetView(id);
  useViewStateStore
    .getState()
    .setActiveSheet(useDocumentStore.getState().sheetOrder.at(-1) ?? null);

  // Number Links to this sheet read it from the document store: they now show it as missing
}

export function renameSheet(id: SheetId, displayName: string): void {
  useDocumentStore.getState().renameSheet(id, displayName);
}

/** Move a sheet to `index` in the order; the active one stays active */
export function moveSheet(id: SheetId, index: number): void {
  useDocumentStore.getState().moveSheet(id, index);
}

/**
 * Point the bits or calculator store at the active sheet, unless it already shows it. With
 * `reload`, it loads the sheet again even then (a load replaced its data and view state).
 */
export function showActiveSheet({ reload = false }: { reload?: boolean } = {}): void {
  const id = useViewStateStore.getState().activeSheetId;
  const sheet = id ? useDocumentStore.getState().sheets[id] : undefined;

  if (sheet?.type === 'number' && (reload || useBitsStore.getState().sheetId !== sheet.id)) {
    useBitsStore.getState().setSheet(sheet.id);
  } else if (
    sheet?.type === 'calculator' &&
    (reload || useCalculatorStore.getState().sheetId !== sheet.id)
  ) {
    useCalculatorStore.getState().setSheet(sheet.id);
  }
}

/** Make a sheet active, as the tab strip does */
export function setActiveSheet(id: SheetId | null): void {
  // What was done so far happened on the sheet shown so far, and what comes next on this one
  flushHistory();
  showSheet(id);
  flushHistory();
}

/**
 * Change a number sheet's resolution (the document masks the value, rebuilds the rows and drops
 * the signs of removed words). A focused block that no longer exists loses the focus.
 */
export function setNumberResolution(id: SheetId, resolution: Resolution): void {
  const { sheets } = useDocumentStore.getState();
  useDocumentStore.getState().setNumberResolution(id, resolution);
  dropLostFocus(sheets);
}

/**
 * The document was saved to `file`. `content` is what was written (`historySnapshot`, taken before
 * the write): an edit made meanwhile is not in the file.
 */
export function markSaved(file: DocumentFile | null, content = historySnapshot()): void {
  useViewStateStore.getState().setFile(file);
  markHistorySaved(content);
  useViewChangesStore.getState().setViewChanged(false);
  if (file?.path) noteRecent('words', file.path);
}
