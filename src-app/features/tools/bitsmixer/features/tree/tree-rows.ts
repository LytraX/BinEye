/**
 * The Tree monitor's rows (UI.md, "The Tree monitor"): which item each row of the view shows, from
 * the containers that are open. Pure, and never a list of rows: a million-item array open is one
 * entry here.
 *
 * The record keeps a container's children side by side (ENGINE.md, "Records"), so the child k of
 * an item is item `first + k`, known without reading its siblings. A row is found from the open
 * containers alone: an open container takes 1 + its children's rows, and only the open ones among
 * them add more. The root is row 0 and starts open.
 *
 * **Hidden children** (an XML element's white-space-only text): an open node may list
 * the positions it shows (`shown`); the others take no row. Positions stay the children's own (a
 * path names a child by its place among all of them), so a row's path is the same whether white
 * space shows or not.
 *
 * **Comment rows**: an open node may list its notes, the file's comments that fall
 * between its children (`notes`, from the record's comment table), each a row before the child at
 * its shown position (`at`; the shown count: after the last). A note's row is quiet: no item, no
 * path of its own (its `comment` is the table's index). Children keep their positions.
 */

/** An open container: its item, its children's count and first index, and its open children */
export interface OpenNode {
  item: number;
  count: number;
  first: number;
  /** Open children, by their position among the container's children */
  open: Map<number, OpenNode>;
  /** The positions shown, in order, when some are hidden; absent: every child shows */
  shown?: readonly number[];
  /** Comment rows, in order: each before the child at shown position `at` */
  notes?: readonly Note[];
  /** Opened, and its children not all read yet: `shown` grows with them (`arrangeRows`) */
  reading?: boolean;
  /** This node's rows: itself and, open, its children and theirs (worked out by `rowsOf`) */
  rows: number;
}

/** A comment row: before the shown child `at` (the shown count: after the last); `comment` is
 * the comment table's index */
export interface Note {
  at: number;
  comment: number;
}

export function openNode(item: number, count: number, first: number): OpenNode {
  return { item, count, first, open: new Map(), rows: 1 + count };
}

/** A container just opened: no child has a row until it's known which of them show */
export function unreadNode(item: number, count: number, first: number): OpenNode {
  return { ...openNode(item, count, first), shown: [], reading: true, rows: 1 };
}

/** The children a node shows */
function shownCount(n: OpenNode): number {
  return n.shown ? n.shown.length : n.count;
}

/** A position's place among the shown children (-1: hidden) */
export function shownIndex(n: OpenNode, k: number): number {
  if (!n.shown) return k >= 0 && k < n.count ? k : -1;
  let lo = 0;
  let hi = n.shown.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (n.shown[mid] === k) return mid;
    if (n.shown[mid] < k) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** The notes before the shown child `v` (those at `v` or before) */
function notesBefore(n: OpenNode, v: number): number {
  const notes = n.notes;
  if (!notes?.length) return 0;
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].at <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A node's rows again, after a change below it */
export function rowsOf(n: OpenNode): number {
  let rows = 1 + shownCount(n) + (n.notes?.length ?? 0);
  for (const [k, c] of n.open) if (shownIndex(n, k) >= 0) rows += rowsOf(c) - 1;
  n.rows = rows;
  return rows;
}

/** One row: the item it shows, where it is (the positions from the root) and its depth */
export interface TreeRow {
  item: number;
  /** The positions among their parents' children, from the root's child down; [] for the root */
  path: number[];
  depth: number;
  /** The row's item is open (a container shown with its children) */
  open: boolean;
  /** The parent's item (-1 for the root) */
  parent: number;
  /** A comment row: the comment table's index; its item is -1 */
  comment?: number;
}

/** The row at `r` (0: the root), or null past the last */
export function rowAt(root: OpenNode, r: number): TreeRow | null {
  if (r < 0 || r >= root.rows) return null;
  const path: number[] = [];
  let node = root;
  let pos = r;
  let parent = -1;
  for (;;) {
    if (pos === 0) return { item: node.item, path, depth: path.length, open: true, parent };
    pos -= 1;
    // The open children before `pos`, in order: each takes rows - 1 more than its one row
    const n0 = node;
    const kids = [...node.open.entries()]
      .map(([at, sub]) => [shownIndex(n0, at), at, sub] as const)
      .filter(([v]) => v >= 0)
      .sort((a, b) => a[0] - b[0]);
    let extra = 0;
    let into: OpenNode | null = null;
    let k = -1;
    for (const [v, at, sub] of kids) {
      const start = v + notesBefore(n0, v) + extra;
      if (pos < start) break;
      if (pos < start + sub.rows) {
        into = sub;
        k = at;
        pos -= start;
        break;
      }
      extra += sub.rows - 1;
    }
    if (into) {
      path.push(k);
      parent = node.item;
      node = into;
      continue;
    }
    // The entries: the shown children with the notes among them (note j's entry is at + j)
    const q = pos - extra;
    let v = q;
    const notes = node.notes;
    if (notes?.length) {
      let lo = 0;
      let hi = notes.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (notes[mid].at + mid < q) lo = mid + 1;
        else hi = mid;
      }
      if (lo < notes.length && notes[lo].at + lo === q) {
        return {
          item: -1,
          path: [...path, -1 - lo],
          depth: path.length + 1,
          open: false,
          parent: node.item,
          comment: notes[lo].comment,
        };
      }
      v = q - lo;
    }
    k = node.shown ? node.shown[v] : v;
    return {
      item: node.first + k,
      path: [...path, k],
      depth: path.length + 1,
      open: false,
      parent: node.item,
    };
  }
}

