import { act, renderHook } from '@testing-library/react';
import { outputValue, useHighlight, useMarksGoWith, useRangeIn } from './highlight';

const mark = (tree: string) =>
  useHighlight.getState().setRange({ values: ['n'], offset: 0, length: 1, tree });
const match = (query: string) =>
  useHighlight.getState().setMatches({ query, values: ['n'], keys: new Set(['0:1']), first: null });

it('takes the marks of the node that goes, and leaves another node’s', () => {
  mark('gone');
  match('gone');
  renderHook(() => useMarksGoWith('gone')).unmount();
  expect(useHighlight.getState()).toMatchObject({ range: null, matches: null });

  mark('other');
  match('other');
  renderHook(() => useMarksGoWith('gone')).unmount();
  expect(useHighlight.getState()).toMatchObject({
    range: { tree: 'other' },
    matches: { query: 'other' },
  });
});

it('marks one output of a node, or the node’s every value', () => {
  const shown = (node: string | null, port?: string) =>
    renderHook(() => useRangeIn(node, port)).result.current?.offset ?? null;
  const set = (value: string) =>
    act(() =>
      useHighlight.getState().setRange({ values: [value], offset: 8, length: 4, tree: 'view' })
    );
  set(outputValue('decode', 'image'));
  expect([shown('decode', 'image'), shown('decode', 'palette'), shown('decode')]).toEqual([
    8,
    null,
    null,
  ]);
  set('parse');
  expect([shown('parse', 'record'), shown('parse'), shown('parser'), shown(null)]).toEqual([
    8,
    8,
    null,
    null,
  ]);
});
