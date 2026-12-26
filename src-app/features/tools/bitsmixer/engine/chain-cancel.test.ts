import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { newRow } from '@/bitsmixer/features/check/operands';
import { runtime } from './runtime';

const mockCancelNode = jest.fn(() => Promise.resolve());
const mockEnforceCancels = jest.fn();
const mockCancelReads = jest.fn();
jest.mock('./engine-client', () => ({
  engineClient: () =>
    Promise.resolve({
      on: jest.fn(),
      checkpoint: jest.fn(),
      load: () => Promise.resolve(1),
      cancelNode: mockCancelNode,
      enforceCancels: mockEnforceCancels,
      cancelReads: mockCancelReads,
      edit: () => Promise.resolve(2),
      editAll: () => Promise.resolve(2),
      status: () => Promise.resolve({ generation: 2, nodes: {} }),
      request: () => ({ result: new Promise(() => undefined), cancel: () => undefined }),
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
  expect(mockEnforceCancels).toHaveBeenCalledTimes(1);
  expect(useEngineStore.getState().cancelled).toEqual({ op: true, root: true });
});

it("cancels a Check monitor's hidden rows with it, and Run frees them all", async () => {
  const ticks = async () => {
    for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 1));
  };
  useEngineStore.getState().reset();
  useSheetStore.setState({ nodes: [], edges: [] });
  const sheet = () => useSheetStore.getState();
  // An op with a value of its own: a row on nothing isn't checked, and reads nothing
  const op = sheet().addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
  const check = sheet().addNode({ kind: 'monitor.check' }, { x: 400, y: 0 });
  sheet().connect({ node: op, port: 'out' }, { node: check, port: 'a' });
  sheet().addCheckRow(check, newRow(['a'], { type: () => 'bytes' }));
  await ticks();
  mockCancelReads.mockClear();
  runtime.cancel(op);
  const cancelled = () => Object.keys(useEngineStore.getState().cancelled);
  const hidden = cancelled().filter(id => id.startsWith(`${check}~`));
  expect(cancelled()).toEqual(expect.arrayContaining([op, check, `${check}~sum`]));
  expect(mockCancelReads.mock.calls.map(([id]) => id as string).sort()).toEqual(hidden.sort());
  runtime.run(op);
  expect(cancelled()).toEqual([]);
});
