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

/**
 * The engine's id of a Query field's completion (task 121 part 4): a hidden Query op of the
 * prefix being completed, wired from the same record, whose first matches give the names
 */
export function completeNodeId(query: string): string {
  return `${query}~complete`;
}

export interface CopyProbe {
  path: string;
  first: boolean;
  seq: number;
}

export interface PinDraft {
  pin: string;
  text: string;
  /**
   * The path's language: an XML tree's are XPath (task 125), an HTML tree's Query a CSS selector
   * or an XPath (task 129); JSONPath when absent
   */
  language?: 'jsonpath' | 'xpath' | 'css';
}

interface PinDraftsState {
  drafts: Record<string, PinDraft>;
  setDraft(tree: string, draft: PinDraft | null): void;
  probes: Record<string, CopyProbe>;
  setProbe(tree: string, probe: CopyProbe | null): void;
  /** The queries a Tree monitor's row menu shows, per monitor, while it's open (task 121) */
  queries: Record<string, readonly string[]>;
  setQueries(tree: string, expressions: readonly string[] | null): void;
  /** A Query field's completion: the prefix's query, per Query node, while it completes */
  completes: Record<string, string>;
  setComplete(node: string, expression: string | null): void;
  /**
   * The item a Text view shows of a list, by the monitor's id (task 131): its hidden Item at
   * (`textItemId`) gives it, so the view and its line index read one item. Not saved
   */
  steps: Record<string, number>;
  setStep(monitor: string, index: number): void;
  /**
   * The encoding a Text view's Auto reads its bytes in, by the monitor's id (task 144): the one
   * Detect encoding named, or UTF-8 when it named none. The line index counts in its units (a
   * UTF-16 text's newlines are two bytes). Not saved: the next run detects again
   */
  detected: Record<string, string>;
  setDetected(monitor: string, encoding: string | null): void;
}

/** A Text view's item of a list (task 131): a hidden Item at on the list wired into it */
export function textItemId(monitor: string): string {
  return `${monitor}~item`;
}

export const usePinDrafts = create<PinDraftsState>(set => ({
  detected: {},
  setDetected(monitor, encoding) {
    set(s => {
      if ((s.detected[monitor] ?? null) === encoding) return {};
      const detected = { ...s.detected };
      if (encoding === null) delete detected[monitor];
      else detected[monitor] = encoding;
      return { detected };
    });
  },
  steps: {},
  setStep(monitor, index) {
    set(s => (s.steps[monitor] === index ? {} : { steps: { ...s.steps, [monitor]: index } }));
  },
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
  completes: {},
  setComplete(node, expression) {
    set(s => {
      if (s.completes[node] === (expression ?? undefined)) return {};
      const completes = { ...s.completes };
      if (expression !== null) completes[node] = expression;
      else delete completes[node];
      return { completes };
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
