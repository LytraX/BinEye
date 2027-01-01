/**
 * Numbers linked to values of Words documents, on the desktop: the documents are read by the rules
 * of linked files, an arriving value is no edit, a save writes it, and a link that can't be read
 * leaves the last value. The host is played (desktop-host-test-utils.ts).
 */
import '@i18n';
import { parseManifest, serializeManifest, type ManifestDoc } from '@shared/format/bitsmixer';
import { isLinkedNumber, linkedFileKey } from '@shared/tools/bitsmixer/links/words-link';
import type { NumberInputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { hostStorage } from '@utils/store/host-storage';
import { applyHistory, flushHistory, useHistoryStore } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { provideOpenWords } from '@features/tools/open-words';
import { parseDocument } from '@shared/format/words';
import { documentValues } from '@shared/tools/words/document-values';
import { linkAnswer, shownNumber, useLinkedValues } from '@/bitsmixer/stores/linked-values';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { collapse } from '@/bitsmixer/stores/chain-actions';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { goTo, openInstance } from '@/bitsmixer/stores/open-chain';
import { sheetCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-nodes';
import { pasteNodes } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-nodes';
import type * as DesktopHost from './desktop-host-test-utils';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import {
  approve,
  busy,
  client,
  disk,
  leadsTo,
  notAllowed,
  ops,
  picked,
  resetDesktopHost,
} from './desktop-host-test-utils';
import * as documentModule from './document';
import { putAgentContent } from './agent-content';
import {
  allowDocument,
  breakLink,
  checkLinkedDocuments,
  chooseWordsFile,
  dontReadDocument,
  linkNumber,
  locateDocument,
} from './words-links';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@features/examples', () => ({ readExampleDocument: jest.fn() }));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));

const DOC = 'C:\\Cases\\plan.bitsmixer.bineye';
const WORDS = 'C:\\Cases\\keys.words.bineye';
const at = { x: 0, y: 0 };

/** A Words document whose one sheet has these Numbers of 8 bits (null: a division by zero) */
function words(numbers: Record<string, number | null>, name = 'Key length'): string {
  const nodes = Object.entries(numbers).map(([id, value]) =>
    value === null
      ? { ...at, id, type: 'operation', operation: 'div', name }
      : { ...at, id, type: 'number', refId: null, int: `0x${value.toString(16)}`, name }
  );
  const wide = { intResolution: 8, signMap: {} };
  const sheet = { id: 's', displayName: 'Keys', type: 'calculator', zoom: 1, pan: at };
  return JSON.stringify({
    ...{ tool: 'words', version: 2 },
    sheets: [{ ...sheet, nodes: nodes.map(n => ('int' in n ? { ...n, ...wide } : n)), edges: [] }],
  });
}

const link = (value = '32', node = 'key') => ({
  ...{ kind: 'words', name: 'keys.words.bineye', path: { relative: 'keys.words.bineye' } },
  ...{ sheet: 's', node, port: 'output', label: 'Key length', value },
});
const numberDoc = (id: string, more: object = {}) => ({
  ...{ ...at, id, type: 'numberInput', text: '32', bits: 8, signed: false, widthChosen: true },
  link: link(),
  ...more,
});
function plan(nodes: object[] = [numberDoc('n1')]): string {
  const sheet = { id: 'sheet-1', displayName: 'Sheet 1', zoom: 1, pan: at, nodes, edges: [] };
  const m = parseManifest(
    JSON.stringify({
      ...{ tool: 'bitsmixer', version: 1, id: 'doc-0123456789abcdef0123456789abcdef' },
      ...{ activeSheet: 'sheet-1', sheets: [sheet], sources: [] },
    })
  );
  if (!m.success) throw new Error('the test document');
  return serializeManifest(m.manifest);
}

let doc: documentModule.Documents;
/** The reads that were asked for are done */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0));
  flushHistory();
}
async function open(path = DOC): Promise<void> {
  approve(path);
  await doc.openPath(path, true);
  await settle();
}
const node = (id = 'n1') =>
  useSheetStore.getState().nodes.find(n => n.id === id) as NumberInputNode;
const shown = (id?: string) => shownNumber(node(id))?.text ?? null;
const state = (id?: string) => {
  const number = node(id);
  return isLinkedNumber(number) ? linkAnswer(number).state : 'not linked';
};
const key = () => Object.keys(useLinkedValues.getState().documents)[0];
const savedNode = (path = DOC, id = 'n1') =>
  (JSON.parse(disk.files.get(path) ?? '{}') as ManifestDoc).sheets[0].nodes.find(
    n => n.id === id
  ) as unknown as NumberInputNode;
