import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { act, renderHook, waitFor } from '@testing-library/react';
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

  const error = { key: 'engine.errors.constraintLen', values: { name: 'Key' } };
  act(() =>
    useEngineStore.getState().setResult('aes', { ...strip, size: null, state: 'error', error })
  );
  expect(result.current.error).toEqual(error);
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
