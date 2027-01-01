/**
 * The document and its linked file, on the web and on the desktop, driven by seeded steps against a
 * small model: typing, a node deleted, open, open again, a file handed over, new, save, Save As,
 * discard, undo and redo, a pick, Reload, the window's focus, files that change on disk and the page
 * reloaded, with a call that fails here and there. After each step the document holds what the model
 * says, a link never has the contents of another file than its reference means, and after a step that
 * failed the document can still be saved. The files opened hold a source that no node uses, and
 * changes left without a question are there again at the file's next open, until a Save As replaces it.
 * On the desktop, an untitled document that a file handed over takes the place of comes back at a start,
 * and a save whose file another program removed or replaced writes the whole document there. A Save As
 * that is cancelled leaves no half file, and the document as it was.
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
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import type { LinkedFileDoc } from '@shared/format/bitsmixer/schema';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import type * as Containers from './container-test-utils';
import type * as WebHost from './web-host-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  calls,
  compaction,
  containerOf,
  contentWith,
  hexOfText,
  host,
  mayFail,
} from './container-test-utils';
import {
  closeTab,
  fileOf,
  page,
  resetWebHost,
  readValue as readOnWeb,
} from './web-host-test-utils';
import {
  approve,
  changeOutside,
  disk as desktopDisk,
  picked,
  readValue as readOnDesktop,
  resetDesktopHost,
} from './desktop-host-test-utils';
import * as documentModule from './document';
import { SHOW_PROGRESS_MS } from './document-limits';
import { focusCheck, locate, reload } from './links';
import { BM_SESSION_KEY, bmPlace } from './session-record';
import { dropHeldHandles } from './web-storage';

// The browser's dialog doesn't wait for the copy
jest.mock('./document-limits', () => ({
  ...jest.requireActual<object>('./document-limits'),
  SAVE_COPY_WAIT_MS: 0,
}));
jest.mock('@features/tools/ask-about-changed', () => ({
  askAboutChanged: () => Promise.resolve('replace'),
}));
jest.mock('@features/examples', () => ({ readExampleDocument: jest.fn() }));
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () =>
    jest.requireActual<typeof Containers>('./container-test-utils').host.desktop,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      (jest.requireActual<typeof Containers>('./container-test-utils').host.desktop
        ? jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils')
        : jest.requireActual<typeof WebHost>('./web-host-test-utils')
      ).runtime.ensureClient(),
  },
}));
const readValue = (id: string) => (host.desktop ? readOnDesktop : readOnWeb)(id);

// ---- the user's files ----------------------------------------------------------------------------

/** What is on disk: a path's text and time. A handle is one per path */
const disk = new Map<string, { text: string; time: number }>();
let clock = 1;
function write(path: string, text: string): void {
  if (!host.desktop) return void disk.set(path, { text, time: ++clock * 1000 });
  desktopDisk.files.set(path, text);
  desktopDisk.times.set(path, ++clock * 1000);
}
const textAt = (path: string) =>
  host.desktop ? desktopDisk.files.get(path) : disk.get(path)?.text;
const isThere = (path: string) => textAt(path) !== undefined;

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
const dialogs = {
  showOpenDialog: () => Promise.resolve({ success: !!picksToOpen, path: picksToOpen ?? undefined }),
  showSaveDialog: () => picked(picksToSave),
};

// ---- the documents -------------------------------------------------------------------------------

const TYPED = 'src-1';
const LINK = 'src-2';
/** An embedded source, and the node that uses it */
const EXTRA = 'src-3';
const EXTRA_NODE = 'n3';
/** Embedded too, and no node uses it */
const UNUSED = 'src-4';
const entryNameOf = (id: string) => `sources/${id}/1.bin`;
const LONG = 'long value '.repeat(500);
const LINKED = ['one/data.bin', 'two/data.bin', 'three/other.bin'];
const DOCS = ['docs/A.bitsmixer.bineye', 'docs/B.bitsmixer.bineye', 'docs/C.bitsmixer.bineye'];

/** What the document holds: the typed text, and the contents its link's reference means */
interface Held {
  typed: string;
  link: string;
  /** What the embedded source holds, "" once its node was deleted */
  extra: string;
  /** The pick or the Reload that gave the link its contents: a time of its own goes with each */
  taken?: number;
}

/** What another program puts in the place of a document */
const OUTSIDE = 'another program’s';
const quickOf = (text: string) => `quick:${text}`;