const steps = () => useHistoryStore.getState();
/** Another program writes the document, and the window gets the focus */
async function wordsNow(text: string | null, path = WORDS): Promise<void> {
  if (text === null) disk.files.delete(path);
  else disk.files.set(path, text);
  disk.times.set(path, (disk.times.get(path) ?? 0) + 1000);
  await checkLinkedDocuments();
}

beforeEach(async () => {
  jest.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  resetDesktopHost();
  hostStorage.keys().forEach(k => hostStorage.removeItem(k));
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  if (doc) doc.retire();
  doc = new documentModule.Documents();
  Object.assign(documentModule, { documents: doc });
  doc.start();
  await settle();
  disk.files.set(WORDS, words({ key: 32 }));
  disk.files.set(DOC, plan());
});

describe('a document with a Number linked to Words', () => {
  it('shows the value of now, which is no edit and which Save writes', async () => {
    disk.files.set(WORDS, words({ key: 48 }, 'Key size'));
    await open();
    expect([state(), shown()]).toEqual(['ready', '48']);
    expect(node().text).toBe('32');
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: true });
    expect(steps().undo).toBeUndefined();

    await doc.save();
    expect(savedNode()).toMatchObject({
      text: '48',
      link: {
        ...{ value: '48', label: 'Key size' },
        path: { relative: 'keys.words.bineye', absolute: WORDS },
      },
    });
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: false });
  });

  it('offers no save when the value is the one it had', async () => {
    await open();
    expect(shown()).toBe('32');
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: false });
  });

  it('follows the file when the window gets the focus, with no Reload', async () => {
    await open();
    await wordsNow(words({ key: 200 }));
    expect([state(), shown()]).toEqual(['ready', '200']);
    const reads = ops.filter(({ read }) => read).length;
    await checkLinkedDocuments();
    expect(ops.filter(({ read }) => read)).toHaveLength(reads);
  });

  it('keeps the last value, also the newest read, while the file is gone, and finds it again', async () => {
    await open();
    await wordsNow(words({ key: 200 }));
    await wordsNow(null);
    expect([state(), shown()]).toEqual(['missing', '200']);
    await doc.save();
    expect(savedNode()).toMatchObject({ text: '200', link: { value: '200' } });
    await wordsNow(words({ key: 7 }));
    expect([state(), shown()]).toEqual(['ready', '7']);
  });

  it('reads nothing before Allow, nor after Don’t read, and asks for Allow alone', async () => {
    disk.files.set(WORDS, words({ key: 48 }));
    notAllowed.add(WORDS);
    await open();
    expect([state(), shown()]).toEqual(['awaiting-approval', '32']);
    dontReadDocument(key());
    const asked = ops.length;
    await checkLinkedDocuments();
    expect([state(), shown(), ops.length]).toEqual(['awaiting-approval', '32', asked]);
    await allowDocument(key());
    expect([state(), shown()]).toEqual(['ready', '48']);
  });

  it('has no value where the calculation gives none, and the last one is kept', async () => {
    await open();
    await wordsNow(words({ key: null }));
    expect([state(), shown()]).toEqual(['none', null]);
    await doc.save();
    expect(savedNode()).toMatchObject({ text: '32', link: { value: '32' } });
    await wordsNow(words({ key: 5 }));
    expect(shown()).toBe('5');
  });

  it('says that its node is gone, and that a file is no Words document or can’t be read', async () => {
    await open();
    await wordsNow(words({ other: 1 }));
    expect([state(), shown()]).toEqual(['gone', '32']);
    await wordsNow('{"tool":"bitsmixer"}');
    expect([state(), shown()]).toEqual(['error', '32']);
    busy.set(WORDS, 'denied');
    await wordsNow(words({ key: 5 }));
    expect([state(), shown()]).toEqual(['blocked', '32']);
  });

  it('is found beside the document after both were moved, and in full after a Save As elsewhere', async () => {
    const moved = 'E:\\Αρχεία\\my plan.bitsmixer.bineye';
    disk.files.set('E:\\Αρχεία\\keys.words.bineye', words({ key: 64 }));
    disk.files.set(moved, plan());
    disk.files.delete(WORDS);
    await open(moved);
    expect([state(), shown()]).toEqual(['ready', '64']);

    (globalThis as { showSaveDialog?: unknown }).showSaveDialog = () => picked('D:\\Out\\p.bineye');
    disk.files.set('D:\\Out\\keys.words.bineye', words({ key: 1 }));
    await doc.saveAs();
    await checkLinkedDocuments();
    expect(shown()).toBe('64');
    expect(savedNode('D:\\Out\\p.bineye').link?.path).toMatchObject({
      absolute: 'E:\\Αρχεία\\keys.words.bineye',
    });
    expect(savedNode('D:\\Out\\p.bineye').link?.path?.relative).toBeUndefined();
  });

  const elsewhere = 'D:\\Out\\p.bitsmixer.bineye';
  const beside = 'D:\\Out\\keys.words.bineye';
  /** Save As into another folder, where another file has the linked one's name */
  async function savedElsewhere() {
    (globalThis as { showSaveDialog?: unknown }).showSaveDialog = () => picked(elsewhere);
    disk.files.set(beside, words({ key: 1 }));
    await doc.saveAs();
    return savedNode(elsewhere).link?.path;
  }

  it('never leads to a file beside its new place that nobody chose: one that waits for Allow', async () => {
    notAllowed.add(WORDS);
    await open();
    const path = await savedElsewhere();
    expect([path?.relative, path?.absolute]).toEqual([undefined, WORDS]);
    disk.files.set(WORDS, words({ key: 48 }));
    await allowDocument(key());
    expect([state(), shown()]).toEqual(['ready', '48']);
  });

  it('leads to the file that waits for Allow, and not to where its full path once led', async () => {
    notAllowed.add(WORDS);
    const path = { relative: 'keys.words.bineye', absolute: 'C:\\Old\\keys.words.bineye' };
    disk.files.set(DOC, plan([numberDoc('n1', { link: { ...link(), path } })]));
    await open();
    expect(state()).toBe('awaiting-approval');
    expect((await savedElsewhere())?.absolute).toBe(WORDS);
  });

  it('nor one that is missing, by its full path or by the folder it was saved in', async () => {
    disk.files.delete(WORDS);
    const full = { ...link(), path: { relative: 'keys.words.bineye', absolute: WORDS } };
    disk.files.set(DOC, plan([numberDoc('n1'), numberDoc('n2', { link: full })]));
    await open();
    await savedElsewhere();
    for (const id of ['n1', 'n2']) {
      const { path } = savedNode(elsewhere, id).link ?? {};
      expect([path?.relative, path?.absolute]).toEqual([undefined, WORDS]);
    }
  });

  it('keeps its path as it was where it isn’t read and the folder is the same', async () => {
    notAllowed.add(WORDS);
    disk.files.delete(WORDS);
    await open();
    await doc.save();
    expect(savedNode().link?.path).toEqual({ relative: 'keys.words.bineye' });
  });

  it('is saved by the way to it, not by where that leads', async () => {
    const [mapped, onDrive] = ['W:\\plan.bitsmixer.bineye', 'W:\\keys.words.bineye'];
    disk.files.set(mapped, plan());
    leadsTo.set(onDrive, WORDS);
    await open(mapped);
    expect(state()).toBe('ready');
    await doc.save();
    expect(savedNode(mapped).link?.path).toMatchObject({
      ...{ relative: 'keys.words.bineye', absolute: onDrive },
    });
  });

  it('follows what is typed in Words, which has the file open by another way to it', async () => {
    const [mapped, onDrive] = ['W:\\plan.bitsmixer.bineye', 'W:\\keys.words.bineye'];
    const share = '\\\\nas\\cases\\keys.words.bineye';
    disk.files.set(mapped, plan());
    disk.files.set(share, words({ key: 32 }));
    leadsTo.set(onDrive, share);
    const typed = parseDocument(words({ key: 99 }));
    if (!typed.success) throw new Error('the test document');
    const values = documentValues(typed.document.sheets);
    const inWords = { name: 'keys.words.bineye', path: share, values, show: () => true };
    provideOpenWords({ read: () => inWords, subscribe: () => undefined });
    try {
      await open(mapped);
      expect([state(), shown()]).toEqual(['ready', '99']);
    } finally {
      provideOpenWords({ read: () => null, subscribe: () => undefined });
    }
  });

  it('offers Save again when a value arrives while the document is saved', async () => {
    await open();
    disk.files.set(WORDS, words({ key: 48 }));
    disk.times.set(WORDS, 5000);
    const { docSave } = client;
    let check: unknown;
    jest.spyOn(client, 'docSave').mockImplementationOnce((into, spec) => {
      check = checkLinkedDocuments();
      return docSave(into, spec);
    });
    await doc.save();
    await check;
    await settle();
    const isWritten = savedNode().text === shown();
    expect(shown()).toBe('48');
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: !isWritten });
    expect(isWritten).toBe(false);
  });

  it('takes the newest reading, also when an older one comes after it', async () => {
    disk.files.set(WORDS, words({ key: 48 }));
    await open();
    type Host = (req: Record<string, unknown>) => Promise<unknown>;
    const host = globalThis as unknown as { __bmDocFile: Host };
    const prompt = host.__bmDocFile;
    let release: () => void = () => undefined;
    const later = new Promise<void>(resolve => (release = resolve));
    host.__bmDocFile = async req => {
      const reply = await prompt(req);
      if (req.read) {
        host.__bmDocFile = prompt;
        await later;
      }
      return reply;
    };
    const older = wordsNow(words({ key: 49 }));
    await settle();
    await wordsNow(words({ key: 50 }));
    release();
    await older;
    expect(shown()).toBe('50');
  });

  it('is read too when an agent brings the link into the open document', async () => {
    disk.files.set(WORDS, words({ key: 48 }));
    disk.files.set(DOC, plan([numberDoc('n1', { link: undefined })]));
    await open();
    expect([state(), Object.keys(useLinkedValues.getState().documents)]).toEqual([
      'not linked',
      [],
    ]);
    putAgentContent(plan(), 'Agent', {
      runtimeOf: ref => doc.runtimeOf(ref),
      forget: source => doc.forget(source),
    });
    await settle();
    expect([state(), shown()]).toEqual(['ready', '48']);
  });

  it('reads one document once for all its Numbers', async () => {
    disk.files.set(WORDS, words({ key: 48, other: 5 }));
    const nodes = [
      numberDoc('n1'),
      numberDoc('n2'),
      numberDoc('n3', { link: link('32', 'other') }),
    ];
    disk.files.set(DOC, plan(nodes));
    await open();
    expect([shown('n1'), shown('n2'), shown('n3')]).toEqual(['48', '48', '5']);
    expect(ops.filter(({ read }) => read)).toHaveLength(1);
  });
});

