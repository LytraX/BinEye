/** The Variables node: what each variable gives, and what it says where there is none */
import '@i18n';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { VariablesNode as VariablesNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import type { BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { VariablesNode } from './variables-node';

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ children }: { children: ReactNode }) => children,
}));

const definition = {
  ...{ id: 'servers', name: 'Servers', picked: 'local' },
  variables: [
    { id: 'v-root', name: 'root' },
    { id: 'v-path', name: 'path' },
  ],
  options: [
    { id: 'local', name: 'Local', values: { 'v-root': 'localhost', 'v-path': '' } },
    { id: 'prod', name: 'Production', values: { 'v-root': 'app.example.com' } },
  ],
};

const shown = (fields: Partial<VariablesNodeModel>) => {
  const node: VariablesNodeModel = {
    ...{ id: 'vars', kind: 'variables', x: 0, y: 0, group: 'servers' },
    ...fields,
  };
  const props = { node } as BmNodeProps<VariablesNodeModel>;
  return render(<VariablesNode {...props} />).container.textContent;
};

it('gives the values of the picked option, or of its own', () => {
  expect(shown({ definition })).toBe('rootlocalhostpathempty');
  expect(shown({ definition, option: 'prod' })).toBe('rootapp.example.compathno value');
});

it('says that its variables aren’t there, or that there are none yet', () => {
  expect(shown({})).toBe('These variables aren’t in the document');
  expect(shown({ definition: { ...definition, variables: [] } })).toBe('No variables yet');
});
