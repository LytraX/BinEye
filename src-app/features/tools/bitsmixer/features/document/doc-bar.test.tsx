import '@i18n';
import { render, screen } from '@testing-library/react';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { flushHistory, resetHistory, useHistoryStore } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { DocBar } from './doc-bar';

// The icons are Vite's `?react` SVG components, which Jest has no transform for
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('./document', () => ({ documents: { host: 'vscode' } }));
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
