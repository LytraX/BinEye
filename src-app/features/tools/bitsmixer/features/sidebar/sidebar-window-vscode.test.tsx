/**
 * VS Code has no window of the sidebar's own: no button in the toolbar, no item in a monitor's or a
 * tab's menu, and its pins are neither read nor written.
 */
import '@i18n';
import { MemoryRouter } from 'react-router';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { SidebarControls } from '@/bitsmixer/features/surface/panel-toggles';
import { NodeMenu } from '@/bitsmixer/features/nodes/node-menu';
import { editorTab } from '@features/node-canvas/monitor-sidebar/tab-model';
import { editInSidebar } from './edit-input';
import { MonitorSidebar } from './monitor-sidebar';
import { sidebarTabs } from './sidebar';
import { windowPins } from './pins-host';
import { hasSidebarWindow } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { sidebarWindow } from './sidebar-window';

jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isVSCode: true,
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: jest.fn() }) },
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: {
    docId: 'doc-1',
    host: 'vscode',
    saveNodeScope: () => ({ doc: 'doc-1', path: '', slot: '', file: null }),
  },
}));
jest.mock('@/bitsmixer/features/document/vscode-host', () => ({
  request: () => Promise.resolve({ pins: [] }),
}));

const items = () =>
  [...document.querySelectorAll('[data-menu-root] [role=menuitem]')].map(e => e.textContent);

it('has the sidebar without its window', () => {
  const open = jest.spyOn(window, 'open');
  expect(hasSidebarWindow).toBe(false);
  expect(windowPins.scope()).toBeNull();
  const id = useSheetStore.getState().addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
  act(() => useBmSettings.getState().setSidebarSetting('open', true));
  const { unmount } = render(
    <NodeCanvasEngineProvider>
      <SidebarControls />
      <MonitorSidebar />
      <NodeMenu nodeId={id} at={{ anchor: { x: 0, y: 0 } }} onClose={() => undefined} />
    </NodeCanvasEngineProvider>,
    { wrapper: MemoryRouter }
  );
  expect(document.querySelector('[data-bm-sidebar-window-button]')).toBeNull();
  expect(items().some(t => /window/i.test(t ?? ''))).toBe(false);
  expect(items()).toContain('Copy ID');
  expect(document.querySelector('[data-node-documentation]')).not.toBeNull();
  act(() => {
    sidebarTabs.choose(id);
    sidebarTabs.pin(id);
  });
  fireEvent.contextMenu(document.querySelector(`[data-tab-id="${id}"]`) as Element);
  expect(screen.getByText('Unpin tab')).toBeTruthy();
  expect(items().some(t => /window/i.test(t ?? ''))).toBe(false);
  // An Input is edited in the sidebar only
  let input = '';
  act(() => {
    input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    editInSidebar(input);
  });
  fireEvent.contextMenu(document.querySelector(`[data-tab-id="${editorTab(input)}"]`) as Element);
  expect(screen.getByText('Reveal on canvas')).toBeTruthy();
  expect(items().some(t => /window/i.test(t ?? ''))).toBe(false);
  unmount();
  const node = render(
    <NodeMenu nodeId={input} at={{ anchor: { x: 0, y: 0 } }} onClose={() => undefined} />,
    { wrapper: MemoryRouter }
  );
  expect(items()).toContain('Edit in sidebar');
  expect(items().some(t => /window/i.test(t ?? ''))).toBe(false);
  node.unmount();
  sidebarWindow.prepare();
  expect(open).not.toHaveBeenCalled();
});
