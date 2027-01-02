/** What is asked and named from the menus of a group of variables, in the picker and in the sidebar */
import '@i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DialogSystem } from '@shared/ui/dialog-system';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { EditPopper } from '@ui/edit-popper/edit-popper';
import { openInStores, sheetWith, xy } from '@/bitsmixer/features/document/newer-parts-test-utils';
import { Picker } from '@/bitsmixer/features/picker/picker';
import { sidebarTabs, VARIABLES_TAB } from '@/bitsmixer/features/sidebar/sidebar';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { usesOf, variablesNow } from '@/bitsmixer/stores/variables';
import { VariablesTab } from './variables-tab';

jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => ({ x: 0, y: 0 }) }),
}));
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));

beforeAll(() => {
  registerOpTexts();
  const nothing = () => undefined;
  window.matchMedia ??= ((media: string) => ({
    ...{ matches: false, media },
    ...{ addEventListener: nothing, removeEventListener: nothing },
  })) as unknown as typeof window.matchMedia;
  window.ResizeObserver ??= class {
    observe = nothing;
    unobserve = nothing;
    disconnect = nothing;
  } as unknown as typeof ResizeObserver;
});

const servers = {
  ...{ id: 'servers', name: 'Servers', picked: 'here' },
  variables: [
    { id: 'v-root', name: 'root' },
    { id: 'v-spare', name: 'spare' },
  ],
  environments: [
    { id: 'here', name: 'My laptop', values: { 'v-root': 'localhost' } },
    { id: 'there', name: 'The server', values: { 'v-root': 'app.example.com' } },
  ],
};
const node = { id: 'vars', type: 'variables', kindVersion: 1, ...xy, group: 'servers' };
const text = { ...node, id: 'text', type: 'monitor', monitorType: 'text', width: 300, height: 200 };
const wire = { from: { node: 'vars', port: 'v-root' }, to: { node: 'text', port: 'in' } };

const open = () => {
  const variables = { version: 1, groups: [servers] };
  act(() =>
    openInStores({ ...sheetWith([node, text], [wire]), variables } as unknown as ManifestDoc)
  );
  flushHistory();
};
const group = () => variablesNow().groups[0];
const environments = () => group().environments.map(({ name }) => name);
const shown = (ui: React.ReactNode) => {
  open();
  render(
    <>
      {ui}
      <EditPopper />
      <DialogSystem />
    </>
  );
};
const choose = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: /^Environment: / }));
  fireEvent.click(screen.getByRole('option', { name }));
};
const give = async (text: string) => {
  const box = await waitFor(() => {
    const at = document.querySelector('input:not([placeholder^="Search"])');
    if (!at) throw new Error('no field for a name');
    return at;
  });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
};
const answer = async (text: RegExp, press: string) => {
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent(text);
  fireEvent.click(within(dialog).getByRole('button', { name: press }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
};

it('a new environment starts as a copy of the one shown, and is shown then', async () => {
  shown(<VariablesTab />);
  choose('New environment…');
  await give('My laptop');
  expect(await screen.findByText('Another environment is named “My laptop”.')).toBeInTheDocument();
  await give('Another');
  expect(environments()).toEqual(['My laptop', 'Another', 'The server']);
  expect(screen.getByRole('button', { name: 'Environment: Another' })).toBeInTheDocument();
  expect(group().environments[1].values).toEqual({ 'v-root': 'localhost' });
  flushHistory();
  act(() => void applyHistory('undo'));
  expect([environments(), group().picked]).toEqual([['My laptop', 'The server'], 'here']);
});

it('an environment is renamed, picked, and removed only once it is sure', async () => {
  shown(<VariablesTab />);
  choose('Rename environment…');
  await give('The laptop');
  choose('The server');
  expect([environments(), group().picked]).toEqual([['The laptop', 'The server'], 'there']);
  choose('Remove environment…');
  await answer(/Remove The server\?.*Its values go too\./s, 'Cancel');
  expect(environments()).toHaveLength(2);
  choose('Remove environment…');
  await answer(/Remove The server\?/, 'Remove');
  await waitFor(() => expect(environments()).toEqual(['The laptop']));
  expect(screen.queryByRole('button', { name: /^Environment: / })).toBeNull();
});

it('a variable that is used or has a value asks, another goes at once', async () => {
  shown(<VariablesTab />);
  const remove = (row: number) => {
    fireEvent.click(document.querySelectorAll('[data-bm-variable-menu]')[row]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }));
  };
  const names = () => group().variables.map(({ name }) => name);
  expect(usesOf('servers', 'v-root').count).toBe(1);
  remove(1);
  await waitFor(() => expect(names()).toEqual(['root']));
  remove(0);
  await answer(/Remove root\?.*used once, in/s, 'Cancel');
  expect(names()).toEqual(['root']);
  remove(0);
  await answer(/Remove root\?/, 'Remove');
  await waitFor(() => expect(names()).toEqual([]));
});

it('the picker has the document’s groups, with their name, their tab and their end', async () => {
  shown(<Picker />);
  const entry = () =>
    document.querySelector<HTMLElement>('[data-picker-entry="variables:servers"]');
  const menu = (item: string) => {
    fireEvent.contextMenu(entry() as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: item }));
  };
  const nodes = () => useSheetStore.getState().nodes.filter(n => n.kind === 'variables').length;
  fireEvent.mouseDown(entry() as HTMLElement, { button: 0 });
  fireEvent.mouseUp(window, { button: 0 });
  await waitFor(() => expect(nodes()).toBe(2));
  expect(variablesNow().groups).toHaveLength(1);

  menu('Rename group…');
  await give('Hosts');
  expect(entry()).toHaveTextContent('Hosts');
  fireEvent.click(document.querySelector('[data-bm-variables-open]') as HTMLElement);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit in sidebar' }));
  expect(sidebarTabs.state.tabs.active).toBe(VARIABLES_TAB);

  menu('Delete group…');
  await answer(/Delete Hosts\?/, 'Delete');
  await waitFor(() => expect(entry()).toBeNull());
  expect([nodes(), variablesNow().groups]).toEqual([0, []]);
  expect(document.querySelector('[data-bm-variables-open]')).toBeNull();
});

it('without variables the tab offers to make some', () => {
  act(() => openInStores({ ...sheetWith([], []) } as unknown as ManifestDoc));
  render(<VariablesTab />);
  expect(screen.getByText('This document has no variables yet.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'New group' }));
  expect(screen.getByRole('region', { name: 'Variables' })).toBeInTheDocument();
});

it('a group made in the tab or the picker is named there, and a press on its name does it again', async () => {
  shown(<VariablesTab />);
  const names = () => variablesNow().groups.map(({ name }) => name);
  fireEvent.click(screen.getByRole('button', { name: 'New group' }));
  await give('Folders');
  expect(names()).toEqual(['Servers', 'Folders']);
  fireEvent.click(screen.getByRole('button', { name: 'Servers' }));
  await give('Hosts');
  expect(names()).toEqual(['Hosts', 'Folders']);
  const { unmount } = render(<Picker />);
  fireEvent.click(document.querySelector('[data-bm-variables-add]') as HTMLElement);
  await give('People');
  expect(names()).toEqual(['Hosts', 'Folders', 'People']);
  unmount();
});
