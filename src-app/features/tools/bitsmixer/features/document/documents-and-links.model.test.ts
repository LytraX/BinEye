/**
 * The web's document and its linked file, driven by seeded steps against a small model: typing,
 * open, open again, save, Save As, discard, undo and redo, a pick, Reload, the window's focus, files
 * that change on disk and the page reloaded, with a call that fails here and there. After each step
 * the document holds what the model says, a link never has the contents of another file than its
 * reference means, and after a step that failed the document can still be saved.
 */
import '@i18n';
import { ReadableStream, TransformStream, WritableStream } from 'node:stream/web';
import {
  createManifest,
  parseManifest,
  serializeManifest,
  type ManifestDoc,
} from '@shared/format/bitsmixer';
import { hostStorage } from '@utils/store/host-storage';
import { applyHistory, flushHistory, useHistoryStore } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import type { LinkedFileDoc } from '@shared/format/bitsmixer/schema';
import type * as WebHost from './web-host-test-utils';
import {
  calls,
  closeTab,
  containerOf,
  fileOf,
  hexOfText,
  mayFail,
  page,
  readValue,
  resetWebHost,
} from './web-host-test-utils';
import * as documentModule from './document';
import { focusCheck, locate, reload } from './links';
import { BM_SESSION_KEY } from './session-record';
import { dropHeldHandles } from './web-storage';

jest.mock('@features/examples', () => ({ readExampleDocument: jest.fn() }));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof WebHost>('./web-host-test-utils').runtime,
}));

// ---- the user's files ----------------------------------------------------------------------------

/** What is on disk: a path's text and time. A handle is one per path */
const disk = new Map<string, { text: string; time: number }>();
let clock = 1;
const write = (path: string, text: string) => disk.set(path, { text, time: ++clock * 1000 });

const handles = new Map<string, FileSystemFileHandle>();
function handleOf(path: string): FileSystemFileHandle {
  let handle = handles.get(path);
  if (handle) return handle;
  const name = path.split('/')[1];
  const made = {
    kind: 'file',
    name,
    isSameEntry: (other: unknown) => Promise.resolve(other === handle),
    getFile: () => {
      const file = disk.get(path);
      if (!file) return Promise.reject(new DOMException('gone', 'NotFoundError'));
      // As in a browser, a File can't be read once its file changed
      const read = () => {
        if (disk.get(path) !== file) throw new Error('NotReadableError');
        return file.text;
      };
      return Promise.resolve(fileOf(name, read, file.time));
    },
    createWritable: () => {
      const bytes: Uint8Array[] = [];
      return Promise.resolve(
        new WritableStream<Uint8Array>({
          write: chunk => (mayFail(), void bytes.push(chunk)),
          close: () => (mayFail(), void write(path, Buffer.concat(bytes).toString())),
        })
      );
    },
    remove: () => Promise.resolve(void disk.delete(path)),
  };
  handle = made as unknown as FileSystemFileHandle;
  handles.set(path, handle);
  return handle;
}

let picksToOpen: string | null = null;
let picksToSave = '';
const pickers = {
  showOpenFilePicker: () =>
    picksToOpen
      ? Promise.resolve([handleOf(picksToOpen)])
      : Promise.reject(new DOMException('cancelled', 'AbortError')),
  // Chromium empties the file that is chosen
  showSaveFilePicker: () => {
    write(picksToSave, '');
    return Promise.resolve(handleOf(picksToSave));
  },
};

// ---- the documents -------------------------------------------------------------------------------

const TYPED = 'src-1';
const LINK = 'src-2';
const LONG = 'long value '.repeat(500);
const LINKED = ['one/data.bin', 'two/data.bin', 'three/other.bin'];
const DOCS = ['docs/A.bitsmixer.bineye', 'docs/B.bitsmixer.bineye', 'docs/C.bitsmixer.bineye'];

/** What the document holds: the typed text, and the contents its link's reference means */
interface Held {
  typed: string;
  link: string;
  /** The pick or the Reload that gave the link its contents: a time of its own goes with each */
  taken?: number;
}

const quickOf = (text: string) => `quick:${text}`;

