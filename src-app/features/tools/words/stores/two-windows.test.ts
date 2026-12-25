/**
 * Two of the user's BinEye windows over one storage file: the session has one place, and unsaved work
 * of either window is there again at a later start, whichever wrote or closed last.
 */
import '@i18n';
import { createEmptyDocument } from '@shared/format/words';
import { parseSession, SESSION_KEY } from '@shared/format/session';

let file: Record<string, string>;
let running: string[];

/** A window's start over the storage file as it is now */
async function start(id: string) {
  jest.resetModules();
  const bineye: Window['bineye'] = {
    backend: { implementation: 'cpp', msPackageName: null, installKind: null },
    args: { error: null, filePath: null },
    storage: { ...file },
    otherWindows: () => running.filter(one => one !== id),
    readStorage: () => ({ status: 'changed', storage: { ...file }, stamp: 'now' }),
  };
  const writeStorage = (json: string) => {
    file = JSON.parse(json) as Record<string, string>;
    return Promise.resolve({ success: true });
  };
  Object.assign(window, { bineye, writeStorage });
  const words = await import('@/words/stores');
  running.push(id);
  return {
    open: (name: string, unsaved: boolean) => {
      words.openDocument(createEmptyDocument(), { name }, { unsaved });
      return words.flushSession();
    },
    edit: () => {
      words.addSheet('number');
      return words.flushSession();
    },
    shown: () => words.useViewStateStore.getState().file?.name ?? null,
    async close() {
      Object.assign(window, { bineye });
      await bineye.beforeClose?.();
      running = running.filter(one => one !== id);
    },
  };
}
const stored = () => {
  const read = parseSession(file[SESSION_KEY]);
  return read.success ? read.session.view.file?.name : null;
};

beforeEach(() => {
  file = {};
  running = [];
});
afterEach(() => {
  delete (window as Partial<Window>).bineye;
  delete window.writeStorage;
});

it('unsaved work comes back though another window opened a file after it', async () => {
  const one = await start('one');
  await one.open('work', true);
  const two = await start('two');
  await two.open('file', false);
  expect(stored()).toBe('file');
  await one.close();
  await two.close();
  expect((await start('later')).shown()).toBe('work');
});

it('unsaved work of both comes back, one after the other', async () => {
  const one = await start('one');
  await one.open('first', true);
  const two = await start('two');
  await two.open('second', true);
  await one.close();
  await two.close();
  const later = await start('later');
  expect(later.shown()).toBe('second');
  await later.open('file', false);
  await later.close();
  expect((await start('last')).shown()).toBe('first');
});

it('what a window only showed of another’s isn’t kept twice', async () => {
  const one = await start('one');
  await one.open('work', true);
  const two = await start('two');
  expect(two.shown()).toBe('work');
  await one.edit();
  await one.close();
  await two.close();
  expect(Object.keys(file).filter(key => key.startsWith(SESSION_KEY))).toEqual([SESSION_KEY]);
});

it('a window alone closes with its session as it wrote it', async () => {
  const one = await start('one');
  await one.open('work', true);
  const before = { ...file };
  await one.close();
  const again = await start('again');
  await again.close();
  expect(file).toEqual(before);
});
