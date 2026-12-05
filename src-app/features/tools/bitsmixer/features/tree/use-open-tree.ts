/**
 * What's open in a Tree monitor, its selection and its first row (UI.md, "The Tree monitor").
 * Kept by positions (`[1, 500000]`: the root's second member, its item 500,000), so a new value of
 * the same shape opens the same rows again: on each new value the root is read again, then every
 * open path, its parents first, as their items arrive. A position the new value doesn't have stays
 * closed. Not saved: a monitor's scroll and folds are the view's (DOCUMENT.md, "Not saved").
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FLAG,
  FORMAT,
  isContainer,
  XML_STYLE,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import {
  nodeAt,
  openNode,
  rowOf,
  setNotes,
  setShown,
  toggle,
  type Note,
  type OpenNode,
  type TreeRow,
} from './tree-rows';

/** An open XML node with more children than this shows its white space (not read for it) */
const SPACE_SCAN_MAX = 65536;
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

/** Every open path under a node */
function collect(n: OpenNode, at: number[], out: number[][]): void {
  for (const [k, c] of n.open) {
    out.push([...at, k]);
    collect(c, [...at, k], out);
  }
}

/**
 * An open node's comment rows: the comments inside its range (the root's: the whole
 * source), each before the first child that ends after it. One inside a child's range goes before
 * that child (between a name and its value, a block scalar's header), unless it's inside a
 * container's own bytes: then it's that container's, shown when it's open. Null while a child's
 * item isn't here
 */
