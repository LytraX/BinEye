/** What a document keeps of the replies its Requests got, and what it never does (the desktop) */
import '@i18n';
import type { DialogResult } from '@shared/host/bindings';
import { createManifest, serializeManifest, type ManifestDoc } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { refWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { newRequest } from '@shared/tools/bitsmixer/projection/request';
import { BODY, HEAD, reply, stored } from '@shared/tools/bitsmixer/stored-reply-test-utils';
import { hostStorage } from '@utils/store/host-storage';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { applyHistory, flushHistory, useHistoryStore } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { factsOf } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { putAgentContent } from './agent-content';
import { compaction } from './container-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  containerOf,
  contentWith,
  disk,
  handles,
  client,
  hexOfText,
  killed,
  ops,
  resetDesktopHost,
} from './desktop-host-test-utils';
import { Documents } from './document';
import {
  addRequest,
  allWritten,
  getReply,
  manifestOf,
  readPart,
  repliesIn,
  server,
  startServer,
  stopServer,
} from './kept-replies-test-utils';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ...jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
    whenSynced: () => Promise.resolve(),
  },
}));
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: () => Promise.resolve('once') }));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const OTHER = 'C:\\Cases\\B.bitsmixer.bineye';
const TYPE = { 'Content-Type': 'text/plain' };
const WORD = 'kingfisher';
const SECRET = 'zq7Vk-blue-kettle';
const SESSION = '5f0c2b7ad9e84c1b';
let doc: Documents;

const inFile = (path = FILE) => repliesIn(disk.files.get(path));
/** Written whole in the place of the file: appended to, it would still have the old bytes */
const isAnew = () => ops.some(({ op }) => op === 'saveCommit');
const isDirty = () => useDocStore.getState().dirty;
const store = () => useSheetStore.getState();
const keep = (id: string, save: boolean) => {
  store().editRequest(id, { options: { ...newRequest().options, save } });
  flushHistory();
};

async function start(): Promise<void> {
  doc = new Documents();
  doc.start();
  await doc.flush();
}
async function reopen(path = FILE): Promise<void> {
  doc.retire();
  killed()();
  hostStorage.removeItem(BM_SESSION_KEY);
  await start();
  await doc.openPath(path);
  await doc.flush();
}

beforeEach(async () => {
  resetDesktopHost();
  startServer();
  hostStorage.removeItem(BM_SESSION_KEY);
  const chosen: DialogResult = { success: true, path: OTHER };
  Object.assign(window, { showSaveDialog: () => Promise.resolve(chosen) });
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, contentWith(serializeManifest(createManifest()), new Map()));
  approve(FILE, OTHER);
  await start();
  await doc.openPath(FILE);
});
afterEach(() => {
  doc.retire();
  stopServer();
  compaction.during = null;
  Reflect.deleteProperty(window, 'showSaveDialog');
});

