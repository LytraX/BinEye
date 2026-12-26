/**
 * The launch decision runs once per launch (`use-index-controller-handler.ts`): the first mount of
 * the index reopens the restored document or opens the file from the command line; every later
 * visit to `/` (the sidebar's home button) shows the index and goes nowhere. A visit that decided
 * again would bounce home back to the Words tool, and read a file from the command line again,
 * replacing the open document and its unsaved changes without asking.
 */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { closeDocument, flushSession, openDocument, useViewStateStore } from '@/words/stores';
import { parseFixture } from '@/words/stores/format-test-utils';
import { wordsPlace } from '@/words/stores/session-storage';
import { readFixture } from '@shared/format/test-utils';
import { DialogSystem } from '@shared/ui/dialog-system';
import { resetLaunchDecision, useIndexControllerHandler } from './use-index-controller-handler';

// The desktop host: it sets `window.bineye` before the app loads (`persistence.ts` hangs its
// close handler there); the stores and the rest are the app's own
jest.mock('@utils/system', () => {
  window.bineye = { storage: {} };
  window.writeStorage = () => Promise.resolve({ success: true });
  return { ...jest.requireActual('@utils/system'), isCppBackend: true };
});

/** The index as `IndexController` shows it: an error, the welcome screen, or nothing yet */
function Index() {
  const { isReady, loadingError } = useIndexControllerHandler();
  if (loadingError)
    return (
      <p>
        error: {loadingError.message}
        <button onClick={loadingError.onClose}>close</button>
      </p>
    );
  return isReady ? <p>the welcome screen</p> : null;
}

function Location() {
  return <p data-testid="location">{useLocation().pathname}</p>;
}

function renderApp(start = '/') {
  return render(
    <MemoryRouter initialEntries={[start]}>
      <Link to="/">home</Link>
      <Link to="/tools/words">words</Link>
      <Location />
      <DialogSystem />
      <Routes>
        <Route path="/" element={<Index />} />
        <Route path="/tools/words" element={<p>the Words tool</p>} />
      </Routes>
    </MemoryRouter>
  );
}

const location = () => screen.getByTestId('location').textContent;

/** The sidebar's home button, and the decision's promise and timers run out */
async function goHome() {
  fireEvent.click(screen.getByRole('link', { name: 'home' }));
  await act(async () => {
    await jest.runAllTimersAsync();
  });
}

const FILE = '/home/me/doc.words.bineye';
const readFile = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  resetLaunchDecision();
  readFile.mockReset();
  readFile.mockResolvedValue({ success: true, data: readFixture('1.5.4/document.words.bineye') });
  window.readFile = readFile;
});

afterEach(() => {
  closeDocument();
  void flushSession();
  window.bineye = {};
  delete (window as Partial<Window>).readFile;
  jest.useRealTimers();
});

describe('useIndexControllerHandler, a desktop launch', () => {
  it('reopens the restored document once; home then shows the welcome screen', async () => {
    openDocument(parseFixture('1.5.4/document.words.bineye'), { name: 'Example.words.bineye' });
    renderApp();

    expect(await screen.findByText('the Words tool')).toBeInTheDocument();
    expect(location()).toBe('/tools/words');

    await goHome();

    expect(screen.getByText('the welcome screen')).toBeInTheDocument();
    expect(location()).toBe('/');
  });

  it('opens the file from the command line once; home does not read it again', async () => {
    window.bineye = { args: { error: null, filePath: FILE } };
    renderApp();

    expect(await screen.findByText('the Words tool')).toBeInTheDocument();
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readFile).toHaveBeenCalledWith(FILE);

    // An unsaved change: going home must leave it alone
    useViewStateStore.getState().setUnsaved(true);
    await goHome();

    expect(screen.getByText('the welcome screen')).toBeInTheDocument();
    expect(location()).toBe('/');
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(useViewStateStore.getState().isUnsaved).toBe(true);
  });

  describe('a file, with unsaved changes in the last session', () => {
    const CURRENT = 'Current.words.bineye';
    const launch = (otherWindows: string[]) => {
      openDocument(parseFixture('extension-template/document.words.bineye'), { name: CURRENT });
      void flushSession();
      window.bineye = {
        args: { error: null, filePath: FILE },
        otherWindows: () => otherWindows,
      };
      renderApp();
    };
    const shown = () => useViewStateStore.getState().file?.name;

    it.each([
      ['Cancel', CURRENT, true],
      ['Discard', 'doc.words.bineye', false],
    ])('asks about them first: %s', async (answer, name, isUnsaved) => {
      launch([]);
      const question = `Discard the changes to ${CURRENT}?`;
      expect(await screen.findByText(question)).toBeInTheDocument();
      expect(shown()).toBe(CURRENT);
      fireEvent.click(screen.getByRole('button', { name: answer }));
      expect(await screen.findByText('the Words tool')).toBeInTheDocument();
      expect([shown(), useViewStateStore.getState().isUnsaved]).toEqual([name, isUnsaved]);
      expect(location()).toBe('/tools/words');
    });

    it('asks nothing beside another window, and leaves them for a later start', async () => {
      launch(['w1']);
      expect(await screen.findByText('the Words tool')).toBeInTheDocument();
      expect(shown()).toBe('doc.words.bineye');
      await flushSession();
      expect([...wordsPlace.left().values()]).toEqual([expect.stringContaining(CURRENT)]);
    });
  });

  it('shows the launch error on every visit to the index, until it’s closed', async () => {
    window.bineye = { args: { error: 'more than one file argument', filePath: null } };
    renderApp();

    const error = 'error: Failed to start BinEye: more than one file argument';
    expect(await screen.findByText(error)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'words' }));
    expect(screen.getByText('the Words tool')).toBeInTheDocument();
    await goHome();

    expect(screen.getByText(error)).toBeInTheDocument();
    expect(location()).toBe('/');

    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    expect(screen.getByText('the welcome screen')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'words' }));
    await goHome();
    expect(screen.getByText('the welcome screen')).toBeInTheDocument();
  });

  it('a page loaded in the Words tool has launched: its first visit home shows the index', async () => {
    // A reload of the installed app while in the Words tool
    resetLaunchDecision('/tools/words');
    openDocument(parseFixture('1.5.4/document.words.bineye'), { name: 'Example.words.bineye' });
    renderApp('/tools/words');
    expect(screen.getByText('the Words tool')).toBeInTheDocument();

    await goHome();

    expect(screen.getByText('the welcome screen')).toBeInTheDocument();
    expect(location()).toBe('/');
  });

  it('a session without a document stays on the index', async () => {
    renderApp();

    expect(await screen.findByText('the welcome screen')).toBeInTheDocument();
    expect(location()).toBe('/');
  });
});
