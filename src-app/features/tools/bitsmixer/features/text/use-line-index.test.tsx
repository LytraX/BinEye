/**
 * The line index's counts are shared reads: a text monitor shown on the canvas and in the sidebar
 * asks the engine for each chunk of counts once, and both get the counts.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { create } from 'zustand';
import { lineIndexId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useLineIndex } from './use-line-index';

/** Three blocks of 64 KiB, with 2, 0 and 5 newlines */
const COUNTS = new Uint8Array([2, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0]);
const mockRequest = jest.fn((node: string, port: string | undefined, offset: number) => ({
  id: 1,
  result: Promise.resolve({ bytes: COUNTS.subarray(offset), size: COUNTS.length }),
  cancel: () => undefined,
}));
/** One engine client, as the runtime has */
const mockClient = { request: mockRequest };
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve(mockClient) },
}));

beforeEach(() => {
  mockRequest.mockClear();
  useEngineStore.getState().reset();
  useEngineStore.getState().setKeys({ [lineIndexId('t1')]: 'value-1' });
});

it('asks the engine once for a monitor shown in two places', async () => {
  const canvas = renderHook(() => useLineIndex('t1', true, 3, true, 0));
  const sidebar = renderHook(() => useLineIndex('t1', true, 3, true, 0));
  await waitFor(() => expect(canvas.result.current.total).toBe(7));
  await waitFor(() => expect(sidebar.result.current.total).toBe(7));
  expect(sidebar.result.current.before(2)).toBe(2);
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockRequest.mock.calls[0].slice(0, 4)).toEqual([lineIndexId('t1'), undefined, 0, 12]);
});

it('asks the engine again after a short answer, which is not kept', async () => {
  // Another value, so nothing kept of the one before answers it
  useEngineStore.getState().setKeys({ [lineIndexId('t1')]: 'value-2' });
  // The engine has counted two of the three blocks yet
  mockRequest.mockImplementationOnce(() => ({
    id: 2,
    result: Promise.resolve({ bytes: COUNTS.subarray(0, 8), size: COUNTS.length }),
    cancel: () => undefined,
  }));
  const { result } = renderHook(() => useLineIndex('t1', true, 3, true, 0));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
  expect(result.current.total).toBeNull();
  await waitFor(() => expect(result.current.total).toBe(7), { timeout: 2000 });
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

it('counts a new value from its start when its size changes with it', async () => {
  const id = lineIndexId('t2');
  useEngineStore.getState().setKeys({ [id]: 'value-1' });
  const value = create(() => ({ wanted: 3, epoch: 0 }));
  const { result } = renderHook(() => {
    const { wanted, epoch } = value();
    return useLineIndex('t2', true, wanted, true, epoch);
  });
  await waitFor(() => expect(result.current.total).toBe(7));
  mockRequest.mockClear();
  // A longer value: its size and its epoch come in one render
  const longer = new Uint8Array(16).fill(1);
  mockRequest.mockImplementation((node, port, offset) => ({
    id: 3,
    // Slower than React's next render
    result: new Promise(ok =>
      setTimeout(() => ok({ bytes: longer.subarray(offset), size: longer.length }), 10)
    ),
    cancel: () => undefined,
  }));
  // Outside act, as on the page: React renders the effects' updates in a later task, after what the
  // effects started has asked
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  useEngineStore.getState().setKeys({ [id]: 'value-2' });
  value.setState({ wanted: 4, epoch: 1 });
  await waitFor(() => expect(result.current.total).toBe(4 * 0x01010101));
  env.IS_REACT_ACT_ENVIRONMENT = true;
  expect(mockRequest.mock.calls.map(c => c[2])).toEqual([0]);
});