export function notesOf(
  node: { item: number; count: number; first: number },
  range: { offset: number; length: number } | null,
  comments: readonly { offset: number }[],
  item: (i: number) => RecordItem | undefined
): Note[] | null {
  const from = range ? range.offset : 0;
  const to = range ? range.offset + range.length : Number.MAX_SAFE_INTEGER;
  let lo = 0;
  let hi = comments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (comments[mid].offset < from) lo = mid + 1;
    else hi = mid;
  }
  const notes: Note[] = [];
  let k = 0;
  for (let ci = lo; ci < comments.length && comments[ci].offset < to; ci++) {
    const at = comments[ci].offset;
    for (; k < node.count; k++) {
      const it = item(node.first + k);
      if (!it) return null;
      if (it.offset + it.length > at) break;
    }
    if (k < node.count) {
      const it = item(node.first + k);
      if (!it) return null;
      if (isContainer(it) && at >= it.offset) continue; // the child's own
    }
    notes.push({ at: k, comment: ci });
  }
  return notes;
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
 * `hideSpace`: an XML element's white-space-only texts take no row. Worked out per open
 * node once its children's items are here (up to SPACE_SCAN_MAX children). `showComments`: the
 * record's comments as rows, in each open node that has up to SPACE_SCAN_MAX children.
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

  // A new value (and its stale layer gone): the root again, then what was open
  useEffect(() => {
    const t = record.trailer;
    if (record.stale || !t) {
      if (!t && !record.stale && (record.error || record.notRecord)) setRoot(null);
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
      setRoot(openNode(t.root, isContainer(rootItem) ? rootItem.count : 0, rootItem.first));
      return;
    }
    if (!root || reopen.current.length === 0) return;
    // Open again what can be: a path whose parent is open, with its item here
    let next = root;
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
        next = toggle(next, path, true, { item: idx, count: it.count, first: it.first });
      }
    }
    reopen.current = left;
    if (next !== root) setRoot(next);
    if (waiting.length) record.want(waiting, []);
  }, [record, record.version, record.epoch, record.stale, root, followTick]);

  // Another view's user opened or closed folds: the same here, the selection kept visible
  useEffect(() => {
    if (!shared) return;
    return subscribeFolds(shared, (paths, by) => {
      if (by === me) return;
      const want = new Set(paths.map(p => p.join('/')));
      setRoot(r => {
        if (!r) {
          openPaths.current = paths.map(p => [...p]);
          return r;
        }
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
        setSelected(sel => {
          const shown = visibleSelection(next, sel);
          return shown === sel ? sel : shown;
        });
        return next;
      });
      setFollowTick(n => n + 1);
    });
  }, [shared, me]);

  // XML's white space between elements: hidden (or shown again) in each open node; HTML's too
  const xml = record.trailer?.format === FORMAT.xml || record.trailer?.format === FORMAT.html;
  useEffect(() => {
    if (!root || !xml) return;
    const paths: number[][] = [[]];
    collect(root, [], paths);
    let next = root;
    const want: number[] = [];
    for (const p of paths) {
      const n = nodeAt(next, p);
      if (!n) continue;
      if (!hideSpace || n.count > SPACE_SCAN_MAX) {
        next = setShown(next, p, null);
        continue;
      }
      const shown: number[] = [];
      let missing = false;
      for (let k = 0; k < n.count; k++) {
        const it = record.item(n.first + k);
        if (!it) {
          missing = true;
          want.push(n.first + k);
          continue;
        }
        if (!(it.kind === 'text' && (it.style & XML_STYLE.space) !== 0)) shown.push(k);
      }
      if (missing) continue;
      next = setShown(next, p, shown.length === n.count ? null : shown);
    }
    if (want.length) record.want(want, []);
    if (next !== root) setRoot(next);
  }, [root, record, record.version, hideSpace, xml]);

  // The comments as rows, or none
  const commented = showComments && !xml && (record.trailer?.comments ?? 0) > 0;
  useEffect(() => {
    if (!root) return;
    if (commented && !record.comments) {
      record.wantComments();
      return;
    }
    const paths: number[][] = [[]];
    collect(root, [], paths);
    let next = root;
    const want: number[] = [];
    for (const p of paths) {
      const n = nodeAt(next, p);
      if (!n) continue;
      if (!commented || !record.comments || n.count > SPACE_SCAN_MAX) {
        next = setNotes(next, p, null);
        continue;
      }
      const self = p.length === 0 ? null : record.item(n.item);
      if (p.length && !self) {
        want.push(n.item);
        continue;
      }
      // The root's range is the whole source: comments before it and after it show under it
      const range = self && !(self.flags & FLAG.synthetic) ? self : null;
      const notes = notesOf(n, range, record.comments, i => record.item(i));
      if (!notes) {
        for (let k = 0; k < n.count; k++) if (!record.item(n.first + k)) want.push(n.first + k);
        continue;
      }
      next = setNotes(next, p, notes);
    }
    if (want.length) record.want(want, []);
    if (next !== root) setRoot(next);
  }, [root, record, record.version, commented]);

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

  const toggleRow = useCallback((row: TreeRow, item: RecordItem, open: boolean) => {
    userChanged.current = true;
    setRoot(r =>
      r
        ? toggle(
            r,
            row.path,
            open,
            open ? { item: row.item, count: item.count, first: item.first } : undefined
          )
        : r
    );
  }, []);

  // A path to reveal: the containers on the way are opened as their items arrive
  const revealing = useRef<number[] | null>(null);
  const [revealTick, setRevealTick] = useState(0);
  useEffect(() => {
    const path = revealing.current;
    if (!path || !root) return;
    let r = root;
    let blocked = false;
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
        record.want([idx], []);
        if (r !== root) setRoot(r);
        return; // again when it's here (record.version)
      }
      if (!isContainer(it)) {
        blocked = true;
        break;
      }
      r = toggle(r, sub, true, { item: idx, count: it.count, first: it.first });
    }
    revealing.current = null;
    if (r !== root) {
      userChanged.current = true;
      setRoot(r);
    }
    if (blocked) return;
    setSelected(path);
    const row = rowOf(r, path);
    if (row !== null) setTop(Math.max(0, row - 4));
  }, [root, record, record.version, revealTick]);

  const reveal = useCallback((path: number[]) => {
    revealing.current = path;
    setRevealTick(n => n + 1);
  }, []);

  return { root, top, selected, setTop, select: setSelected, toggleRow, reveal };
}
