/**
 * What's open in a Tree monitor, its selection and its first row (UI.md, "The Tree monitor").
 * Kept by positions (`[1, 500000]`: the root's second member, its item 500,000), so a new value of
 * the same shape opens the same rows again: on each new value the root is read again, then every
 * open path, its parents first, as their items arrive. A position the new value doesn't have stays
 * closed. Not saved: a monitor's scroll and folds are the view's (DOCUMENT.md, "Not saved").
 *
 * What is open is settled before the browser paints (layout effects): which children have a row is
 * known only from their items, so a fold drawn first and settled after would flash.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FORMAT, isContainer, type RecordItem } from '@shared/tools/bitsmixer/record/record';
import { arrangeRows, collect } from './arrange-rows';
import { nodeAt, rowOf, toggle, unreadNode, type OpenNode, type TreeRow } from './tree-rows';
import type { RecordView } from './use-record';
import { publishFolds, sharedFolds, subscribeFolds } from './tree-folds';

export interface OpenTree {
  root: OpenNode | null;
  top: number;
  selected: number[] | null;
  setTop: (top: number) => void;
  select: (path: number[]) => void;
  toggleRow: (row: TreeRow, item: RecordItem, open: boolean) => void;
  /** Opens every container down to a path (a pin's row, a highlighted range), then selects it */
  reveal: (path: number[]) => void;
}

/** The row a selection shows as: itself, or the nearest of its parents a closed fold hides it in */
export function visibleSelection(root: OpenNode, selected: number[] | null): number[] | null {
  if (!selected) return selected;
  for (let i = 1; i < selected.length; i++) {
    if (!nodeAt(root, selected.slice(0, i))) return selected.slice(0, i);
  }
  return selected;
}

/**
 * `hideSpace`: an XML element's white-space-only texts take no row. `showComments`: the record's
 * comments as rows (both in arrange-rows.ts).
 * `shared`: the monitor's key when its folds are shared by its views (tree-folds.ts): what this
 * view's user opens or closes is published, and what another view's user did is opened and closed
 * here, a selection a fold hides moved to the row that hides it
 */
