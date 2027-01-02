/**
 * A variable's text is a hidden input: it's asked, or a view wired to it waits for good. Nothing is
 * asked for a variable that nothing takes
 */
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { setVariables } from '@/bitsmixer/stores/variables';
import { variableTextId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { variablesOf } from '@shared/format/bitsmixer/variables';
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

const group = {
  ...{ id: 'servers', name: 'Servers', picked: 'local' },
  variables: [
    { id: 'v-root', name: 'root' },
    { id: 'v-port', name: 'port' },
  ],
  environments: [
    { id: 'local', name: 'Local', values: { 'v-root': 'localhost', 'v-port': '8080' } },
  ],
};

it('asks for the variables that something takes, and for no other', async () => {
  const sheet = () => useSheetStore.getState();
  setVariables(variablesOf({ version: 1, groups: [group] }));
  const node = sheet().addNode({ kind: 'variables', group }, { x: 0, y: 0 });
  const view = sheet().addNode({ kind: 'monitor.text' }, { x: 400, y: 0 });
  sheet().connect({ node, port: 'v-root' }, { node: view, port: 'in' });
  runtime.start();
  for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 1));
  const asked = mockRequest.mock.calls.map(([id]) => id);
  expect(asked).toContain(variableTextId(node, 'v-root'));
  expect(asked).not.toContain(variableTextId(node, 'v-port'));
});
