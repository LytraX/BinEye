/**
 * Small hooks for views: a sheet by id, the sheet list, the active sheet and the document file.
 * List selectors keep their previous array while the items are equal, so a view re-renders only
 * when what it lists changes (not on every edit of a sheet).
 */
import { NumberSheetV2, SheetV2 } from '@shared/format/words';
import { SheetId, SheetType } from '@shared/tools/words/domain/sheet';
import { DocumentData, selectSheet, useDocumentStore } from './document-store';
import { useViewStateStore } from './view-state-store';
import { useSelected } from '@utils/store/shown-value';

export interface SheetListItem {
  id: SheetId;
  type: SheetType;
  displayName: string;
}

/** A selector of a list derived from the document, returning the same array while it's equal */
function listSelector<T extends object>(
  item: (sheet: SheetV2) => T | null,
  same: (a: T, b: T) => boolean
) {
  let last: T[] = [];
  return (state: DocumentData): T[] => {
    const next = state.sheetOrder.flatMap(id => item(state.sheets[id]) ?? []);
    if (next.length === last.length && next.every((value, i) => same(value, last[i]))) {
      return last;
    }
    last = next;
    return next;
  };
}

/** The sheets in document order: id, type and name */
export const selectSheetList = listSelector<SheetListItem>(
  ({ id, type, displayName }) => ({ id, type, displayName }),
  (a, b) => a.id === b.id && a.type === b.type && a.displayName === b.displayName
);

/** The number sheets in document order (the sheets themselves) */
export const selectNumberSheets = listSelector<NumberSheetV2>(
  sheet => (sheet.type === 'number' ? sheet : null),
  (a, b) => a === b
);

/** The number sheets a Number Link can read: id and name */
export const selectNumberSheetList = listSelector<Pick<SheetListItem, 'id' | 'displayName'>>(
  ({ id, type, displayName }) => (type === 'number' ? { id, displayName } : null),
  (a, b) => a.id === b.id && a.displayName === b.displayName
);

export function useSheet(id: SheetId | null | undefined): SheetV2 | null {
  return useDocumentStore(state => selectSheet(state, id));
}

export function useSheetList(): SheetListItem[] {
  return useSelected(useDocumentStore, selectSheetList);
}

export function useNumberSheetList(): Pick<SheetListItem, 'id' | 'displayName'>[] {
  return useSelected(useDocumentStore, selectNumberSheetList);
}

export function useActiveSheetId(): SheetId | null {
  return useViewStateStore(state => state.activeSheetId);
}

export function useDocumentFile() {
  return useViewStateStore(state => state.file);
}

export function useIsUnsaved(): boolean {
  return useViewStateStore(state => state.isUnsaved);
}
