/**
 * Persistence on the desktop: the session and the settings live in the storage file (a fake
 * `window.bineye.storage` and `writeStorage` binding, installed before fresh store modules load),
 * not in localStorage. Flushes wait for the file write; the close hook and "start empty" too.
 */
import type { HostStorageValues, StorageWriteResult } from '@shared/host/bindings';
import { parseFixture } from './format-test-utils';

const KEY = 'bineye.session';
const SETTINGS_KEY = 'tool-words-settings';

interface Modules {
  stores: typeof import('./index');
  settings: typeof import('./words-settings');
  session: typeof import('./session-storage');
}

async function freshModules(): Promise<Modules> {
  let modules: Modules | undefined;
  await jest.isolateModulesAsync(async () => {
    modules = {
      stores: await import('./index'),
      settings: await import('./words-settings'),
      session: await import('./session-storage'),
    };
  });
  if (!modules) throw new Error('modules did not load');
  return modules;
}

/** The desktop host: the file's content at load, and a binding that writes it */
function installDesktop(
  file: HostStorageValues | null = {},
  { unreadable = null, fail = false }: { unreadable?: string | null; fail?: boolean } = {}
) {
  const desktop = { file: file === null ? null : { ...file } };
  window.bineye = {
    backend: { implementation: 'cpp', msPackageName: null, installKind: null },
    storage: file,
    storageUnreadable: unreadable,
  };
  window.writeStorage = jest.fn((json: string): Promise<StorageWriteResult> => {
    if (fail) return Promise.resolve({ success: false, error: 'file-write-failed' });
    desktop.file = JSON.parse(json) as HostStorageValues;
    return Promise.resolve({ success: true });
  });
  return desktop;
}

/** Let the timers and the promises of a file write run */
async function runWrites(ms = 0) {
  jest.advanceTimersByTime(ms);
  // The file write is scheduled by the debounced write, for the next tick
  jest.advanceTimersByTime(1);
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
});

