/** The Variables node and the sidebar's tab: the same rows over the document's variables */
import '@i18n';
import { DialogSystem } from '@shared/ui/dialog-system';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import type { VariablesNode as VariablesNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import { openInStores, sheetWith, xy } from '@/bitsmixer/features/document/newer-parts-test-utils';
import type { BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { clearSecrets, secretOf, setSecret } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { pickEnvironment, variablesNow } from '@/bitsmixer/stores/variables';
import { addPicked } from './add-picked';
import { VariablesNode } from './variables-node';
import { VariablesTab } from './variables-tab';

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ title, icon, children }: Record<'title' | 'icon' | 'children', ReactNode>) => (
    <section aria-label="node">
      {icon}
      {title}
      {children}
    </section>
  ),
}));

const servers = {
  ...{ id: 'servers', name: 'Servers', picked: 'here' },
  variables: [
    { id: 'v-root', name: 'root' },
    { id: 'v-path', name: 'path' },
  ],
  environments: [
    { id: 'here', name: 'My laptop', values: { 'v-root': 'localhost', 'v-path': '' } },
    { id: 'there', name: 'The server', values: { 'v-root': 'app.example.com' } },
  ],
};
const one = { ...servers, environments: [servers.environments[0]] };
const node = { id: 'vars', type: 'variables', kindVersion: 1, ...xy, group: 'servers' };

const open = (variables: unknown, more: object = {}) =>
  act(() =>
    openInStores({ ...sheetWith([{ ...node, ...more }], []), variables } as unknown as ManifestDoc)
  );

function Node() {
  const shown = useSheetStore(s => s.nodes.find(({ kind }) => kind === 'variables'));
  return shown ? <VariablesNode {...({ node: shown } as BmNodeProps<VariablesNodeModel>)} /> : null;
}
function both() {
  render(
    <>
      <Node />
      <VariablesTab />
    </>
  );
  const nodeView = within(screen.getByRole('region', { name: 'node' }));
  const tab = within(document.querySelector('[data-bm-variables-tab]') as HTMLElement);
  return { nodeView, tab };
}
const show = () => {
  render(<Node />);
  return within(screen.getByRole('region', { name: 'node' }));
};
type View = ReturnType<typeof show>;
const boxes = (view: View, name: string) =>
  view.queryAllByRole<HTMLTextAreaElement>('textbox', { name });
const names = (view: View) => boxes(view, 'Name').map(box => box.value);
const values = (view: View) => boxes(view, 'Value').map(box => box.value || box.placeholder);
const type = (box: HTMLElement, value: string, leave = true) => {
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value } });
  if (leave) fireEvent.blur(box);
};
const shownNodes = () =>
  useSheetStore.getState().nodes.filter(({ kind }) => kind === 'variables').length;
const v1 = (...groups: unknown[]) => ({ version: 1, groups });

it('shows the picked environment’s values, or its own environment’s, and an empty row at the end', () => {
  open(v1(servers));
  const view = show();
  expect(names(view)).toEqual(['root', 'path']);
  expect(values(view)).toEqual(['localhost', 'empty', 'Value']);
  open(v1(servers), { environment: 'there' });
  expect(values(view)).toEqual(['app.example.com', 'no value', 'Value']);
  fireEvent.click(view.getByRole('button', { name: /^Always shows The server/ }));
  expect(values(view)).toEqual(['localhost', 'empty', 'Value']);
  expect(view.queryByRole('button', { name: /^Always shows/ })).toBeNull();
});

it('has the environment’s list once there is something to choose', () => {
  open(v1(one));
  const view = show();
  expect(view.queryByRole('button', { name: /^Environment/ })).toBeNull();
  open(v1(servers));
  expect(view.getByRole('button', { name: 'Environment: My laptop' })).toBeInTheDocument();
});

it.each([
  ['These variables aren’t in the document', undefined, {}],
  ['The environment of this node isn’t in the document', v1(servers), { environment: 'gone' }],
  ['These variables are from a newer BinEye', { version: 9, groups: [] }, {}],
  ['The variables of this document are damaged', { version: 1, groups: 'x' }, {}],
])('says “%s”, with nothing to type in', (text, variables, more) => {
  open(variables, more);
  const view = show();
  expect(view.getByText(text)).toBeInTheDocument();
  expect(view.queryByRole('textbox')).toBeNull();
});

