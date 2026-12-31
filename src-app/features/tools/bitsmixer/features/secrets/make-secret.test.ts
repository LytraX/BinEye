/**
 * *Make this a secret…*: the Input is a Secret in its place, nothing that BinEye keeps has its value
 * any more once the document is saved, and a window that ends at any moment brings it back only from
 * before the step
 */
import '@i18n';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import type { InputMode } from '@shared/tools/bitsmixer/input-look';
import type { InputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { bytesToHex } from '@shared/utils/hex';
import { hostStorage } from '@utils/store/host-storage';
import { calls, contentWith } from '@/bitsmixer/features/document/container-test-utils';
import type * as DesktopHost from '@/bitsmixer/features/document/desktop-host-test-utils';
import {
  approve,
  disk,
  killed,
  resetDesktopHost,
} from '@/bitsmixer/features/document/desktop-host-test-utils';
import type * as DocumentModule from '@/bitsmixer/features/document/document';
import * as documentModule from '@/bitsmixer/features/document/document';
import { Documents } from '@/bitsmixer/features/document/document';
import { BM_SESSION_KEY } from '@/bitsmixer/features/document/session-record';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import {
  copiedEntries,
  keepCopy,
  lastCopy,
  placeNow,
} from '@/bitsmixer/features/sheets/bitsmixer-sheet/taken-nodes';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory, flushHistory, useHistoryStore } from '@/bitsmixer/stores/history';
import { clearSecrets, useSecrets } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { canBeSecret, makeSecret } from './make-secret';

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
// Another window's document takes the place of the one before
jest.mock('@/bitsmixer/features/document/document', () => ({
  __esModule: true,
  ...jest.requireActual<typeof DocumentModule>('@/bitsmixer/features/document/document'),
}));
const shown = documentModule as { documents: Documents };

