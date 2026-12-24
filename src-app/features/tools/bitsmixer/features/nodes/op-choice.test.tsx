/**
 * An op's own choice (Parse CSV's Detect): the answer shown is always the current request's,
 * never one read for another node, port or value, and the word saying how it was found. And a
 * pick's count (PEM decode's Block, its stepper's top): the Labels count while it gives a value,
 * the noBlock refusal's own count after it, the last one kept while a re-run's isn't known yet.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import type { ListState } from '@/bitsmixer/features/lists/use-list';
import { OP_COUNTS, choiceParts, opCount, useOpChoice, useOpCount } from './op-choice';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

/** What the Labels list's facts say, as the test sets them */
let mockList: ListState = { state: 'idle' };
jest.mock('@/bitsmixer/features/lists/use-list', () => ({
  useListFacts: () => mockList,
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

const pem = OP_COUNTS['encode.pem.decode'];
const noBlock = (count: string, node?: string) => ({
  error: { key: pem.refusal, values: { block: '3', count }, ...(node ? { node } : {}) },
});

describe('the count a pick shows', () => {
  it('is the list’s count while the node gives a value', () => {
    expect(opCount('n1', { error: undefined }, 3, pem.refusal)).toBe(3);
    // Not known yet: the list not read, or no result
    expect(opCount('n1', {}, null, pem.refusal)).toBeUndefined();
    expect(opCount('n1', undefined, 3, pem.refusal)).toBeUndefined();
  });

  it('3 blocks, then a 2-block text with Block = 3: the refusal’s count, 2', () => {
    expect(opCount('n1', {}, 3, pem.refusal)).toBe(3);
    expect(opCount('n1', noBlock('2'), null, pem.refusal)).toBe(2);
    expect(opCount('n1', noBlock('2', 'n1'), null, pem.refusal)).toBe(2);
  });

  it('says nothing for a text with no blocks, an unwired input, or another node’s error', () => {
    const noBegin = { error: { key: 'encode.pem.decode.errors.noBegin', values: {} } };
    expect(opCount('n1', noBegin, null, pem.refusal)).toBeNull();
    const unwired = { error: { key: 'engine.errors.inputMissing', values: { name: 'in' } } };
    expect(opCount('n1', unwired, null, pem.refusal)).toBeNull();
    // A PEM decode upstream refused for its own block: not this node's count
    expect(opCount('n1', noBlock('2', 'n0'), null, pem.refusal)).toBeNull();
  });
});

describe('useOpCount', () => {
  const listOf = (count: number): ListState => ({
    state: 'value',
    facts: { info: { count } as never, first: null, of: '' },
  });
  const ok: object = { head: new Uint8Array(), size: 0, known: 0, state: 'done' };
  const setResult = (r: unknown) =>
    act(() => useEngineStore.setState(s => ({ results: { ...s.results, n1: r as never } })));

  beforeEach(() => {
    mockList = { state: 'idle' };
  });

  it('keeps the last count between two good runs, until the new one answers', () => {
    const { result, rerender } = renderHook(() => useOpCount('n1', pem));
    expect(result.current).toBeNull();
    mockList = listOf(2);
    setResult(ok);
    expect(result.current).toBe(2);

    // A re-run: the result goes, then comes back before the list is read again
    setResult(undefined);
    expect(result.current).toBe(2);
    mockList = { state: 'running' };
    setResult({ ...ok });
    expect(result.current).toBe(2);
    mockList = listOf(3);
    rerender();
    expect(result.current).toBe(3);
  });

  it('a noBlock refusal gives its count; any other failure clears it', () => {
    const { result } = renderHook(() => useOpCount('n1', pem));
    mockList = listOf(2);
    setResult(ok);
    expect(result.current).toBe(2);
    mockList = { state: 'idle' };
    setResult(noBlock('1'));
    expect(result.current).toBe(1);
    setResult({ error: { key: 'engine.errors.inputMissing', values: { name: 'in' } } });
    expect(result.current).toBeNull();
    // Nothing known again after the failure: still none
    setResult(undefined);
    expect(result.current).toBeNull();
  });

  it('is not watched without a counted parameter', () => {
    mockList = listOf(2);
    const { result } = renderHook(() => useOpCount('n1', null));
    setResult(ok);
    expect(result.current).toBeNull();
  });
});
