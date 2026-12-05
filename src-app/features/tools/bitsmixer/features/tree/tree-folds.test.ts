/**
 * A Tree monitor's folds shared by its views: what one view's user opens reaches the others (not
 * the view that did it), a view shown later starts with them, and a selection a fold hides moves
 * to the row that hides it.
 */
import { publishFolds, sharedFolds, subscribeFolds, useTreeShown } from './tree-folds';
import type { OpenNode } from './tree-rows';
import { visibleSelection } from './use-open-tree';

const node = (open: [number, OpenNode][] = []): OpenNode => ({
  item: 0,
  count: 4,
  first: 0,
  open: new Map(open),
  rows: 1,
});

describe('shared folds', () => {
  it('reach the monitor’s other views, never another monitor’s', () => {
    const canvas = Symbol('canvas');
    const sidebar = Symbol('sidebar');
    const seen: { paths: readonly (readonly number[])[]; by: symbol }[] = [];
    const other: unknown[] = [];
    const off = subscribeFolds('n1', (paths, by) => seen.push({ paths, by }));
    const offOther = subscribeFolds('n2', paths => other.push(paths));
    publishFolds('n1', [[0], [0, 2]], canvas);
    expect(seen).toEqual([{ paths: [[0], [0, 2]], by: canvas }]);
    expect(other).toEqual([]);
    // A view shown later starts with them
    expect(sharedFolds('n1')).toEqual([[0], [0, 2]]);
    expect(sharedFolds('n3')).toBeNull();
    off();
    publishFolds('n1', [[1]], sidebar);
    expect(seen).toHaveLength(1);
    expect(sharedFolds('n1')).toEqual([[1]]);
    offOther();
  });

  it('share white space and comments by monitor', () => {
    useTreeShown.getState().toggle('comments', 'n1');
    expect(useTreeShown.getState().comments).toEqual({ n1: true });
    expect(useTreeShown.getState().space).toEqual({});
    useTreeShown.getState().toggle('comments', 'n1');
    expect(useTreeShown.getState().comments.n1).toBe(false);
  });
});

describe('a selection under a fold', () => {
  it('moves to the row that hides it', () => {
    const root = node([[0, node([[2, node()]])]]);
    expect(visibleSelection(root, [0, 2, 1])).toEqual([0, 2, 1]);
    // [0, 2] closed in the other view: the selection goes to it
    const closed = node([[0, node()]]);
    expect(visibleSelection(closed, [0, 2, 1])).toEqual([0, 2]);
    expect(visibleSelection(node(), [0, 2, 1])).toEqual([0]);
    expect(visibleSelection(closed, null)).toBeNull();
  });
});
