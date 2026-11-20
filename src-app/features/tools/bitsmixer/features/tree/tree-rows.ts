/**
 * The Tree monitor's rows (UI.md, "The Tree monitor"): which item each row of the view shows, from
 * the containers that are open. Pure, and never a list of rows: a million-item array open is one
 * entry here.
 *
 * The record keeps a container's children side by side (ENGINE.md, "Records"), so the child k of
 * an item is item `first + k`, known without reading its siblings. A row is found from the open
 * containers alone: an open container takes 1 + its children's rows, and only the open ones among
 * them add more. The root is row 0 and starts open.
 */

/** An open container: its item, its children's count and first index, and its open children */
export interface OpenNode {
  item: number;
  count: number;
  first: number;
  /** Open children, by their position among the container's children */
  open: Map<number, OpenNode>;
  /** This node's rows: itself and, open, its children and theirs (worked out by `rowsOf`) */
  rows: number;
}

export function openNode(item: number, count: number, first: number): OpenNode {
  return { item, count, first, open: new Map(), rows: 1 + count };
}

/** A node's rows again, after a change below it */
export function rowsOf(n: OpenNode): number {
  let rows = 1 + n.count;
  for (const c of n.open.values()) rows += rowsOf(c) - 1;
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
    const kids = [...node.open.entries()].sort((a, b) => a[0] - b[0]);
    let extra = 0;
    let into: OpenNode | null = null;
    let k = -1;
    for (const [at, sub] of kids) {
      const start = at + extra;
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
    k = pos - extra;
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
    if (k < 0 || k >= node.count) return null;
    let extra = 0;
    for (const [at, sub] of node.open) if (at < k) extra += sub.rows - 1;
    row += 1 + k + extra;
    if (i === path.length - 1) return row;
    const next = node.open.get(k);
    if (!next) return null;
    node = next;
  }
  return row;
}

/**
 * Opens (or closes) the container at `path`; `count` and `first` are its item's. Returns a new
 * root (the old one is left as it was, for React)
 */
export function toggle(
  root: OpenNode,
  path: readonly number[],
  open: boolean,
  item?: { item: number; count: number; first: number }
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
    if (!item || n.open.has(k)) return root;
    n.open.set(k, openNode(item.item, item.count, item.first));
  } else {
    if (!n.open.has(k)) return root;
    n.open.delete(k);
  }
  rowsOf(next);
  return next;
}
