/**
 * Words' Save over the document's file, which another program may have changed: only other contents
 * are asked about, on the desktop and in a browser that gives the file
 */
import '@i18n';
import { createEmptyDocument } from '@shared/format/words';
import { parseSession, serializeSession } from '@shared/format/session';
import type { WriteResult } from '@shared/host/bindings';
import { answering, asked } from '@/bitsmixer/features/document/changed-file-test-utils';
import { isOtherFile } from '@shared/utils/file-mark';
import { fileSystem } from '@utils/filesystem';
import { openDocument, useViewStateStore } from '@/words/stores';
import { sessionFromStores } from '@/words/stores/session-storage';
import { saveWordsAsUser, saveWordsDocument } from './save-document';

jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isCppBackend: true,
}));
jest.mock('@shared/ui/snack', () => ({ showSnack: jest.fn() }));
const host: { isCppBackend: boolean } = jest.requireMock('@utils/system');

const FILE = { name: 'keys.words.bineye', path: 'C:/keys.words.bineye' };
const OTHER = 'C:/other.words.bineye';
const REFUSED = 'keys.words.bineye was changed by another program.';
interface Held {
  text: string;
  time: number;
}
/** The user's files, by path; a browser's handle gives the one of `FILE` */
const disk = new Map<string, Held>();
let now = 1000;
const put = (text: string, path = FILE.path) => void disk.set(path, { text, time: (now += 10) });
const textOf = (path = FILE.path) => disk.get(path)?.text;
/** FileMark.h's, with the text itself for its hash */
const markOf = (path = FILE.path) => {
  const held = disk.get(path);
  return held && `${held.text.length}:${held.time}:${held.text.replace(/:/g, ' ')}`;
};
/** What another program does as the file is written */
let during: () => void = () => undefined;

function writeFile(path: string, data: string, was?: string): Promise<WriteResult> {
  during();
  const mark = markOf(path);
  if (isOtherFile(was, mark ?? null))
    return Promise.resolve({ success: false, error: 'file-changed', mark });
  put(data, path);
  return Promise.resolve({ success: true, mark: markOf(path) });
}

const handle = {
  name: FILE.name,
  requestPermission: () => Promise.resolve('granted'),
  isSameEntry: (other: unknown) => Promise.resolve(other === handle),
  getFile: () => {
    const held = disk.get(FILE.path);
    return held
      ? Promise.resolve(new File([held.text], FILE.name, { lastModified: held.time }))
      : Promise.reject(new DOMException('gone', 'NotFoundError'));
  },
  createWritable: () => {
    let text = '';
    return Promise.resolve({
      write: (piece: string) => {
        text += piece;
        during();
        return Promise.resolve();
      },
      close: () => Promise.resolve(put(text)),
      abort: () => Promise.resolve(),
    });
  },
} as unknown as FileSystemFileHandle;

const isUnsaved = () => useViewStateStore.getState().isUnsaved;
/** The document changed, and with `isRestarted` what the next start makes of it */
function edited(isRestarted = false): void {
  const { file } = useViewStateStore.getState();
  let from = file;
  if (isRestarted) {
    const kept = parseSession(serializeSession(sessionFromStores()));
    if (!kept.success) throw new Error('the session');
    from = kept.session.view.file;
  }
  openDocument(createEmptyDocument(), from ?? undefined, { unsaved: true });
}

let unsubscribe: () => void;
beforeEach(() => {
  disk.clear();
  during = () => undefined;
  unsubscribe = answering();
  Object.assign(window, {
    writeFile,
    showSaveDialog: () => Promise.resolve({ success: true, path: OTHER }),
  });
  // Looked for as the page starts
  Object.assign(fileSystem, { supportsFSA: true });
});
afterEach(() => {
  unsubscribe();
  for (const name of ['writeFile', 'showSaveDialog']) Reflect.deleteProperty(window, name);
});

const same = () => put(textOf() ?? '');
const timed = (ms: number) => () => {
  const held = disk.get(FILE.path);
  if (held) held.time += ms;
};

