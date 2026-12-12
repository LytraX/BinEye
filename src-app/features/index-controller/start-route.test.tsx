/**
 * The start-route decision (`start-route.ts`, run by `use-index-controller-handler.ts`): a launch
 * without a file on the desktop or the installed web app reopens the document of the restored
 * session; every other launch lands on the index - VS Code and the plain web, a launch
 * that brings a file at the file (opened by `loadFromArgs`), and no, an empty or an unrestored
 * session at the index with its snack.
 */
import { TOOL_ROUTES, toolOfPath } from '@shared/domain/tools';
import { closeDocument, flushSession, openDocument, useViewStateStore } from '@/words/stores';
import { parseFixture } from '@/words/stores/format-test-utils';
import { useEffect } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router';
import {
  BM_SESSION_KEY,
  bmSessionHasDocument,
  readBmSession,
} from '@features/tools/bitsmixer/features/document/session-record';
import {
  launchState,
  reopenRouteOnLaunch,
  restoredDocumentIsOpen,
  startToolNow,
} from './start-route';
import { LAST_TOOL_KEY, readLastTool, writeLastTool } from './last-tool';
import { useRememberLastTool } from './use-remember-last-tool';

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
    expect(reopenRouteOnLaunch({ ...desktopLaunch, hasOpenDocument: true })).toBe(
      TOOL_ROUTES.words
    );
  });

  it('desktop args with neither a path nor an error are still a launch without a file', () => {
    expect(
      reopenRouteOnLaunch({
        ...desktopLaunch,
        hasOpenDocument: true,
        args: { error: null, filePath: null },
      })
    ).toBe(TOOL_ROUTES.words);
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
    expect(reopenRouteOnLaunch({ ...installedLaunch, hasOpenDocument: true })).toBe(
      TOOL_ROUTES.words
    );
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

// The last tool shown is reopened, not always Words
describe('reopenRouteOnLaunch: the last tool', () => {
  const both = { hasOpenDocument: true, hasBitsMixerDocument: true };

  it.each([
    ['the desktop', desktopLaunch],
    ['the installed web', installedLaunch],
  ])('%s: BitsMixer last, with a document, reopens BitsMixer', (_, launch) => {
    expect(reopenRouteOnLaunch({ ...launch, ...both, lastTool: 'bitsmixer' })).toBe(
      TOOL_ROUTES.bitsmixer
    );
    expect(
      reopenRouteOnLaunch({ ...launch, hasBitsMixerDocument: true, lastTool: 'bitsmixer' })
    ).toBe(TOOL_ROUTES.bitsmixer);
  });

  it('Words last, with a document, reopens Words', () => {
    expect(reopenRouteOnLaunch({ ...desktopLaunch, ...both, lastTool: 'words' })).toBe(
      TOOL_ROUTES.words
    );
  });

  it('the last tool with nothing to reopen falls back to the other one with a document', () => {
    expect(
      reopenRouteOnLaunch({ ...desktopLaunch, hasOpenDocument: true, lastTool: 'bitsmixer' })
    ).toBe(TOOL_ROUTES.words);
    expect(
      reopenRouteOnLaunch({ ...desktopLaunch, hasBitsMixerDocument: true, lastTool: 'words' })
    ).toBe(TOOL_ROUTES.bitsmixer);
  });

  it('neither with a document: the index', () => {
    expect(reopenRouteOnLaunch({ ...desktopLaunch, lastTool: 'bitsmixer' })).toBeNull();
    expect(reopenRouteOnLaunch({ ...desktopLaunch, lastTool: 'words' })).toBeNull();
  });

  it('no last tool kept yet: Words first, as before, then BitsMixer', () => {
    expect(reopenRouteOnLaunch({ ...desktopLaunch, ...both, lastTool: null })).toBe(
      TOOL_ROUTES.words
    );
    expect(reopenRouteOnLaunch({ ...desktopLaunch, hasBitsMixerDocument: true })).toBe(
      TOOL_ROUTES.bitsmixer
    );
  });

  it('a launch that brings a file belongs to that file, whatever the last tool', () => {
    for (const args of [
      { error: null, filePath: '/tmp/a.bitsmixer.bineye' },
      { error: 'unreadable', filePath: null },
    ]) {
      expect(
        reopenRouteOnLaunch({ ...desktopLaunch, ...both, lastTool: 'bitsmixer', args })
      ).toBeNull();
    }
  });

  it('VS Code and the plain web stay on the index', () => {
    expect(reopenRouteOnLaunch({ ...webLaunch, ...both, lastTool: 'bitsmixer' })).toBeNull();
    expect(
      reopenRouteOnLaunch({
        ...webLaunch,
        ...both,
        isVSCode: true,
        isDesktop: true,
        lastTool: 'bitsmixer',
      })
    ).toBeNull();
  });
});

describe('the last tool kept (129 fix 1)', () => {
  it('Settings, Help and the index aren’t tools: they leave the last tool as it was', () => {
    expect(toolOfPath('/tools/words')).toBe('words');
    expect(toolOfPath('/tools/bitsmixer')).toBe('bitsmixer');
    expect(toolOfPath('/settings')).toBeNull();
    expect(toolOfPath('/help/linux-install')).toBeNull();
    expect(toolOfPath('/')).toBeNull();
  });

  it('remembers the tool each route shows; Settings last reopens the tool before it', () => {
    function Probe({ path }: { path: string }) {
      const navigate = useNavigate();
      useRememberLastTool();
      useEffect(() => {
        void navigate(path);
      }, [navigate, path]);
      return null;
    }
    const view = render(
      <MemoryRouter initialEntries={['/']}>
        <Probe path="/tools/bitsmixer" />
      </MemoryRouter>
    );
    expect(readLastTool()).toBe('bitsmixer');
    view.rerender(
      <MemoryRouter initialEntries={['/']}>
        <Probe path="/settings" />
      </MemoryRouter>
    );
    expect(readLastTool()).toBe('bitsmixer');
    // Closed on Settings: the launch reads BitsMixer
    localStorage.setItem(BM_SESSION_KEY, JSON.stringify({ docId: 'd1', name: 'a', work: true }));
    const state = launchState();
    expect(state.lastTool).toBe('bitsmixer');
    expect(reopenRouteOnLaunch({ ...state, isDesktop: true })).toBe(TOOL_ROUTES.bitsmixer);
    view.unmount();
  });

  it('reads nothing it doesn’t know', () => {
    localStorage.setItem(LAST_TOOL_KEY, 'calculator');
    expect(readLastTool()).toBeNull();
    writeLastTool('words');
    expect(readLastTool()).toBe('words');
  });
});

describe("BitsMixer's session record (129 fix 1)", () => {
  it('names a document to reopen: a file, or a working copy', () => {
    expect(bmSessionHasDocument(null)).toBe(false);
    expect(bmSessionHasDocument({ docId: 'd', name: 'Untitled', work: false })).toBe(false);
    expect(bmSessionHasDocument({ docId: 'd', name: 'Untitled', work: true })).toBe(true);
    expect(
      bmSessionHasDocument({
        docId: 'd',
        name: 'a.bitsmixer.bineye',
        path: 'C:/a.bitsmixer.bineye',
        work: false,
      })
    ).toBe(true);
    // An older record has no `work`: taken as one with a working copy
    expect(bmSessionHasDocument({ docId: 'd', name: 'Untitled' })).toBe(true);
  });

  it('is read by the launch from where the session lives', () => {
    expect(launchState().hasBitsMixerDocument).toBe(false);
    localStorage.setItem(
      BM_SESSION_KEY,
      JSON.stringify({ docId: 'd1', name: 'Untitled', work: false })
    );
    expect(readBmSession()).toEqual({ docId: 'd1', name: 'Untitled', work: false });
    expect(launchState().hasBitsMixerDocument).toBe(false);
    localStorage.setItem(BM_SESSION_KEY, '{not json');
    expect(launchState().hasBitsMixerDocument).toBe(false);
  });
});

describe('the start tool, known before React renders', () => {
  const desktop = { ...webLaunch, isDesktop: true };
  it('the URL’s own tool', () => {
    expect(startToolNow('/tools/bitsmixer', () => webLaunch)).toBe('bitsmixer');
    expect(startToolNow('/tools/words', () => webLaunch)).toBe('words');
  });

  it('a launch at / takes the reopen rule: the desktop’s last tool with a document', () => {
    expect(
      startToolNow('/', () => ({ ...desktop, hasBitsMixerDocument: true, lastTool: 'bitsmixer' }))
    ).toBe('bitsmixer');
    expect(startToolNow('/', () => ({ ...desktop, hasOpenDocument: true }))).toBe('words');
    // The plain web, a first start and a launch that brings a file stay on the index
    expect(startToolNow('/', () => ({ ...webLaunch, hasBitsMixerDocument: true }))).toBeNull();
    expect(startToolNow('/', () => desktop)).toBeNull();
    expect(
      startToolNow('/', () => ({
        ...desktop,
        hasBitsMixerDocument: true,
        lastTool: 'bitsmixer',
        args: { error: null, filePath: 'C:/Cases/a.bitsmixer.bineye' },
      }))
    ).toBeNull();
  });

  it('another route: none', () => {
    expect(startToolNow('/settings', () => desktop)).toBeNull();
  });
});