describe('the user’s actions on a link', () => {
  const open1 = (path: string) =>
    ((globalThis as { showOpenDialog?: unknown }).showOpenDialog = () => picked(path));

  async function linkTo(id: string, path = WORDS): Promise<void> {
    open1(path);
    const file = await chooseWordsFile();
    if (!file || file === 'notWords') throw new Error('no document');
    await linkNumber(id, file, file.values.list()[0].values[0]);
    await settle();
  }

  it('make one, which undo and redo take back and make again, with the value of now', async () => {
    disk.files.set(
      DOC,
      plan([numberDoc('n1', { link: undefined, text: '9', widthChosen: false })])
    );
    await open();
    await linkTo('n1');
    expect(node().link).toMatchObject({
      kind: 'words',
      name: 'keys.words.bineye',
      label: 'Key length',
    });
    expect([state(), shown()]).toEqual(['ready', '32']);

    await wordsNow(words({ key: 48 }));
    expect(shown()).toBe('48');
    applyHistory('undo');
    expect([state(), node().text]).toEqual(['not linked', '9']);
    applyHistory('redo');
    expect([state(), shown()]).toEqual(['ready', '48']);
  });

  it('break it: an ordinary Number with the last value', async () => {
    await open();
    await wordsNow(words({ key: 48 }));
    const linked = node();
    if (isLinkedNumber(linked)) breakLink(linked);
    expect(node()).toMatchObject({ text: '48', bits: 8 });
    expect(node().link).toBeUndefined();
    await wordsNow(words({ key: 5 }));
    expect(shown()).toBe('48');
    applyHistory('undo');
    expect([state(), shown()]).toEqual(['ready', '5']);
  });

  it('read a file that is chosen by hand, though it wasn’t to be read before', async () => {
    const full = { ...link(), path: { absolute: WORDS, platform: 'windows' } };
    disk.files.set(DOC, plan([numberDoc('n1', { link: full })]));
    notAllowed.add(WORDS);
    await open();
    dontReadDocument(key());
    await linkTo('n1');
    expect([state(), shown()]).toEqual(['ready', '32']);
  });

  it('locate it: every Number of the document follows, in one step', async () => {
    disk.files.set(DOC, plan([numberDoc('n1'), numberDoc('n2')]));
    await open();
    await wordsNow(null);
    const elsewhere = 'F:\\Backup\\old keys.bineye';
    disk.files.set(elsewhere, words({ key: 77 }));
    open1(elsewhere);
    const before = node().link && linkedFileKey(node().link as never);
    await locateDocument(before as string);
    await settle();
    expect([shown('n1'), shown('n2'), state('n2')]).toEqual(['77', '77', 'ready']);
    expect(node('n2').link?.name).toBe('old keys.bineye');
    applyHistory('undo');
    expect([state('n1'), state('n2')]).toEqual(['missing', 'missing']);
  });

  it('locate it in a file without the value: the number it showed last stays', async () => {
    await open();
    await wordsNow(words({ key: 51 }));
    await wordsNow(null);
    const elsewhere = 'F:\\Backup\\old keys.bineye';
    disk.files.set(elsewhere, words({ another: 77 }));
    open1(elsewhere);
    await locateDocument(key());
    await settle();
    expect([shown(), state()]).toEqual(['51', 'gone']);
  });

  it('refuse a file that isn’t a Words document', async () => {
    disk.files.set('C:\\x.bineye', 'PK..');
    open1('C:\\x.bineye');
    expect(await chooseWordsFile()).toBe('notWords');
  });
});

