/**
 * A Tree monitor's folds, shared live by its views (its node and its sidebar tab: UI.md, "One
 * monitor in two places"): the open paths a view's user last opened or closed, and whether XML's
 * white space and the comments are shown. Keyed by the monitor's page state key (its id, or the
 * version's inside a chain definition). The session's only, as each view's folds always were.
 */
import { create } from 'zustand';

type Listener = (paths: readonly (readonly number[])[], by: symbol) => void;

const folds = new Map<string, readonly (readonly number[])[]>();
const listeners = new Map<string, Set<Listener>>();

/** The open paths last published for a monitor, or null when none were */
export function sharedFolds(key: string): readonly (readonly number[])[] | null {
  return folds.get(key) ?? null;
}

/** A view's folds after its user changed them: the other views of the monitor follow */
export function publishFolds(key: string, paths: readonly (readonly number[])[], by: symbol) {
  folds.set(key, paths);
  for (const fn of listeners.get(key) ?? []) fn(paths, by);
}

export function subscribeFolds(key: string, fn: Listener): () => void {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0) listeners.delete(key);
  };
}

interface TreeShown {
  /** XML's white space between elements shown, by monitor */
  space: Record<string, boolean>;
  /** The comments shown as rows, by monitor */
  comments: Record<string, boolean>;
  toggle(which: 'space' | 'comments', key: string): void;
}

export const useTreeShown = create<TreeShown>(set => ({
  space: {},
  comments: {},
  toggle(which, key) {
    set(s => ({ [which]: { ...s[which], [key]: !s[which][key] } }));
  },
}));
