/**
 * A row menu's query counts follow their expressions: when the merged list shifts and a probe's
 * id runs another expression, the count of the one before isn't shown for it, and the id is asked
 * again once the engine's op runs the new one, or its edit was refused, or the sync settled
 * without such an op.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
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
/** The expression each hidden op runs in the engine */
const mockEngine = new Map<string, string>();
/** Each round of asks starts with the client */
const mockEnsureClient = jest.fn(() => Promise.resolve({ request: mockRequest }));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () => mockEnsureClient(),
    engineParam: (node: string) => mockEngine.get(node),
  },
}));

/** The sync sent its edits and has nothing more to send */
const sync = (bumpSynced = true) =>
  act(() =>
    useEngineStore.setState(s => ({
      synced: s.synced + (bumpSynced ? 1 : 0),
      settled: s.settled + 1,
    }))
  );

beforeEach(() => {
  mockEngine.clear();
  answers.clear();
  mockRequest.mockClear();
  useEngineStore.getState().reset();
});

it('never shows a count for another expression under a reused probe id', async () => {
  answers.set('p0', 3);
  answers.set('p1', 7);
  mockEngine.set('p0', '$.a');
  mockEngine.set('p1', '$.b');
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
  // Not asked until the sync re-points it
  await new Promise(r => setTimeout(r, 20));
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(result.current).toEqual([{ state: 'running', last: null }]);
});

it('asks a probe whose expression changed only after the next sync, its late answers dropped', async () => {
  let lateAnswer: (bytes: Uint8Array) => void = () => undefined;
  mockRequest.mockImplementationOnce(() => ({
    result: new Promise(resolve => {
      lateAnswer = bytes => resolve({ bytes, size: bytes.length });
    }),
    cancel: () => undefined,
  }));
  mockEngine.set('p0', '$.a');
  const { result, rerender } = renderHook(({ probes }) => useQueryCounts(probes, true), {
    initialProps: { probes: [{ id: 'p0', expression: '$.a' }] as QueryProbe[] },
  });
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
  // The list shifts: `p0` is to run `$.b`, but the engine still runs `$.a` until the sync
  answers.set('p0', 3);
  rerender({ probes: [{ id: 'p0', expression: '$.b' }] });
  // The answer asked for `$.a` arrives after the shift
  lateAnswer(new Uint8Array([0, 0, 8, 0, 9]));
  await new Promise(r => setTimeout(r, 20));
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(result.current).toEqual([{ state: 'running', last: null }]);
  // The sync re-points the hidden op: asked now, its answer is `$.b`'s
  answers.set('p0', 4);
  mockEngine.set('p0', '$.b');
  sync();
  await waitFor(() => expect(result.current).toEqual([{ state: 'value', count: 4 }]));
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

it('asks a probe whose expression went and came back while nothing was sent, with no sync', async () => {
  mockEngine.set('p0', '$.a');
  answers.set('p0', 3);
  const { result, rerender } = renderHook(({ probes }) => useQueryCounts(probes, true), {
    initialProps: { probes: [{ id: 'p0', expression: '$.a' }] as QueryProbe[] },
  });
  await waitFor(() => expect(result.current).toEqual([{ state: 'value', count: 3 }]));
  // `$.b` while the sync is busy, then `$.a` again: the engine's op never changed
  rerender({ probes: [{ id: 'p0', expression: '$.b' }] });
  answers.set('p0', 5);
  rerender({ probes: [{ id: 'p0', expression: '$.a' }] });
  await waitFor(() => expect(result.current).toEqual([{ state: 'value', count: 5 }]));
});

it('shows the refusal of an op whose new expression the engine refused, never the old count', async () => {
  mockEngine.set('p0', '$.a');
  answers.set('p0', 3);
  const { result, rerender } = renderHook(({ probes }) => useQueryCounts(probes, true), {
    initialProps: { probes: [{ id: 'p0', expression: '$.a' }] as QueryProbe[] },
  });
  await waitFor(() => expect(result.current).toEqual([{ state: 'value', count: 3 }]));
  rerender({ probes: [{ id: 'p0', expression: '$.[' }] });
  const asked = mockRequest.mock.calls.length;
  const error = { key: 'engine.errors.queryParse', values: {} };
  act(() =>
    useEngineStore.setState(s => ({ settled: s.settled + 1, refusedProbes: { p0: error } }))
  );
  await waitFor(() => expect(result.current).toEqual([{ state: 'error', error }]));
  expect(mockRequest).toHaveBeenCalledTimes(asked);
});

it('releases an op the engine has no copy of when the sync settles', async () => {
  answers.set('p0', 3);
  const { result, rerender } = renderHook(({ probes }) => useQueryCounts(probes, true), {
    initialProps: { probes: [{ id: 'p0', expression: '$.a' }] as QueryProbe[] },
  });
  await waitFor(() => expect(result.current).toEqual([{ state: 'value', count: 3 }]));
  rerender({ probes: [{ id: 'p0', expression: '$.b' }] });
  answers.set('p0', 6);
  await new Promise(r => setTimeout(r, 20));
  expect(result.current).toEqual([{ state: 'running', last: null }]);
  sync(false);
  await waitFor(() => expect(result.current).toEqual([{ state: 'value', count: 6 }]));
});

it('asks each probe once per settled batch, though the batch publishes the sync and the settle apart', async () => {
  answers.set('p0', 3);
  mockEngine.set('p0', '$.a');
  const { result } = renderHook(() => useQueryCounts([{ id: 'p0', expression: '$.a' }], true));
  await waitFor(() => expect(result.current).toEqual([{ state: 'value', count: 3 }]));
  mockRequest.mockClear();
  mockEnsureClient.mockClear();
  // The sync's order: the new generation, then the settle, each its own store update
  act(() => useEngineStore.getState().setSynced(useEngineStore.getState().synced + 1));
  act(() => useEngineStore.getState().settle({}));
  await act(() => new Promise(r => setTimeout(r, 20)));
  expect(mockEnsureClient).toHaveBeenCalledTimes(1);
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

it('draws nothing again for a settled sync while there is nothing to count', () => {
  let draws = 0;
  const none: QueryProbe[] = [];
  renderHook(() => {
    draws++;
    return useQueryCounts(none, false);
  });
  const first = draws;
  sync();
  sync();
  expect(draws).toBe(first);
});