it('makes a variable in the empty row: the name first, or a value that waits for it', () => {
  open(v1(one));
  const view = show();
  const newName = () => view.getByRole('textbox', { name: 'New variable' });
  type(newName(), 'port');
  expect(names(view)).toEqual(['root', 'path', 'port']);
  type(view.getAllByRole('textbox', { name: 'Value' })[3], '8080');
  expect(view.getByText('Give it a name.')).toBeInTheDocument();
  expect(names(view)).toHaveLength(3);
  type(newName(), 'other');
  expect(values(view)).toEqual(['localhost', 'empty', 'no value', '8080', 'Value']);
  expect(view.queryByText('Give it a name.')).toBeNull();
});

it.each([
  ['path', 'The document already has a variable named “path”.'],
  ['9x', 'Use letters, digits and _, no digit first, at most 64.'],
  ['', 'Use letters, digits and _, no digit first, at most 64.'],
])('says why a variable can’t be named “%s”, and keeps the one it has', (name, why) => {
  open(v1(one));
  const view = show();
  type(view.getAllByRole('textbox', { name: 'Name' })[0], name, false);
  expect(view.getByText(why)).toBeInTheDocument();
  expect(variablesNow().groups[0].variables[0].name).toBe('root');
});

it('says which of two variables with one name isn’t used', () => {
  const again = { ...one, id: 'more', name: 'More', variables: [{ id: 'v-root', name: 'root' }] };
  open(v1(one, again));
  render(<VariablesTab />);
  const note = 'Another variable has this name, and that one is used.';
  const [first, second] = [...document.querySelectorAll<HTMLElement>('[data-bm-variables-group]')];
  expect(within(first).queryByText(note)).toBeNull();
  expect(within(second).getByText(note)).toBeInTheDocument();
});

it('doesn’t let a value from a newer BinEye be typed over', () => {
  const values = { 'v-root': { kind: 'later' } };
  open(v1({ ...one, environments: [{ id: 'here', name: 'One', values }] }));
  const view = show();
  const [box] = view.getAllByRole('textbox', { name: 'Value' });
  expect(box).toHaveAttribute('placeholder', 'from a newer BinEye');
  expect(box).toHaveAttribute('readonly');
});

it('shows what is typed in the other place at once, and sends it at a pause or on leaving', () => {
  open(v1(one));
  const { nodeView, tab } = both();
  const box = tab.getAllByRole('textbox', { name: 'Value' })[0];
  type(box, 'localhost:80', false);
  expect(values(nodeView)[0]).toBe('localhost:80');
  expect(variablesNow().groups[0].environments[0].values).toMatchObject({ 'v-root': 'localhost' });
  fireEvent.blur(box);
  expect(variablesNow().groups[0].environments[0].values).toMatchObject({
    'v-root': 'localhost:80',
  });
  flushHistory();
  act(() => void applyHistory('undo'));
  expect([values(nodeView)[0], values(tab)[0]]).toEqual(['localhost', 'localhost']);
});

it('an undo of what was sent at a pause shows while the field has the focus, and a field taken away leaves nothing', () => {
  jest.useFakeTimers();
  open(v1(one));
  flushHistory();
  const { nodeView, tab } = both();
  const box = tab.getAllByRole('textbox', { name: 'Value' })[0];
  act(() => box.focus());
  fireEvent.change(box, { target: { value: 'localhost:80' } });
  act(() => void jest.advanceTimersByTime(1000));
  expect(variablesNow().groups[0].environments[0].values).toMatchObject({
    'v-root': 'localhost:80',
  });
  act(() => void applyHistory('undo'));
  expect(values(nodeView)[0]).toBe('localhost');
  fireEvent.change(box, { target: { value: 'localhost:8' } });
  expect(values(nodeView)[0]).toBe('localhost:8');
  act(() => openInStores({ ...sheetWith([node], []), variables: v1() } as unknown as ManifestDoc));
  open(v1(one));
  expect(values(nodeView)[0]).toBe('localhost');
  jest.useRealTimers();
});

it('comes onto the sheet with its new group in one step, the name ready to be typed', () => {
  open(undefined);
  flushHistory();
  act(() => useSheetStore.getState().removeNode('vars'));
  flushHistory();
  render(<Node />);
  act(() => addPicked({ kind: 'variables' }, { x: 0, y: 0 }));
  flushHistory();
  expect(variablesNow().groups.map(({ name }) => name)).toEqual(['Variables']);
  expect(screen.getByRole('textbox', { name: 'New variable' })).toHaveFocus();
  act(() => void applyHistory('undo'));
  expect(shownNodes()).toBe(0);
  expect(variablesNow().groups).toEqual([]);
  act(() => void applyHistory('redo'));
  expect(variablesNow().groups).toHaveLength(1);
  expect(shownNodes()).toBe(1);
});

it('a group that is there comes onto a sheet as it is', () => {
  open(v1(servers));
  const [group] = variablesNow().groups;
  act(() => addPicked({ kind: 'variables', group }, { x: 0, y: 200 }));
  expect(variablesNow().groups).toHaveLength(1);
  expect(shownNodes()).toBe(2);
});

