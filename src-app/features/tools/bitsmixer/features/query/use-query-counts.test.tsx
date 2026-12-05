/**
 * A row menu's query counts follow their expressions: when the merged list shifts and a probe's
 * id runs another expression, the count of the one before isn't shown for it.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useQueryCounts, type QueryProbe } from './use-query-count';

/** The engine's answers, by probe id; an id with none stays pending */
const answers = new Map<string, number>();
const mockRequest = jest.fn((id: string) => ({
  result: answers.has(id)
    ? Promise.resolve({ bytes: new Uint8Array([0, 0, 8, 0, answers.get(id) ?? 0]), size: 5 })
    : new Promise(() => undefined),
  cancel: () => undefined,
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

beforeEach(() => {
  answers.clear();
  mockRequest.mockClear();
  useEngineStore.getState().reset();
});

it('never shows a count for another expression under a reused probe id', async () => {
  answers.set('p0', 3);
  answers.set('p1', 7);
  const first: QueryProbe[] = [
    { id: 'p0', expression: '$.a' },
    { id: 'p1', expression: '$.b' },
  ];
  const { result, rerender } = renderHook(({ probes }) => useQueryCounts(probes, true), {
    initialProps: { probes: first },
  });
  await waitFor(() =>
    expect(result.current).toEqual([
      { state: 'value', count: 3 },
      { state: 'value', count: 7 },
    ])
  );
  // The other place's menu closed: `$.b` is now the first of the merged list, its probe `p0`,
  // and the engine hasn't answered for it yet
  answers.clear();
  rerender({ probes: [{ id: 'p0', expression: '$.b' }] });
  expect(result.current).toEqual([{ state: 'running', last: null }]);
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(3));
  expect(result.current).toEqual([{ state: 'running', last: null }]);
});
