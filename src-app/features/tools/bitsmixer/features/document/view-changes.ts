/**
 * Which store changes are the document's (task 120 fix 1): a real change marks it unsaved and goes
 * to the working copy; looking around doesn't. View changes (a pan, a zoom, another tab shown) are
 * kept in the stores, so the next write takes them, but they don't mark the document by
 * themselves.
 */
import type { SheetState } from '@/bitsmixer/stores/sheet-store';
import type { SheetTab } from '@/bitsmixer/stores/sheets-store';

/** What of the sheet shown is the document's, and its loads (another sheet shown or opened) */
export type SheetSnapshot = Pick<SheetState, 'nodes' | 'edges' | 'hideSpeedNotes' | 'loads'>;

export function sheetSnapshot(s: SheetSnapshot): SheetSnapshot {
  return { nodes: s.nodes, edges: s.edges, hideSpeedNotes: s.hideSpeedNotes, loads: s.loads };
}

/**
 * A real change of the sheet shown: a node, a wire, a parameter, a pin, its speed notes' setting.
 * Its viewport isn't one, and a sheet shown in its place (a tab, an Open: `loads`) isn't an edit.
 */
export function isRealSheetChange(prev: SheetSnapshot, next: SheetSnapshot): boolean {
  if (next.loads !== prev.loads) return false;
  return (
    next.nodes !== prev.nodes ||
    next.edges !== prev.edges ||
    next.hideSpeedNotes !== prev.hideSpeedNotes
  );
}

/** A real change of the tabs: one added, closed, renamed or reordered; the one shown isn't */
export function isRealTabsChange(prev: readonly SheetTab[], next: readonly SheetTab[]): boolean {
  return prev !== next;
}
