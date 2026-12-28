import { act, renderHook } from '@testing-library/react';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useImageFacts } from './use-image-facts';

/** The reads asked for: each answered by the test */
const mockReads: ((info: unknown) => void)[] = [];
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({}) },
}));
jest.mock('@shared/tools/bitsmixer/image-read', () => ({
  readImageInfo: () => new Promise(resolve => mockReads.push(resolve)),
}));

const info = (width: number) => ({ width }) as ImageInfo;
const setKey = (key: string) =>
  act(async () => {
    useEngineStore.setState({ keys: { n1: key } });
    await jest.advanceTimersByTimeAsync(0);
  });
const answer = (width: number) =>
  act(async () => {
    mockReads.pop()?.(info(width));
    await jest.advanceTimersByTimeAsync(0);
  });
const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  jest.useFakeTimers();
  mockReads.length = 0;
  useEngineStore.getState().reset();
});
afterEach(() => jest.useRealTimers());

describe('an image’s facts', () => {
  it('stay while the next value is made, for a second', async () => {
    const { result } = renderHook(() => useImageFacts('n1', undefined, true));
    await setKey('one');
    expect(result.current).toBeNull();
    await answer(1);
    expect(result.current).toEqual(info(1));
    await setKey('two');
    await wait(999);
    expect(result.current).toEqual(info(1));
    await wait(1);
    expect(result.current).toBeNull();
    await answer(2);
    expect(result.current).toEqual(info(2));
  });

  it('go at once where they have to be the value’s own, and on another sheet', async () => {
    const exact = renderHook(() => useImageFacts('n1', undefined, true, true));
    await setKey('one');
    await answer(1);
    expect(exact.result.current).toEqual(info(1));
    await setKey('two');
    expect(exact.result.current).toBeNull();
    exact.unmount();

    const { result } = renderHook(() => useImageFacts('n1', undefined, true));
    await wait(0);
    await answer(2);
    expect(result.current).toEqual(info(2));
    act(() => useSheetStore.setState(s => ({ loads: s.loads + 1 })));
    expect(result.current).toBeNull();
  });
});
