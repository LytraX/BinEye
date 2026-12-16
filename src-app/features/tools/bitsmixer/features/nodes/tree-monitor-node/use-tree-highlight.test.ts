/** A Tree view's selected row marks its bytes in the other views while both are there */
import { renderHook } from '@testing-library/react';
import type { RecordItem } from '@shared/tools/bitsmixer/record/record';
import type { RecordView } from '@/bitsmixer/features/tree/use-record';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { useTreeHighlight } from './use-tree-highlight';

const row = (offset: number) => ({ item: { offset, length: 4 } as RecordItem });

const tree = (sel: { item: RecordItem } | null, endNode: string | null = 'n1') => ({
  node: { id: 'tree' },
  slot: false,
  endNode,
  record: {} as RecordView,
  sel,
  made: false,
  reveal: () => undefined,
});

const range = () => useHighlight.getState().range;

beforeEach(() => useHighlight.getState().setRange(null));

it('marks the selected row, and the next one in its place', () => {
  const { rerender } = renderHook(useTreeHighlight, { initialProps: tree(row(8)) });
  expect(range()).toMatchObject({ offset: 8, length: 4, tree: 'tree' });
  rerender(tree(row(20)));
  expect(range()).toMatchObject({ offset: 20 });
});

it.each([
  ['the view is deleted', null],
  ['its row is no longer selected', tree(null)],
  ['its wire is taken off', tree(row(8), null)],
])('takes its mark away when %s', (_, next) => {
  const { rerender, unmount } = renderHook(useTreeHighlight, { initialProps: tree(row(8)) });
  if (next) rerender(next);
  else unmount();
  expect(range()).toBeNull();
});

it('leaves a mark that another view has made since', () => {
  const { unmount } = renderHook(useTreeHighlight, { initialProps: tree(row(8)) });
  const other = { values: ['n1'], offset: 1, length: 1, tree: 'other' };
  useHighlight.getState().setRange(other);
  unmount();
  expect(range()).toBe(other);
});