export function useOpenTree(
  record: RecordView,
  hideSpace = false,
  showComments = false,
  shared?: string
): OpenTree {
  const [root, setRoot] = useState<OpenNode | null>(null);
  // The open tree as last set: effects of one commit each start from what the one before made
  const latest = useRef<OpenNode | null>(null);
  const put = useCallback((next: OpenNode | null) => {
    latest.current = next;
    setRoot(next);
  }, []);
  const [top, setTop] = useState(0);
  const [selected, setSelected] = useState<number[] | null>(null);
  /** The open paths to open again in the value being read */
  const reopen = useRef<number[][]>([]);
  const builtFor = useRef(-1);
  // A view shown after another one's user opened folds starts with them
  const openPaths = useRef<number[][]>(shared ? (sharedFolds(shared)?.map(p => [...p]) ?? []) : []);
  const me = useRef(Symbol('view')).current;
  /** This view's user changed the folds: they're published once they're in `root` */
  const userChanged = useRef(false);
  /** Bumped when another view's folds are to be opened here */
  const [followTick, setFollowTick] = useState(0);

  /** The rows are of the value whose items are read: a new value's root may still be on its way */
  const isOfValue = (r: RecordView) => !!r.trailer && (r.stale || builtFor.current === r.epoch);

  // A new value (and its stale layer gone): the root again, then what was open
  useLayoutEffect(() => {
    const t = record.trailer;
    if (record.stale || !t) {
      if (!t && !record.stale && (record.error || record.notRecord)) put(null);
      return;
    }
    if (builtFor.current !== record.epoch) {
      const rootItem = record.item(t.root);
      if (!rootItem) {
        record.want([t.root], []);
        return;
      }
      builtFor.current = record.epoch;
      reopen.current = openPaths.current.map(p => [...p]).sort((a, b) => a.length - b.length);
      put(unreadNode(t.root, isContainer(rootItem) ? rootItem.count : 0, rootItem.first));
      return;
    }
    const from = latest.current;
    if (!from || reopen.current.length === 0) return;
    // Open again what can be: a path whose parent is open, with its item here
    let next = from;
    const waiting: number[] = [];
    const left: number[][] = [];
    for (const path of reopen.current) {
      const parent = nodeAt(next, path.slice(0, -1));
      const k = path[path.length - 1];
      if (!parent) {
        // Its parent isn't open (yet, or ever): it waits for it, or goes
        if (left.some(p => p.length < path.length && path.join('/').startsWith(p.join('/') + '/')))
          left.push(path);
        continue;
      }
      if (k >= parent.count) continue;
      const idx = parent.first + k;
      const it = record.item(idx);
      if (!it) {
        waiting.push(idx);
        left.push(path);
        continue;
      }
      if (isContainer(it) && it.count > 0) {
        next = toggle(next, path, true, unreadNode(idx, it.count, it.first));
      }
    }
    reopen.current = left;
    if (next !== from) put(next);
    if (waiting.length) record.want(waiting, []);
  }, [record, record.version, record.epoch, record.stale, root, followTick, put]);

  // Another view's user opened or closed folds: the same here, the selection kept visible
  useEffect(() => {
    if (!shared) return;
    return subscribeFolds(shared, (paths, by) => {
      if (by === me) return;
      const want = new Set(paths.map(p => p.join('/')));
      const r = latest.current;
      if (!r) {
        openPaths.current = paths.map(p => [...p]);
      } else {
        const own: number[][] = [];
        collect(r, [], own);
        let next = r;
        // The deepest first, so each path closed is still open
        for (const p of own.sort((a, b) => b.length - a.length)) {
          if (!want.has(p.join('/')) && nodeAt(next, p)) next = toggle(next, p, false);
        }
        const open: number[][] = [];
        collect(next, [], open);
        const have = new Set(open.map(p => p.join('/')));
        reopen.current = paths
          .filter(p => !have.has(p.join('/')))
          .map(p => [...p])
          .sort((a, b) => a.length - b.length);
        setSelected(sel => visibleSelection(next, sel));
        if (next !== r) put(next);
      }
      setFollowTick(n => n + 1);
    });
  }, [shared, me, put]);

  // XML's white space between elements hidden (HTML's too), the comments as rows, or neither
  const xml = record.trailer?.format === FORMAT.xml || record.trailer?.format === FORMAT.html;
  const commented = showComments && !xml && (record.trailer?.comments ?? 0) > 0;
  const arrange = useCallback(
    (from: OpenNode) => arrangeRows(from, record, xml && hideSpace, commented),
    [record, xml, hideSpace, commented]
  );
  useLayoutEffect(() => {
    const from = latest.current;
    if (!from || !isOfValue(record)) return;
    if (commented && !record.comments) record.wantComments();
    const { root: next, want } = arrange(from);
    if (want.length) record.want(want, []);
    if (next !== from) put(next);
  }, [root, record, record.version, commented, arrange, put]);

  // The open paths, kept for the next value; the user's own changes published to the other views
  useEffect(() => {
    if (!root) return;
    const out: number[][] = [];
    collect(root, [], out);
    openPaths.current = out;
    if (shared && userChanged.current) {
      userChanged.current = false;
      publishFolds(shared, out, me);
    }
  }, [root, shared, me]);

  const toggleRow = useCallback(
    (row: TreeRow, item: RecordItem, open: boolean) => {
      if (!latest.current) return;
      userChanged.current = true;
      const node = open ? unreadNode(row.item, item.count, item.first) : undefined;
      put(toggle(latest.current, row.path, open, node));
    },
    [put]
  );

  // A path to reveal: the containers on the way are opened as their items arrive
  const revealing = useRef<number[] | null>(null);
  const [revealTick, setRevealTick] = useState(0);
  useLayoutEffect(() => {
    const path = revealing.current;
    const from = latest.current;
    if (!path || !from || !isOfValue(record)) return;
    let r = from;
    let blocked = false;
    const want: number[] = [];
    for (let i = 1; i < path.length; i++) {
      const sub = path.slice(0, i);
      if (nodeAt(r, sub)) continue;
      const parent = nodeAt(r, path.slice(0, i - 1));
      if (!parent || path[i - 1] >= parent.count) {
        blocked = true;
        break;
      }
      const idx = parent.first + path[i - 1];
      const it = record.item(idx);
      if (!it) {
        want.push(idx);
        break;
      }
      if (!isContainer(it)) {
        blocked = true;
        break;
      }
      r = toggle(r, sub, true, unreadNode(idx, it.count, it.first));
    }
    // Its row is known once the nodes on the way know which of their children show
    const arranged = arrange(r);
    r = arranged.root;
    const reading = path.some((_, i) => nodeAt(r, path.slice(0, i))?.reading);
    if (r !== from) {
      userChanged.current = true;
      put(r);
    }
    if (!blocked && (want.length || reading)) {
      record.want([...want, ...arranged.want], []);
      return; // again when they're here (record.version)
    }
    revealing.current = null;
    if (blocked) return;
    setSelected(path);
    const row = rowOf(r, path);
    if (row !== null) setTop(Math.max(0, row - 4));
  }, [root, record, record.version, revealTick, arrange, put]);

  const reveal = useCallback((path: number[]) => {
    revealing.current = path;
    setRevealTick(n => n + 1);
  }, []);

  return { root, top, selected, setTop, select: setSelected, toggleRow, reveal };
}
