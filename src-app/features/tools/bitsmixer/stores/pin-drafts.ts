/**
 * A pin's path being typed (UI.md, "The path field"): one per Tree monitor at a time.
 * The engine's own parser checks it (the hidden op `<tree>~check`, engine/graph-glue.ts) while the
 * pin keeps its last good path; the check's answer is the field's.
 *
 * A copy from a pin (features/tree/copy.ts): a probe, one per Tree monitor while
 * it's asked, the hidden op `<tree>~copy` (`parse.path.bytes`) that finds the pin's item.
 *
 * A row menu's queries: while it's open, a hidden Query op per entry,
 * `<tree>~query~<k>`, for the count it shows.
 */
import { create } from 'zustand';

import type { PinDraft, CopyProbe } from '@shared/tools/bitsmixer/projection/hidden-ids';
export * from '@shared/tools/bitsmixer/projection/hidden-ids';

interface PinDraftsState {
  drafts: Record<string, PinDraft>;
  setDraft(tree: string, draft: PinDraft | null): void;
  probes: Record<string, CopyProbe>;
  setProbe(tree: string, probe: CopyProbe | null): void;
  /** The queries a Tree monitor's row menu shows, per monitor, while it's open */
  queries: Record<string, readonly string[]>;
  setQueries(tree: string, expressions: readonly string[] | null): void;
  /** A Query field's completion: the prefix's query, per Query node, while it completes */
  completes: Record<string, string>;
  setComplete(node: string, expression: string | null): void;
  /**
   * The item a Text view shows of a list, by the monitor's id: its hidden Item at
   * (`textItemId`) gives it, so the view and its line index read one item. Not saved
   */
  steps: Record<string, number>;
  setStep(monitor: string, index: number): void;
  /**
   * The encoding a Text view's Auto reads its bytes in, by the monitor's id: the one
   * Detect encoding named, or UTF-8 when it named none. The line index counts in its units (a
   * UTF-16 text's newlines are two bytes). Not saved: the next run detects again
   */
  detected: Record<string, string>;
  setDetected(monitor: string, encoding: string | null): void;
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
