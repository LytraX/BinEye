/** VS Code has no window of the sidebar's own: no button, and no item in a tab's or a node's menu */
import '@i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { openDocument, useCalculatorStore } from '@/words/stores';
import { getCalculatorNodes } from '@/words/stores/calculator-store';
import { setMonitorsSetting } from '@/words/stores/words-settings';
import { Surface } from '@/words/features/surface/surface';
import { layOut, monitorSheets } from './monitor-sidebar-test-utils';
import { sidebarWindow } from './sidebar-window';

jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isVSCode: true,
}));
jest.mock('@/words/features/main-toolbar', () => ({ MainToolbar: () => null }));
// It measures the page with Vite's `import.meta`
jest.mock('@/words/features/calculator/export/export-sheet', () => ({
  saveCalculatorSheetExport: jest.fn(),
}));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));

it('has the sidebar without its window', async () => {
  layOut(window, () => 480);
  const open = jest.spyOn(window, 'open');
  act(() => {
    openDocument({ tool: 'words', version: 2, sheets: monitorSheets('a', 'b') } as never);
    setMonitorsSetting('open', true);
  });
  render(
    <MemoryRouter>
      <Surface />
    </MemoryRouter>
  );
  await waitFor(() => expect(document.getElementById('calc-node-num')).toBeInTheDocument());
  const at = document.getElementById('calc-node-num') as HTMLElement;
  expect(document.querySelector('[data-monitor-sidebar-toggle]')).not.toBeNull();
  expect(document.querySelector('[data-words-sidebar-window-button]')).toBeNull();

  const inWindow = () => screen.queryByText(/ in (a|the) window$/);
  const num = getCalculatorNodes().find(node => node.id === 'num');
  act(() => useCalculatorStore.getState().showMoreMenu(at, num as never));
  expect(screen.getByText('Copy All Values')).toBeInTheDocument();
  expect(inWindow()).toBeNull();
  act(() => useCalculatorStore.getState().hideMoreMenu());

  act(() => useCalculatorStore.getState().select('num', false));
  const panel = document.querySelector('[data-side-panel="words-monitors"]') as HTMLElement;
  fireEvent.contextMenu(within(panel).getByRole('tab'));
  expect(screen.getByText('Reveal monitor on canvas')).toBeInTheDocument();
  expect(inWindow()).toBeNull();
  sidebarWindow.prepare();
  expect(open).not.toHaveBeenCalled();
});