describe('a copied Number', () => {
  const ELSEWHERE = 'C:\\Else\\other.bitsmixer.bineye';
  /** Pasted from what was put on the clipboard; its id */
  async function paste(text: string): Promise<string> {
    await pasteNodes(text, () => ({ x: 300, y: 0 }));
    await settle();
    return useSheetStore.getState().selected[0];
  }
  beforeEach(async () => {
    disk.files.set(WORDS, words({ key: 48 }));
    await open();
  });

  it('stays linked, with the number shown when it was copied, cut or duplicated', async () => {
    const isCopy = (id: string) => {
      expect(node(id)).toMatchObject({ text: '48', link: { value: '48' } });
      expect([state(id), shown(id)]).toEqual(['ready', '48']);
    };
    const pasted = await paste(sheetCopies.copy(['n1']));
    expect(pasted).not.toBe('n1');
    isCopy(pasted);
    sheetCopies.duplicate(['n1']);
    await settle();
    isCopy(useSheetStore.getState().selected[0]);
    const text = sheetCopies.copy(['n1']);
    sheetCopies.remove(['n1']);
    isCopy(await paste(text));
  });

  it('is allowed anew in another document, and never led to a file beside that one', async () => {
    const text = sheetCopies.copy(['n1']);
    disk.files.set(ELSEWHERE, plan([]));
    disk.files.set('C:\\Else\\keys.words.bineye', words({ key: 99 }));
    disk.files.set(WORDS, words({ key: 50 }));
    notAllowed.add(WORDS);
    await open(ELSEWHERE);
    const id = await paste(text);
    expect([state(id), shown(id)]).toEqual(['awaiting-approval', '48']);
    expect(node(id).link?.path).toEqual({
      ...{ relative: '../Cases/keys.words.bineye', absolute: WORDS, platform: 'windows' },
    });
    await allowDocument(key());
    expect([state(id), shown(id)]).toEqual(['ready', '50']);
  });

  it('is an ordinary one in a chain, which keeps nothing of the link', async () => {
    const text = sheetCopies.copy(['n1']);
    const op = useSheetStore
      .getState()
      .addNode({ kind: 'op', op: 'bytes.order.reverse' }, { x: 300, y: 300 });
    expect(collapse([op])).toBe(true);
    goTo(0);
    const chain = useSheetStore.getState().nodes.find(n => n.kind === 'chain');
    expect(openInstance(chain?.id ?? '')).toBe(true);
    const id = await paste(text);
    expect(node(id)).toMatchObject({ kind: 'input.number', text: '48', bits: 8 });
    expect(node(id)).not.toHaveProperty('link');
    expect(node(id)).not.toHaveProperty('extra');
    goTo(0);
    expect(JSON.stringify(useChainsStore.getState().versions)).not.toContain('keys.words');
  });
});
