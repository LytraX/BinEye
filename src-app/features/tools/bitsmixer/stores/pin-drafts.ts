/**
 * A pin's path being typed (task 120; UI.md, "The path field"): one per Tree monitor at a time.
 * The engine's own parser checks it (the hidden op `<tree>~check`, engine/graph-glue.ts) while the
 * pin keeps its last good path; the check's answer is the field's.
 */
import { create } from 'zustand';

/** The engine's id of a Tree monitor's pin: the hidden op that gives the pin's value */
export function pinNodeId(tree: string, pin: string): string {
  return `${tree}~pin~${pin}`;
}

/** The engine's id of a Tree monitor's path check */
export function checkNodeId(tree: string): string {
  return `${tree}~check`;
}

export interface PinDraft {
  pin: string;
  text: string;
}

interface PinDraftsState {
  drafts: Record<string, PinDraft>;
  setDraft(tree: string, draft: PinDraft | null): void;
}

export const usePinDrafts = create<PinDraftsState>(set => ({
  drafts: {},
  setDraft(tree, draft) {
    set(s => {
      const drafts = { ...s.drafts };
      if (draft) drafts[tree] = draft;
      else delete drafts[tree];
      return { drafts };
    });
  },
}));