function documentFile(id: string, { typed, link }: Held): string {
  const base = createManifest(`doc-${id.repeat(32)}`);
  const node = { x: 0, y: 0 };
  const read = parseManifest(
    JSON.stringify({
      ...base,
      sheets: [
        {
          ...base.sheets[0],
          nodes: [
            { ...node, id: 'n1', type: 'input', source: TYPED },
            { ...node, id: 'n2', type: 'file', source: LINK },
          ],
        },
      ],
      sources: [
        { id: TYPED, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: typed },
        {
          ...{ id: LINK, kind: 'file', kindVersion: 1, mode: 'linked', name: 'data.bin' },
          follow: 'snapshot',
          fingerprint: { size: link.length, mtime: null, quick: quickOf(link), content: null },
        },
      ],
    })
  );
  if (!read.success) throw new Error(JSON.stringify(read.error));
  return serializeManifest(read.manifest);
}

/** What a saved document holds */
function heldIn(content: string): Held {
  const { manifest: text, entries } = containerOf(content);
  const manifest = JSON.parse(text) as ManifestDoc;
  const [typed, link] = [TYPED, LINK].map(id => manifest.sources.find(s => s.id === id)) as [
    { value?: string; entry?: string },
    LinkedFileDoc,
  ];
  return {
    typed: typed.value ?? entries.get(typed.entry ?? '') ?? '(no entry)',
    link: (link.fingerprint.quick ?? '').replace('quick:', ''),
  };
}

// ---- the page ------------------------------------------------------------------------------------

let doc: documentModule.Documents;
const source = (id: string) => useSourceStore.getState().sources[id];

/** All that waits is done: the step, its undo step, and the write of the working copy */
async function settle(): Promise<void> {
  flushHistory();
  await doc.flush();
}

async function startPage(): Promise<void> {
  if (doc) doc.retire();
  closeTab(page.tab++);
  dropHeldHandles();
  doc = new documentModule.Documents();
  Object.assign(documentModule, { documents: doc });
  doc.start();
  await settle();
  // The links are looked at after the sheet shows
  for (let i = 0; i < 200 && source(LINK)?.state === 'resolving'; i++)
    await new Promise(resolve => setTimeout(resolve, 0));
}

const shown = (): Held => ({
  typed: readValue(TYPED) ?? '',
  link: ((source(LINK).ref as LinkedFileDoc).fingerprint.quick ?? '').replace('quick:', ''),
});

interface Model {
  held: Held;
  undo: Held[];
  redo: Held[];
  /** What the open file holds */
  saved: Held;
  file: string;
}

const same = (a: Held, b: Held) => a.typed === b.typed && a.link === b.link;

