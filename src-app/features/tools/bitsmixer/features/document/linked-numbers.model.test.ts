/**
 * Seeded model test: Numbers linked to values of two Words documents, while both tools' documents
 * are changed, undone, saved, closed and replaced in any order, and other programs write the files.
 * The model works out what each Number shows from what is open in Words and what the files hold;
 * nothing old may stay. The host is played (desktop-host-test-utils.ts), Words' stores are its own.
 */
import '@i18n';
import {
  parseDocument,
  serializeDocument,
  type CalculatorSheetV2,
  type DocumentV2,
  type NodeV2,
  type NumberNodeV2,
  type SheetV2,
} from '@shared/format/words';
import { parseManifest, serializeManifest, type ManifestDoc } from '@shared/format/bitsmixer';
import {
  isLinkedNumber,
  linkedFileKey,
  linkedValueKey,
  type LinkedNumberNode,
} from '@shared/tools/bitsmixer/links/words-link';
import type { NumberInputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { createCalculatorSheet, createNumberSheet } from '@shared/tools/words/edit/sheets';
import { hostStorage } from '@utils/store/host-storage';
import '@features/tools/words/open-values';
import { openWords } from '@features/tools/open-words';
import * as words from '@/words/stores';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { shownNumber, useLinkedValues } from '@/bitsmixer/stores/linked-values';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type * as DesktopHost from './desktop-host-test-utils';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { approve, disk, leadsTo, picked, resetDesktopHost } from './desktop-host-test-utils';
import * as documentModule from './document';
import {
  breakLink,
  checkLinkedDocuments,
  chooseWordsFile,
  linkNumber,
  type WordsFile,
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

const PLANS = ['C:\\Cases\\plan.bitsmixer.bineye', 'C:\\Cases\\second.bitsmixer.bineye'];
const FILES = ['C:\\Cases\\keys.words.bineye', 'C:\\Cases\\other.words.bineye'];
const NUMBERS = ['n1', 'n2', 'n3'];
const at = { x: 0, y: 0 };

/** Two numbers, their quotient, and a number sheet that a node of the calculator shows */
function wordsDocument(rng: Rng): string {
  const number = (id: string): NodeV2 => ({
    ...{ ...at, id, type: 'number', refId: null, int: BigInt(rng.int(200)) },
    ...{ intResolution: 8, signMap: {} },
  });
  const wire = (from: string, port: string) => ({
    ...{ id: from, from: { node: from, port: 'output' }, to: { node: 'q', port } },
  });
  const nodes: NodeV2[] = [
    ...[number('a'), number('b')],
    { ...at, id: 'q', type: 'operation', operation: 'div' },
    { ...at, id: 'l', type: 'number', refId: 'ns' },
  ];
  const edges = [wire('a', 'input-a'), wire('b', 'input-b')];
  return serializeDocument({
    ...{ tool: 'words', version: 2 },
    sheets: [
      { ...createCalculatorSheet('s', 'Keys'), nodes, edges },
      { ...createNumberSheet('ns', 'Total'), int: BigInt(rng.int(200)) },
    ],
  });
}

function parsedWords(text: string): DocumentV2 {
  const parsed = parseDocument(text);
  if (!parsed.success) throw new Error(`not a Words document: ${text}`);
  return parsed.document;
}

/** The model's own reading of a document: a number, null without one, `gone` without the place */
function valueIn(sheets: readonly SheetV2[], at: string, id?: string): string | null | 'gone' {
  const sheet = sheets.find(sheet => sheet.id === at);
  if (sheet?.type === 'number') return sheet.int.toString();
  const node = sheet?.nodes.find(node => node.id === id);
  if (!sheet || !node) return 'gone';
  if (node.id === 'q') {
    const [a, b] = ['input-a', 'input-b'].map(port => {
      const wire = sheet.edges.find(({ to }) => to.node === 'q' && to.port === port);
      const value = wire && valueIn(sheets, at, wire.from.node);
      return value === undefined || value === 'gone' ? null : value;
    });
    return a === null || b === null || b === '0' ? null : (BigInt(a) / BigInt(b)).toString();
  }
  const { refId, int } = node as NumberNodeV2 & { int?: bigint };
  if (refId === null) return String(int);
  const linked = valueIn(sheets, refId);
  return linked === 'gone' ? null : linked;
}

function plan(path: string): string {
  const nodes = NUMBERS.map((id, k) => ({
    ...{ ...at, id, type: 'numberInput', text: String(k + 1), bits: 8 },
    ...{ signed: false, widthChosen: true },
  }));
  const sheet = { id: 'sheet-1', displayName: 'Sheet 1', zoom: 1, pan: at, nodes, edges: [] };
  const parsed = parseManifest(
    JSON.stringify({
      ...{ tool: 'bitsmixer', version: 1, activeSheet: 'sheet-1', sheets: [sheet], sources: [] },
      id: `doc-${String(PLANS.indexOf(path)).repeat(32)}`,
    })
  );
  if (!parsed.success) throw new Error('the test document');
  return serializeManifest(parsed.manifest);
}

let doc: documentModule.Documents;
let clock = 1;
const settle = async () => {
  await jest.advanceTimersByTimeAsync(700);
  flushHistory();
  await jest.advanceTimersByTimeAsync(0);
};

function write(path: string, text: string | null): void {
  if (text === null) disk.files.delete(path);
  else disk.files.set(path, text);
  disk.times.set(path, ++clock * 1000);
}

/** Windows' other ways to a file: letters of another case, and a drive that stands for a folder */
const aliases = (path: string) => [path, path.toUpperCase(), path.replace('C:\\Cases', 'W:')];
const realOf = (path: string) =>
  FILES.find(file => aliases(file).includes(path)) ?? (disk.files.has(path) ? path : undefined);

const plans = () => useSheetStore.getState().nodes as NumberInputNode[];
const linked = () => plans().filter(isLinkedNumber);
const wordsPath = () => {
  const path = openWords()?.path;
  return path ? realOf(path) : undefined;
};

class Model {
  /** What BitsMixer saw of a value last, while its document is open */
  last = new Map<string, string>();
  /** The links whose file BitsMixer has read: only such a one can be known as Words' */
  read = new Set<string>();

  fileOf({ link }: LinkedNumberNode): string {
    return FILES.find(file => file.endsWith(`\\${link.name.toLowerCase()}`)) as string;
  }
  /** What its file or Words says of a link now */
  truth(node: LinkedNumberNode): string | null | 'gone' {
    const file = this.fileOf(node);
    const text = disk.files.get(file);
    const key = linkedFileKey(node.link);
    if (text !== undefined) this.read.add(key);
    const document =
      wordsPath() === file && this.read.has(key)
        ? words.useDocumentStore.getState().getDocument()
        : text === undefined
          ? null
          : parsedWords(text);
    return document ? valueIn(document.sheets, node.link.sheet, node.link.node) : 'gone';
  }
  expected(node: LinkedNumberNode): string | null {
    const truth = this.truth(node);
    const key = linkedValueKey(node.link);
    if (truth !== 'gone' && truth !== null) this.last.set(key, truth);
    return truth === 'gone' ? this.lastOf(node) : truth;
  }
  lastOf = (node: LinkedNumberNode) => this.last.get(linkedValueKey(node.link)) ?? node.text;
}

const edit = (change: (store: ReturnType<typeof words.useDocumentStore.getState>) => void) => {
  change(words.useDocumentStore.getState());
  words.flushHistory();
};

/** Words' steps: none waits for BitsMixer */
const wordsSteps: Record<string, (rng: Rng) => void> = {
  open(rng) {
    const file = rng.pick(FILES);
    const text = disk.files.get(file);
    if (text === undefined) return;
    const path = rng.pick(aliases(file));
    words.openDocument(parsedWords(text), { name: file.slice(9), path });
  },
  type(rng) {
    const id = rng.pick(['a', 'b']);
    const int = BigInt(rng.weighted([[0, 1] as const, [rng.int(200), 3] as const]));
    if (nodeOf(id)) edit(store => store.setNumberNodeValue('s', id, { int }));
  },
  drag(rng) {
    for (let i = 0; i < 20; i++)
      if (nodeOf('a'))
        edit(store => store.setNumberNodeValue('s', 'a', { int: BigInt(rng.int(200)) }));
  },
  numberSheet(rng) {
    if (sheetOf('ns')) edit(store => store.setNumberValue('ns', BigInt(rng.int(200))));
  },
  name(rng) {
    if (nodeOf('a')) edit(store => store.setNodeName('s', 'a', `Name ${rng.int(9)}`));
    if (sheetOf('ns')) words.renameSheet('ns', `Total ${rng.int(9)}`);
    words.flushHistory();
  },
  removeNode(rng) {
    const id = rng.pick(['a', 'q', 'l']);
    if (nodeOf(id)) edit(store => store.removeNode('s', id));
  },
  removeSheet(rng) {
    const id = rng.pick(['s', 'ns']);
    if (sheetOf(id)) words.removeSheet(id);
    words.flushHistory();
  },
  undo: () => words.applyHistory('undo'),
  redo: () => words.applyHistory('redo'),
  save() {
    const { file } = words.useViewStateStore.getState();
    const real = wordsPath();
    if (!file || !real) return;
    write(real, serializeDocument(words.useDocumentStore.getState().getDocument()));
    words.markSaved({ ...file });
  },
  saveAs(rng) {
    if (!openWords()) return;
    const path = rng.pick(FILES);
    write(path, serializeDocument(words.useDocumentStore.getState().getDocument()));
    words.markSaved({ name: path.slice(9), path });
  },
  close: () => words.closeDocument(),
  fresh: () => words.newDocument('calculator'),
};
const sheetOf = (id: string) => words.useDocumentStore.getState().sheets[id];
const nodeOf = (id: string) =>
  (sheetOf('s') as CalculatorSheetV2 | undefined)?.nodes.some(node => node.id === id);

/** Steps of BitsMixer and of other programs; each starts from settled documents and ends so */
const steps: Record<string, (rng: Rng, model: Model) => Promise<void>> = {
  async link(rng, model) {
    const words = openWords();
    let file: WordsFile;
    if (words?.path && rng.int(2)) {
      file = { name: words.name, path: words.path, values: words.values, open: true };
    } else {
      const path = rng.pick(FILES);
      if (!disk.files.has(path)) return;
      Object.assign(globalThis, { showOpenDialog: () => picked(path) });
      file = (await chooseWordsFile()) as WordsFile;
    }
    const values = file.values.list().flatMap(sheet => sheet.values);
    if (!values.length) return;
    const id = rng.pick(NUMBERS);
    const chosen = rng.pick(values);
    if (!chosen.value) return;
    await linkNumber(id, file, chosen);
    for (const node of linked().filter(node => node.id === id))
      model.last.set(linkedValueKey(node.link), node.text);
  },
  breakIt(rng, model) {
    const nodes = linked();
    if (!nodes.length) return Promise.resolve();
    const node = rng.pick(nodes);
    const number = model.expected(node) ?? model.lastOf(node);
    breakLink(node);
    const now = plans().find(({ id }) => id === node.id);
    expect([now?.link, now?.text]).toEqual([undefined, number]);
    return Promise.resolve();
  },
  undo: () => Promise.resolve(applyHistory('undo')).then(() => undefined),
  redo: () => Promise.resolve(applyHistory('redo')).then(() => undefined),
  async save(_, model) {
    const numbers = linked().map(node => [node.id, model.expected(node) ?? model.lastOf(node)]);
    const { path } = useDocStore.getState();
    await doc.save();
    await settle();
    const file = JSON.parse(disk.files.get(path as string) as string) as ManifestDoc;
    const written = file.sheets[0].nodes as unknown as NumberInputNode[];
    for (const [id, text] of numbers)
      expect(written.find(node => node.id === id)).toMatchObject({ text, link: { value: text } });
    expect(useDocStore.getState()).toMatchObject({ dirty: false, viewChanged: false });
  },
  async reopen(rng, model) {
    await steps.save(rng, model);
    await openPlan(rng.pick(PLANS), model);
  },
  async outside(rng) {
    write(rng.pick(FILES), rng.int(4) ? wordsDocument(rng) : null);
    await checkLinkedDocuments();
  },
};

async function openPlan(path: string, model: Model): Promise<void> {
  approve(path);
  await doc.openPath(path, true);
  await settle();
  model.last.clear();
  model.read.clear();
}

beforeEach(async () => {
  jest.useFakeTimers();
  resetDesktopHost();
  for (const file of FILES) for (const alias of aliases(file)) leadsTo.set(alias, file);
  hostStorage.keys().forEach(k => hostStorage.removeItem(k));
  words.closeDocument();
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  Object.assign(globalThis, {
    lookForFile: (path: string) => {
      const real = realOf(path);
      return Promise.resolve(
        real && disk.files.has(real)
          ? { success: true, path: real }
          : { success: false, error: 'file-not-found' }
      );
    },
    approveRecent: (path: string) => Promise.resolve(approve(path)),
  });
  if (doc) doc.retire();
  doc = new documentModule.Documents();
  Object.assign(documentModule, { documents: doc });
  doc.start();
  await settle();
});
afterEach(() => jest.useRealTimers());

const SEEDS = 8;
const seeds = Array.from({ length: SEEDS }, (_, k) => k + 1);

it.each(seeds)('Numbers show what Words or its file has, seed %i', async seed => {
  const rng = new Rng(seed);
  const model = new Model();
  const done: string[] = [];
  for (const file of FILES) write(file, wordsDocument(rng));
  for (const path of PLANS) disk.files.set(path, plan(path));
  await openPlan(PLANS[0], model);
  for (let i = 0; i < 60; i++) {
    if (rng.int(3)) {
      // Some at once, as a person is faster than the wait
      for (let k = 1 + rng.int(3); k > 0; k--) {
        const name = rng.pick(Object.keys(wordsSteps));
        done.push(`Words ${name}`);
        wordsSteps[name](rng);
      }
    } else {
      const name = rng.weighted([
        ...(['undo', 'redo', 'save', 'reopen', 'outside', 'breakIt'] as const).map(
          step => [step, 1] as const
        ),
        ['link', 4] as const,
      ]);
      done.push(name);
      await steps[name](rng, model);
    }
    await settle();
    const shown = linked().map(node => [
      node.id,
      node.link.name,
      node.link.node,
      shownNumber(node)?.text ?? null,
    ]);
    const expected = linked().map(node => [
      node.id,
      node.link.name,
      node.link.node,
      model.expected(node),
    ]);
    if (JSON.stringify(shown) !== JSON.stringify(expected))
      throw new Error(
        `after ${done.slice(-12).join(', ')}\nshown ${JSON.stringify(shown)}\nexpected ${JSON.stringify(expected)}\n${JSON.stringify(Object.values(useLinkedValues.getState().documents).map(({ state, detail, path, open, read }) => ({ state, detail, path, open: !!open, read })))}`
      );
  }
});