/** The open node at a path of positions, or null */
export function nodeAt(root: OpenNode, path: readonly number[]): OpenNode | null {
  let n: OpenNode | undefined = root;
  for (const k of path) {
    n = n?.open.get(k);
    if (!n) return null;
  }
  return n ?? null;
}

/** The row of a path (the inverse of rowAt), or null when a container on the way is closed */
export function rowOf(root: OpenNode, path: readonly number[]): number | null {
  let row = 0;
  let node = root;
  for (let i = 0; i < path.length; i++) {
    const k = path[i];
    const v = shownIndex(node, k);
    if (v < 0) return null;
    let extra = 0;
    for (const [at, sub] of node.open)
      if (at < k && shownIndex(node, at) >= 0) extra += sub.rows - 1;
    row += 1 + v + notesBefore(node, v) + extra;
    if (i === path.length - 1) return row;
    const next = node.open.get(k);
    if (!next) return null;
    node = next;
  }
  return row;
}

/**
 * Opens (or closes) the container at `path`: `node` is what it opens as. Returns a new root (the
 * old one is left as it was, for React)
 */
export function toggle(
  root: OpenNode,
  path: readonly number[],
  open: boolean,
  node?: OpenNode
): OpenNode {
  if (path.length === 0) return root; // the root stays open
  const copy = (n: OpenNode): OpenNode => ({ ...n, open: new Map(n.open) });
  const next = copy(root);
  let n = next;
  for (let i = 0; i < path.length - 1; i++) {
    const c = n.open.get(path[i]);
    if (!c) return root;
    const cc = copy(c);
    n.open.set(path[i], cc);
    n = cc;
  }
  const k = path[path.length - 1];
  if (open) {
    if (!node || n.open.has(k)) return root;
    n.open.set(k, node);
  } else {
    if (!n.open.has(k)) return root;
    n.open.delete(k);
  }
  rowsOf(next);
  return next;
}

/**
 * Sets the positions an open node shows (`shown`; null: every child), and whether more of them are
 * to come (`reading`). Returns a new root, or the same when nothing changed
 */
export function setShown(
  root: OpenNode,
  path: readonly number[],
  shown: readonly number[] | null,
  reading = false
): OpenNode {
  const at = nodeAt(root, path);
  if (!at) return root;
  const same =
    (shown === null && !at.shown) ||
    (shown !== null &&
      !!at.shown &&
      at.shown.length === shown.length &&
      at.shown.every((x, i) => x === shown[i]));
  if (same && !!at.reading === reading) return root;
  const copy = (n: OpenNode): OpenNode => ({ ...n, open: new Map(n.open) });
  const next = copy(root);
  let n = next;
  for (const k of path) {
    const c = n.open.get(k);
    if (!c) return root;
    const cc = copy(c);
    n.open.set(k, cc);
    n = cc;
  }
  if (reading) n.reading = true;
  else delete n.reading;
  if (shown === null) delete n.shown;
  else n.shown = shown;
  rowsOf(next);
  return next;
}

/**
 * Sets an open node's comment rows (null: none). Returns a new root, or the same when
 * nothing changed
 */
export function setNotes(
  root: OpenNode,
  path: readonly number[],
  notes: readonly Note[] | null
): OpenNode {
  const at = nodeAt(root, path);
  if (!at) return root;
  const same =
    ((notes === null || notes.length === 0) && !at.notes) ||
    (notes !== null &&
      !!at.notes &&
      at.notes.length === notes.length &&
      at.notes.every((x, i) => x.at === notes[i].at && x.comment === notes[i].comment));
  if (same) return root;
  const copy = (n: OpenNode): OpenNode => ({ ...n, open: new Map(n.open) });
  const next = copy(root);
  let n = next;
  for (const k of path) {
    const c = n.open.get(k);
    if (!c) return root;
    const cc = copy(c);
    n.open.set(k, cc);
    n = cc;
  }
  if (notes === null || notes.length === 0) delete n.notes;
  else n.notes = notes;
  rowsOf(next);
  return next;
}