describe.each([
  ['the desktop', true, false],
  ['the desktop, after a restart', true, true],
  ['the browser', false, false],
])('%s', (_, isCppBackend, isRestarted) => {
  beforeEach(async () => {
    host.isCppBackend = isCppBackend;
    put('as it was');
    openDocument(
      createEmptyDocument(),
      isCppBackend ? { ...FILE, mark: markOf() } : { name: FILE.name, handle },
      { unsaved: true }
    );
    if (!isCppBackend) await saveWordsAsUser();
  });

  it('asks about other contents, until they are replaced', async () => {
    edited(isRestarted);
    put('theirs');
    asked.answer = 'Cancel';
    for (const times of [1, 2]) {
      expect(await saveWordsAsUser()).toBe(false);
      expect(asked.times).toBe(times);
      expect([textOf(), isUnsaved()]).toEqual(['theirs', true]);
    }
    if (isCppBackend) {
      expect(await saveWordsDocument()).toBe(REFUSED);
      expect(await saveWordsDocument(FILE.path)).toBe(REFUSED);
      expect([textOf(), isUnsaved()]).toEqual(['theirs', true]);
    }
    asked.answer = 'Replace';
    expect(await saveWordsAsUser()).toBe(true);
    expect(textOf()).not.toBe('theirs');
    expect(isUnsaved()).toBe(false);
    edited(isRestarted);
    expect(await saveWordsAsUser()).toBe(true);
    if (isCppBackend) expect(await saveWordsDocument()).toBeNull();
    expect(asked.times).toBe(3);
  });

  it.each([
    ['the same contents', same],
    ['a later time', timed(2000)],
    ['an earlier time', timed(-3_600_000)],
    ['no file any more', () => void disk.clear()],
  ])('asks nothing about %s', async (_, change) => {
    edited(isRestarted);
    for (let save = 0; save < 2; save++) {
      change();
      expect(await saveWordsAsUser()).toBe(true);
    }
    expect(asked.times).toBe(0);
    expect(textOf()).toMatch(/^\{/);
  });

  it('asks nothing when Save is pressed again before it has ended', async () => {
    edited(isRestarted);
    const first = saveWordsAsUser();
    // Something more to save, and an agent's own save beside it
    useViewStateStore.setState({ isUnsaved: true });
    const others = [saveWordsAsUser(), saveWordsAsUser()];
    if (isCppBackend) expect(await saveWordsDocument()).toBeNull();
    expect(await Promise.all([first, ...others])).toEqual([true, true, true]);
    expect(asked.times).toBe(0);
  });

  it('asks once when Save is pressed several times, and Cancel ends them all', async () => {
    edited(isRestarted);
    put('theirs');
    asked.answer = 'Cancel';
    const saves = [saveWordsAsUser(), saveWordsAsUser(), saveWordsAsUser()];
    expect(await Promise.all(saves)).toEqual([false, false, false]);
    expect(asked.times).toBe(1);
    expect(textOf()).toBe('theirs');
  });

  it('asks about what comes as the file is written, and again after the answer', async () => {
    edited(isRestarted);
    let others = 0;
    during = () => {
      if (others++ < 2) put(`theirs, ${others}`);
    };
    expect(await saveWordsAsUser()).toBe(true);
    expect(asked.times).toBe(2);
    expect(textOf()).toMatch(/^\{/);
  });
});

it('Save as… keeps theirs, and is the document’s file from then on', async () => {
  host.isCppBackend = true;
  put('as it was');
  openDocument(createEmptyDocument(), { ...FILE, mark: markOf() }, { unsaved: true });
  put('theirs');
  asked.answer = 'Save as…';
  expect(await saveWordsAsUser()).toBe(true);
  expect([textOf(), textOf(OTHER)]).toEqual(['theirs', expect.stringMatching(/^\{/)]);
  expect(useViewStateStore.getState().file).toMatchObject({ path: OTHER, mark: markOf(OTHER) });
  expect(await saveWordsAsUser()).toBe(true);
  expect(asked.times).toBe(1);
});

it('a session of an older release, which has no mark, asks nothing', async () => {
  host.isCppBackend = true;
  put('as it was');
  openDocument(createEmptyDocument(), FILE, { unsaved: true });
  put('theirs');
  expect(await saveWordsAsUser()).toBe(true);
  expect(asked.times).toBe(0);
});
