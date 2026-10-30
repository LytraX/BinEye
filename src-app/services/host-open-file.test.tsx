/**
 * Opening a file the desktop host hands over by path: `openFileFromPath` (shared with the
 * startup path) reads, parses, opens and navigates; the registered `window.bineye.openFile`
 * entry asks about unsaved changes first, exactly like the toolbar's Open, and shows failures
 * as snacks while the current document stays.
 */
import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, type NavigateFunction } from 'react-router';
import type { ReadFileResult } from '@shared/host/bindings';
import { readFixture } from '@shared/format/test-utils';
import { parseFixture } from '@/words/stores/format-test-utils';
import { DialogSystem } from '@shared/ui/dialog-system';
import { showSnack } from '@shared/ui/snack';
import {
  closeDocument,
  flushSession,
  openDocument,
  useDocumentStore,
  useViewStateStore,
} from '@/words/stores';
import { HostOpenFile, openFileFromPath } from './host-open-file';

jest.mock('@shared/ui/snack', () => ({ showSnack: jest.fn() }));

const NEW_PATH = '/Users/me/Documents/New.words.bineye';

const documentText = () => readFixture('1.5.4/document.words.bineye');

/** The mock for `window.readFile`; `data` is served as the file's text */
function serveFile(data: string) {
  const read = jest.fn((): Promise<ReadFileResult> => Promise.resolve({ success: true, data }));
  window.readFile = read;
  return read;
}

function failRead(error: ReadFileResult['error']) {
  const read = jest.fn((): Promise<ReadFileResult> => Promise.resolve({ success: false, error }));
  window.readFile = read;
  return read;
}

/** The document the app already has: no path, so it counts as unsaved */
function openCurrentUnsaved() {
  openDocument(parseFixture('extension-template/document.words.bineye'), {
    name: 'Current.words.bineye',
  });
}

const noNavigation = () => jest.fn() as unknown as NavigateFunction;

/** The host asks the running app to open the file; fails the test when the entry is missing */
function hostAsksToOpen(path: string) {
  const openFile = window.bineye.openFile;
  if (typeof openFile !== 'function') {
    throw new Error('the app did not register window.bineye.openFile');
  }
  act(() => {
    openFile(path);
  });
}

function renderApp(initialRoute: string) {
  return render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <HostOpenFile />
      <DialogSystem />
      <Routes>
        <Route path="/" element={<p>at the index</p>} />
        <Route path="/tools/words" element={<p>at the Words tool</p>} />
        <Route path="/help/windows-install" element={<p>at the help</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  closeDocument();
  window.bineye = {};
  serveFile(documentText());
});

afterEach(() => {
  closeDocument();
  // The document changes wrote through the 250 ms debounced session write: run it out now
  void flushSession();
  delete (window as Partial<Window>).bineye;
  delete window.readFile;
});

describe('openFileFromPath (shared with the startup path)', () => {
  it('opens the file as the document of its path, and moves to the tool', async () => {
    const read = serveFile(documentText());
    const navigate = jest.fn();

    const failure = await openFileFromPath(NEW_PATH, navigate as unknown as NavigateFunction);

    expect(failure).toBeNull();
    expect(read).toHaveBeenCalledWith(NEW_PATH);
    expect(useViewStateStore.getState().file).toEqual({
      path: NEW_PATH,
      name: 'New.words.bineye',
    });
    expect(useViewStateStore.getState().isUnsaved).toBe(false);
    expect(useDocumentStore.getState().sheetOrder).not.toHaveLength(0);
    expect(navigate).toHaveBeenCalledWith('/tools/words');
  });

  it('a file the host cannot read is a read failure, and the current document stays', async () => {
    openCurrentUnsaved();
    const before = useDocumentStore.getState().sheetOrder;
    failRead('file-not-found');

    const failure = await openFileFromPath(NEW_PATH, noNavigation());

    expect(failure).toEqual({ kind: 'read', reason: 'file-not-found' });
    expect(useDocumentStore.getState().sheetOrder).toBe(before);
    expect(useViewStateStore.getState().file?.name).toBe('Current.words.bineye');
  });

  it('a file that is not a BinEye document is a parse failure, and the current document stays', async () => {
    openCurrentUnsaved();
    serveFile('this is not a BinEye document');

    const failure = await openFileFromPath(NEW_PATH, noNavigation());

    expect(failure?.kind).toBe('parse');
    expect(useViewStateStore.getState().file?.name).toBe('Current.words.bineye');
  });

  it('a readFile binding that throws is a read failure too', async () => {
    const read = jest.fn((): Promise<ReadFileResult> => Promise.reject(new Error('boom')));
    window.readFile = read;

    const failure = await openFileFromPath(NEW_PATH, noNavigation());

    expect(failure).toEqual({ kind: 'read', reason: 'boom' });
  });
});