describe('a reply', () => {
  it('goes with the next Save, and is no step', async () => {
    const id = addRequest();
    flushHistory();
    await doc.save();
    expect(isDirty()).toBe(false);
    const steps = useHistoryStore.getState().undo?.id;
    await getReply(id, { body: WORD, headers: TYPE });
    flushHistory();
    expect([isDirty(), useHistoryStore.getState().undo?.id]).toEqual([true, steps]);
    await doc.save();
    expect(isDirty()).toBe(false);
    expect(inFile()).toEqual({ [id]: `${WORD}${HEAD}` });
    expect(containerOf(disk.files.get(FILE) ?? '').entries.size).toBe(1);
  });

  it('is what the node has when the document is opened again, and nothing is sent', async () => {
    const id = addRequest();
    await getReply(id, { body: WORD, headers: TYPE });
    const before = factsOf(id).kept;
    await doc.save();
    server.host.sent.length = 0;
    await reopen();
    const { kept } = factsOf(id);
    expect([await readPart(id), await readPart(id, 'raw')]).toEqual([WORD, `${HEAD}${WORD}`]);
    expect(kept?.reply).toMatchObject({ status: 200, sentAt: before?.reply.sentAt });
    expect([kept?.values.reply, kept?.key]).toEqual([before?.values.reply, before?.key]);
    expect([isDirty(), server.host.sent]).toEqual([false, []]);
    // Another copy of the file reads it from there
    await doc.saveAs();
    expect(inFile(OTHER)).toEqual(inFile());
    expect(await readPart(id)).toBe(WORD);
  });

  it('that is a file for the engine is copied from there, and its files close after that', async () => {
    const id = addRequest();
    const body = WORD.repeat(10_000);
    await getReply(id, { body, headers: TYPE });
    const files = handles.size;
    const saving = doc.save();
    await getReply(id, { body: 'small', headers: TYPE });
    await saving;
    await doc.save();
    expect(inFile()).toEqual({ [id]: `small${HEAD}` });
    expect(handles.size).toBe(files - 2);
    await getReply(id, { body, headers: TYPE });
    await doc.save();
    expect(inFile()).toEqual({ [id]: `${body}${HEAD}` });
  });

  it('that comes while a save writes waits for the next one', async () => {
    const id = addRequest();
    flushHistory();
    compaction.during = () => getReply(id, { body: WORD });
    await doc.saveAs();
    expect(useDocStore.getState()).toMatchObject({ path: OTHER, dirty: true });
    expect(inFile(OTHER)).toEqual({});
    await doc.save();
    expect(Object.keys(inFile(OTHER))).toEqual([id]);
  });

  it('whose file a save is copying is whole there, though another one comes', async () => {
    const id = addRequest();
    const body = WORD.repeat(10_000);
    const showSaveDialog = async (): Promise<DialogResult> => {
      await getReply(id, { body, headers: TYPE });
      return { success: true, path: OTHER };
    };
    Object.assign(window, { showSaveDialog });
    compaction.during = () => getReply(id, { body: 'small', headers: TYPE });
    await doc.saveAs();
    expect(inFile(OTHER)).toEqual({ [id]: `${body}${HEAD}` });
  });

  it('is there after a crash, without a Save', async () => {
    const id = addRequest();
    await getReply(id, { body: WORD });
    await doc.flush();
    doc.retire();
    killed()();
    await start();
    await doc.flush();
    expect(await readPart(id)).toBe(WORD);
    expect(isDirty()).toBe(true);
    await doc.save();
    expect(Object.keys(inFile())).toEqual([id]);
  });

  it('stays when the next try fails, and goes when another comes', async () => {
    const id = addRequest();
    await getReply(id, { body: WORD });
    await doc.save();
    await getReply(id, { error: { code: 'timeout' } });
    expect([isDirty(), await readPart(id)]).toEqual([false, WORD]);
    await getReply(id, { body: 'another' });
    await doc.save();
    expect(Object.values(inFile())[0]).toMatch(/^another/);
    expect(containerOf(disk.files.get(FILE) ?? '').entries.size).toBe(1);
  });

  it.each([false, true])(
    'comes back with its node, by an undo (opened again: %s)',
    async isOpened => {
      const id = addRequest();
      await getReply(id, { body: WORD, headers: TYPE });
      await doc.save();
      if (isOpened) await reopen();
      store().removeNode(id);
      flushHistory();
      await doc.save();
      expect(inFile()).toEqual({});
      expect(disk.files.get(FILE)).not.toContain(WORD);
      applyHistory('undo');
      await doc.save();
      expect(inFile()).toEqual({ [id]: `${WORD}${HEAD}` });
      expect(await readPart(id)).toBe(WORD);
    }
  );

  it('that is removed is gone with the next Save, and no undo brings it back', async () => {
    const id = addRequest();
    await getReply(id, { body: WORD });
    await doc.save();
    doc.removeReply(id);
    expect([factsOf(id), isDirty()]).toEqual([{}, true]);
    ops.length = 0;
    await doc.save();
    expect(isAnew()).toBe(true);
    expect(disk.files.get(FILE)).not.toContain(WORD);
    applyHistory('undo');
    applyHistory('redo');
    expect(factsOf(id)).toEqual({});
  });

  it('is an agent’s to read, and its edit leaves it where it is', async () => {
    const id = addRequest();
    await getReply(id, { body: WORD });
    await doc.flush();
    const { content, entries } = doc.copyNow();
    expect(Object.keys(repliesIn(content))).toEqual([id]);
    expect(Object.keys(entries)).toHaveLength(1);
    const manifest = JSON.parse(content) as ManifestDoc;
    const edited = (nodes: unknown[]) =>
      JSON.stringify({ ...manifest, sheets: [{ ...manifest.sheets[0], nodes }] });
    const [node] = manifest.sheets[0].nodes;
    const apply = (nodes: unknown[]) =>
      putAgentContent(edited(nodes), 'Agent', {
        runtimeOf: ref => doc.runtimeOf(ref),
        forget: source => doc.forget(source),
      });
    expect(typeof apply([{ ...node, x: 400 }])).toBe('number');
    expect(store().nodes[0]).toMatchObject({ x: 400 });
    expect(store().nodes[0]).not.toHaveProperty('source');
    expect(useSourceStore.getState().sources).toEqual({});
    expect(await readPart(id)).toBe(WORD);
    expect(typeof apply([])).toBe('number');
    applyHistory('undo');
    await doc.save();
    expect(Object.keys(inFile())).toEqual([id]);
  });
});