interface Asked {
  fields: { text: string }[];
  choice?: { isOn: boolean };
  run: (
    typed: { name: string },
    isOn: boolean,
    signal: AbortSignal
  ) => Promise<{ text: string } | null>;
}
/** What is typed in the dialog, null for what it starts with; and whether *Cancel* is pressed */
const mockAnswer = { name: null as string | null, isOn: false, isCancelled: false };
let mockAsked: Asked | undefined;
let mockProblem: string | undefined;
jest.mock('@features/secrets/ask-fields', () => ({
  askFields: async (config: Asked) => {
    mockAsked = config;
    const control = new AbortController();
    const typed = { name: mockAnswer.name ?? config.fields[0].text };
    const running = config.run(typed, mockAnswer.isOn, control.signal);
    if (mockAnswer.isCancelled) control.abort();
    mockProblem = (await running)?.text;
    return mockProblem === undefined;
  },
}));
const mockKeep = jest.fn();
jest.mock('./device', () => ({
  ...jest.requireActual<object>('./device'),
  canKeepOnDevice: () => true,
  keepOnDevice: (...a: unknown[]) => Promise.resolve(mockKeep(...a)),
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const VALUE = 'zq#7Vk-blue-kettle';

const doc = () => shown.documents;
const sheet = () => useSheetStore.getState();
const nodeOf = (id: string) => sheet().nodes.find(n => n.id === id);
const inputOf = (id: string) => {
  const node = nodeOf(id);
  if (node?.kind !== 'input') throw new Error(`${id} is no Input`);
  return node;
};

async function start(): Promise<void> {
  shown.documents = new Documents();
  doc().start();
  await doc().flush();
}

/** An Input wired into a view, with a value typed */
async function typedInput(value: string, mode: InputMode = 'text'): Promise<InputNode> {
  sheet().addNode({ kind: 'input' }, { x: 40, y: 60 });
  const { id } = sheet().nodes[sheet().nodes.length - 1];
  sheet().addNode({ kind: 'monitor.hex' }, { x: 400, y: 60 });
  const view = sheet().nodes[sheet().nodes.length - 1].id;
  sheet().connect({ node: id, port: 'out' }, { node: view, port: 'in' });
  setTyped(inputOf(id).source, bytesToHex(new TextEncoder().encode(value)), mode);
  flushHistory();
  await doc().flush();
  return inputOf(id);
}

/** Everything on the disk that has the value, in any of the ways it could be written */
function findsOf(value: string): string[] {
  const bytes = Buffer.from(value);
  const forms = [value, bytes.toString('hex'), bytes.toString('base64')];
  const kept = [
    // The host names a file that lost its place with a #: it goes with its handle
    ...[...disk.files, ...disk.work].filter(([name]) => !name.includes('#')),
    ...hostStorage.keys().map(key => [key, hostStorage.getItem(key) ?? ''] as const),
  ];
  return kept.flatMap(([name, content]) =>
    forms.some(form => JSON.stringify(content).includes(form)) ? [name] : []
  );
}

beforeEach(async () => {
  resetDesktopHost();
  clearSecrets();
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, contentWith(serializeManifest(createManifest()), new Map()));
  approve(FILE);
  Object.assign(mockAnswer, { name: null, isOn: false, isCancelled: false });
  mockKeep.mockReset();
  await start();
  await doc().openPath(FILE);
});
afterEach(() => {
  doc().retire();
  jest.restoreAllMocks();
});

it.each([
  ['a short one, in the manifest', VALUE],
  ['a long one, in an entry', VALUE.repeat(400)],
])('its value is nowhere any more after a Save: %s', async (_, value) => {
  const input = await typedInput(value);
  await doc().save();
  // Changed after the Save too, so the working copy has it as well
  setTyped(input.source, bytesToHex(new TextEncoder().encode(`${value}!`)), 'text');
  flushHistory();
  await doc().flush();
  // The control: it's in the file and in the working copy
  expect(findsOf(VALUE)).toHaveLength(2);
  const { edges } = sheet();

  await makeSecret(inputOf(input.id));
  await doc().flush();
  expect(nodeOf(input.id)).toEqual({
    id: input.id,
    kind: 'secret',
    x: 40,
    y: 60,
    name: 'SECRET',
    form: 'text',
  });
  expect(sheet().edges).toEqual(edges);
  expect(useSecrets.getState().values).toEqual({ SECRET: `${value}!` });
  expect(useSourceStore.getState().sources).toEqual({});
  expect(findsOf(VALUE)).toEqual([FILE]);
  expect(useDocStore.getState().dirty).toBe(true);

  await doc().save();
  expect(findsOf(VALUE)).toEqual([]);
  expect(useDocStore.getState()).toMatchObject({ dirty: false, message: null });
});

it('no undo and no redo brings it back', async () => {
  const input = await typedInput(VALUE);
  sheet().moveNode(input.id, 90, 90);
  flushHistory();
  applyHistory('undo');
  expect(useHistoryStore.getState().redo).toBeDefined();
  await makeSecret(inputOf(input.id));
  expect(useHistoryStore.getState()).toMatchObject({ undo: undefined, redo: undefined });
  sheet().moveNode(input.id, 10, 10);
  flushHistory();
  applyHistory('undo');
  expect(nodeOf(input.id)).toMatchObject({ kind: 'secret', x: 40 });
  expect(applyHistory('undo')).toBe(false);
  // Undone to where the step left it, the document still isn't what its file has
  expect(useDocStore.getState().dirty).toBe(true);
});

it('the window that ends at any moment has it back only from before the step', async () => {
  // A start says that a working copy is empty, or that one isn't there any more
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  let isReached = true;
  let without = 0;
  for (let at = 1; isReached; at++) {
    disk.files.set(FILE, contentWith(serializeManifest(createManifest()), new Map()));
    await doc().openPath(FILE);
    const input = await typedInput(VALUE);
    await doc().save();
    let restart: (() => void) | undefined;
    let made = 0;
    calls.seen = () => {
      if (++made === at) restart = killed();
    };
    await makeSecret(inputOf(input.id));
    await doc().flush();
    await doc().save();
    calls.seen = () => undefined;
    isReached = restart !== undefined;
    doc().retire();
    restart?.();
    await start();
    await doc().flush();
    const isInput = nodeOf(input.id)?.kind === 'input';
    // From one moment on it's gone, whichever of the file and the working copy the start reads
    if (isInput) expect(without).toBe(0);
    else without++;
    expect(useDocStore.getState().reopen).toBeNull();
    if (isInput) continue;
    expect(nodeOf(input.id)).toMatchObject({ kind: 'secret', name: 'SECRET' });
    if (useDocStore.getState().dirty) await doc().save();
    expect(findsOf(VALUE)).toEqual([]);
  }
  expect(without).toBeGreaterThan(10);
});

it('gives the same bytes: text as text, and hex for what is no text', async () => {
  const hex = await typedInput('ab', 'hex');
  await makeSecret(hex);
  expect(nodeOf(hex.id)).toMatchObject({ form: 'hex' });
  const text = await typedInput('two\r\nlines');
  await makeSecret(text);
  expect(nodeOf(text.id)).toMatchObject({ form: 'text', name: 'SECRET_2' });
  expect(useSecrets.getState().values).toEqual({ SECRET: '6162', SECRET_2: 'two\r\nlines' });
  const broken = await typedInput('');
  setTyped(broken.source, 'ff00', 'text');
  await makeSecret(broken);
  expect(nodeOf(broken.id)).toMatchObject({ form: 'hex', name: 'SECRET_3' });
});

it('every Input of the document with that value becomes it, on the other sheets too', async () => {
  const input = await typedInput(VALUE);
  useSheetsStore.getState().add();
  await typedInput('another');
  const other = sheet().nodes[0].id;
  sheet().setSource(other, input.source);
  await makeSecret(inputOf(other));
  const held = Object.values(useSheetsStore.getState().held).flatMap(({ nodes }) => nodes);
  expect(held.find(n => n.id === input.id)).toMatchObject({ kind: 'secret', name: 'SECRET' });
  await doc().save();
  expect(findsOf(VALUE)).toEqual([]);
});

it('a copy made before keeps none of it alive in the document', async () => {
  const input = await typedInput(VALUE.repeat(400));
  const sources = new Map([[input.source, useSourceStore.getState().sources[input.source]]]);
  const taken = { document: createManifest(), sources, docId: '', place: placeNow() };
  keepCopy({ ...taken, wires: { into: [], outOf: [], ends: new Map() } }, new Map());
  expect(copiedEntries()).toHaveLength(1);
  await makeSecret(input);
  expect(lastCopy()).toBeNull();
});

it('a name that can’t be, or a Cancel, changes nothing', async () => {
  const first = await typedInput(VALUE);
  mockAnswer.name = 'API_KEY';
  await makeSecret(first);
  const input = await typedInput(VALUE);
  for (const [name, why] of [
    ['API_KEY', 'This document already has a secret named “API_KEY”.'],
    ['7up', 'Use letters, digits and _, no digit first, at most 64.'],
    ['API KEY', 'Use letters, digits and _, no digit first, at most 64.'],
  ]) {
    mockAnswer.name = name;
    await makeSecret(input);
    expect(mockProblem).toBe(why);
  }
  mockAnswer.name = 'OTHER';
  mockAnswer.isCancelled = true;
  await makeSecret(input);
  expect(nodeOf(input.id)).toBe(input);
  expect(useHistoryStore.getState().undo).toBeDefined();
});

it('is kept on the device only when asked, once it’s a secret', async () => {
  const input = await typedInput(VALUE);
  mockAnswer.isOn = true;
  mockKeep.mockImplementation(() => {
    expect(nodeOf(input.id)).toMatchObject({ kind: 'secret' });
    expect(useHistoryStore.getState().undo).toBeUndefined();
    return false;
  });
  await makeSecret(input);
  expect(mockAsked?.choice?.isOn).toBe(true);
  expect(mockKeep).toHaveBeenCalledWith('SECRET', VALUE);
  // Not kept: it stays a typed one
  expect(useSecrets.getState().values).toEqual({ SECRET: VALUE });
  mockKeep.mockReset();
  mockAnswer.isOn = false;
  await makeSecret(await typedInput(VALUE));
  expect(mockKeep).not.toHaveBeenCalled();
});

it('isn’t for an Input without a value, or with one longer than a secret', async () => {
  const { source } = await typedInput('');
  const has = (size: number, mode: InputMode) => {
    setTyped(source, '00', mode);
    useSourceStore.getState().patch(source, { size });
    return canBeSecret(useSourceStore.getState().sources[source]);
  };
  expect([has(0, 'text'), has(1, 'text'), has(1 << 20, 'text')]).toEqual([false, true, true]);
  expect([has((1 << 20) + 1, 'text'), has(1 << 20, 'hex')]).toEqual([false, false]);
});