async function run(seed: number, steps: number): Promise<void> {
  const rng = new Rng(seed);
  const told: string[] = [];
  resetWebHost();
  disk.clear();
  handles.clear();
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  LINKED.forEach((path, i) => write(path, `${'abc'[i]}-contents`));
  const start = (id: string): Held => ({ typed: id === 'b' ? LONG : 'short', link: 'a-contents' });
  write(DOCS[0], documentFile('a', start('a')));
  write(DOCS[1], documentFile('b', start('b')));
  await startPage();

  /** The file each document's link got for its contents, as this browser should know it */
  const known = new Map<string, string>();
  /** The last one each document's link got, which may be the file of contents not known yet */
  const newest = new Map<string, string>();
  const knows = (link: string, path: string) => {
    known.set(knownKey(link), path);
    newest.set(doc.docId, path);
  };
  /** Those whose keeping may have failed: this browser may have to ask for them again */
  const unsure = new Set<string>();
  const knownKey = (link: string) => `${doc.docId} ${link}`;
  let model = {} as Model;
  const openAsModel = (path: string): Model => {
    const held = heldIn(disk.get(path)?.text ?? '');
    return { held, undo: [], redo: [], saved: held, file: path };
  };
  let takes = 0;
  const changed = (held: Held): Model =>
    same(held, model.held)
      ? model
      : { ...model, held, undo: [...model.undo, model.held], redo: [] };

  const open = async (path: string) => {
    const handle = handleOf(path);
    await doc.openFile(await handle.getFile(), handle, true);
  };
  const typedTexts = () => [`text ${rng.int(1000)}`, `${LONG}${rng.int(1000)}`];

  /** Each step: what it does, and what the model holds when it's done */
  const kinds: Record<string, () => [string, () => Promise<unknown>, () => Model]> = {
    type() {
      const text = rng.pick(typedTexts().filter(typed => typed !== model.held.typed));
      return [
        `type ${text.length}`,
        () => Promise.resolve(setTyped(TYPED, hexOfText(text), 'text')),
        () => changed({ ...model.held, typed: text }),
      ];
    },
    openAgain: () => ['open again', () => open(model.file), () => openAsModel(model.file)],
    open() {
      const path = rng.pick(DOCS.filter(p => disk.has(p)));
      return [`open ${path}`, () => open(path), () => openAsModel(path)];
    },
    save: () => ['save', () => doc.save(), () => ({ ...model, saved: model.held })],
    saveAs() {
      picksToSave = rng.pick(DOCS);
      const file = picksToSave;
      return [`save as ${file}`, () => doc.saveAs(), () => ({ ...model, saved: model.held, file })];
    },
    undo: () => [
      'undo',
      () => Promise.resolve(applyHistory('undo')),
      () => {
        const [held] = model.undo.slice(-1);
        if (!held) return model;
        return { ...model, held, undo: model.undo.slice(0, -1), redo: [...model.redo, model.held] };
      },
    ],
    redo: () => [
      'redo',
      () => Promise.resolve(applyHistory('redo')),
      () => {
        const [held] = model.redo.slice(-1);
        if (!held) return model;
        return { ...model, held, redo: model.redo.slice(0, -1), undo: [...model.undo, model.held] };
      },
    ],
    pick() {
      const path = rng.pick(LINKED.filter(p => disk.has(p)));
      picksToOpen = path;
      const link = disk.get(path)?.text ?? '';
      return [
        `pick ${path}`,
        async () => {
          await locate(LINK);
          knows(link, path);
        },
        () => changed({ ...model.held, link, taken: ++takes }),
      ];
    },
    reload() {
      const key = knownKey(model.held.link);
      const path = known.get(key);
      const now = path && disk.get(path)?.text;
      picksToOpen = null;
      return [
        `reload ${path}`,
        async () => {
          if (path && now === undefined) return;
          await reload(LINK);
          if (path && now) knows(now, path);
        },
        () => {
          const next =
            now === undefined ? model : changed({ ...model.held, link: now, taken: ++takes });
          return unsure.has(key) && shown().link === model.held.link ? model : next;
        },
      ];
    },
    focus: () => ['focus', () => focusCheck(), () => model],
    page: () => ['page reloaded', () => startPage(), () => ({ ...model, undo: [], redo: [] })],
    touch() {
      const path = rng.pick(LINKED.filter(p => disk.has(p)));
      return [
        `touch ${path}`,
        () => Promise.resolve(write(path, disk.get(path)?.text ?? '')),
        () => model,
      ];
    },
    change() {
      const path = rng.pick(LINKED);
      const text = `${rng.pick('abc'.split(''))}-contents`;
      return [`write ${path}: ${text}`, () => Promise.resolve(write(path, text)), () => model];
    },
  };
  const weights = [
    ...(['type', 'pick', 'undo'] as const).map(kind => [kind, 4] as const),
    ...(['openAgain', 'save', 'redo', 'reload', 'focus', 'touch'] as const).map(
      kind => [kind, 3] as const
    ),
    ...(['open', 'saveAs', 'page', 'change'] as const).map(kind => [kind, 1] as const),
  ];

  const check = (expected: Model) => {
    const { held, saved } = expected;
    expect(shown()).toEqual({ typed: held.typed, link: held.link });
    const link = source(LINK);
    if (link.state === 'ready') {
      expect(link.value).not.toBeNull();
      const last = newest.get(doc.docId);
      // Found by its contents: in the last file, or in one of a pick whose end failed
      if (!known.has(knownKey(held.link)) && last && disk.get(last)?.text === held.link)
        knows(held.link, last);
      // The File it reads may be of before a change on disk: not readable, and never another's
      let text: string | null = null;
      try {
        text = readValue(LINK);
      } catch {
        // not readable
      }
      if (text !== null) expect(text).toBe(held.link);
    }
    expect(useDocStore.getState()).toMatchObject({
      ...(same(held, saved) && held.taken !== saved.taken ? {} : { dirty: !same(held, saved) }),
      busy: null,
      message: null,
      name: expected.file.split('/')[1],
    });
    const { undo, redo } = useHistoryStore.getState();
    expect([!!undo, !!redo]).toEqual([expected.undo.length > 0, expected.redo.length > 0]);
  };

  /** What a focus tells of the link: the same contents are the link's whatever their time */
  const checkFocus = (before: string) => {
    const key = knownKey(model.held.link);
    const path = known.get(key);
    if (!path || unsure.has(key) || !['ready', 'missing', 'changed'].includes(before)) return;
    const now = disk.get(path);
    const state = !now ? 'missing' : now.text === model.held.link ? 'ready' : 'changed';
    expect(source(LINK).state).toBe(state);
    if (state === 'ready') expect(readValue(LINK)).toBe(model.held.link);
  };

  try {
    told.push('open A');
    await open(DOCS[0]);
    await settle();
    model = openAsModel(DOCS[0]);
    check(model);
    for (let step = 0; step < steps; step++) {
      const kind = rng.weighted(weights);
      const [words, act, after] = kinds[kind]();
      const fails = rng.next() < 0.15 ? 1 + rng.int(14) : 0;
      told.push(fails ? `${words}, call ${fails} fails` : words);
      const { link: linkBefore } = model.held;
      const before = source(LINK).state;
      Object.assign(calls, { made: 0, at: fails });
      let failed = false;
      try {
        await act();
        await settle();
      } catch {
        failed = true;
      }
      const reached = fails > 0 && calls.made >= fails;
      Object.assign(calls, { made: 0, at: 0 });
      await settle().catch(() => undefined);
      const next = after();
      if (!reached) {
        expect(failed).toBe(false);
        model = next;
        check(model);
        if (kind === 'focus') checkFocus(before);
        continue;
      }
      if (kind === 'page' && !source(TYPED)) {
        // The last document couldn't be read: it's said, and the next start has it
        expect(useDocStore.getState().message?.kind).toBe('error');
        told.push('page reloaded again');
        await startPage();
        model = next;
        check(model);
        continue;
      }
      // It's done or it isn't, and what is shown then can be saved
      const now = shown();
      for (const link of [linkBefore, next.held.link, now.link]) unsure.add(knownKey(link));
      if (kind.startsWith('open') && failed) expect(same(now, model.held)).toBe(true);
      else expect([model.held, next.held].some(held => same(now, held))).toBe(true);
      if (kind === 'saveAs' && failed && next.file === model.file) {
        // The document's own file, which the browser emptied: Save writes it again
        if (disk.get(model.file)?.text === '') expect(useDocStore.getState().dirty).toBe(true);
        await doc.save();
      }
      picksToSave = DOCS[2];
      await doc.saveAs();
      expect(heldIn(disk.get(DOCS[2])?.text ?? '')).toEqual(now);
      expect([model.file, next.file].some(f => disk.get(f)?.text === '')).toBe(false);
      useDocStore.getState().set({ message: null });
      told.push('open C');
      await open(DOCS[2]);
      await settle();
      model = openAsModel(DOCS[2]);
      check(model);
    }
    told.push('at the end: saved, and the page reloaded');
    await doc.save();
    expect(same(heldIn(disk.get(model.file)?.text ?? ''), model.held)).toBe(true);
    await startPage();
    model = { ...model, saved: model.held, undo: [], redo: [] };
    check(model);
  } catch (error) {
    throw new Error(`seed ${seed}: ${told.slice(-14).join(' → ')}\n${String(error)}`);
  }
}

