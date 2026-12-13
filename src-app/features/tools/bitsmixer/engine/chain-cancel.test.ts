import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { runtime } from './runtime';

const mockCancelNode = jest.fn(() => Promise.resolve());
jest.mock('./engine-client', () => ({
  engineClient: () =>
    Promise.resolve({
      on: jest.fn(),
      checkpoint: jest.fn(),
      load: () => Promise.resolve(1),
      cancelNode: mockCancelNode,
    }),
}));

it('cancels every engine request under a chain when cancelling its upstream op', async () => {
  const raw = {
    id: 'root',
    type: 'chain' as const,
    chain: 'ch-1',
    hash: 'hash',
    x: 0,
    y: 0,
    params: {},
  };
  const definition = {
    id: raw.chain,
    hash: raw.hash,
    params: [],
    sheet: { nodes: [] },
  } as unknown as ChainDoc;
  useSheetStore.setState({
    nodes: [
      { id: 'op', kind: 'op', op: 'bytes.order.reverse', x: 0, y: 0, params: {} },
      { kind: 'chain', id: raw.id, raw, definition, x: 0, y: 0, params: {} },
    ],
    edges: [{ from: { node: 'op', port: 'out' }, to: { node: 'root', port: 'i1' } }],
  });
  const synced = jest.spyOn(runtime, 'refreshAll').mockImplementation(() => undefined);
  runtime.start();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(synced).toHaveBeenCalled();
  runtime.cancel('op');
  expect(mockCancelNode.mock.calls).toEqual([['root']]);
  expect(useEngineStore.getState().cancelled).toEqual({ op: true, root: true });
});
