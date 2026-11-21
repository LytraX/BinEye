/**
 * A pin's path being typed (task 120; UI.md, "The path field"): one per Tree monitor at a time.
 * The engine's own parser checks it (the hidden op `<tree>~check`, engine/graph-glue.ts) while the
 * pin keeps its last good path; the check's answer is the field's.
 *
 * A copy from a pin (task 120 fix 1, features/tree/copy.ts): a probe, one per Tree monitor while
 * it's asked, the hidden op `<tree>~copy` (`parse.path.bytes`) that finds the pin's item.
 *
 * A row menu's queries (task 121): while it's open, a hidden Query op per entry,
 * `<tree>~query~<k>`, for the count it shows.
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

/** The engine's id of a Tree monitor's copy probe */
export function copyNodeId(tree: string): string {
  return `${tree}~copy`;
}

/**
 * The engine's id of a query a Tree monitor's row menu offers (task 121): a hidden Query op each,
 * while the menu is open, for the count each entry shows
 */
export function queryProbeId(tree: string, k: number): string {
  return `${tree}~query~${k}`;
}

export interface CopyProbe {
  path: string;
  first: boolean;
  seq: number;
}

export interface PinDraft {
  pin: string;
  text: string;
}

interface PinDraftsState {
  drafts: Record<string, PinDraft>;
  setDraft(tree: string, draft: PinDraft | null): void;
  probes: Record<string, CopyProbe>;
  setProbe(tree: string, probe: CopyProbe | null): void;
  /** The queries a Tree monitor's row menu shows, per monitor, while it's open (task 121) */
  queries: Record<string, readonly string[]>;
  setQueries(tree: string, expressions: readonly string[] | null): void;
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
  probes: {},
  setProbe(tree, probe) {
    set(s => {
      const probes = { ...s.probes };
      if (probe) probes[tree] = probe;
      else delete probes[tree];
      return { probes };
    });
  },
  queries: {},
  setQueries(tree, expressions) {
    set(s => {
      if (!expressions && !s.queries[tree]) return {};
      const queries = { ...s.queries };
      if (expressions) queries[tree] = expressions;
      else delete queries[tree];
      return { queries };
    });
  },
}));
