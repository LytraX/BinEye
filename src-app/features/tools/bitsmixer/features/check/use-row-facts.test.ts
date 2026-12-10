/**
 * A failing row's facts: a path's match that has no value of its own (an object, for "is of type")
 * can't be read as an item, and the facts still give its index and its kind
 */
import { renderHook, waitFor } from '@testing-library/react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { ListInfo } from '@shared/tools/bitsmixer/list-value';
import type { CheckRow, RowEnds } from '@shared/tools/bitsmixer/projection/check';
import { rowNodeId } from '@shared/tools/bitsmixer/projection/check';
import { useRowFacts } from './use-row-facts';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

const mockInfo = jest.fn();
const mockItem = jest.fn();
jest.mock('@/bitsmixer/features/lists/use-list', () => ({
  ITEM_PREVIEW: 256,
  readListInfo: (...a: unknown[]) => mockInfo(...a),
  readListItem: (...a: unknown[]) => mockItem(...a),
}));

/** A list of one item, its items side by side */
const ONE: ListInfo = {
  item: 'bytes',
  source: false,
  count: 1,
  indexOffset: 0,
  stride: 1,
  base: 0,
  lastLength: 1,
  skipped: 0,
  firstSkipped: 0,
  size: 65,
};

const row: CheckRow = {
  id: 'r1',
  what: { input: 'a', prop: 'path', path: '$' },
  test: 'ofType',
  against: { kind: 'typed', text: 'array' },
};
const ends: RowEnds = {
  final: 'final',
  finalPort: 'out',
  left: { node: 'matches', port: 'out' },
  test: 'bools',
};
const kinds = rowNodeId('chk', row.id, 'k');

beforeEach(() => {
  mockRequest.mockReset();
  mockInfo.mockReset();
  mockItem.mockReset();
  // The test's one bool is false: item 0 decides the row
  mockRequest.mockReturnValue({
    result: Promise.resolve({ bytes: new Uint8Array([0]), size: 1 }),
    cancel: jest.fn(),
  });
  mockInfo.mockResolvedValue(ONE);
});

it('gives the kind of a single match that has no value of its own', async () => {
  mockItem.mockImplementation((_c: unknown, node: string) => {
    if (node === kinds)
      return Promise.resolve({ head: new TextEncoder().encode('object'), length: 6 });
    // An object match isn't a value a list item can be read as
    return Promise.reject(
      new BmError('refused', 'not a value', { key: 'engine.errors.notAValue' })
    );
  });
  const { result } = renderHook(() => useRowFacts('chk', row, ends, 'array', true));
  await waitFor(() => expect(result.current).not.toBeNull());
  expect(result.current).toMatchObject({ item: { index: 0, count: 1 }, kind: 'object' });
  expect(result.current?.left).toBeUndefined();
});

it('reads the match itself when it has a value', async () => {
  mockItem.mockImplementation((_c: unknown, node: string) =>
    Promise.resolve(
      node === kinds
        ? { head: new TextEncoder().encode('number'), length: 6 }
        : { head: new Uint8Array([0x37]), length: 1 }
    )
  );
  const { result } = renderHook(() => useRowFacts('chk', row, ends, 'array', true));
  await waitFor(() => expect(result.current).not.toBeNull());
  expect(result.current).toMatchObject({ item: { index: 0, count: 1 }, kind: 'number' });
  expect(result.current?.left?.head).toEqual(new Uint8Array([0x37]));
});
