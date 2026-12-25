/**
 * What a node's strip notes read by themselves (a record's facts, a parser's errors, an op's
 * internal outputs): a read an edit made stale is asked again, as no new result may come for it
 */
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import '@i18n';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import {
  decodeTrailer,
  HTML_ERROR_SIZE,
  TRAILER_SIZE,
} from '@shared/tools/bitsmixer/record/record';
import type { RecordFacts } from '@shared/tools/bitsmixer/record/record-facts';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { HtmlErrorsNote } from './html-errors-note';
import { useRecordFacts } from './record-facts';
import { useNodeStates } from './status/use-node-states';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

const answers = (bytes: Uint8Array, size = bytes.length) => ({
  result: Promise.resolve({ bytes, size }),
  cancel: jest.fn(),
});
const stale = () => ({
  result: Promise.reject(new BmError('stale', 'changed')),
  cancel: jest.fn(),
});
const strip: StripResult = {
  head: new Uint8Array(0),
  size: 200,
  known: 200,
  state: 'done',
  key: 'a',
};

beforeEach(() => {
  useEngineStore.getState().reset();
  useEngineStore.getState().setKeys({ n1: 'a' });
  useEngineStore.getState().setResult('n1', strip);
  mockRequest.mockReset();
  mockRequest.mockImplementationOnce(stale);
});

/** The last bytes of a record without items */
function recordTail() {
  const tail = new Uint8Array(96);
  const trailer = tail.subarray(96 - TRAILER_SIZE);
  trailer.set(new TextEncoder().encode('BMR1'));
  const v = new DataView(tail.buffer, 96 - TRAILER_SIZE);
  v.setUint16(4, 1, true);
  v.setUint16(6, 1, true);
  v.setBigUint64(8, 1n, true);
  expect(decodeTrailer(trailer)).not.toBeNull();
  return tail;
}

it('a record’s facts', async () => {
  const tail = recordTail();
  mockRequest.mockImplementation(() => answers(tail));
  const { result } = renderHook(() => useRecordFacts('n1', true, false));
  await waitFor(() => expect(result.current).not.toBeNull());
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

it('a record’s facts, read again when its value comes back after another', async () => {
  const tail = recordTail();
  // The engine has another value already: its bytes at the first one's place are no record's
  mockRequest.mockReset();
  mockRequest.mockImplementationOnce(() => answers(new Uint8Array(96)));
  const { result } = renderHook(() => useRecordFacts('n1', true, false));
  await act(() => Promise.resolve());
  expect(result.current).toBeNull();
  mockRequest.mockImplementation(() => answers(tail));
  act(() => useEngineStore.getState().setKeys({ n1: 'b' }));
  expect(mockRequest).toHaveBeenCalledTimes(1);
  act(() => {
    useEngineStore.getState().setKeys({ n1: 'a' });
    useEngineStore.getState().setResult('n1', { ...strip });
  });
  await waitFor(() => expect(result.current).not.toBeNull());
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

it('a parser’s errors, while their list is open', async () => {
  mockRequest.mockImplementation(() => answers(new Uint8Array(HTML_ERROR_SIZE)));
  const facts = { text: 0, items: 0, htmlErrors: 1 } as unknown as RecordFacts;
  const { container } = render(<HtmlErrorsNote nodeId="n1" facts={facts} />);
  fireEvent.pointerEnter(container.querySelector('[data-bm-html-errors]') as Element);
  await waitFor(() => expect(screen.getByRole('button')).toBeTruthy());
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

it.each([
  ['truncated', 'bool'],
  ['weakKey', 'number'],
])('an op’s internal %s output', async (id, type) => {
  mockRequest.mockImplementation(() => answers(new Uint8Array(8)));
  const outputs = [{ id, type, internal: true }];
  const spec = { id: 'x', params: [], inputs: [], outputs, engines: {} };
  renderHook(() => useNodeStates('n1', spec as unknown as OpSpec));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
  await act(() => Promise.resolve());
  expect(mockRequest.mock.calls.map(c => c[1])).toEqual([id, id]);
});
