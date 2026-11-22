/**
 * The start-route decision (`start-route.ts`, run by `use-index-controller-handler.ts`): a launch
 * without a file on the desktop or the installed web app reopens the document of the restored
 * session; every other launch lands on the index - VS Code and the plain web as before, a launch
 * that brings a file at the file (opened by `loadFromArgs`), and no, an empty or an unrestored
 * session at the index with its snack.
 */
import { closeDocument, flushSession, openDocument, useViewStateStore } from '@/words/stores';
import { parseFixture } from '@/words/stores/format-test-utils';
import {
  launchState,
  reopenRouteOnLaunch,
  restoredDocumentIsOpen,
  WORDS_ROUTE,
} from './start-route';

/** A web browser: no desktop host, not installed, not VS Code, no command line, no document */
const webLaunch = {
  isDesktop: false,
  isInstalledWeb: false,
  isVSCode: false,
  args: null,
  hasOpenDocument: false,
};

const desktopLaunch = { ...webLaunch, isDesktop: true };
const installedLaunch = { ...webLaunch, isInstalledWeb: true };

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
});

afterEach(() => {
  closeDocument();
  // The document changes wrote through the 250 ms debounced session write: run it out now
  void flushSession();
  delete (window as Partial<Window>).bineye;
  jest.useRealTimers();
});

describe('reopenRouteOnLaunch', () => {
  it('a desktop launch without a file reopens the restored document', () => {
    expect(reopenRouteOnLaunch({ ...desktopLaunch, hasOpenDocument: true })).toBe(WORDS_ROUTE);
  });

  it('desktop args with neither a path nor an error are still a launch without a file', () => {
    expect(
      reopenRouteOnLaunch({
        ...desktopLaunch,
        hasOpenDocument: true,
        args: { error: null, filePath: null },
      })
    ).toBe(WORDS_ROUTE);
  });

  it('a launch that brings a file belongs to the file, not to the session', () => {
    expect(
      reopenRouteOnLaunch({
        ...desktopLaunch,
        hasOpenDocument: true,
        args: { error: null, filePath: '/home/me/doc.words.bineye' },
      })
    ).toBeNull();
  });

  it('refused arguments are shown on the index', () => {
    expect(
      reopenRouteOnLaunch({
        ...desktopLaunch,
        hasOpenDocument: true,
        args: { error: 'more than one file argument', filePath: null },
      })
    ).toBeNull();
  });

  it('no session and an empty session go to the index', () => {
    expect(reopenRouteOnLaunch({ ...desktopLaunch, hasOpenDocument: false })).toBeNull();
    expect(reopenRouteOnLaunch({ ...installedLaunch, hasOpenDocument: false })).toBeNull();
  });

  it('the installed web app reopens like the desktop', () => {
    expect(reopenRouteOnLaunch({ ...installedLaunch, hasOpenDocument: true })).toBe(WORDS_ROUTE);
  });

  it('the plain web browser keeps the index', () => {
    expect(reopenRouteOnLaunch({ ...webLaunch, hasOpenDocument: true })).toBeNull();
  });

  it('VS Code never reopens here: each editor is one document', () => {
    expect(reopenRouteOnLaunch({ ...webLaunch, isVSCode: true, hasOpenDocument: true })).toBeNull();
    expect(
      reopenRouteOnLaunch({
        ...webLaunch,
        isVSCode: true,
        isDesktop: true,
        hasOpenDocument: true,
      })
    ).toBeNull();
  });
});

describe('restoredDocumentIsOpen', () => {
  it('an empty store has no open document', () => {
    expect(restoredDocumentIsOpen()).toBe(false);
  });

  it('the sheets of the restored session make an open document', () => {
    openDocument(parseFixture('1.5.4/document.words.bineye'), {
      name: 'Example.words.bineye',
    });
    expect(restoredDocumentIsOpen()).toBe(true);
  });

  it('a file without sheets is still an open document', () => {
    useViewStateStore.getState().setFile({ name: 'Untitled.words.bineye' });
    expect(restoredDocumentIsOpen()).toBe(true);
  });
});

describe('launchState', () => {
  it('reads the desktop command line and the rehydrated stores', () => {
    window.bineye = { args: { error: null, filePath: '/tmp/a.words.bineye' } };
    openDocument(parseFixture('1.5.4/document.words.bineye'), {
      name: 'Example.words.bineye',
    });

    const state = launchState();

    expect(state.args).toEqual({ error: null, filePath: '/tmp/a.words.bineye' });
    expect(state.hasOpenDocument).toBe(true);
  });

  it('without a desktop host there is no command line', () => {
    const state = launchState();

    expect(state.args).toBeNull();
    expect(state.isDesktop).toBe(false);
    expect(state.isVSCode).toBe(false);
  });
});
