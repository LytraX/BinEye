/**
 * The number sheet view's UI state that isn't persisted: which number sheet the bits view shows,
 * and whether its rows and groups scroll. The sheet itself is read from the document store, and
 * its focus, scroll and flags from the view-state store, through the selectors in
 * `number-sheet-hooks.ts`; edits go through their actions.
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md ("Number sheets").
 */
import { create } from 'zustand';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { selectNumberSheet, useDocumentStore } from './document-store';

interface BitsState {
  /** The number sheet the bits view shows ('' for none) */
  sheetId: SheetId;
  /**
   * Bumped each time a sheet is shown (also the same one again after a load) and on a reset: the
   * view restores the saved scroll positions and re-measures its scrollers then. It never goes
   * back, so a reset followed by showing a sheet always changes it.
   */
  shown: number;
  /** Whether the rows scroll horizontally (all rows have the same minimum width) */
  hasHorizontalScroll: boolean;
  /** Whether the groups scroll vertically */
  hasVerticalScroll: boolean;
}

interface BitsStore extends BitsState {
  reset(): void;
  setHasHorizontalScroll: (hasHorizontalScroll: boolean) => void;
  setHasVerticalScroll: (hasVerticalScroll: boolean) => void;
  /** Show a number sheet */
  setSheet: (sheetId: SheetId) => void;
}

const initialBitsState = (): BitsState => ({
  sheetId: '',
  shown: 0,
  hasHorizontalScroll: false,
  hasVerticalScroll: false,
});

export const useBitsStore = create<BitsStore>()((set, get) => ({
  ...initialBitsState(),
  reset() {
    set({ ...initialBitsState(), shown: get().shown + 1 });
  },
  setHasHorizontalScroll(hasHorizontalScroll) {
    set({ hasHorizontalScroll });
  },
  setHasVerticalScroll(hasVerticalScroll) {
    set({ hasVerticalScroll });
  },
  setSheet(sheetId) {
    if (!selectNumberSheet(useDocumentStore.getState(), sheetId)) {
      console.warn(`No number sheet with id ${sheetId}`);
      return;
    }

    set({ sheetId, shown: get().shown + 1 });
  },
}));

// A removed sheet resets the view
useDocumentStore.subscribe(state => {
  const { sheetId } = useBitsStore.getState();
  if (sheetId && !selectNumberSheet(state, sheetId)) {
    useBitsStore.getState().reset();
  }
});