describe('window.bineye.openFile (the running app)', () => {
  it('is registered while the app is mounted, and removed when it unmounts', () => {
    const { unmount } = renderApp('/');

    expect(typeof window.bineye.openFile).toBe('function');

    unmount();

    expect(window.bineye.openFile).toBeUndefined();
  });

  it('is not registered when there is no desktop host', () => {
    delete (window as Partial<Window>).bineye;

    renderApp('/');

    expect((window as Partial<Window>).bineye).toBeUndefined();
  });

  it('unsaved edits ask first; keeping the document opens nothing', async () => {
    renderApp('/help/windows-install');
    openCurrentUnsaved();
    const read = window.readFile as jest.Mock;

    hostAsksToOpen(NEW_PATH);

    expect(await screen.findByText('Unsaved Changes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByText('Unsaved Changes')).not.toBeInTheDocument());
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByText('at the help')).toBeInTheDocument();
    expect(useViewStateStore.getState().file?.name).toBe('Current.words.bineye');
    expect(useViewStateStore.getState().isUnsaved).toBe(true);
  });

  it('discarding opens the new document and moves to the tool from where the app is', async () => {
    renderApp('/help/windows-install');
    openCurrentUnsaved();

    hostAsksToOpen(NEW_PATH);
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));

    expect(await screen.findByText('at the Words tool')).toBeInTheDocument();
    expect(useViewStateStore.getState().file).toEqual({
      path: NEW_PATH,
      name: 'New.words.bineye',
    });
    expect(useViewStateStore.getState().isUnsaved).toBe(false);
  });

  it('without unsaved changes it opens directly, without asking', async () => {
    renderApp('/');
    openDocument(parseFixture('extension-template/document.words.bineye'), {
      name: 'Current.words.bineye',
      path: '/Users/me/Documents/Current.words.bineye',
    });

    hostAsksToOpen(NEW_PATH);

    expect(await screen.findByText('at the Words tool')).toBeInTheDocument();
    expect(screen.queryByText('Unsaved Changes')).not.toBeInTheDocument();
    expect(useViewStateStore.getState().file?.path).toBe(NEW_PATH);
  });

  it('a read error shows the Open error as a snack, and the current document stays', async () => {
    renderApp('/tools/words');
    openDocument(parseFixture('extension-template/document.words.bineye'), {
      name: 'Current.words.bineye',
      path: '/Users/me/Documents/Current.words.bineye',
    });
    failRead('file-not-found');

    hostAsksToOpen(NEW_PATH);

    await waitFor(() =>
      expect(showSnack).toHaveBeenCalledWith('An error occurred while opening the file', {
        variant: 'error',
      })
    );
    expect(useViewStateStore.getState().file?.name).toBe('Current.words.bineye');
    expect(screen.getByText('at the Words tool')).toBeInTheDocument();
  });

  it('a file that is not a document shows the loader error as a snack', async () => {
    renderApp('/tools/words');
    serveFile('this is not a BinEye document');

    hostAsksToOpen(NEW_PATH);

    await waitFor(() =>
      expect(showSnack).toHaveBeenCalledWith(expect.stringContaining('Invalid JSON'), {
        variant: 'error',
      })
    );
  });
});