describe('an example with a reply', () => {
  const example = (entry: Uint8Array, source: object) => {
    const value = new TextDecoder().decode(entry);
    const inline = { kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value };
    const node = { id: 'n1', type: 'request.http', kindVersion: 1, x: 0, y: 0, source: 'r' };
    const [sheet] = createManifest().sheets;
    return {
      ...createManifest(),
      sheets: [{ ...sheet, nodes: [{ ...node, request: newRequest() }] }],
      sources: [{ id: 'r', ...inline, ...source }],
    };
  };

  it('has it at once, and a Save keeps it as any other', async () => {
    const of = stored(reply());
    await doc.openExample('one', example(of.entry, { reply: of.ref.reply }));
    const [{ id }] = store().nodes;
    expect([await readPart(id), await readPart(id, 'raw')]).toEqual([BODY, `${HEAD}${BODY}`]);
    expect([factsOf(id).kept?.reply.status, isDirty()]).toEqual([200, false]);
    await doc.saveAs();
    expect(inFile(OTHER)).toEqual({ [id]: `${BODY}${HEAD}` });
    expect(await readPart(id, 'raw')).toBe(`${HEAD}${BODY}`);
  });

  it('whose bytes don’t fit its record is damaged', async () => {
    const of = stored(reply());
    await doc.openExample('one', example(of.entry.slice(1), { reply: of.ref.reply }));
    const [{ id }] = store().nodes;
    expect(factsOf(id)).toMatchObject({ saved: { unread: 'damaged' } });
    expect(factsOf(id).kept).toBeUndefined();
  });
});

describe('Keep the reply in the document, switched off', () => {
  it('no file has it, and the node has it until the document is closed', async () => {
    const id = addRequest();
    keep(id, false);
    await doc.save();
    await getReply(id, { body: WORD });
    await doc.flush();
    expect(isDirty()).toBe(false);
    await doc.save();
    expect(allWritten()).not.toContain(WORD);
    expect(await readPart(id)).toBe(WORD);
    keep(id, true);
    await doc.save();
    expect(Object.keys(inFile())).toEqual([id]);
  });

  it('one that was in the file goes with the next Save', async () => {
    const id = addRequest();
    await getReply(id, { body: WORD });
    await doc.save();
    await reopen();
    keep(id, false);
    ops.length = 0;
    await doc.save();
    expect([isAnew(), disk.files.get(FILE)?.includes(WORD)]).toEqual([true, false]);
    expect(await readPart(id)).toBe(WORD);
    ops.length = 0;
    store().editRequest(id, { method: 'PUT' });
    await doc.save();
    expect(isAnew()).toBe(false);
    applyHistory('undo');
    applyHistory('undo');
    await doc.save();
    expect(Object.keys(inFile())).toEqual([id]);
  });
});

