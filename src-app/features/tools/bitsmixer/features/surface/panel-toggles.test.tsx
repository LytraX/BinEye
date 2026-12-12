/**
 * The panels' toggles in the canvas toolbar: the same button opens and closes its panel, its name
 * saying which; Search opens the operations panel and asks for its search box; the sidebar's
 * toggle used from the keys asks for the focus in the panel, by the pointer it doesn't.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { useSidebarWindow } from '@/bitsmixer/features/sidebar/sidebar-window-state';
import { PickerToggles, SidebarControls, usePanelAsks } from './panel-toggles';

// The app's texts loaded, for the buttons' names
void i18n;

beforeEach(() => {
  useBmSettings.getState().setPickerSetting('open', false);
  useBmSettings.getState().setSidebarSetting('open', false);
  usePanelAsks.setState({ search: 0, sidebarFocus: 0 });
});

it('opens and closes the operations panel, and its search opens it with the search asked for', () => {
  render(<PickerToggles />);
  fireEvent.click(screen.getByRole('button', { name: 'Open the operations panel' }));
  expect(useBmSettings.getState().picker.open).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Close the operations panel' }));
  expect(useBmSettings.getState().picker.open).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Search operations' }));
  expect(useBmSettings.getState().picker.open).toBe(true);
  expect(usePanelAsks.getState().search).toBe(1);
  // Open already: the search box is asked for again
  fireEvent.click(screen.getByRole('button', { name: 'Search operations' }));
  expect(usePanelAsks.getState().search).toBe(2);
});

it('asks for the focus in the sidebar only when opened from the keys', () => {
  render(<SidebarControls />);
  fireEvent.click(screen.getByRole('button', { name: 'Open the monitor sidebar' }), { detail: 1 });
  expect(useBmSettings.getState().sidebar.open).toBe(true);
  expect(usePanelAsks.getState().sidebarFocus).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'Close the monitor sidebar' }), { detail: 0 });
  expect(useBmSettings.getState().sidebar.open).toBe(false);
  expect(usePanelAsks.getState().sidebarFocus).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'Open the monitor sidebar' }), { detail: 0 });
  expect(usePanelAsks.getState().sidebarFocus).toBe(1);
});

it('marks the ends of the sidebar’s pair, whose outer corners its group rounds', () => {
  const { container } = render(<SidebarControls />);
  const buttons = [...container.querySelectorAll('button')];
  expect(
    buttons.map(b => [b.hasAttribute('data-first-child'), b.hasAttribute('data-last-child')])
  ).toEqual([
    [true, false],
    [false, true],
  ]);
});

it('fills the button of what is open, and only that', () => {
  const { container } = render(
    <>
      <PickerToggles />
      <SidebarControls />
    </>
  );
  const filled = () =>
    [...container.querySelectorAll('[data-toolbar-shown]')].map(b => b.getAttribute('aria-label'));
  expect(filled()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Open the operations panel' }));
  expect(filled()).toEqual(['Close the operations panel']);
  fireEvent.click(screen.getByRole('button', { name: 'Open the monitor sidebar' }));
  expect(filled()).toEqual(['Close the operations panel', 'Close the monitor sidebar']);
  fireEvent.click(screen.getByRole('button', { name: 'Close the operations panel' }));
  expect(filled()).toEqual(['Close the monitor sidebar']);
  act(() => useSidebarWindow.setState({ win: window }));
  expect(filled()).toEqual(['Show the sidebar’s window', 'Close the monitor sidebar']);
  act(() => useSidebarWindow.setState({ win: null }));
  expect(filled()).toEqual(['Close the monitor sidebar']);
});
