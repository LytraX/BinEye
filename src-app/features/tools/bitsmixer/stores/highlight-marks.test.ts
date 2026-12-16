import { renderHook } from '@testing-library/react';
import { useHighlight, useMarksGoWith } from './highlight';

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
