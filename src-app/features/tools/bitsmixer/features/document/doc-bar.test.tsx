import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { flushHistory, resetHistory, useHistoryStore } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { ask } from '@shared/ui/dialog-system/ask';
import { DocBar } from './doc-bar';

// The icons are Vite's `?react` SVG components, which Jest has no transform for
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
const mockOpenWaiting = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
const mockDiscardWaiting = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: jest.fn() }));
jest.mock('./document', () => ({
  documents: {
    host: 'vscode',
    openWaiting: (id: string) => mockOpenWaiting(id),
    discardWaiting: (id: string) => mockDiscardWaiting(id),
  },
}));
jest.mock('./open', () => ({ openDocumentDialog: jest.fn() }));

beforeEach(() => {
  useDocStore.getState().set({ busy: null, progress: null, message: null });
});

it('leaves VS Code documents to the native history controls', () => {
  resetHistory();
  useSheetStore.getState().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  flushHistory();
  expect(useHistoryStore.getState().undo).toBeDefined();

  const { container } = render(<DocBar />);

  expect(container).toBeEmptyDOMElement();
});

it('shows document messages without mounting a file toolbar in VS Code', () => {
  useDocStore.getState().set({ message: { kind: 'error', text: 'The file could not be opened.' } });
  const { container } = render(<DocBar />);

  expect(screen.getByText('The file could not be opened.')).toBeInTheDocument();
  expect(container.querySelector('[data-bm-docbar]')).toBeNull();
  expect(container.querySelector('[data-bm-doc]')).toBeNull();
});

it('offers the untitled document that waits', async () => {
  useDocStore.getState().set({ message: { kind: 'info', text: 'Kept.', waiting: 'doc-1' } });
  render(<DocBar />);

  fireEvent.click(screen.getByRole('button', { name: 'Open it now' }));

  await waitFor(() => expect(mockOpenWaiting).toHaveBeenCalledWith('doc-1'));
});

it('discards work put aside once the user agreed, and offers it for no other', async () => {
  const kept = { kind: 'info' as const, text: 'Kept.', waiting: 'key-1' };
  useDocStore.getState().set({ message: kept });
  render(<DocBar />);
  expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();

  act(() => useDocStore.getState().set({ message: { ...kept, discards: 'A.bitsmixer.bineye' } }));
  jest.mocked(ask).mockResolvedValueOnce(undefined);
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
  expect(jest.mocked(ask).mock.calls[0][0].content).toContain('A.bitsmixer.bineye');
  await act(async () => Promise.resolve());
  expect(mockDiscardWaiting).not.toHaveBeenCalled();

  jest.mocked(ask).mockResolvedValueOnce(true);
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(mockDiscardWaiting).toHaveBeenCalledWith('key-1'));
});
