/**
 * A Diff's outputs are values of hidden ops: they're asked, or a view wired to one waits for good.
 * The patch is asked only while something is wired to it, as asking makes the whole of it
 */
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { runtime } from './runtime';

const mockRequest = jest.fn((_node: string, _port?: string) => ({
  result: new Promise(() => undefined),
  cancel: () => undefined,
}));
jest.mock('./engine-client', () => ({
  engineClient: () =>
    Promise.resolve({
      on: jest.fn(),
      checkpoint: jest.fn(),
      load: () => Promise.resolve(1),
      cancelReads: jest.fn(),
      edit: () => Promise.resolve(2),
      editAll: () => Promise.resolve(2),
      status: () => Promise.resolve({ generation: 2, nodes: {} }),
      request: mockRequest,
    }),
}));

it('asks for the op behind a Diff’s outputs, and for no other of its hidden ops', async () => {
  const sheet = () => useSheetStore.getState();
  const digest = sheet().addNode({ kind: 'op', op: 'hash.sha2.digest' }, { x: 0, y: 0 });
  const diff = sheet().addNode({ kind: 'monitor.diff' }, { x: 400, y: 0 });
  sheet().connect({ node: digest, port: 'out' }, { node: diff, port: 'a' });
  sheet().connect({ node: digest, port: 'out' }, { node: diff, port: 'b' });
  // A value upstream, so nothing says its input is missing
  const input = sheet().addNode({ kind: 'input' }, { x: -400, y: 0 });
  sheet().connect({ node: input, port: 'out' }, { node: digest, port: 'in' });
  runtime.start();
  for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 1));
  const asked = mockRequest.mock.calls.map(([node]) => node);
  expect(asked.filter(node => node.startsWith(`${diff}~`))).toContain(`${diff}~pick`);
  expect(asked).not.toContain(`${diff}~bytes`);
  expect(asked).not.toContain(`${diff}~patch`);
  const hash = sheet().addNode({ kind: 'op', op: 'hash.sha2.digest' }, { x: 800, y: 0 });
  sheet().connect({ node: diff, port: 'patch' }, { node: hash, port: 'in' });
  for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 1));
  expect(mockRequest.mock.calls.map(([node]) => node)).toContain(`${diff}~patch`);
});
