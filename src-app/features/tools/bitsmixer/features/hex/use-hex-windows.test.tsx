import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { act, renderHook, waitFor } from '@testing-library/react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { bytesView } from './hex-windows';
import { useHexWindows } from './use-hex-windows';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

const view = bytesView(0, 16);
const strip: StripResult = { head: new Uint8Array(0), size: 48, known: 48, state: 'done' };

beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  mockRequest.mockReset();
});

it('updates the Hex view from the result and reads the named tag on AES encrypt', async () => {
  useSheetStore.setState({
    nodes: [
      { id: 'aes', kind: 'op', op: 'cipher.aes.encrypt', params: { mode: 'gcm' }, x: 0, y: 0 },
    ],
  });
  const tag = new Uint8Array(16).fill(0xa5);
  mockRequest.mockReturnValue({
    result: Promise.resolve({ bytes: tag, size: tag.length }),
    cancel: jest.fn(),
  });
  const { result } = renderHook(() => useHexWindows('aes', view, null, 'tag'));
  expect(mockRequest).not.toHaveBeenCalled();
  act(() => useEngineStore.getState().setResult('aes', strip));
  await waitFor(() => expect(result.current.size).toBe(16));
  expect(mockRequest).toHaveBeenCalledWith('aes', 'tag', 0, expect.any(Number), expect.any(Object));
  expect(result.current.window(0)).toEqual(tag);

  // The first output's error isn't the tag's: only one upstream, which stopped them both, is
  const failed = { ...strip, size: null, state: 'error' as const };
  const error = { key: 'engine.errors.constraintLen', values: { name: 'Key' } };
  act(() => useEngineStore.getState().setResult('aes', { ...failed, error }));
  expect(result.current.error).toBeNull();
  expect(result.current.window(0)).toEqual(tag);
  const upstream = { ...error, node: 'before' };
  act(() => useEngineStore.getState().setResult('aes', { ...failed, error: upstream }));
  expect(result.current.error).toEqual(upstream);
  // Gone, and the tag is read again
  act(() => useEngineStore.getState().setResult('aes', strip));
  expect(result.current.error).toBeNull();
});

it('gives the error of the output it reads, and no size of the first one', async () => {
  useSheetStore.setState({
    nodes: [{ id: 'leb', kind: 'op', op: 'bridge.leb128.decode', params: {}, x: 0, y: 0 }],
  });
  const key = 'bridge.leb128.decode.errors.cutLater';
  mockRequest.mockImplementation(() => ({
    result: Promise.reject(new BmError('op-error', key, { key, values: {} })),
    cancel: jest.fn(),
  }));
  const { result } = renderHook(() => useHexWindows('leb', view, null, 'rest'));
  act(() => useEngineStore.getState().setResult('leb', { ...strip, size: 12, known: 12 }));
  await waitFor(() => expect(result.current.error?.key).toBe(key));
  expect(result.current.size).toBeNull();
  expect(result.current.shownExtent).toBe(0);
});

it('reads a later chain output without inheriting the first output error', async () => {
  const definition = {
    id: 'ch-example',
    hash: 'hash',
    sheet: {
      nodes: [
        { type: 'chainOutput', port: 'o1', order: 0 },
        { type: 'chainOutput', port: 'o2', order: 1 },
      ],
    },
  } as unknown as ChainDoc;
  useSheetStore.setState({
    nodes: [
      {
        id: 'chain',
        kind: 'chain',
        definition,
        x: 0,
        y: 0,
        params: {},
        raw: {
          id: 'chain',
          type: 'chain',
          chain: definition.id,
          hash: definition.hash,
          params: {},
          x: 0,
          y: 0,
        },
      },
    ],
  });
  useEngineStore.getState().setKeys({ chain: 'projected' });
  useEngineStore.getState().setResult('chain', {
    ...strip,
    size: null,
    state: 'error',
    error: { key: 'engine.errors.inputMissing', values: { name: 'o1' } },
  });
  const bytes = new Uint8Array([10, 11, 12]);
  mockRequest.mockReturnValue({
    result: Promise.resolve({ bytes, size: bytes.length }),
    cancel: jest.fn(),
  });

  const { result } = renderHook(() => useHexWindows('chain', view, null, 'o2'));
  await waitFor(() => expect(result.current.size).toBe(bytes.length));
  expect(mockRequest).toHaveBeenCalledWith(
    'chain',
    'o2',
    0,
    expect.any(Number),
    expect.any(Object)
  );
  expect(result.current.window(0)).toEqual(bytes);
  expect(result.current.error).toBeNull();
});

it('reads a value changed and changed back, whose strip has no new result', async () => {
  const bytes = new Uint8Array(48).fill(7);
  mockRequest.mockImplementation(() => ({
    result: Promise.resolve({ bytes, size: bytes.length }),
    cancel: jest.fn(),
  }));
  const store = useEngineStore.getState();
  store.setKeys({ rev: 'a' });
  store.setResult('rev', { ...strip, key: 'a' });
  const { result } = renderHook(() => useHexWindows('rev', view));
  await waitFor(() => expect(result.current.window(0)).toEqual(bytes));
  act(() => store.setKeys({ rev: 'b' }));
  expect(result.current.size).toBeNull();
  // The strip's answer for "b" never came, and the one for "a" is the result it has
  act(() => {
    store.setKeys({ rev: 'a' });
    store.setResult('rev', { ...strip, key: 'a' });
  });
  await waitFor(() => expect(result.current.size).toBe(48));
  await waitFor(() => expect(result.current.window(0)).toEqual(bytes));
});

it('asks nothing of a source left before the engine was there', async () => {
  mockRequest.mockImplementation((node: string) => ({
    result: Promise.resolve({ bytes: new Uint8Array([node === 'a' ? 1 : 2]), size: 1 }),
    cancel: jest.fn(),
  }));
  const store = useEngineStore.getState();
  store.setKeys({ a: 'a', b: 'b' });
  for (const id of ['a', 'b']) store.setResult(id, { ...strip, size: 1, known: 1, key: id });
  const { result, rerender } = renderHook(({ node }) => useHexWindows(node, view), {
    initialProps: { node: 'a' },
  });
  rerender({ node: 'b' });
  await waitFor(() => expect(result.current.window(0)).toBeDefined());
  expect(result.current.window(0)).toEqual(new Uint8Array([2]));
  expect(mockRequest.mock.calls.map(c => c[0])).not.toContain('a');
});
