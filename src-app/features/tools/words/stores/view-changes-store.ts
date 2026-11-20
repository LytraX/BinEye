/**
 * Whether the document has view changes since it was opened or saved (task 120 fix 1): a
 * calculator sheet's pan or zoom. They don't mark it unsaved (no `*`, no prompt before a discard),
 * but Save is offered for them, and writes them. Not part of the session: it starts clear.
 */
import { create } from 'zustand';

interface ViewChangesStore {
  viewChanged: boolean;
  setViewChanged: (viewChanged: boolean) => void;
}

export const useViewChangesStore = create<ViewChangesStore>((set, get) => ({
  viewChanged: false,
  setViewChanged(viewChanged) {
    if (get().viewChanged !== viewChanged) set({ viewChanged });
  },
}));
