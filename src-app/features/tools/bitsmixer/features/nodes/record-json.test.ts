/** A record's JSON beside a value that changes: the last one stays for a moment, and only once */
import { act, renderHook, waitFor } from '@testing-library/react';
import { recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useRecordJson } from './record-json';

const mockAsked: ((text: string) => void)[] = [];
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve({
        request: () => ({
          result: new Promise(resolve => {
            mockAsked.push(text => {
              const bytes = new TextEncoder().encode(text);
              resolve({ bytes, size: bytes.length });
            });
          }),
        }),
      }),
  },
}));

const id = recordJsonId('n', 'out');
const changed = (key: string) => act(() => useEngineStore.getState().setKeys({ [id]: key }));
const answered = async (text: string) => {
  await waitFor(() => expect(mockAsked).toHaveLength(1));
  await act(() => Promise.resolve(mockAsked.pop()?.(text)));
};

afterEach(() => act(() => useEngineStore.getState().reset()));

it("isn't there again beside the next value once the strip has given it up", async () => {
  changed('k1');
  const { result, rerender } = renderHook(
    ({ node }: { node: string | null }) => useRecordJson(node, 'out', false, true),
    { initialProps: { node: 'n' as string | null } }
  );
  await answered('{"a":1}');
  const says = () =>
    result.current.state === 'value'
      ? new TextDecoder().decode(result.current.head)
      : result.current.state;
  expect(says()).toBe('{"a":1}');
  changed('k2');
  expect(says()).toBe('{"a":1}');
  rerender({ node: null });
  expect(says()).toBe('pending');
  // What was asked for the strip that gave it up
  await waitFor(() => expect(mockAsked.pop()).toBeDefined());
  rerender({ node: 'n' });
  expect(says()).toBe('pending');
  await answered('{"a":2}');
  expect(says()).toBe('{"a":2}');
});
