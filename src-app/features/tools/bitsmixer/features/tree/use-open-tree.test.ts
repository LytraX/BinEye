/**
 * What a Tree monitor draws while a fold opens: every render is looked at, as any of them may be
 * painted. White space that's hidden never has a row, and no row comes to go again.
 */
import { act, renderHook } from '@testing-library/react';
import { FORMAT, XML_STYLE, type RecordItem } from '@shared/tools/bitsmixer/record/record';
import { rowAt, type OpenNode, type TreeRow } from './tree-rows';
import { useOpenTree } from './use-open-tree';
import type { RecordView } from './use-record';

const item = (extra: Partial<RecordItem> = {}): RecordItem => ({
  kind: 'element',
  flags: 0,
  style: 0,
  format: FORMAT.xml,
  offset: 0,
  length: 1,
  count: 0,
  first: 0,
  keyDelta: 0,
  keyLength: 0,
  keyOffset: 0,
  attrs: 0,
  ...extra,
});
const space = item({ kind: 'text', style: XML_STYLE.space });

/** <catalog> (0) with two <book>s (2, 4), each with two elements (7, 9 and 12, 14), all spaced */
const CATALOG = [
  item({ count: 5, first: 1 }),
  space,
  item({ count: 5, first: 6 }),
  space,
  item({ count: 5, first: 11 }),
  space,
  ...[space, item(), space, item(), space],
  ...[space, item(), space, item(), space],
];

/** {"a": {"x": 1, "y": 2}, "b": 3} with a comment between x and y */
const COMMENTED = [
  item({ kind: 'object', format: FORMAT.json, length: 40, count: 2, first: 1 }),
  item({ kind: 'object', format: FORMAT.json, offset: 6, length: 20, count: 2, first: 3 }),
  item({ kind: 'number', format: FORMAT.json, offset: 32 }),
  item({ kind: 'number', format: FORMAT.json, offset: 10 }),
  item({ kind: 'number', format: FORMAT.json, offset: 22 }),
];

/** The items of a tree's rows; a comment's row as `c0` */
const rowsOf = (root: OpenNode) =>
  Array.from({ length: root.rows }, (_, r) => {
    const row = rowAt(root, r) as TreeRow;
    return row.comment === undefined ? row.item : `c${row.comment}`;
  });

function open(list: RecordItem[], showComments = false) {
  const here = new Set(list.keys());
  const want = jest.fn();
  let version = 0;
  let epoch = 0;
  let items = list;
  const record = () =>
    ({
      trailer: { format: list[0].format, root: 0, comments: showComments ? 1 : 0 },
      item: (i: number) => (here.has(i) ? items[i] : undefined),
      want,
      stale: false,
      version,
      epoch,
      comments: showComments ? [{ offset: 15 }] : null,
      wantComments: jest.fn(),
    }) as unknown as RecordView;
  const drawn: (number | string)[][] = [];
  const view = renderHook(
    ({ rec }) => {
      const tree = useOpenTree(rec, true, showComments);
      if (tree.root) drawn.push(rowsOf(tree.root));
      return tree;
    },
    { initialProps: { rec: record() } }
  );
  const root = () => view.result.current.root as OpenNode;
  return {
    here,
    want,
    /** Every render's rows since the last call */
    drawn: () => drawn.splice(0),
    rows: () => rowsOf(root()),
    tree: () => view.result.current,
    /** A new value that isn't here yet: first nothing of it, then all but the root's item */
    slow: () => {
      version++;
      epoch++;
      here.clear();
      view.rerender({ rec: { ...record(), trailer: null } });
      view.rerender({ rec: record() });
    },
    /** Reads arrived; a new value with `next` */
    read: (next?: RecordItem[]) => {
      version++;
      if (next) {
        epoch++;
        items = next;
      }
      view.rerender({ rec: record() });
    },
    toggle: (of: number, to = true) =>
      act(() => {
        const row = rowAt(root(), rowsOf(root()).indexOf(of)) as TreeRow;
        view.result.current.toggleRow(row, items[of], to);
      }),
  };
}

const isSpaceRow = (i: number | string) => CATALOG[i as number] === space;

it('opens an element without its white space ever having a row', () => {
  const t = open(CATALOG);
  expect(t.rows()).toEqual([0, 2, 4]);
  t.toggle(2);
  expect(t.rows()).toEqual([0, 2, 7, 9, 4]);
  expect(t.drawn().flat().filter(isSpaceRow)).toEqual([]);
});

it('shows the children as they are read, and none that goes again', () => {
  const t = open(CATALOG);
  for (const i of [6, 7, 8, 9, 10]) t.here.delete(i);
  t.drawn();
  t.toggle(2);
  expect(t.rows()).toEqual([0, 2, 4]);
  expect(t.want).toHaveBeenLastCalledWith([6, 7, 8, 9, 10], []);
  for (const i of [6, 7, 9]) t.here.add(i);
  t.read();
  // 9 is here, but not what's before it
  expect(t.rows()).toEqual([0, 2, 7, 4]);
  for (const i of [8, 10]) t.here.add(i);
  t.read();
  expect(t.rows()).toEqual([0, 2, 7, 9, 4]);
  expect(t.drawn().flat().filter(isSpaceRow)).toEqual([]);
  // Read once, its rows stay while an item is read again
  t.here.delete(8);
  t.read();
  expect(t.rows()).toEqual([0, 2, 7, 9, 4]);
});

it('opens the same folds on a new value, with that value’s rows', () => {
  const t = open(CATALOG);
  t.toggle(2);
  t.drawn();
  // The second book's white space went: its items are elements now, and the root has one child less
  const next = [...CATALOG];
  next[0] = item({ count: 4, first: 1 });
  next[1] = item();
  next[6] = item();
  t.read(next);
  expect(t.rows()).toEqual([0, 1, 2, 6, 7, 9, 4]);
  expect(
    t
      .drawn()
      .slice(1)
      .flat()
      .filter(i => next[i as number] === space)
  ).toEqual([]);
});

it('keeps the white space hidden while a new value is still on its way', () => {
  const t = open(CATALOG);
  t.toggle(2);
  t.drawn();
  t.slow();
  expect(t.drawn().flat().filter(isSpaceRow)).toEqual([]);
  CATALOG.forEach((_, i) => t.here.add(i));
  t.read();
  expect(t.rows()).toEqual([0, 2, 7, 9, 4]);
  expect(t.drawn().flat().filter(isSpaceRow)).toEqual([]);
});

it('opens a container with its comments in their places', () => {
  const t = open(COMMENTED, true);
  t.drawn();
  t.toggle(1);
  expect(t.rows()).toEqual([0, 1, 3, 'c0', 4, 2]);
  expect(t.drawn().map(r => r.join())).not.toContain('0,1,3,4,2');
});

it('reveals a row among hidden ones once its parents are read, and keeps the folds', () => {
  const t = open(CATALOG);
  for (const i of [11, 12, 13, 14, 15]) t.here.delete(i);
  act(() => t.tree().reveal([3, 3]));
  expect(t.tree().selected).toBeNull();
  for (const i of [11, 12, 13, 14, 15]) t.here.add(i);
  t.read();
  expect(t.tree().selected).toEqual([3, 3]);
  expect(t.rows()).toEqual([0, 2, 4, 12, 14]);
  // Row 4, shown with 4 rows over it
  expect(t.tree().top).toBe(0);
});
