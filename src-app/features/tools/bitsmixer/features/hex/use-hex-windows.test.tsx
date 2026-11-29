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
