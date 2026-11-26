import type { RecordItem } from '@shared/tools/bitsmixer/record/record';
import { openNode, rowAt, rowOf, rowsOf, setNotes, toggle } from './tree-rows';
import { notesOf } from './use-open-tree';

// A root of 3 members (items 10, 11, 12), member 1 an object of 2 (items 20, 21)
function tree() {
  let root = openNode(99, 3, 10);
  root = toggle(root, [1], true, { item: 11, count: 2, first: 20 });
  return root;
}

describe('comment rows (task 127)', () => {
  it('a note is a row before the child at its place, its own path, and the rows count it', () => {
    let root = tree();
    // A comment before everything, one before member 1, one after the last member
    root = setNotes(
      root,
      [],
      [
        { at: 0, comment: 0 },
        { at: 1, comment: 1 },
        { at: 3, comment: 4 },
      ]
    );
    // One between member 1's two
    root = setNotes(root, [1], [{ at: 1, comment: 2 }]);
    expect(root.rows).toBe(1 + 3 + 3 + 2 + 1);
    const rows = Array.from({ length: root.rows }, (_, r) => rowAt(root, r));
    expect(rows.map(r => (r?.comment !== undefined ? `c${r.comment}` : String(r?.item)))).toEqual([
      '99',
      'c0',
      '10',
      'c1',
      '11',
      '20',
      'c2',
      '21',
      '12',
      'c4',
    ]);
    // A comment row is quiet: no item, and its depth is its place's
    expect(rows[6]).toMatchObject({ item: -1, depth: 2, parent: 11, comment: 2 });
    // Paths find their rows past the notes
    expect(rowOf(root, [0])).toBe(2);
    expect(rowOf(root, [1])).toBe(4);
    expect(rowOf(root, [1, 1])).toBe(7);
    expect(rowOf(root, [2])).toBe(8);
    // Closing and opening keep the notes of what stays open
    const closed = toggle(root, [1], false);
    expect(closed.rows).toBe(1 + 3 + 3);
    expect(setNotes(root, [], null).rows).toBe(rowsOf(tree()) + 1);
  });

  it('places each comment between the children, or in a container when it is inside one', () => {
    const it = (offset: number, length: number, extra: Partial<RecordItem> = {}): RecordItem => ({
      kind: 'number',
      flags: 0,
      style: 0,
      format: 1,
      offset,
      length,
      count: 0,
      first: 0,
      keyDelta: 0,
      keyLength: 0,
      keyOffset: offset,
      attrs: 0,
      ...extra,
    });
    // {"a": 1, "b": {..}, "c": 3}: a at 6, b's object at 14..30, c at 37
    const kids = [
      it(6, 1, { keyOffset: 1, keyLength: 3 }),
      it(14, 16, { kind: 'object', count: 1, first: 50, keyOffset: 9, keyLength: 3 }),
      it(37, 1, { keyOffset: 32, keyLength: 3 }),
    ];
    const items = new Map(kids.map((k, i) => [10 + i, k]));
    const comments = [
      { offset: 0 }, // before the root's range: not this node's
      { offset: 4 }, // between a's name and its value
      { offset: 8 }, // after a
      { offset: 20 }, // inside b's object: b's own
      { offset: 31 }, // after b
      { offset: 40 }, // after the last member
      { offset: 99 }, // past the root's range
    ];
    const notes = notesOf(
      { item: 0, count: 3, first: 10 },
      { offset: 1, length: 41 },
      comments,
      i => items.get(i)
    );
    expect(notes).toEqual([
      { at: 0, comment: 1 },
      { at: 1, comment: 2 },
      { at: 2, comment: 4 },
      { at: 3, comment: 5 },
    ]);
    // The root's range is the whole source
    expect(
      notesOf({ item: 0, count: 3, first: 10 }, null, comments, i => items.get(i))?.length
    ).toBe(6);
    // A child not here yet: nothing until it is
    expect(notesOf({ item: 0, count: 3, first: 10 }, null, comments, () => undefined)).toBeNull();
  });
});
