import { fireEvent, render, screen } from '@testing-library/react';
import '@i18n';
import { useDocumentStore } from '@/words/stores/document-store';
import { BitsSheetToolbar } from './bits-sheet-toolbar';

function openRows() {
  const { sheetOrder } = useDocumentStore.getState();
  render(<BitsSheetToolbar sheetId={sheetOrder[0]} />);
  const rows = screen.getByRole('combobox', { name: 'Rows' });
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  expect(screen.getByRole('listbox')).toBeInTheDocument();
  return rows;
}

describe('the list of rows', () => {
  it('takes the focus when it opens, and closes with Escape', () => {
    const rows = openRows();
    expect(rows).toHaveFocus();
    fireEvent.keyDown(rows, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes when the focus goes elsewhere', () => {
    const rows = openRows();
    fireEvent.blur(rows);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
