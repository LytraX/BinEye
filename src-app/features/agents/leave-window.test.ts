/** Closing a window an agent's server started, and what the user is asked then */
import '@i18n';
import { createEmptyDocument } from '@shared/format/words';
import { parseSession, SESSION_KEY } from '@shared/format/session';

const MINE = JSON.stringify({
  docId: 'd',
  name: 'mine',
  path: null,
  dirty: true,
  work: true,
});
let file: Record<string, string>;
let others: string[] | null;
const closeAsks = jest.fn(() => Promise.resolve(null));
const saves = jest.fn();

async function start(fresh: string | null) {
  jest.resetModules();
  window.bineye = {
    backend: { implementation: 'cpp', msPackageName: null, installKind: null },
    args: { error: null, filePath: null, fresh },
    storage: { ...file },
    otherWindows: () => others,
    readStorage: () => ({ status: 'changed', storage: { ...file }, stamp: 'now' }),
  };
  Object.assign(window, {
    closeAsks,
    writeStorage: (json: string) => {
      file = JSON.parse(json) as Record<string, string>;
      return Promise.resolve({ success: true });
    },
    showSaveDialog: saves,
    writeFile: () => Promise.resolve({ success: true }),
  });
  await import('@i18n');
  const words = await import('@/words/stores');
  await import('@features/tools/words/open-document-source');
  const { useDialogStore } = await import('@shared/ui/dialog-system/store');
  const leaves = (await import('./leave-window')).askBeforeLeaving();
  return { words, leaves, dialog: () => useDialogStore.getState() };
}
type App = Awaited<ReturnType<typeof start>>;

const open = ({ words }: App) =>
  words.openDocument(createEmptyDocument(), { name: 'agent.words.bineye' }, { unsaved: true });
const close = () => window.bineye.beforeClose?.() as Promise<boolean>;
async function asked(app: App) {
  for (let i = 0; i < 200 && !app.dialog().open; i++)
    await new Promise(resolve => setTimeout(resolve, 5));
  expect(app.dialog().open).toBe(true);
}
const stored = () => {
  const read = parseSession(file[SESSION_KEY]);
  return read.success ? (read.session.view.file?.name ?? null) : null;
};
const ownKeys = () => Object.keys(file).filter(key => key.includes('.agent.'));

beforeEach(() => {
  file = {};
  others = [];
  jest.clearAllMocks();
});
afterEach(() => {
  delete (window as Partial<Window>).bineye;
  delete window.writeStorage;
});

it('closes without a question when the next start brings the document back', async () => {
  const app = await start('w1');
  open(app);
  expect(await close()).toBe(true);
  expect(closeAsks).not.toHaveBeenCalled();
  expect(stored()).toBe('agent.words.bineye');
  expect(ownKeys()).toEqual([]);
});

it('asks nothing in a window of the user’s, and nothing about a saved document', async () => {
  others = ['w2'];
  open(await start(null));
  expect(await close()).toBe(true);
  const app = await start('w1');
  app.words.openDocument(createEmptyDocument(), { name: 'a', path: 'C:/a' }, { unsaved: false });
  expect(await close()).toBe(true);
  expect(closeAsks).not.toHaveBeenCalled();
});

describe('a document that would be lost', () => {
  let app: App;
  let closing: Promise<boolean>;
  beforeEach(async () => {
    others = ['w2'];
    app = await start('w1');
    open(app);
    closing = close();
    await asked(app);
  });

  it('asks, and says so to the host again when it’s asked to close again', () => {
    expect(closeAsks).toHaveBeenCalledTimes(1);
    expect(app.dialog().title).toContain('agent.words.bineye');
    void close();
    expect(closeAsks).toHaveBeenCalledTimes(2);
  });

  it('stays open after Cancel, and asks at the next close', async () => {
    app.dialog().onCancel?.();
    expect(await closing).toBe(false);
    expect(app.words.useViewStateStore.getState().isUnsaved).toBe(true);
    void close();
    await asked(app);
    expect(app.dialog().open).toBe(true);
  });

  it('closes after Don’t save, and leaves nothing of it', async () => {
    void app.dialog().actions?.[0].onAction?.();
    expect(await closing).toBe(true);
    expect(stored()).toBeNull();
    expect(ownKeys()).toEqual([]);
  });

  it('closes after a save, and stays when the save is cancelled', async () => {
    saves.mockResolvedValueOnce({ success: false, error: 'user-cancelled' });
    void app.dialog().onConfirm?.();
    expect(await closing).toBe(false);
    saves.mockResolvedValueOnce({ success: true, path: 'C:/a.words.bineye' });
    closing = close();
    await asked(app);
    void app.dialog().onConfirm?.();
    expect(await closing).toBe(true);
    expect(app.words.useViewStateStore.getState().file?.path).toBe('C:/a.words.bineye');
  });
});

it('asks again about a change that came while the user chose the file', async () => {
  others = ['w2'];
  const app = await start('w1');
  open(app);
  saves.mockImplementationOnce(() => {
    app.words.addSheet('number');
    return Promise.resolve({ success: true, path: 'C:/a.words.bineye' });
  });
  const closing = close();
  await asked(app);
  void app.dialog().onConfirm?.();
  for (let i = 0; i < 200 && closeAsks.mock.calls.length < 2; i++)
    await new Promise(resolve => setTimeout(resolve, 5));
  await asked(app);
  void app.dialog().onConfirm?.();
  expect(await closing).toBe(true);
  expect(app.words.useViewStateStore.getState().isUnsaved).toBe(false);
});

it('keeps unsaved work it can’t ask about: its tool isn’t loaded since a reload', async () => {
  others = ['w2'];
  const own = 'bineye.bitsmixer.session.agent.w1';
  file[own] = MINE;
  await start('w1');
  await import('@features/tools/bitsmixer/features/document/session-record');
  expect(await close()).toBe(true);
  expect(file[own]).toBe(MINE);
});

it('closes with its work kept where the page can’t ask any more', async () => {
  others = ['w2'];
  const app = await start('w1');
  open(app);
  app.leaves?.();
  expect(await close()).toBe(true);
  expect(closeAsks).not.toHaveBeenCalled();
  expect(ownKeys()).not.toEqual([]);
});

it('asks where another document waits to be saved, and leaves that one', async () => {
  others = ['w2'];
  const user = await start(null);
  user.words.openDocument(createEmptyDocument(), { name: 'mine' }, { unsaved: true });
  await user.words.flushSession();
  others = [];
  file['bineye.bitsmixer.session'] = MINE;
  const app = await start('w1');
  open(app);
  const closing = close();
  await asked(app);
  void app.dialog().actions?.[0].onAction?.();
  expect(await closing).toBe(true);
  expect(stored()).toBe('mine');
  expect(file['bineye.bitsmixer.session']).toBe(MINE);
});
