import '@testing-library/jest-dom';
import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MenuEntryResult, MenuEntryState } from '@shared/host/bindings';
import { DialogSystem } from '@shared/ui/dialog-system';
import { MenuEntryRow } from './menu-entry-row';

const is = (state: MenuEntryState, rest: Partial<MenuEntryResult> = {}): MenuEntryResult => ({
  success: true,
  state,
  ...rest,
});

async function show(found: MenuEntryResult) {
  window.menuEntry = jest.fn(() => Promise.resolve(found));
  render(
    <>
      <MenuEntryRow />
      <DialogSystem />
    </>
  );
  await screen.findByText('Applications menu');
}

const button = (name: string) => screen.findByRole('button', { name });

afterEach(() => {
  delete window.menuEntry;
  delete window.addToMenu;
  delete window.removeFromMenu;
});

it('is not there where the host has no such functions, nor where nothing can be added', async () => {
  const { container, unmount } = render(<MenuEntryRow />);
  expect(container).toBeEmptyDOMElement();
  unmount();
  const found = Promise.resolve(is('unavailable'));
  window.menuEntry = () => found;
  const { container: other } = render(<MenuEntryRow />);
  await act(() => found);
  expect(other).toBeEmptyDOMElement();
});

it('adds BinEye, says that it is there, and removes it', async () => {
  window.addToMenu = jest.fn(() => Promise.resolve(is('added')));
  window.removeFromMenu = jest.fn(() => Promise.resolve(is('none')));
  await show(is('none'));
  fireEvent.click(await button('Add to menu'));
  expect(await screen.findByText('BinEye is in the menu.')).toBeInTheDocument();
  expect(window.addToMenu).toHaveBeenCalledWith(false);
  fireEvent.click(await button('Remove'));
  expect(await button('Add to menu')).toBeEnabled();
});

it('asks before it replaces an entry BinEye didn’t make, and leaves it at Cancel', async () => {
  window.addToMenu = jest.fn((replace?: boolean) =>
    Promise.resolve(
      replace ? is('added') : is('foreign', { success: false, error: 'would-replace' })
    )
  );
  await show(is('foreign'));
  fireEvent.click(await button('Add to menu'));
  fireEvent.click(await button('Cancel'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add to menu' })).toBeEnabled());
  expect(window.addToMenu).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alert')).toBeNull();

  fireEvent.click(await button('Add to menu'));
  fireEvent.click(await button('Replace'));
  expect(await screen.findByText('BinEye is in the menu.')).toBeInTheDocument();
  expect(window.addToMenu).toHaveBeenLastCalledWith(true);
});

it('offers this version where the menu starts another copy, and shows which', async () => {
  window.addToMenu = jest.fn(() => Promise.resolve(is('added')));
  await show(is('other-version', { path: '/home/me/BinEye-4.3.0.AppImage' }));
  expect(screen.getByText('/home/me/BinEye-4.3.0.AppImage')).toBeInTheDocument();
  expect(await button('Remove')).toBeEnabled();
  fireEvent.click(await button('Use this version'));
  expect(await screen.findByText('BinEye is in the menu.')).toBeInTheDocument();
});

it('offers nothing where another program added it', async () => {
  await show(is('elsewhere'));
  expect(screen.getByText(/added by another program/)).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

it('says that a write failed, until the next try', async () => {
  window.addToMenu = jest
    .fn()
    .mockResolvedValueOnce(is('none', { success: false, error: 'file-write-failed' }))
    .mockResolvedValueOnce(is('added'));
  await show(is('none'));
  fireEvent.click(await button('Add to menu'));
  expect(await screen.findByRole('alert')).toHaveTextContent('couldn’t be added to the menu');
  fireEvent.click(await button('Add to menu'));
  expect(await screen.findByText('BinEye is in the menu.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});
