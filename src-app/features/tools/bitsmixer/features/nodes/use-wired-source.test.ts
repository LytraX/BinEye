import { act, renderHook, waitFor } from '@testing-library/react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { usePortHeadResult } from './use-wired-source';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

/** A request that ends when it's answered or cancelled */
function pending() {
  let answer!: (bytes: Uint8Array) => void;
  let refuse!: (error: BmError) => void;
  const result = new Promise((done, failed) => {
    answer = bytes => done({ bytes, size: bytes.length });
    refuse = failed;
  });
  return { result, answer, refuse, cancel: jest.fn(() => refuse(new BmError('cancelled', ''))) };
}

beforeEach(() => {
  useEngineStore.getState().reset();
  mockRequest.mockReset();
});

it("cancels an output's read with its node, keeps what it showed, and reads again at Run", async () => {
  const setKey = (key: string) => act(() => useEngineStore.getState().setKeys({ verify: key }));
  const setCancelled = (cancelled: boolean) =>
    act(() => useEngineStore.getState().setCancelled(['verify'], cancelled));
  const shown = () => result.current?.value?.head;
  const [first, second, third] = [pending(), pending(), pending()];
  mockRequest.mockReturnValueOnce(first).mockReturnValueOnce(second).mockReturnValueOnce(third);

  setKey('a');
  const { result } = renderHook(() => usePortHeadResult('verify', 'reason'));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
  await act(() => Promise.resolve(first.answer(new Uint8Array([1]))));
  expect(shown()).toEqual(new Uint8Array([1]));

  setKey('b');
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
  expect(second.cancel).not.toHaveBeenCalled();
  setCancelled(true);
  expect(second.cancel).toHaveBeenCalledTimes(1);
  await act(() => Promise.resolve());
  expect(shown()).toEqual(new Uint8Array([1]));
  expect(mockRequest).toHaveBeenCalledTimes(2);

  setCancelled(false);
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(3));
  await act(() => Promise.resolve(third.answer(new Uint8Array([2]))));
  expect(shown()).toEqual(new Uint8Array([2]));
});

it('asks again when a Cancel elsewhere replaced the engine, and keeps what it showed', async () => {
  const [first, second, third] = [pending(), pending(), pending()];
  mockRequest.mockReturnValueOnce(first).mockReturnValueOnce(second).mockReturnValueOnce(third);
  act(() => useEngineStore.getState().setKeys({ verify: 'a' }));
  const { result } = renderHook(() => usePortHeadResult('verify', 'reason'));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
  await act(() => Promise.resolve(first.answer(new Uint8Array([1]))));

  act(() => useEngineStore.getState().setKeys({ verify: 'b' }));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
  await act(() => Promise.resolve(second.refuse(new BmError('engine-gone', ''))));
  expect(result.current?.value?.head).toEqual(new Uint8Array([1]));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(3));
  await act(() => Promise.resolve(third.answer(new Uint8Array([2]))));
  expect(result.current?.value?.head).toEqual(new Uint8Array([2]));
});

it('drops the last value and its error when the next takes long, and keeps them for a moment', async () => {
  const [first, second, third] = [pending(), pending(), pending()];
  mockRequest.mockReturnValueOnce(first).mockReturnValueOnce(second).mockReturnValueOnce(third);
  const setKey = (key: string) => act(() => useEngineStore.getState().setKeys({ image: key }));
  const refusal = () => new BmError('op-error', '', { key: 'memory', values: {} });
  setKey('a');
  const { result } = renderHook(() => usePortHeadResult('image', 'palette'));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
  await act(() => Promise.resolve(first.refuse(refusal())));
  expect(result.current?.error?.key).toBe('memory');

  setKey('b');
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
  expect(result.current?.error?.key).toBe('memory');
  expect(result.current?.isOld).toBe(false);
  await waitFor(() => expect(result.current?.isOld).toBe(true));
  expect(result.current?.error?.key).toBe('memory');
  await waitFor(() => expect(result.current).toBeNull(), { timeout: 3000 });
  await act(() => Promise.resolve(second.answer(new Uint8Array([1]))));
  expect(result.current?.value?.head).toEqual(new Uint8Array([1]));

  setKey('c');
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(3));
  expect(result.current?.value?.head).toEqual(new Uint8Array([1]));
  await waitFor(() => expect(result.current).toBeNull(), { timeout: 3000 });
});
