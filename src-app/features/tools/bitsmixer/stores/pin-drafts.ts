/**
 * A pin's path being typed (UI.md, "The path field"): one per Tree monitor at a time.
 * The engine's own parser checks it (the hidden op `<tree>~check`, projection/hidden-ids.ts) while the
 * pin keeps its last good path; the check's answer is the field's.
 *
 * A copy from a pin (features/tree/copy.ts): a probe, one per Tree monitor while
 * it's asked, the hidden op `<tree>~copy` (`record.path.bytes`) that finds the pin's item.
 *
 * A row menu's queries: while it's open, a hidden Query op per entry,
 * `<tree>~query~<k>`, for the count it shows. Each view of the monitor (its node, its sidebar tab)
 * owns its menu's list: the engine gets them merged, an expression once, so one view's menu closing
 * never takes the other's counts.
 *
 * A Diff's Copy and Save: the names its patch has in them, while one reads it.
 *
 * A Text view's item and encoding, a copy's probe, a row menu's queries and a Diff's names are keyed by the node's
 * id on a tab, and by `~<hash>/<id>` inside a chain's definition (`versionViewKey`): the engine
 * computes one definition per version, so that view is the version's, shared by all its
 * instances, and never a tab node's of the same id. A pin path being typed and a Query's
 * completion stay keyed by the node's id: inside an instance those two aids don't run.
 */
import { create } from 'zustand';

import type { PinDraft, CopyProbe } from '@shared/tools/bitsmixer/projection/hidden-ids';
import type { PatchNames } from '@shared/tools/bitsmixer/projection/diff';

interface PinDraftsState {
  drafts: Record<string, PinDraft>;
  setDraft(tree: string, draft: PinDraft | null): void;
  probes: Record<string, CopyProbe>;
  setProbe(tree: string, probe: CopyProbe | null): void;
  /** The queries the Tree monitors' row menus show, merged per monitor, while one is open */
  queries: Record<string, readonly string[]>;
  /** Each view's own list, by monitor and by the view (`owner`) */
  queryOwners: Record<string, Record<string, readonly string[]>>;
  setQueries(tree: string, expressions: readonly string[] | null, owner?: string): void;
  /**
   * A Tree monitor's view gone: its queries go, on a tab and in the version shown
   * (`~<hash>/<id>`)
   */
  dropQueries(tree: string, owner?: string): void;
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
  /** The names of A and B in the patch a Diff's view copies or saves, by the monitor's id */
  patches: Record<string, PatchNames>;
  setPatch(monitor: string, names: PatchNames | null): void;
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
  patches: {},
  setPatch(monitor, names) {
    set(s => {
      const patches = { ...s.patches };
      if (names) patches[monitor] = names;
      else delete patches[monitor];
      return { patches };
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
  queryOwners: {},
  dropQueries(tree, owner = NODE_VIEW) {
    set(s => {
      const gone = Object.keys(s.queryOwners).filter(
        k =>
          (k === tree || (isVersionViewKey(k) && k.endsWith('/' + tree))) && s.queryOwners[k][owner]
      );
      if (!gone.length) return {};
      let next = s;
      for (const k of gone) next = { ...next, ...withOwnQueries(next, k, owner, null) };
      return { queries: next.queries, queryOwners: next.queryOwners };
    });
  },
  setQueries(tree, expressions, owner = NODE_VIEW) {
    set(s => {
      if (!expressions && !s.queryOwners[tree]?.[owner]) return {};
      return withOwnQueries(s, tree, owner, expressions);
    });
  },
}));

/** The owner of a Tree monitor's queries on its node; a sidebar view has its own */
export const NODE_VIEW = 'node';

/** One view's queries set (or gone), and the monitor's merged list after it */
function withOwnQueries(
  s: Pick<PinDraftsState, 'queries' | 'queryOwners'>,
  tree: string,
  owner: string,
  expressions: readonly string[] | null
): Pick<PinDraftsState, 'queries' | 'queryOwners'> {
  const own = { ...(s.queryOwners[tree] ?? {}) };
  if (expressions) own[owner] = expressions;
  else delete own[owner];
  const queryOwners = { ...s.queryOwners };
  const queries = { ...s.queries };
  const merged = [...new Set(Object.values(own).flat())];
  if (Object.keys(own).length) queryOwners[tree] = own;
  else delete queryOwners[tree];
  if (merged.length) queries[tree] = merged;
  else delete queries[tree];
  return { queries, queryOwners };
}

/** A node's page state inside a version's definition: the version's, whatever level shows it */
export function versionViewKey(hash: string, node: string): string {
  return `~${hash}/${node}`;
}

export function isVersionViewKey(key: string): boolean {
  return key.startsWith('~');
}

export interface VersionView {
  steps: Record<string, number>;
  detected: Record<string, string>;
  probes: Record<string, CopyProbe>;
  queries: Record<string, readonly string[]>;
  patches: Record<string, PatchNames>;
}

/** Each version's view that has any, by hash, its keys the definition's own node ids */
export function versionViews(
  state: Pick<PinDraftsState, keyof VersionView> = usePinDrafts.getState()
): Map<string, VersionView> {
  const views = new Map<string, VersionView>();
  const take = <K extends keyof VersionView>(field: K) => {
    for (const [key, value] of Object.entries(state[field])) {
      if (!isVersionViewKey(key)) continue;
      const slash = key.indexOf('/');
      if (slash < 0) continue;
      const hash = key.slice(1, slash);
      let view = views.get(hash);
      if (!view)
        views.set(hash, (view = { steps: {}, detected: {}, probes: {}, queries: {}, patches: {} }));
      (view[field] as Record<string, unknown>)[key.slice(slash + 1)] = value;
    }
  };
  take('steps');
  take('detected');
  take('probes');
  take('queries');
  take('patches');
  return views;
}

/**
 * A version's view goes with it to the version an edit made of it. Views are shared by every
 * instance of a hash, so each move decides for itself: one whose `from` keeps instances copies them
 * (`keep`), one whose `from` keeps none moves them. With `keepTarget`, a `to` that has views of its
 * own keeps them, and a `from` with no instances left loses its views all the same
 */
export function moveVersionViews(
  moves: readonly { from: string; to: string; keep?: boolean }[],
  { keepTarget = false }: { keepTarget?: boolean } = {}
): void {
  const renames = moves.filter(m => m.from !== m.to);
  if (!renames.length) return;
  const own = keepTarget ? versionViews() : new Map<string, VersionView>();
  usePinDrafts.setState(s => {
    const move = <T>(all: Record<string, T>): Record<string, T> => {
      let out: Record<string, T> | null = null;
      for (const { from, to, keep } of renames) {
        const prefix = versionViewKey(from, '');
        const write = !own.has(to);
        for (const [key, value] of Object.entries(out ?? all)) {
          if (!key.startsWith(prefix)) continue;
          out ??= { ...all };
          if (!keep) delete out[key];
          if (write) out[versionViewKey(to, key.slice(prefix.length))] = value;
        }
      }
      return out ?? all;
    };
    return {
      steps: move(s.steps),
      detected: move(s.detected),
      probes: move(s.probes),
      queries: move(s.queries),
      queryOwners: move(s.queryOwners),
      patches: move(s.patches),
    };
  });
}
