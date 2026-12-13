/** Words' Close: to the start screen, after the question when there are unsaved changes */
import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { DialogSystem } from '@shared/ui/dialog-system';
import { addSheet, closeDocument, newDocument, useViewStateStore } from '@/words/stores';
import { MainToolbar } from './main-toolbar';

function Place() {
  return <output>{useLocation().pathname}</output>;
}

const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
};

beforeEach(() => {
  newDocument();
  render(
    <MemoryRouter initialEntries={['/tools/words']}>
      <MainToolbar />
      <Place />
      <DialogSystem />
    </MemoryRouter>
  );
});
afterEach(closeDocument);

it('a document nobody touched can be saved: it has no file yet', () => {
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
});

it('a document nobody touched closes with no question', async () => {
  await press('Close');
  expect(screen.getByRole('status')).toHaveTextContent(/^\/$/);
  expect(useViewStateStore.getState().file).toBeNull();
});

it('asks about changes: Cancel stays, Discard goes', async () => {
  act(() => void addSheet('number'));
  await press('Close');
  await press('Cancel');
  expect(screen.getByRole('status')).toHaveTextContent('/tools/words');
  expect(useViewStateStore.getState().file).not.toBeNull();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  await press('Close');
  await press('Discard');
  expect(screen.getByRole('status')).toHaveTextContent(/^\/$/);
  expect(useViewStateStore.getState().file).toBeNull();
});
