/**
 * Chains made of Inputs whose values are in the document and not in the page: after random saves,
 * opens, undos and pastes each action makes the chain that it makes of the same values typed now,
 * and what reads them reads the same. And what is changed while the values are read.
 */
import '@i18n';
import { hashChain } from '@shared/format/bitsmixer/chains';
import {
  createManifest,
  isEmbedded,
  parseManifest,
  serializeManifest,
  type ChainDoc,
} from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { saveChainWithValues } from '@shared/mcp/chain-save';
import { editDocument } from '@shared/tools/bitsmixer/edit/document-edits';
import { refWithPatch, inlineRef, valueWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { ENCODINGS, encodingOf, loadEncoding } from '@shared/tools/bitsmixer/encodings/encodings';
import { lookOf, type InputLook } from '@shared/tools/bitsmixer/input-look';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { bytesToHex } from '@shared/utils/hex';
import { hostStorage } from '@utils/store/host-storage';
import '@utils/blob-test-utils';
import { openFileInto } from '@/bitsmixer/engine/files';
import type * as DesktopHost from '@/bitsmixer/features/document/desktop-host-test-utils';
import {
  approve,
  client,
  contentWith,
  disk,
  readValue,
  resetDesktopHost,
} from '@/bitsmixer/features/document/desktop-host-test-utils';
import * as documentModule from '@/bitsmixer/features/document/document';
import { BM_SESSION_KEY } from '@/bitsmixer/features/document/session-record';
import { addVersions } from '@/bitsmixer/features/library/library-actions';
import { sheetCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-nodes';
import { pasteNodes } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-nodes';
import {
  copiedChain,
  selectionPlan,
  sheetPlan,
  collapseRefused,
} from '@/bitsmixer/stores/chain-actions';
import { project, recipes } from '@/bitsmixer/stores/chain-test-utils';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory, flushHistory, historyTyping, holdHistory } from '@/bitsmixer/stores/history';
import {
  goTo,
  isOpen,
  openInstance,
  shownChain,
  useOpenChain,
} from '@/bitsmixer/stores/open-chain';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { nameNode } from '@/bitsmixer/stores/node-name';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { collapseNodes, collapseSheet } from './make-chain';
import { saveSelectionChain, saveSheetChain } from './save-sheet-chain';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>(
    '@/bitsmixer/features/document/desktop-host-test-utils'
  ).runtime,
}));
jest.mock('@/bitsmixer/features/library/library-actions', () => ({
  addVersions: jest.fn().mockResolvedValue(undefined),
}));
const mockSaid = jest.fn<undefined, [string]>();
jest.mock('@shared/ui/snack', () => ({
  ...jest.requireActual<object>('@shared/ui/snack'),
  showSnack: (text: string) => mockSaid(text),
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const OTHER = 'C:\\Cases\\B.bitsmixer.bineye';
const LIMIT = 64 * 1024;
const REVERSE = { kind: 'op', op: 'bytes.order.reverse' } as const;
const CHANGED = 'The nodes changed first, so no chain was made';
const sheet = useSheetStore.getState;
const sources = () => useSourceStore.getState().sources;
let doc: documentModule.Documents;

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise(done => setTimeout(done, 0));
  flushHistory();
};

async function begin(): Promise<void> {
  jest.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  for (const path of [FILE, OTHER])
    disk.files.set(path, contentWith(serializeManifest(createManifest()), new Map()));
  approve(FILE, OTHER);
  doc = new documentModule.Documents();
  jest.replaceProperty(documentModule, 'documents', doc);
  doc.start();
  await doc.flush();
  await doc.openPath(FILE);
  forget();
}
const forget = () => {
  mockSaid.mockClear();
  jest.mocked(addVersions).mockClear();
  useDocStore.getState().set({ message: null });
  useDialogStore.setState({ open: false });
};
beforeAll(async () => {
  for (const { id } of ENCODINGS) await loadEncoding(id);
});
afterEach(() => {
  doc.retire();
  jest.restoreAllMocks();
});

/** What is said, in the toolbar and in a snack */
const said = () => [
  ...mockSaid.mock.calls.flat(),
  ...[useDocStore.getState().message?.text].flatMap(text => text ?? []),
];

// ---- the values ----------------------------------------------------------------------------------

const LETTERS = [...'aé€ΩЖשع漢あ한ก'];

/** A text of this many bytes in an encoding, with every letter of `LETTERS` it has */
function textOf(encoding: string, size: number): Uint8Array {
  const codec = encodingOf(encoding);
  const encode = (text: string) => {
    const made = codec?.encode(text);
    return made?.ok ? made.bytes : null;
  };
  const line = `${LETTERS.filter(letter => encode(letter)).join('')}\r\n`;
  const { length = 1 } = encode(line) ?? {};
  let text = line.repeat(Math.floor(size / length));
  const least = codec?.unit ?? 1;
  text += 'a'.repeat(Math.floor((size - (encode(text)?.length ?? 0)) / least));
  return encode(text) ?? new Uint8Array(0);
}

const TEXTS: InputLook[] = ENCODINGS.map(({ id }) => ({ mode: 'text', encoding: id }));
const HEX: InputLook = { mode: 'hex', encoding: 'utf-8' };

function type(id: string, bytes: Uint8Array, look: InputLook): void {
  const hex = bytesToHex(bytes);
  doc.forget(id);
  useSourceStore.getState().put(id, {
    ref: inlineRef(id, bytes, look),
    state: 'ready',
    value: { hex },
    size: hex.length / 2,
  });
  flushHistory();
}

/** An Input or a List of the value, and an op that reads it */
function add(bytes: Uint8Array, look: InputLook, kind: 'input' | 'input.list' = 'input') {
  const y = sheet().nodes.length * 200;
  const id = sheet().addNode({ kind }, { x: 0, y });
  const op = kind === 'input' ? REVERSE : ({ kind: 'op', op: 'list.shape.join' } as const);
  const reader = sheet().addNode(op, { x: 500, y });
  sheet().connect({ node: id, port: 'out' }, { node: reader, port: 'in' });
  type(sourceIdOf(id), bytes, look);
  return { id, reader };
}
const inputs = () =>
  sheet().nodes.flatMap(n => (n.kind === 'input' || n.kind === 'input.list' ? [n] : []));
const sourceIdOf = (id: string) => inputs().find(n => n.id === id)?.source ?? '';
const unread = () => Object.values(sources()).filter(s => isEmbedded(s.ref)).length;
const heldBytes = (id: string) => new Uint8Array(Buffer.from(readValue(id) ?? '', 'latin1'));

/** What every op of the sheet gives, the document's values in the place of their entries */
function results(nodes = sheet().nodes, edges = sheet().edges): string[] {
  const graph = project({ nodes, edges }, useChainsStore.getState().versions);
  const byNode = new Map(nodes.map(n => [n.id, n]));
  for (const [id, node] of Object.entries(graph.nodes)) {
    const from = byNode.get(id);
    if (from?.kind === 'input' || from?.kind === 'input.list')
      Object.assign(node, { value: { hex: bytesToHex(heldBytes(from.source)) } });
  }
  const of = recipes(graph);
  return nodes.flatMap(n => (n.kind === 'op' ? [of(`${n.id}.out`)] : []));
}

/** The values and the looks of a definition's own Inputs, and those its Chain inputs start with */
const kept = ({ sources: own, sheet: inner }: ChainDoc) => ({
  own: own.map(ref => ({
    look: lookOf(ref),
    hex: bytesToHex((ref.mode === 'inline' && inlineBytes(ref as never)) || new Uint8Array(0)),
  })),
  starts: inner.nodes.flatMap(n => (n.type === 'chainInput' ? [n.default] : [])),
});

// ---- the four actions ----------------------------------------------------------------------------

const ACTIONS = ['collapse', 'collapseAll', 'saveSelection', 'saveSheet'] as const;
type Action = (typeof ACTIONS)[number];
const isSave = (action: Action) => action.startsWith('save');

const chosen = (action: Action, ids: string[]) =>
  action === 'collapse' || action === 'saveSelection' ? ids : sheet().nodes.map(n => n.id);

function press(action: Action, ids: readonly string[]): void {
  if (action === 'collapse') collapseNodes(ids);
  else if (action === 'collapseAll') collapseSheet();
  else if (action === 'saveSelection') saveSelectionChain(ids);
  else saveSheetChain(useSheetsStore.getState().activeId);
}

/** The chain the action made; null when it made none */
async function made(action: Action): Promise<ChainDoc | null> {
  if (!isSave(action)) {
    const shown = shownChain();
    return useChainsStore.getState().versions.find(v => v.id === shown?.id) ?? null;
  }
  if (!useDialogStore.getState().open) return null;
  await useDialogStore.getState().onConfirm?.();
  return jest.mocked(addVersions).mock.calls[0][0][0];
}

/** What is made of the same nodes with every value typed now */
function asTyped(action: Action, ids: readonly string[]) {
  const before = sources();
  const typed = Object.entries(before).map(([id, source]) => {
    const bytes = heldBytes(id);
    const ref = inlineRef(id, bytes, lookOf(source.ref));
    return [id, { ...source, ref, value: { hex: bytesToHex(bytes) }, size: bytes.length }];
  });
  useSourceStore.setState({ sources: Object.fromEntries(typed) });
  const isSheet = action === 'collapseAll' || action === 'saveSheet';
  const plan = isSheet ? sheetPlan(useSheetsStore.getState().activeId) : selectionPlan(ids);
  const chain = copiedChain(plan);
  const refused = said();
  useSourceStore.setState({ sources: before });
  forget();
  return { chain, refused };
}

const bodyHash = (chain: ChainDoc | null) => chain && hashChain(chain);

/** An agent's `save_chain` of the nodes, on the document as a save would write it now */
async function byAgent(ids: string[]) {
  const read = parseManifest(doc.copyNow().content);
  if (!read.success) throw new Error(JSON.stringify(read.error));
  const { name } = selectionPlan(ids).options;
  const saved = await saveChainWithValues(
    editDocument(read.manifest, true),
    useSheetsStore.getState().activeId,
    ids,
    name,
    ref => Promise.resolve(heldBytes(ref.id))
  );
  if ('refused' in saved) return { chain: null, refused: [saved.refused] };
  return { chain: saved.manifest.chains?.at(-1) as ChainDoc, refused: [] };
}

/** Does the action, and holds it against the same with typed values */
async function check(action: Action, ids: string[], at: string): Promise<'made' | 'refused'> {
  const typed = asTyped(action, ids);
  const before = { results: results(), nodes: sheet().nodes, edges: sheet().edges };
  if (action === 'collapse') {
    const agent = await byAgent(ids);
    expect([at, agent.refused]).toEqual([at, typed.refused]);
    expect([at, bodyHash(agent.chain)]).toEqual([at, bodyHash(typed.chain)]);
  }
  const ahead = collapseRefused(chosen(action, ids));
  press(action, ids);
  await settle();
  const chain = await made(action);
  expect([at, said()]).toEqual([at, typed.refused]);
  expect([at, bodyHash(chain)]).toEqual([at, bodyHash(typed.chain)]);
  if (!chain || !typed.chain) {
    expect([at, sheet().nodes]).toEqual([at, before.nodes]);
    return 'refused';
  }
  expect([at, ahead.collapse]).toEqual([at, null]);
  expect([at, kept(chain)]).toEqual([at, kept(typed.chain)]);
  if (isSave(action)) {
    expect([at, sheet().nodes]).toEqual([at, before.nodes]);
  } else {
    goTo(0);
    await settle();
    const isOutside = (id: string) => sheet().nodes.some(n => n.id === id);
    const ops = before.nodes.filter(n => n.kind === 'op');
    const outside = before.results.filter((_, i) => isOutside(ops[i].id));
    expect([at, results()]).toEqual([at, outside]);
    applyHistory('undo');
    flushHistory();
    expect([at, results()]).toEqual([at, before.results]);
    expect([at, sheet().edges]).toEqual([at, before.edges]);
  }
  forget();
  return 'made';
}

// ---- through saves, opens, undos and pastes ------------------------------------------------------

const STEPS = [
  ...['add', 'add', 'add', 'list', 'save', 'save', 'keep', 'open', 'open', 'undo', 'redo'],
  ...['duplicate', 'edit', 'remove'],
];
const SIZES = [0, 1, 40, 4096, 4097, 8000, 30_000, LIMIT - 4, LIMIT, LIMIT + 4, 2 * LIMIT];

/** An edit kept over the entry until a save */
function edit(id: string): void {
  const source = sources()[id];
  if (!source || !isEmbedded(source.ref) || !source.value || (source.size ?? 0) < 8) return;
  const patch = [{ at: 0, delete: 4, hex: '30003000' }];
  useSourceStore.getState().put(id, {
    ...source,
    ref: refWithPatch(source.ref, patch, source.ref.size),
    value: valueWithPatch(source.value, patch),
  });
  flushHistory();
}

it.each(Array.from({ length: 6 }, (_, i) => i + 1))(
  'each action makes what it makes of typed values, seed %i',
  async seed => {
    await begin();
    const rng = new Rng(seed * 6151);
    const seen = { made: 0, refused: 0 };
    for (let step = 0; step < 40; step++) {
      const what = rng.pick(STEPS);
      const some = inputs().filter(() => rng.next() < 0.5);
      if (what === 'add' && inputs().length < 6) {
        const look = rng.next() < 0.2 ? HEX : rng.pick(TEXTS);
        // The long ones are rare, so that most chains can be made
        const size = rng.pick(rng.next() < 0.8 ? SIZES.slice(0, 7) : SIZES);
        const bytes = look.mode === 'hex' ? new Uint8Array(size).map((_, i) => i * 31) : undefined;
        add(bytes ?? textOf(look.encoding, size), look);
      } else if (what === 'list' && inputs().length < 6) {
        const lines = 'one\ntwo, three\nπ\n'.repeat(rng.pick([1, 400]));
        add(new Uint8Array(Buffer.from(lines)), { mode: 'text', encoding: 'utf-8' }, 'input.list');
      } else if (what === 'save') await doc.save();
      else if (what === 'keep') await doc.flush();
      else if (what === 'open') {
        await doc.save();
        await doc.openPath(FILE);
      } else if (what === 'undo' || what === 'redo') {
        applyHistory(what);
        flushHistory();
      } else if (what === 'duplicate' && some.length && inputs().length < 5) {
        sheetCopies.duplicate([some[0].id]);
        await settle();
      } else if (what === 'edit' && some.length) edit(some[0].source);
      else if (what === 'remove' && some.length && inputs().length > 3) {
        sheet().removeNodes([some[0].id]);
        flushHistory();
      }
      if (step % 4 || !inputs().length) continue;
      const action = rng.pick(ACTIONS);
      const ids = inputs()
        .slice(0, 3)
        .map(n => n.id);
      forget();
      seen[await check(action, ids, `step ${step}, ${what}, ${action}`)]++;
    }
    expect(seen.made).toBeGreaterThan(0);
  }
);

// ---- the limit, and what can't be read -----------------------------------------------------------

async function saved(bytes: Uint8Array, look: InputLook) {
  const node = add(bytes, look);
  await doc.save();
  await doc.openPath(FILE);
  forget();
  return node;
}
const asText = (encoding: string): InputLook => ({ mode: 'text', encoding });

/** An encoding of each kind: the others of a kind have only another table */
const KINDS = ENCODINGS.filter(
  ({ kind }, i) => ENCODINGS.findIndex(other => other.kind === kind) === i
).map(({ id }) => id);

describe.each(ACTIONS)('%s', action => {
  const encodings = action === 'collapse' ? KINDS : ['utf-8', 'utf-16le'];
  it.each(encodings)('takes a saved text at the limit, in %s', async id => {
    await begin();
    const bytes = textOf(id, LIMIT);
    const node = await saved(bytes, { ...asText(id), enter: 'crlf' });
    expect(unread()).toBe(1);
    press(action, [node.id]);
    await settle();
    const chain = await made(action);
    expect(said()).toEqual([]);
    const [own] = chain?.sources ?? [];
    // With nothing wired in or out, the Input is a Chain input that starts with the value
    if (!own) return expect(chain?.inputs).toHaveLength(1);
    expect(lookOf(own)).toEqual({ mode: 'text', encoding: id, enter: 'crlf' });
    expect(bytesToHex(inlineBytes(own) ?? new Uint8Array(0)) === bytesToHex(bytes)).toBe(true);
  });

  it('refuses one byte more before anything is read', async () => {
    await begin();
    const node = await saved(new Uint8Array(LIMIT + 1).fill(7), HEX);
    const read = jest.spyOn(client, 'readInputBytes');
    const { nodes } = sheet();
    press(action, [node.id]);
    await settle();
    expect(said()).toEqual([expect.stringMatching(/at most 64 KiB \(Input would hold 65537 b/)]);
    expect(await made(action)).toBeNull();
    expect(sheet().nodes).toBe(nodes);
    expect(read).not.toHaveBeenCalled();
    expect(collapseRefused([node.id]).collapse).toEqual(said()[0]);
  });

  it('says that a value can’t be read, and changes nothing', async () => {
    await begin();
    const node = await saved(textOf('utf-8', 8000), asText('utf-8'));
    const read = jest.spyOn(client, 'readInputBytes').mockRejectedValue(new Error('gone'));
    const { nodes } = sheet();
    press(action, [node.id]);
    await settle();
    read.mockRestore();
    expect(said()).toEqual(['The data of Input can’t be read, so it can’t go in a chain']);
    expect(await made(action)).toBeNull();
    expect(sheet().nodes).toBe(nodes);
    // Nothing of it stays: it's read again
    press(action, [node.id]);
    await settle();
    expect(await made(action)).not.toBeNull();
  });
});

it.each(['typed', 'saved'])('names the node of a value that is too long (%s)', async how => {
  await begin();
  const bytes = new Uint8Array(LIMIT + 1).fill(7);
  const node = how === 'typed' ? add(bytes, HEX) : await saved(bytes, HEX);
  // Wired from outside too, it goes in as an Input and not as a Chain input
  const outside = sheet().addNode(REVERSE, { x: 900, y: 0 });
  sheet().connect({ node: node.reader, port: 'out' }, { node: outside, port: 'in' });
  nameNode(node.id, 'Customer list');
  const ids = [node.id, node.reader];
  for (const nodes of [[node.id], ids]) {
    const { collapse } = collapseRefused(nodes);
    expect(collapse).toContain('(Customer list would hold 65537 bytes)');
    press('collapse', nodes);
    expect(said()).toEqual([collapse]);
    forget();
  }
});

it('says that the values are too much together, and converts none of them for it', async () => {
  await begin();
  const text = textOf('utf-16le', 57_000);
  const ids = Array.from({ length: 20 }, () => add(text, asText('utf-16le')).id);
  const codec = encodingOf('utf-16le');
  if (!codec) throw new Error('no UTF-16');
  const encode = jest.spyOn(codec, 'encode');
  expect(collapseRefused(ids).collapse).toContain('at most 1 MiB together');
  press('collapse', ids);
  expect(said()).toEqual([expect.stringContaining('at most 1 MiB together')]);
  expect(encode).not.toHaveBeenCalled();
  // The bar and a menu, one after the other
  expect(collapseRefused([...ids])).toBe(collapseRefused(ids));
});

it.each(ACTIONS)('a refusal goes once %s has made a chain', async action => {
  await begin();
  const long = add(new Uint8Array(LIMIT + 1), HEX);
  const node = add(new Uint8Array([1, 2]), HEX);
  press('saveSheet', []);
  expect(said()).toHaveLength(1);
  sheet().removeNodes([long.id]);
  press(action, [node.id]);
  await settle();
  expect(await made(action)).not.toBeNull();
  expect(said()).toEqual([]);
});

it('says beforehand what can go in a chain without reading it', async () => {
  await begin();
  const node = await saved(textOf('utf-16le', 100_000), asText('utf-16le'));
  const read = jest.spyOn(client, 'readInputBytes');
  expect(collapseRefused([node.id])).toEqual({ collapse: null, copy: null });
  expect(read).not.toHaveBeenCalled();
});

it.each(['before a save', 'after one'])('takes a loaded file, %s', async when => {
  await begin();
  const node = add(new Uint8Array([1]), HEX);
  const after = sheet().addNode(REVERSE, { x: 900, y: 0 });
  sheet().connect({ node: node.reader, port: 'out' }, { node: after, port: 'in' });
  const path = 'C:\\Cases\\note.txt';
  const bytes = textOf('utf-8', 9000);
  disk.files.set(path, Buffer.from(bytes).toString('latin1'));
  approve(path);
  expect(await openFileInto(node.id, { source: path, name: 'note.txt' })).toBeNull();
  flushHistory();
  if (when === 'after one') {
    await doc.save();
    await doc.openPath(FILE);
  }
  forget();
  expect(unread()).toBe(1);
  expect(collapseRefused([node.id, node.reader]).collapse).toBeNull();
  collapseNodes([node.id, node.reader]);
  await settle();
  expect(said()).toEqual([]);
  const chain = await made('collapse');
  const [own] = chain?.sources ?? [];
  expect([own.name, lookOf(own)]).toEqual(['note.txt', asText('utf-8')]);
  expect(own.value === new TextDecoder().decode(bytes)).toBe(true);
});

it('a Text pasted into a chain is Text there', async () => {
  await begin();
  const node = await saved(textOf('windows-1253', 9000), asText('windows-1253'));
  const other = add(new Uint8Array([1]), HEX);
  collapseNodes([other.id, other.reader]);
  await settle();
  expect(isOpen()).toBe(true);
  const instance = useOpenChain.getState().levels[0].instance ?? '';
  goTo(0);
  const text = sheetCopies.copy([node.id]);
  openInstance(instance);
  await pasteNodes(text, () => ({ x: 0, y: 900 }));
  await settle();
  expect(isOpen()).toBe(true);
  const copy = inputs().at(-1);
  expect(lookOf(sources()[copy?.source ?? '']?.ref)).toEqual(asText('windows-1253'));
});

// ---- changes while the values are read -----------------------------------------------------------

type Node = ReturnType<typeof add>;
const takesAll = (action: Action) => action === 'collapseAll' || action === 'saveSheet';

interface Change {
  /** Whether the chain that was asked for isn't the one to make any more */
  spoils: (action: Action) => boolean;
  make: (node: Node) => unknown;
}
const always = () => true;
const never = () => false;
const CHANGES: Record<string, Change> = {
  removed: { spoils: always, make: ({ id }) => sheet().removeNodes([id]) },
  unwired: {
    spoils: always,
    make: ({ reader }) => sheet().disconnect({ node: reader, port: 'in' }),
  },
  edited: { spoils: always, make: () => type('src-1', new Uint8Array([1, 2]), HEX) },
  anotherSheet: {
    spoils: action => action !== 'saveSheet',
    make: () => useSheetsStore.getState().add(),
  },
  anotherDocument: { spoils: always, make: () => doc.openPath(OTHER) },
  undone: { spoils: always, make: () => applyHistory('undo') },
  added: { spoils: takesAll, make: () => add(new Uint8Array([3]), HEX) },
  moved: { spoils: never, make: ({ reader }) => sheet().moveNode(reader, 40, 40) },
  written: { spoils: never, make: () => doc.flush() },
  saved: { spoils: never, make: () => doc.save() },
};

/** Presses, and holds what the engine answers until `during` is done */
async function whileRead(action: Action, ids: string[], during: () => Promise<void>) {
  const { readInputBytes } = client;
  let answer: () => void = () => undefined;
  const answered = new Promise<void>(done => (answer = done));
  let count = 0;
  const reading = jest.spyOn(client, 'readInputBytes').mockImplementation(async (...args) => {
    count++;
    // As the engine: read when it's asked, unless it was let go meanwhile
    await answered;
    return readInputBytes(...args);
  });
  press(action, ids);
  await settle();
  expect(count).toBe(1);
  await during();
  flushHistory();
  answer();
  await settle();
  reading.mockRestore();
}

/** A sheet of a saved value and what reads it, with a step to undo */
async function ready(): Promise<Node> {
  await begin();
  const node = add(textOf('utf-8', 8000), asText('utf-8'));
  add(new Uint8Array([9]), HEX);
  await doc.save();
  await doc.openPath(FILE);
  sheet().moveNode(node.id, 5, 5);
  flushHistory();
  forget();
  return node;
}

it('is read again where a save has put it meanwhile', async () => {
  const node = await ready();
  edit(sourceIdOf(node.id));
  const { readInputBytes } = client;
  let fail: () => void = () => undefined;
  const reading = jest
    .spyOn(client, 'readInputBytes')
    .mockImplementationOnce(
      () => new Promise((_, no) => (fail = () => no(new Error('its file is closed'))))
    )
    .mockImplementation(readInputBytes);
  collapseNodes([node.id]);
  await settle();
  await doc.save();
  fail();
  await settle();
  expect(reading).toHaveBeenCalledTimes(2);
  reading.mockRestore();
  expect(said()).toEqual([]);
  expect(await made('collapse')).not.toBeNull();
});

it('what is typed elsewhere meanwhile is a step of its own', async () => {
  const node = await ready();
  const other = inputs().find(({ id }) => id !== node.id);
  const reading = jest.spyOn(client, 'readInputBytes');
  collapseNodes([node.id]);
  // The field that is typed in keeps its step open
  historyTyping(new EventTarget());
  const id = other?.source ?? '';
  const typed = {
    ref: inlineRef(id, new Uint8Array([4, 5]), HEX),
    value: { hex: '0405' },
    size: 2,
  };
  useSourceStore.getState().put(id, { ...typed, state: 'ready' });
  for (let i = 0; i < 8; i++) await new Promise(done => setTimeout(done, 0));
  expect(reading).toHaveBeenCalled();
  reading.mockRestore();
  expect(isOpen()).toBe(true);
  flushHistory();
  applyHistory('undo');
  expect(isOpen()).toBe(false);
  expect(sheet().nodes.map(({ id }) => id)).toContain(node.id);
  expect(sources()[id]?.value).toEqual({ hex: '0405' });
});

const NAMES = Object.keys(CHANGES);
/** Two in each order, one of which wouldn't have spoiled it alone */
const PAIRS = NAMES.flatMap(one =>
  NAMES.flatMap(two => {
    const isMixed = [one, two].some(name => CHANGES[name].spoils === never);
    return one !== two && isMixed ? `${one}, then ${two}` : [];
  })
);

describe.each(ACTIONS)('%s, while the value is read', action => {
  it.each([...NAMES, ...(action === 'collapse' ? PAIRS : [])])('%s', async order => {
    const node = await ready();
    const changes = order.split(', then ').map(name => CHANGES[name]);
    let after = { nodes: sheet().nodes, edges: sheet().edges };
    await whileRead(action, [node.id], async () => {
      for (const { make } of changes) {
        await make(node);
        flushHistory();
      }
      after = { nodes: sheet().nodes, edges: sheet().edges };
    });
    const chain = await made(action);
    if (changes.some(({ spoils }) => spoils(action))) {
      expect(mockSaid.mock.calls).toEqual([[CHANGED]]);
      expect(chain).toBeNull();
      expect({ nodes: sheet().nodes, edges: sheet().edges }).toEqual(after);
      return;
    }
    expect(said()).toEqual([]);
    expect(chain).not.toBeNull();
    if (isSave(action)) return;
    applyHistory('undo');
    expect({ nodes: sheet().nodes, edges: sheet().edges }).toEqual(after);
  });

  it('pressed twice makes one chain, and a step held open none', async () => {
    const node = await ready();
    await whileRead(action, [node.id], async () => {
      press(action, [node.id]);
      await settle();
    });
    expect(said()).toEqual([]);
    expect(await made(action)).not.toBeNull();
    if (!isSave(action)) {
      expect(useChainsStore.getState().versions).toHaveLength(1);
      applyHistory('undo');
    }
    forget();
    let release: () => void = () => undefined;
    await whileRead(action, [node.id], () => {
      release = holdHistory();
      return Promise.resolve();
    });
    release();
    expect(mockSaid.mock.calls).toEqual([[CHANGED]]);
    expect(await made(action)).toBeNull();
  });
});
