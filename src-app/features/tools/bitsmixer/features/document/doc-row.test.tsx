/** BitsMixer's file row where the page owns the document (the web, the desktop) */
import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SnackbarProvider } from 'notistack';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { ClipboardKind } from '@shared/host/bindings';
import { DialogSystem } from '@shared/ui/dialog-system';
import { unsavedBitsMixerDocument } from '@features/tools/bitsmixer/open-request';
import { markLoad } from '@utils/load-marks';
import { BM_SESSION_KEY } from './session-record';
import { hostStorage } from '@utils/store/host-storage';
import { useDocStore, type DocState } from '@/bitsmixer/stores/doc-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { DocBar } from './doc-bar';

const mockDoc = {
  restoreFailed: false,
  newDocument: jest.fn<Promise<void>, []>(),
  save: jest.fn<Promise<void>, []>(),
  saveAs: jest.fn<Promise<void>, []>(),
  settled: jest.fn<Promise<void>, []>(),
  unsavedChanges: jest.fn<boolean, []>(),
};
jest.mock('./document', () => ({
  documents: {
    host: 'web',
    get restoreFailed() {
      return mockDoc.restoreFailed;
    },
    newDocument: () => mockDoc.newDocument(),
    save: () => mockDoc.save(),
    saveAs: () => mockDoc.saveAs(),
    settled: () => mockDoc.settled(),
    unsavedChanges: () => mockDoc.unsavedChanges(),
  },
}));
// The icons are Vite's `?react` SVG components, which Jest has no transform for
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('./web-storage', () => ({ hasFilePickers: () => true }));

const mockClipboard = jest
  .requireActual<typeof import('zustand')>('zustand')
  .create<{ kind: ClipboardKind }>()(() => ({ kind: 'unknown' }));
jest.mock('@ui/clipboard-kind', () => ({
  useClipboardKind: () => mockClipboard(({ kind }) => kind),
  useCopiedNodes: () => null,
}));
const tell = (kind: ClipboardKind) => act(() => mockClipboard.setState({ kind }));

const state = (p: Partial<DocState>) => act(() => useDocStore.getState().set(p));
const SAVE_MENU = 'More ways to save';
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(button(name));
    await Promise.resolve();
  });
};
const enabled = () =>
  ['New', 'Open', 'Save', SAVE_MENU, 'Close'].filter(
    name => !button(name).hasAttribute('disabled')
  );

function Place() {
  return <output>{useLocation().pathname}</output>;
}
const place = () => screen.getByRole('status').textContent;

beforeEach(() => {
  jest.clearAllMocks();
  markLoad('doc-restored');
  mockDoc.restoreFailed = false;
  mockDoc.newDocument.mockResolvedValue(undefined);
  mockDoc.save.mockResolvedValue(undefined);
  mockDoc.saveAs.mockResolvedValue(undefined);
  mockDoc.settled.mockResolvedValue(undefined);
  mockDoc.unsavedChanges.mockImplementation(() => useDocStore.getState().dirty);
  useDocStore.getState().set({
    name: 'a.bitsmixer.bineye',
    path: null,
    dirty: false,
    isNew: false,
    busy: null,
    progress: null,
    message: null,
    reopen: null,
    hostMatch: 'same',
    closing: false,
  });
  render(
    <MemoryRouter initialEntries={['/tools/bitsmixer']}>
      <Routes>
        <Route path="/" element={null} />
        <Route path="/tools/bitsmixer" element={<DocBar />} />
      </Routes>
      <Place />
      <DialogSystem />
      <SnackbarProvider />
    </MemoryRouter>
  );
});

it('every action is from its button, Save As from Save’s menu; one kind, so New has no arrow', async () => {
  state({ dirty: false, viewChanged: true });
  expect(screen.queryByRole('button', { name: 'New document of a kind' })).toBeNull();
  await press('New');
  await press('Save');
  await press(SAVE_MENU);
  const item = screen.getByRole('menuitem', { name: 'Save As' });
  expect(item).toHaveAttribute('data-bm-doc', 'saveAs');
  await act(async () => {
    fireEvent.click(item);
    await Promise.resolve();
  });
  expect(
    [mockDoc.newDocument, mockDoc.save, mockDoc.saveAs].map(fn => fn.mock.calls.length)
  ).toEqual([1, 1, 1]);
  const picker = jest.fn(() => Promise.reject(new Error('cancelled')));
  Object.assign(window, { showOpenFilePicker: picker });
  await press('Open');
  expect(picker).toHaveBeenCalledTimes(1);
  Reflect.deleteProperty(window, 'showOpenFilePicker');
});

it('enables each as the document is', () => {
  expect(enabled()).toEqual(['New', 'Open', SAVE_MENU, 'Close']);
  state({ dirty: true });
  expect(enabled()).toEqual(['New', 'Open', 'Save', SAVE_MENU, 'Close']);
  expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeInTheDocument();
  state({ busy: 'saving' });
  expect(enabled()).toEqual(['New', 'Open']);
  state({ busy: 'opening' });
  expect(enabled()).toEqual(['New', 'Open']);
  // The session's file didn't reopen: it can be left, not saved
  state({
    busy: null,
    reopen: { name: 'a', path: 'C:\\a', reason: 'missing', detail: '', hasWork: true },
  });
  expect(enabled()).toEqual(['New', 'Open', 'Close']);
  state({ reopen: null, hostMatch: 'older' });
  expect(enabled()).toEqual([]);
});