describe('what is never in a file, nor in the working copy', () => {
  const everywhere = async (id: string) => {
    await doc.flush();
    let written = allWritten();
    await doc.save();
    written += allWritten();
    await doc.saveAs();
    store().editRequest(id, { method: 'POST' });
    await doc.flush();
    return written + allWritten();
  };
  /** As it is, and as an entry's or a patch's bytes could have it */
  const forms = (text: string) => [text, Buffer.from(text).toString('hex'), btoa(text)];

  it('a reply that a secret came back in', async () => {
    const id = addRequest();
    await getReply(id, { body: WORD });
    const control = await everywhere(id);
    await getReply(id, {
      body: `you sent ${SECRET}`,
      headers: { 'X-Echo': SECRET },
      covered: ['API_KEY'],
    });
    const written = await everywhere(id);
    expect(control).toContain(WORD);
    for (const form of forms(SECRET)) expect(written).not.toContain(form);
    expect(inFile(OTHER)).toEqual({});
    expect(await readPart(id)).toContain(SECRET);
    await reopen(OTHER);
    expect(factsOf(id)).toEqual({});
  });

  it('a redirect that one came back in: its reply is', async () => {
    const id = addRequest();
    await getReply(id, {
      body: WORD,
      redirects: [
        { headers: { Location: `/next?key=${SECRET}` }, body: SECRET, covered: ['API_KEY'] },
      ],
    });
    // The address it led to is the reply's own, where the real host names no secret
    const { kept } = factsOf(id);
    if (!kept?.toStore) throw new Error('not kept');
    expect(JSON.stringify(kept.toStore.record.redirects)).not.toContain(SECRET);
    expect(kept.toStore.record.redirects).toEqual([
      expect.objectContaining({ isCovered: true, status: 302 }),
    ]);
    expect(Buffer.from(kept.toStore.rest).toString()).not.toContain(SECRET);
  });

  it('cookies: of a reply with some the rest is', async () => {
    const id = addRequest();
    await getReply(id, { body: WORD, headers: { 'Set-Cookie': `sid=${SESSION}` } });
    const written = await everywhere(id);
    for (const form of forms(SESSION)) expect(written).not.toContain(form);
    expect(written).toContain(WORD);
    expect(inFile(OTHER)).toEqual({ [id]: WORD });
    await reopen(OTHER);
    const { kept } = factsOf(id);
    expect([await readPart(id), kept?.cookies]).toEqual([WORD, []]);
    expect(kept?.values).not.toHaveProperty('raw');
    expect(kept?.values).not.toHaveProperty('cookies');
    expect(JSON.parse(kept?.values.headers ?? '')).toEqual({ 'Set-Cookie': '(covered)' });
  });
});