describe('a value that is a secret', () => {
  const keyed = {
    ...servers,
    environments: [
      { ...servers.environments[0], values: { 'v-root': { secret: 'LAPTOP_KEY' } } },
      servers.environments[1],
    ],
  };
  const openKeyed = () => {
    act(clearSecrets);
    open({ version: 1, groups: [JSON.parse(JSON.stringify(keyed))] });
  };
  const covered = (view: View) =>
    view.queryAllByRole('button', { name: /LAPTOP_KEY/ }).map(one => one.textContent);
  const menu = (view: View, row: number) => {
    fireEvent.click(view.getAllByRole('button', { name: 'More' })[row]);
    return screen.getByRole('menu');
  };
  const item = (name: string) => screen.getByRole('menuitem', { name });
  const valueOf = (variable: string) => variablesNow().groups[0].environments[0].values[variable];
  const toSecret = (name: string) => {
    fireEvent.mouseEnter(item('Use a secret'));
    fireEvent.click(item(name));
  };

  it('shows the secret’s name in the node and the sidebar, and says when it has no value', () => {
    openKeyed();
    const { nodeView, tab } = both();
    for (const view of [nodeView, tab]) {
      expect(covered(view)).toEqual(['LAPTOP_KEYno value']);
      expect(values(view)).toEqual(['no value', 'Value']);
    }
    act(() => setSecret('LAPTOP_KEY', 'made-for-this'));
    for (const view of [nodeView, tab]) expect(covered(view)).toEqual(['LAPTOP_KEY']);
    expect(document.body.innerHTML).not.toContain('made-for-this');
    act(() => void pickEnvironment({ group: 'servers', environment: 'there' }));
    expect(covered(nodeView)).toEqual([]);
    expect(values(nodeView)[0]).toBe('app.example.com');
  });

  it('a press opens where its value is typed, with the Secret node’s menu', () => {
    openKeyed();
    const view = show();
    fireEvent.click(view.getByRole('button', { name: 'LAPTOP_KEY, no value' }));
    const popover = within(screen.getByRole('dialog', { name: 'LAPTOP_KEY' }));
    fireEvent.click(popover.getByLabelText('The value of LAPTOP_KEY'));
    const field = popover.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'typed-here' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(secretOf('LAPTOP_KEY')).toBe('typed-here');
    expect(popover.queryByRole('textbox')).toBeNull();
    // Nothing of it is in the document, and no step of its undo has it
    expect(JSON.stringify(variablesNow().raw)).not.toContain('typed-here');
    expect(applyHistory('undo')).toBe(false);
    fireEvent.click(popover.getByRole('button', { name: 'More' }));
    expect(item('Forget…')).toBeVisible();
    // Escape closes the menu, then the popover
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'LAPTOP_KEY' })).toBeVisible();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is chosen in the row’s menu, and is a plain value again there', async () => {
    openKeyed();
    const view = show();
    menu(view, 1);
    expect(screen.queryByRole('menuitem', { name: 'Use a plain value' })).toBeNull();
    toSecret('LAPTOP_KEY');
    await waitFor(() => expect(covered(view)).toHaveLength(2));
    expect(valueOf('v-path')).toEqual({ secret: 'LAPTOP_KEY' });
    expect(screen.queryByRole('dialog')).toBeNull();
    menu(view, 1);
    fireEvent.click(item('Use a plain value'));
    expect(valueOf('v-path')).toBeUndefined();
    act(() => void applyHistory('undo'));
    expect(valueOf('v-path')).toEqual({ secret: 'LAPTOP_KEY' });
  });

  it('a new one is named, and opens once for its value', async () => {
    openKeyed();
    const view = show();
    render(<DialogSystem />);
    act(() => void pickEnvironment({ group: 'servers', environment: 'there' }));
    menu(view, 1);
    toSecret('New secret…');
    const dialog = within(await screen.findByRole('dialog', { name: 'Name the new secret' }));
    expect(dialog.getByRole<HTMLInputElement>('textbox').value).toBe('THE_SERVER_PATH');
    fireEvent.click(dialog.getByRole('button', { name: 'Add it' }));
    const popover = within(await screen.findByRole('dialog', { name: 'THE_SERVER_PATH' }));
    expect(popover.getByRole('textbox')).toHaveFocus();
    act(() => void applyHistory('undo'));
    act(() => void applyHistory('redo'));
    expect(view.getByRole('button', { name: /THE_SERVER_PATH/ })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'THE_SERVER_PATH' })).toBeNull();
  });
});