it('Paste says what is on the clipboard, and is off with nothing to paste or nowhere to', () => {
  const paste = () => button(/^Paste/);
  const shown = (kind: ClipboardKind) => {
    tell(kind);
    return [paste().getAttribute('aria-label'), !paste().hasAttribute('disabled')];
  };
  expect((['unknown', 'files', 'picture', 'text', 'both', 'none'] as const).map(shown)).toEqual([
    ['Paste', true],
    ['Paste files', true],
    ['Paste picture', true],
    ['Paste text', true],
    ['Paste', true],
    ['Paste', false],
  ]);
  tell('text');
  state({ hostMatch: 'older' });
  expect(paste()).toBeDisabled();
  state({ hostMatch: 'same' });
  const chain = { id: 'encode.fixture.hex', hash: 'sha256:0' };
  const levels = [{ chain, instance: null, sourceIds: new Map<string, string>() }];
  act(() => useOpenChain.setState({ levels }));
  expect(paste()).toBeDisabled();
  act(() => useOpenChain.setState({ levels: [] }));
  expect(paste()).toBeEnabled();
});

describe('Close', () => {
  it('goes to the start screen, then a new document takes its place', async () => {
    mockDoc.newDocument.mockImplementation(() => {
      expect(place()).toBe('/');
      return Promise.resolve();
    });
    await press('Close');
    expect(place()).toBe('/');
    expect(mockDoc.newDocument).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks about changes: Cancel changes nothing, Discard goes', async () => {
    state({ dirty: true });
    await press('Close');
    expect(screen.getByRole('dialog')).toHaveTextContent('a.bitsmixer.bineye');
    await press('Cancel');
    expect(place()).toBe('/tools/bitsmixer');
    expect(mockDoc.newDocument).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await press('Close');
    await press('Discard');
    expect(place()).toBe('/');
    expect(mockDoc.newDocument).toHaveBeenCalledTimes(1);
  });

  it('asks again after a question left with Escape', async () => {
    state({ dirty: true });
    await press('Close');
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(place()).toBe('/tools/bitsmixer');
    await press('Close');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await press('Discard');
    expect(place()).toBe('/');
  });

  it('asks by the session’s record when its document couldn’t be read', async () => {
    mockDoc.restoreFailed = true;
    const record = { docId: 'd', name: 'kept.bitsmixer.bineye', dirty: true, work: true };
    hostStorage.setItem(BM_SESSION_KEY, JSON.stringify(record));
    await press('Close');
    expect(screen.getByRole('dialog')).toHaveTextContent('kept.bitsmixer.bineye');
    await press('Cancel');
    expect(mockDoc.newDocument).not.toHaveBeenCalled();
    hostStorage.removeItem(BM_SESSION_KEY);
  });

  it('asks before the edits of a file that didn’t reopen go', async () => {
    state({
      dirty: true,
      reopen: { name: 'a', path: 'C:\\a', reason: 'missing', detail: '', hasWork: true },
    });
    await press('Close');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockDoc.newDocument).not.toHaveBeenCalled();
    await press('Cancel');
  });

  it('waits for a save that began before it, and asks only about what is left', async () => {
    let saved: () => void = () => undefined;
    mockDoc.settled.mockReturnValue(new Promise(resolve => (saved = resolve)));
    state({ dirty: true });
    await press('Close');
    await press('Close');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(place()).toBe('/tools/bitsmixer');
    state({ dirty: false });
    await act(async () => {
      saved();
      await Promise.resolve();
    });
    await waitFor(() => expect(place()).toBe('/'));
    expect(mockDoc.newDocument).toHaveBeenCalledTimes(1);
  });

  it('a closed document is asked about no more while it goes', async () => {
    state({ dirty: true });
    let gone: () => void = () => undefined;
    mockDoc.newDocument.mockReturnValue(new Promise(resolve => (gone = resolve)));
    expect(unsavedBitsMixerDocument()).toBe('a.bitsmixer.bineye');
    await press('Close');
    await press('Discard');
    expect(place()).toBe('/');
    expect(useDocStore.getState().closing).toBe(true);
    expect(unsavedBitsMixerDocument()).toBeNull();
    await act(async () => {
      gone();
      await Promise.resolve();
    });
    expect(useDocStore.getState().closing).toBe(false);
  });

  it('one that couldn’t go stays, and says why', async () => {
    mockDoc.newDocument.mockRejectedValue(new Error('no'));
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await press('Close');
    expect(useDocStore.getState().closing).toBe(false);
    expect(useDocStore.getState().message?.kind).toBe('error');
    expect(screen.getByRole('alert')).toHaveTextContent(
      useDocStore.getState().message?.text ?? '-'
    );
    expect(log.mock.calls).toEqual([['bitsmixer: the document', expect.any(Error)]]);
    log.mockRestore();
  });
});