describe('a file that was made up, or damaged', () => {
  const made = stored(reply());
  const request = (id: string, source: string) => ({
    ...{ id, type: 'request.http', kindVersion: 1, x: 0, y: 0, source },
    request: { ...newRequest(), address: 'https://api.example.com/items' },
  });
  async function openWith(nodes: object[], sources: object[], damaged = new Set<string>()) {
    const manifest = createManifest();
    const sheets = [{ ...manifest.sheets[0], nodes }];
    const entries = new Map([[made.ref.entry, Buffer.from(made.entry).toString('latin1')]]);
    const text = JSON.stringify({ ...manifest, sheets, sources });
    disk.files.set(FILE, contentWith(text, entries, damaged));
    await doc.openPath(FILE);
    await doc.flush();
  }

  it.each([
    ['its source isn’t there', [], 'missing'],
    ['a newer BinEye wrote it', [{ ...made.ref, reply: { version: 2, of: 'later' } }], 'newer'],
    ['it is larger than its bytes', [{ ...made.ref, size: 3 }], 'damaged'],
    ['its entry isn’t there', [{ ...made.ref, entry: 'sources/other/1.bin' }], 'missing'],
    ['its record isn’t one', [{ ...made.ref, reply: { version: 1 } }], 'damaged'],
  ])('says so and is saved as it was: %s', async (_, sources, unread) => {
    await openWith([request('req', 'reply-1')], sources);
    const facts = factsOf('req');
    expect([facts.saved?.unread, facts.kept]).toEqual([unread, undefined]);
    addRequest();
    await doc.save();
    expect(useDocStore.getState().message).toBe(null);
    const saved = manifestOf(disk.files.get(FILE));
    expect(saved.sources).toEqual(sources);
    expect(saved.sheets[0].nodes[0]).toMatchObject({ source: 'reply-1' });
    await getReply('req', { body: WORD });
    await doc.save();
    expect(repliesIn(disk.files.get(FILE))).toEqual({
      req: expect.stringContaining(WORD) as string,
    });
  });

  it('a reply that comes while the saved one is read stays', async () => {
    const read = client.readInputBytes;
    const reading = jest.spyOn(client, 'readInputBytes').mockImplementationOnce(async (...args) => {
      await getReply('req', { body: WORD });
      return read(...args);
    });
    await openWith([request('req', 'reply-1')], [made.ref]);
    reading.mockRestore();
    expect(await readPart('req')).toBe(WORD);
  });

  it('two Requests that name one reply have it each, and one of them alone gets another', async () => {
    await openWith([request('a', 'reply-1'), request('b', 'reply-1')], [made.ref]);
    expect([await readPart('a'), await readPart('b')]).toEqual([BODY, BODY]);
    await getReply('a', { body: WORD });
    await doc.save();
    expect(inFile()).toMatchObject({ b: `${BODY}${HEAD}` });
    expect(inFile().a).toMatch(WORD);
    await reopen();
    expect([await readPart('a'), await readPart('b')]).toEqual([WORD, BODY]);
  });

  it('an Input that names a reply is an Input, and a source that is no reply none', async () => {
    const input = { id: 'n1', type: 'input', x: 0, y: 0, source: 'reply-1' };
    const { reply: _reply, ...plain } = { ...made.ref, id: 'src-1' };
    void _reply;
    await openWith([input, request('a', 'reply-1'), request('b', 'src-1')], [made.ref, plain]);
    expect(useSourceStore.getState().sources).toMatchObject({ 'reply-1': { state: 'ready' } });
    expect(await readPart('a')).toBe(BODY);
    await doc.saveAs();
    const ids = manifestOf(disk.files.get(OTHER)).sources.map(({ id }) => id);
    expect([ids.length, new Set(ids).size]).toEqual([3, 3]);
    expect(containerOf(disk.files.get(OTHER) ?? '').entries.size).toBe(1);
    expect(factsOf('b')).toMatchObject({ saved: { source: 'src-1' } });
    expect(factsOf('b').saved).not.toHaveProperty('unread');
    expect(factsOf('b').kept).toBeUndefined();
    const edited = refWithPatch(made.ref, [{ at: 0, delete: 1, hex: '' }], made.ref.size - 1);
    expect(edited).not.toHaveProperty('reply');
    doc.removeReply('a');
    addRequest();
    await doc.save();
    const [first, , third] = manifestOf(disk.files.get(OTHER)).sheets[0].nodes;
    expect([first, third]).toEqual([
      expect.objectContaining({ source: 'reply-1' }),
      expect.objectContaining({ source: 'src-1' }),
    ]);
  });

  it('bytes that changed in the file are said of the node, and are no Input’s', async () => {
    await openWith([request('req', 'reply-1')], [made.ref], new Set([made.ref.entry]));
    await doc.checks.known([made.ref]);
    expect(await readPart('req')).toBe(BODY);
    store().addNode({ kind: 'input' }, { x: 0, y: 300 });
    const [source] = Object.keys(useSourceStore.getState().sources);
    setTyped(source, hexOfText(`${BODY}${HEAD}`), 'text');
    await doc.save();
    expect(useSourceStore.getState().sources[source].ref).toMatchObject({ mode: 'inline' });
    expect(containerOf(disk.files.get(FILE) ?? '').damaged.size).toBe(1);
  });
});