afterEach(() => {
  delete (window as Partial<Window>).bineye;
  delete window.writeStorage;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('desktop persistence', () => {
  it('the session is restored from the storage file and written back to it', async () => {
    const first = installDesktop();
    const a = await freshModules();
    a.stores.openDocument(parseFixture('1.5.4/document.words.bineye'), {
      name: 'Example.words.bineye',
      path: 'C:\\Users\\me\\Example.words.bineye',
    });
    a.stores.useViewStateStore.getState().setVerticalScroll('sheetB0000000000000002', 42);
    await runWrites(250);

    expect(first.file?.[KEY]).toBeDefined();
    expect(localStorage.getItem(KEY)).toBeNull();

    // The next start gets the file's content
    installDesktop(first.file);
    const b = await freshModules();
    const view = b.stores.useViewStateStore.getState();
    expect(b.stores.useDocumentStore.getState().sheetOrder).toEqual(
      a.stores.useDocumentStore.getState().sheetOrder
    );
    expect(view.file?.path).toBe('C:\\Users\\me\\Example.words.bineye');
    expect(view.sheets.sheetB0000000000000002.scroll.vertical).toBe(42);
  });

  it('the settings are written to the storage file and read from it', async () => {
    const desktop = installDesktop({
      [SETTINGS_KEY]: JSON.stringify({ sheets: { calculator: { dragLock: false } } }),
    });
    const { settings } = await freshModules();
    expect(settings.useWordsSettingsStore.getState().sheets.calculator.dragLock).toBe(false);

    settings.setCalculatorSetting('exportPngScale', 3);
    await runWrites(100);
    expect(JSON.parse(desktop.file?.[SETTINGS_KEY] ?? '')).toEqual({
      version: 1,
      sheets: {
        calculator: {
          dragLock: false,
          exportPngScale: 3,
          picker: { width: 232, open: true, folded: [], pinned: [] },
          sidebar: {
            width: 480,
            open: false,
            windowPlace: [],
            windowPanes: [],
            windowStacked: false,
          },
        },
      },
    });
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull();
  });

  it('flushSession writes the pending session and settings, and resolves after the file write', async () => {
    const desktop = installDesktop();
    const { stores, settings } = await freshModules();
    stores.addSheet('number');
    settings.setCalculatorSetting('dragLock', false);
    expect(desktop.file).toEqual({});

    await stores.flushSession();
    expect(desktop.file?.[KEY]).toBeDefined();
    expect(desktop.file?.[SETTINGS_KEY]).toBeDefined();
  });

  it('the close hook waits for the Words session write', async () => {
    const desktop = installDesktop();
    const { stores } = await freshModules();
    stores.addSheet('number');
    expect(desktop.file?.[KEY]).toBeUndefined();
    await window.bineye.beforeClose?.();
    expect(desktop.file?.[KEY]).toBeDefined();
  });

  it('the close hook waits for both flushers when one throws', async () => {
    installDesktop();
    const { registerBeforeClose } = await import('@utils/before-close');
    const error = new Error('test flusher failed');
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const failed = jest.fn(() => {
      throw error;
    });
    let finish!: () => void;
    const second = new Promise<void>(resolve => {
      finish = resolve;
    });
    const waiting = jest.fn(() => second);
    const offFailed = registerBeforeClose(failed);
    const offWaiting = registerBeforeClose(waiting);
    try {
      const closed = jest.fn();
      const close = Promise.resolve(window.bineye.beforeClose?.()).then(closed);
      await runWrites();
      expect(failed).toHaveBeenCalledTimes(1);
      expect(waiting).toHaveBeenCalledTimes(1);
      expect(closed).not.toHaveBeenCalled();

      finish();
      await close;
      expect(closed).toHaveBeenCalledTimes(1);
    } finally {
      offFailed();
      offWaiting();
    }
  });

  it('the close hook remains pending after the second flusher finishes first', async () => {
    installDesktop();
    const { registerBeforeClose } = await import('@utils/before-close');
    let finish!: () => void;
    const first = new Promise<void>(resolve => {
      finish = resolve;
    });
    const second = jest.fn();
    const offFirst = registerBeforeClose(() => first);
    const offSecond = registerBeforeClose(second);
    try {
      const closed = jest.fn();
      const close = Promise.resolve(window.bineye.beforeClose?.()).then(closed);
      await runWrites();
      expect(second).toHaveBeenCalledTimes(1);
      expect(closed).not.toHaveBeenCalled();

      finish();
      await close;
      expect(closed).toHaveBeenCalledTimes(1);
    } finally {
      offFirst();
      offSecond();
    }
  });

  it('starting empty after a crash writes the crashed copy and an empty session before resolving', async () => {
    const desktop = installDesktop();
    const { stores } = await freshModules();
    stores.addSheet('number');
    await runWrites(250);
    const crashed = desktop.file?.[KEY];

    await stores.startEmptyAfterCrash();
    const keys = Object.keys(desktop.file ?? {});
    const copyKey = keys.find(key => key.startsWith(`${KEY}.crashed.`));
    expect(copyKey && desktop.file?.[copyKey]).toBe(crashed);
    expect(JSON.parse(desktop.file?.[KEY] ?? '')).toMatchObject({ document: { sheets: [] } });
  });

  it('a storage file the host kept aside shows the unreadable notice', async () => {
    installDesktop({}, { unreadable: 'storage.unreadable.20261029T101500.000Z.json' });
    const { session } = await freshModules();
    expect(session.takeSessionRestoreNotice()).toBe('unreadable');
  });

  it('when the host could not read the file, nothing is written', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    installDesktop(null);
    const { stores } = await freshModules();
    stores.addSheet('number');
    await stores.flushSession();
    expect(window.writeStorage).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('a failed file write is logged, and the app goes on', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    installDesktop({}, { fail: true });
    const { stores } = await freshModules();
    stores.addSheet('number');
    await stores.flushSession();
    expect(error).toHaveBeenCalledWith(
      'BinEye: the storage file could not be written',
      'file-write-failed'
    );
  });
});