const streams = { ReadableStream, WritableStream, TransformStream };
beforeAll(() => {
  Object.assign(window, pickers, streams);
  // jsdom's File has no stream()
  Object.defineProperty(File.prototype, 'stream', {
    configurable: true,
    value(this: File) {
      return new ReadableStream<Uint8Array>({
        start: ctl =>
          new Promise<void>(done => {
            const reader = new FileReader();
            reader.onload = () => {
              ctl.enqueue(new Uint8Array(reader.result as ArrayBuffer));
              ctl.close();
              done();
            };
            reader.readAsArrayBuffer(this);
          }),
      });
    },
  });
  for (const say of ['warn', 'error'] as const)
    jest.spyOn(console, say).mockImplementation(() => undefined);
});
afterAll(() => {
  for (const name of [...Object.keys(pickers), ...Object.keys(streams)])
    Reflect.deleteProperty(window, name);
  Reflect.deleteProperty(File.prototype, 'stream');
  jest.restoreAllMocks();
});

const SEEDS = Number(process.env.DOCUMENTS_SEEDS ?? 40);
const FIRST = Number(process.env.DOCUMENTS_FIRST ?? 1);
it('holds what the model says', async () => {
  const wrong: string[] = [];
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++)
    await run(seed, 40).catch((error: unknown) => wrong.push(String(error)));
  expect(wrong).toEqual([]);
}, 120_000);
