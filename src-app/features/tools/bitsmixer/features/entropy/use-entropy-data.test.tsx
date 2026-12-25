/**
 * A value that changes while its blocks are being read: the new value's are read from the first
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { create } from 'zustand';
import { BLOCKS_CHUNK, ENTROPY_ITEM } from '@shared/tools/bitsmixer/entropy/entropy-model';
import { entropyId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useEntropyBlocks } from './use-entropy-data';

interface Asked {
  node: string;
  port: string;
  offset: number;
  length: number;
  answer: (w: { bytes: Uint8Array; size: number | null }) => void;
  cancel: jest.Mock;
}
const mockAsked: Asked[] = [];
const mockClient = {
  request: (node: string, port: string, offset: number, length: number) => {
    const cancel = jest.fn();
    const result = new Promise(answer =>
      mockAsked.push({ node, port, offset, length, answer, cancel })
    );
    return { result, cancel };
  },
};
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve(mockClient) },
}));

beforeEach(() => {
  mockAsked.length = 0;
});

const mount = () =>
  renderHook(({ epoch }) => useEntropyBlocks('e1', true, epoch), {
    initialProps: { epoch: 'a' },
  });

it('asks again when the value changes under the first request', async () => {
  const { result, rerender } = mount();
  await waitFor(() => expect(mockAsked).toHaveLength(1));
  rerender({ epoch: 'b' });
  await waitFor(() => expect(mockAsked).toHaveLength(2));
  expect(mockAsked[0].cancel).toHaveBeenCalled();
  expect(mockAsked[1]).toMatchObject({ node: entropyId('e1'), port: 'blocks', offset: 0 });
  // A late answer of the value before says nothing of this one
  await act(() => Promise.resolve(mockAsked[0].answer({ bytes: new Uint8Array(0), size: 0 })));
  expect(result.current.complete).toBe(false);
});

it('starts from the first block when the value changes between two requests', async () => {
  const value = create(() => ({ epoch: 'a' }));
  renderHook(() => useEntropyBlocks('e1', true, value().epoch));
  await waitFor(() => expect(mockAsked).toHaveLength(1));
  const chunk = BLOCKS_CHUNK * ENTROPY_ITEM;
  // Every block's entropy 0, a 64-bit float
  const bytes = new Uint8Array(chunk).map((_, i) => [1, 1, 64][i % ENTROPY_ITEM] ?? 0);
  await act(() => Promise.resolve(mockAsked[0].answer({ bytes, size: null })));
  await waitFor(() => expect(mockAsked).toHaveLength(2));
  expect(mockAsked[1].offset).toBe(chunk);
  // Outside act, as on the page: React renders the effects' updates in a later task, after what the
  // effects started has asked
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  value.setState({ epoch: 'b' });
  await waitFor(() => expect(mockAsked.length).toBeGreaterThan(2));
  env.IS_REACT_ACT_ENVIRONMENT = true;
  expect(mockAsked.slice(2).map(r => r.offset)).toEqual([0]);
});
