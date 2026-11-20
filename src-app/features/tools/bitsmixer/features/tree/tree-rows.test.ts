import { nodeAt, openNode, rowAt, rowOf, toggle } from './tree-rows';

// A root object of 3 members (items 10, 11, 12); member 1 is an array of 1,000,000 items
// (first 100), and its item 500,000 an object of 2 members (first 5)
function tree() {
  let root = openNode(99, 3, 10);
  root = toggle(root, [1], true, { item: 11, count: 1_000_000, first: 100 });
  root = toggle(root, [1, 500_000], true, { item: 100 + 500_000, count: 2, first: 5 });
  return root;
}

describe('tree rows', () => {
  it('counts the open containers only', () => {
    const root = tree();
    expect(root.rows).toBe(1 + 3 + 1_000_000 + 2);
    expect(nodeAt(root, [1])?.rows).toBe(1 + 1_000_000 + 2);
  });

  it('finds every kind of row', () => {
    const root = tree();
    expect(rowAt(root, 0)).toMatchObject({ item: 99, depth: 0, open: true, path: [] });
    expect(rowAt(root, 1)).toMatchObject({ item: 10, depth: 1, path: [0], parent: 99 });
    expect(rowAt(root, 2)).toMatchObject({ item: 11, depth: 1, open: true, path: [1] });
    expect(rowAt(root, 3)).toMatchObject({ item: 100, depth: 2, path: [1, 0], parent: 11 });
    // The middle of the array, then the object open there and its two members
    expect(rowAt(root, 3 + 500_000)).toMatchObject({
      item: 500_100,
      open: true,
      path: [1, 500_000],
    });
    expect(rowAt(root, 4 + 500_000)).toMatchObject({ item: 5, depth: 3, path: [1, 500_000, 0] });
    expect(rowAt(root, 5 + 500_000)).toMatchObject({ item: 6, depth: 3, path: [1, 500_000, 1] });
    expect(rowAt(root, 6 + 500_000)).toMatchObject({ item: 500_101, depth: 2, path: [1, 500_001] });
    // The array's last item, then the root's last member
    expect(rowAt(root, 2 + 1_000_000 + 2)).toMatchObject({
      item: 100 + 999_999,
      path: [1, 999_999],
    });
    expect(rowAt(root, 3 + 1_000_000 + 2)).toMatchObject({ item: 12, depth: 1, path: [2] });
    expect(rowAt(root, root.rows)).toBeNull();
  });

  it('gives back the row of a path', () => {
    const root = tree();
    for (const r of [0, 1, 2, 3, 500_003, 500_004, 500_005, 500_006, 1_000_004, 1_000_005]) {
      const row = rowAt(root, r);
      expect(row && rowOf(root, row.path)).toBe(r);
    }
    // A path under a closed container has no row
    expect(rowOf(root, [0, 1])).toBeNull();
  });

  it('closes and opens again without touching the old root', () => {
    const root = tree();
    const closed = toggle(root, [1], false);
    expect(closed.rows).toBe(4);
    expect(root.rows).toBe(1_000_006);
    expect(rowAt(closed, 3)).toMatchObject({ item: 12, path: [2] });
    // The root can't close
    expect(toggle(root, [], false)).toBe(root);
  });
});