function documentFile(id: string, { typed, link, extra }: Held): string {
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
            { ...node, id: EXTRA_NODE, type: 'input', source: EXTRA },
          ],
        },
      ],
      sources: [
        { id: TYPED, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: typed },
        {
          ...{ id: LINK, kind: 'file', kindVersion: 1, mode: 'linked', name: 'data.bin' },
          ...(host.desktop ? { path: { absolute: LINKED[0], platform: 'windows' } } : {}),
          follow: 'snapshot',
          fingerprint: { size: link.length, mtime: null, quick: quickOf(link), content: null },
        },
        ...[EXTRA, UNUSED].map(source => ({
          ...{ id: source, kind: 'data', kindVersion: 1, mode: 'embedded', form: 'text' },
          ...{ size: extra.length, entry: entryNameOf(source), masking: null },
        })),
      ],
    })
  );
  if (!read.success) throw new Error(JSON.stringify(read.error));
  const entries = [EXTRA, UNUSED].map(source => [entryNameOf(source), extra] as const);
  return contentWith(serializeManifest(read.manifest), new Map(entries));
}

/** What a saved document holds */
function heldIn(content: string): Held {
  const { manifest: text, entries } = containerOf(content);
  const manifest = JSON.parse(text) as ManifestDoc;
  const [typed, link] = [TYPED, LINK].map(id => manifest.sources.find(s => s.id === id)) as [
    { value?: string; entry?: string },
    LinkedFileDoc,
  ];
  const isThere = manifest.sheets[0].nodes.some(({ id }) => id === EXTRA_NODE);
  return {
    extra: isThere ? (entries.get(entryNameOf(EXTRA)) ?? '(no entry)') : '',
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
  bmPlace.takeLeft();
  doc = new documentModule.Documents();
  Object.assign(documentModule, { documents: doc });
  doc.start();
  await shownWhole();
}

async function shownWhole(): Promise<void> {
  await settle();
  // The links are looked at after the sheet shows
  for (let i = 0; i < 200 && source(LINK)?.state === 'resolving'; i++)
    await new Promise(resolve => setTimeout(resolve, 0));
}

const hasNode = (id: string) => useSheetStore.getState().nodes.some(node => node.id === id);
const shown = (): Held => ({
  extra: hasNode(EXTRA_NODE) ? (readValue(EXTRA) ?? '(no value)') : '',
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

const same = (a: Held, b: Held) => a.typed === b.typed && a.link === b.link && a.extra === b.extra;

async function run(name: 'web' | 'desktop', seed: number, steps: number): Promise<void> {
  const rng = new Rng(seed);
  const told: string[] = [];
  host.desktop = name === 'desktop';
  resetWebHost();
  resetDesktopHost();
  disk.clear();
  handles.clear();
  for (const key of hostStorage.keys())
    if (key.startsWith(BM_SESSION_KEY)) hostStorage.removeItem(key);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  LINKED.forEach((path, i) => write(path, `${'abc'[i]}-contents`));
  const start = (id: string): Held => ({
    ...{ typed: id === 'b' ? LONG : 'short', link: 'a-contents', extra: `embedded in ${id}` },
  });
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
  /** Where the link's file is, as far as is known here: the desktop's reference says it */
  const linkPath = () =>
    host.desktop
      ? ((source(LINK).ref as LinkedFileDoc).path?.absolute ?? undefined)
      : known.get(knownKey(model.held.link));
  let model = {} as Model;
  let takes = 0;
  /** What is kept of the documents left with changes and no question, by their files */
  const kept = new Map<string, Held>();
  /** The files that a failed call may have left with changes kept, or without */
  const mayKeep = new Map<string, Held>();
  const forgetKept = (path: string) => void (kept.delete(path), mayKeep.delete(path));
  const openAsModel = (path: string): Model => {
    const saved = heldIn(textAt(path) ?? '');
    const maybe = mayKeep.get(path);
    const isMaybe = maybe && source(LINK) && same(shown(), maybe);
    const held = kept.get(path) ?? (isMaybe ? { ...maybe, taken: ++takes } : saved);
    forgetKept(path);
    return { held, undo: [], redo: [], saved, file: path };
  };
  /** The open document is left: its changes are discarded, or kept when nobody was asked */
  const leave = (asked: boolean) => {
    forgetKept(model.file);
    // The desktop may keep a working copy that holds what the file does
    if (!asked) kept.set(model.file, { ...model.held, taken: ++takes });
  };
  const changed = (held: Held, isOther = false): Model =>
    !isOther && same(held, model.held)
      ? model
      : { ...model, held, undo: [...model.undo, model.held], redo: [] };

  const open = async (path: string, asked = true) => {
    if (host.desktop) {
      approve(path);
      return doc.openPath(path, asked);
    }
    const handle = handleOf(path);
    await doc.openFile(await handle.getFile(), handle, asked);
  };
  /** The untitled documents left with work, by their ids */
  const waiting = new Map<string, string>();
  const untitledText = () => {
    const input = useSheetStore.getState().nodes.find(node => node.kind === 'input');
    return input && 'source' in input && input.source ? readValue(input.source) : null;
  };
  /** One that waits has the page when the last document has no changes; its file is opened again */
  const reloadPage = async () => {
    const waits = waiting.size > 0 && !useDocStore.getState().dirty;
    await startPage();
    if (!waits) return;
    const { docId, path, dirty } = useDocStore.getState();
    expect({ path, dirty, text: untitledText() }).toEqual({
      ...{ path: null, dirty: true },
      text: waiting.get(docId),
    });
    waiting.delete(docId);
    // Twice: a working copy that holds what the file does is shown as changes first
    await open(model.file);
    await open(model.file);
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
    remove: () => [
      'delete the node',
      () => Promise.resolve(useSheetStore.getState().removeNode(EXTRA_NODE)),
      () => changed({ ...model.held, extra: '' }),
    ],
    openAgain: () => [
      'open again',
      () => open(model.file),
      () => (leave(true), openAsModel(model.file)),
    ],
    open() {
      const path = rng.pick(DOCS.filter(isThere));
      return [`open ${path}`, () => open(path), () => (leave(true), openAsModel(path))];
    },
    openNoQuestion() {
      const path = rng.pick(DOCS.filter(p => isThere(p) && p !== model.file));
      return [
        `${path} handed over`,
        () => open(path, false),
        () => (leave(false), openAsModel(path)),
      ];
    },
    openAfterNew() {
      const path = rng.pick(DOCS.filter(isThere));
      return [
        `new, then open ${path}`,
        async () => {
          await doc.newDocument();
          await open(path);
        },
        () => (leave(true), openAsModel(path)),
      ];
    },
    untitled() {
      const path = rng.pick(DOCS.filter(isThere));
      const text = `untitled ${rng.int(1000)}`;
      return [
        `new, typed in, ${path} handed over`,
        async () => {
          await doc.newDocument();
          const node = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
          const input = useSheetStore.getState().nodes.find(({ id }) => id === node);
          setTyped((input as { source: string }).source, hexOfText(text), 'text');
          await settle();
          waiting.set(doc.docId, text);
          await open(path, false);
        },
        () => (leave(true), openAsModel(path)),
      ];
    },
    changeOutside() {
      const content = rng.pick([null, OUTSIDE]);
      return [
        `${model.file} ${content === null ? 'removed' : 'replaced'} by another program, save`,
        async () => {
          changeOutside(model.file, content);
          await doc.save();
        },
        () => ({ ...model, saved: model.held }),
      ];
    },
    save: () => ['save', () => doc.save(), () => ({ ...model, saved: model.held })],
    saveAs() {
      picksToSave = rng.pick(DOCS);
      const file = picksToSave;
      return [
        `save as ${file}`,
        () => doc.saveAs(),
        () => {
          forgetKept(model.file);
          forgetKept(file);
          return { ...model, saved: model.held, file };
        },
      ];
    },
    cancelSave() {
      // A save into its own file isn't a copy on the desktop, so it can't be cancelled
      picksToSave = rng.pick(DOCS.filter(path => path !== model.file));
      const file = picksToSave;
      const was = textAt(file);
      return [
        `save as ${file}, cancelled`,
        async () => {
          let time = 0;
          const clocks = jest.spyOn(performance, 'now');
          clocks.mockImplementation(() => (time += SHOW_PROGRESS_MS));
          let cancel: (() => void) | undefined;
          compaction.during = async watch => {
            // In the browser it starts behind the dialog, where there's nothing to cancel yet
            for (let i = 0; i < 100 && !cancel; i++) {
              watch?.progress?.(1, 2);
              cancel = useDocStore.getState().progress?.cancel;
              if (!cancel) await new Promise(resolve => setTimeout(resolve, 1));
            }
            cancel?.();
          };
          let ended = '';
          try {
            await doc.saveAs();
          } catch (error) {
            ended = String(error);
          } finally {
            compaction.during = null;
            clocks.mockRestore();
          }
          expect(cancel).toBeDefined();
          if (host.desktop) expect([ended, textAt(file)]).toEqual(['', was]);
          else {
            // The browser had emptied the chosen file: it's removed, and that is said
            expect(ended).toContain('ChosenFileRemoved');
            expect(textAt(file)).toBeUndefined();
            if (was !== undefined) write(file, was);
          }
        },
        () => model,
      ];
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
      const path = rng.pick(LINKED.filter(isThere));
      picksToOpen = path;
      const link = textAt(path) ?? '';
      // The desktop's reference is by the place: another one, or another time, is a change of it
      const { path: place, fingerprint } = source(LINK).ref as LinkedFileDoc;
      const time = new Date(desktopDisk.times.get(path) ?? 0).toISOString();
      const isOther = host.desktop && (place?.absolute !== path || fingerprint.mtime !== time);
      return [
        `pick ${path}`,
        async () => {
          await locate(LINK);
          knows(link, path);
        },
        () => changed({ ...model.held, link, taken: ++takes }, isOther),
      ];
    },
    reload() {
      const key = knownKey(model.held.link);
      const path = linkPath();
      const now = path && textAt(path);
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
    page: () => ['page reloaded', reloadPage, () => ({ ...model, undo: [], redo: [] })],
    touch() {
      const path = rng.pick(LINKED.filter(isThere));
      return [`touch ${path}`, () => Promise.resolve(write(path, textAt(path) ?? '')), () => model];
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
    ...(['open', 'saveAs', 'cancelSave', 'page', 'change', 'remove'] as const).map(
      kind => [kind, 1] as const
    ),
    ...(['openNoQuestion', 'openAfterNew'] as const).map(kind => [kind, 1] as const),
    ...(host.desktop ? [['untitled', 1] as const, ['changeOutside', 1] as const] : []),
  ];

  const check = (expected: Model) => {
    const { held, saved } = expected;
    expect(shown()).toEqual({ typed: held.typed, link: held.link, extra: held.extra });
    const link = source(LINK);
    if (link.state === 'ready') {
      expect(link.value).not.toBeNull();
      const last = newest.get(doc.docId);
      // Found by its contents: in the last file, or in one of a pick whose end failed
      if (!known.has(knownKey(held.link)) && last && textAt(last) === held.link)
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
    // The changes kept of another file of this document may be said
    const { message } = useDocStore.getState();
    expect(message === null || message.kind === 'info').toBe(true);
    expect(useDocStore.getState()).toMatchObject({
      ...(same(held, saved) && held.taken !== saved.taken ? {} : { dirty: !same(held, saved) }),
      busy: null,
      name: expected.file.split('/')[1],
    });
    const { undo, redo } = useHistoryStore.getState();
    expect([!!undo, !!redo]).toEqual([expected.undo.length > 0, expected.redo.length > 0]);
  };

  /** What a focus tells of the link: the same contents are the link's whatever their time */
  const checkFocus = (before: string) => {
    const key = knownKey(model.held.link);
    const path = linkPath();
    if (!path || unsure.has(key) || !['ready', 'missing', 'changed'].includes(before)) return;
    const now = textAt(path);
    const state = now === undefined ? 'missing' : now === model.held.link ? 'ready' : 'changed';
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
      const mayBreak = kind !== 'cancelSave' && (kind !== 'page' || !waiting.size);
      const fails = rng.next() < 0.15 && mayBreak ? 1 + rng.int(14) : 0;
      told.push(fails ? `${words}, call ${fails} fails` : words);
      const { link: linkBefore } = model.held;
      const before = source(LINK).state;
      Object.assign(calls, { made: 0, at: fails });
      let failure: string | null = null;
      try {
        await act();
        await settle();
      } catch (error) {
        failure = String(error);
      }
      const failed = failure !== null;
      const reached = fails > 0 && calls.made >= fails;
      Object.assign(calls, { made: 0, at: 0 });
      await settle().catch(() => undefined);
      const keptBefore = new Map([...kept, ...mayKeep]);
      const next = after();
      if (!reached) {
        expect(failure).toBeNull();
        model = next;
        check(model);
        if (kind === 'focus') checkFocus(before);
        continue;
      }
      if (kind === 'page' && !source(TYPED)) {
        // The last document couldn't be read: it's said, and Retry or the next start has it
        expect(useDocStore.getState().reopen).not.toBeNull();
        const again = rng.next() < 0.5;
        told.push(again ? 'page reloaded again' : 'Retry');
        await (again ? startPage() : doc.retryReopen());
        await shownWhole();
        model = next;
        check(model);
        continue;
      }
      if (kind === 'untitled') {
        // The new document with its work, or the file; never neither
        const { docId, path } = useDocStore.getState();
        if (path === null && waiting.has(docId)) expect(untitledText()).toBe(waiting.get(docId));
        told.push('open it, twice');
        await open(next.file);
        await open(next.file);
        await shownWhole();
        if (path === null) waiting.delete(docId);
        mayKeep.set(model.file, model.held);
        forgetKept(next.file);
        model = openAsModel(next.file);
        check(model);
        continue;
      }
      if (kind === 'openAfterNew' && !source(TYPED)) {
        // Only the new document is there: its file opens now
        expect(useDocStore.getState()).toMatchObject({ isNew: true, dirty: false });
        told.push('open it');
        const wasKept = keptBefore.get(next.file);
        if (wasKept) mayKeep.set(next.file, wasKept);
        await open(next.file);
        await shownWhole();
        model = openAsModel(next.file);
        check(model);
        continue;
      }
      // It's done or it isn't, and what is shown then can be saved
      const now = shown();
      for (const link of [linkBefore, next.held.link, now.link]) unsure.add(knownKey(link));
      for (const [path, held] of [...keptBefore, ...kept, [model.file, model.held] as const])
        if (!kept.has(path) || !keptBefore.has(path)) mayKeep.set(path, held);
      for (const path of mayKeep.keys()) kept.delete(path);
      if (kind.startsWith('open') && failed) expect(same(now, model.held)).toBe(true);
      else {
        // The file alone, when it can't be told that the changes kept are its: that some are is said
        const alone = useDocStore.getState().message?.kind === 'info' ? [next.saved] : [];
        expect([model.held, next.held, ...alone].some(held => same(now, held))).toBe(true);
      }
      if (kind === 'saveAs' && failed && next.file === model.file) {
        // The document's own file, which the browser emptied: Save writes it again
        if (textAt(model.file) === '') expect(useDocStore.getState().dirty).toBe(true);
        await doc.save();
      }
      picksToSave = DOCS[2];
      await doc.saveAs();
      forgetKept(DOCS[2]);
      expect(heldIn(textAt(DOCS[2]) ?? '')).toEqual(now);
      expect([model.file, next.file].some(f => textAt(f) === '')).toBe(false);
      useDocStore.getState().set({ message: null });
      // Not a document: nothing here opens it
      if (textAt(model.file) === OUTSIDE) desktopDisk.files.delete(model.file);
      told.push('open C');
      await open(DOCS[2]);
      await settle();
      model = openAsModel(DOCS[2]);
      check(model);
    }
    told.push('at the end: saved, and the page reloaded');
    await doc.save();
    const file = textAt(model.file) ?? '';
    expect(same(heldIn(file), model.held)).toBe(true);
    expect(file).not.toContain(UNUSED);
    while (waiting.size) await reloadPage();
    await startPage();
    model = { ...model, saved: model.held, undo: [], redo: [] };
    check(model);
  } catch (error) {
    throw new Error(`${name}, seed ${seed}: ${told.slice(-14).join(' → ')}\n${String(error)}`);
  }
}

const streams = { ReadableStream, WritableStream, TransformStream };
beforeAll(() => {
  Object.assign(window, pickers, dialogs, streams);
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
  // The documents' links are Windows ones: elsewhere, picking the same file again changes them
  jest.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  for (const say of ['warn', 'error'] as const)
    jest.spyOn(console, say).mockImplementation(() => undefined);
});
afterAll(() => {
  for (const name of [pickers, dialogs, streams].flatMap(Object.keys))
    Reflect.deleteProperty(window, name);
  Reflect.deleteProperty(File.prototype, 'stream');
  jest.restoreAllMocks();
});

const SEEDS = Number(process.env.DOCUMENTS_SEEDS ?? 25);
const FIRST = Number(process.env.DOCUMENTS_FIRST ?? 1);
it.each(['web', 'desktop'] as const)(
  '%s: holds what the model says',
  async name => {
    const wrong: string[] = [];
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++)
      await run(name, seed, 40).catch((error: unknown) => wrong.push(String(error)));
    expect(wrong).toEqual([]);
  },
  Math.max(120_000, SEEDS * 200)
);
