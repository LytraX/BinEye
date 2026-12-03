/**
 * An op's own choice (Parse CSV's Detect): the answer shown is always the current request's,
 * never one read for another node, port or value, and the word saying how it was found.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { choiceParts, useOpChoice } from './op-choice';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

/** Each request answers when its `answer` is called */
const pending = new Map<string, (text: string) => void>();
const encode = (text: string) => new TextEncoder().encode(text);

beforeEach(() => {
  useEngineStore.getState().reset();
  pending.clear();
  mockRequest.mockReset();
  mockRequest.mockImplementation((node: string, port: string) => ({
    result: new Promise(resolve => {
      pending.set(`${node}.${port}`, text => resolve({ bytes: encode(text), size: text.length }));
    }),
    cancel: jest.fn(),
  }));
});

const answer = async (at: string, text: string) => {
  await waitFor(() => expect(pending.has(at)).toBe(true));
  await act(async () => {
    pending.get(at)?.(text);
    pending.delete(at);
    await Promise.resolve();
  });
};

describe('useOpChoice', () => {
  it('clears the choice as soon as the node changes, until the new node answers', async () => {
    const { result, rerender } = renderHook(({ node }) => useOpChoice(node, 'chosen'), {
      initialProps: { node: 'p1' },
    });
    expect(result.current).toBeNull();
    await answer('p1.chosen', 'semicolon');
    expect(result.current).toBe('semicolon');

    rerender({ node: 'p2' });
    // The first node's answer isn't the second's
    expect(result.current).toBeNull();
    await answer('p2.chosen', 'comma');
    expect(result.current).toBe('comma');
  });

  it('clears it when the node’s value changes (a file dropped), and when the port goes', async () => {
    const { result, rerender } = renderHook(({ port }) => useOpChoice('p1', port), {
      initialProps: { port: 'chosen' as string | null },
    });
    await answer('p1.chosen', 'semicolon');
    expect(result.current).toBe('semicolon');

    act(() => useEngineStore.setState(s => ({ keys: { ...s.keys, p1: 'another value' } })));
    expect(result.current).toBeNull();
    await answer('p1.chosen', 'comma');
    expect(result.current).toBe('comma');

    rerender({ port: null });
    expect(result.current).toBeNull();
  });

  it('an answer that comes after the request changed is dropped', async () => {
    const { result, rerender } = renderHook(({ node }) => useOpChoice(node, 'chosen'), {
      initialProps: { node: 'p1' },
    });
    await waitFor(() => expect(pending.has('p1.chosen')).toBe(true));
    rerender({ node: 'p2' });
    await answer('p1.chosen', 'semicolon');
    expect(result.current).toBeNull();
    await answer('p2.chosen', 'tab');
    expect(result.current).toBe('tab');
  });
});

describe('choiceParts', () => {
  it('splits the choice from the word saying how it was found', () => {
    expect(choiceParts('semicolon')).toEqual({ value: 'semicolon', how: null });
    expect(choiceParts('semicolon sep')).toEqual({ value: 'semicolon', how: 'sep' });
  });
});
