/**
 * Document-level actions that change both the document and the view state: opening, creating
 * and closing a document, and adding, removing, renaming and activating sheets. Like every
 * action, they don't persist anything: the subscribers in `persistence.ts` do.
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md.
 */
import { nanoid } from 'nanoid';
import { DocumentV2, Resolution } from '@shared/format/document';
import { defaultSheetView } from '@shared/format/session';
import { SheetId, SheetType, SheetTypes } from '@shared/tools/words/domain/sheet';
import { useDocumentStore } from './document-store';
import { createCalculatorSheet, createNumberSheet, nextSheetName } from './document/sheets';
import { DocumentFile, selectSheetView, useViewStateStore } from './view-state-store';
import { useViewChangesStore } from './view-changes-store';
import { useBitsStore } from './bits-store';
import { useCalculatorStore } from './calculator-store';
import { runAsLoad } from './persistence';

const UNTITLED: DocumentFile = { name: 'Untitled.words.bineye' };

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
  const previous = useViewStateStore.getState();
  const ids = document.sheets.map(sheet => sheet.id);
  const activeSheetId =
    previous.activeSheetId !== null && ids.includes(previous.activeSheetId)
      ? previous.activeSheetId
      : (ids[0] ?? null);

  runAsLoad(() => {
    useViewChangesStore.getState().setViewChanged(false);
    useDocumentStore.getState().load(document);
    useViewStateStore.getState().load({
      activeSheetId,
      file: file ?? UNTITLED,
      isUnsaved: unsaved,
      sheets: Object.fromEntries(
        document.sheets.flatMap(sheet =>
          sheet.type === 'number'
            ? [
                [
                  sheet.id,
                  (keepViewState ? previous.sheets[sheet.id] : undefined) ?? defaultSheetView(),
                ],
              ]
            : []
        )
      ),
    });
  });

  // The active sheet is shown with its new view state; the stores follow the rest of the document
  showActiveSheet({ reload: true });
}

/** Close the document: no sheets, no file */
export function closeDocument(): void {
  runAsLoad(() => {
    useViewChangesStore.getState().setViewChanged(false);
    useDocumentStore.getState().reset();
    useViewStateStore.getState().reset();
  });
}

/** A new document with one number sheet */
export function newDocument(): void {
  closeDocument();
  addSheet(SheetTypes.Number);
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
    view.setFile(UNTITLED);
  }

  return id;
}

/** Remove a sheet; the last remaining sheet becomes active */
export function removeSheet(id: SheetId): void {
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

/** Make a sheet active; its domain store gets it first, so both are in sync when views render */
export function setActiveSheet(id: SheetId | null): void {
  const sheet = id ? useDocumentStore.getState().sheets[id] : undefined;

  if (sheet?.type === 'calculator') {
    useCalculatorStore.getState().setSheet(sheet.id);
  } else if (sheet?.type === 'number') {
    useBitsStore.getState().setSheet(sheet.id);
  }

  useViewStateStore.getState().setActiveSheet(id);
}

/**
 * Change a number sheet's resolution (the document masks the value, rebuilds the rows and drops
 * the signs of removed words). A focused block that no longer exists loses the focus.
 */
export function setNumberResolution(id: SheetId, resolution: Resolution): void {
  useDocumentStore.getState().setNumberResolution(id, resolution);

  const view = useViewStateStore.getState();
  const focused = selectSheetView(view, id).focusedBlock;
  if (focused && (focused.bits > resolution || (focused.index + 1) * focused.bits > resolution)) {
    view.setFocusedBlock(id, null);
  }
}

/** The document was saved to `file` */
export function markSaved(file: DocumentFile | null): void {
  useViewStateStore.getState().setFile(file);
  useViewStateStore.getState().setUnsaved(false);
  useViewChangesStore.getState().setViewChanged(false);
}
