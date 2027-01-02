/**
 * *Make this a secret…*: the Input is a Secret in its place, nothing that BinEye keeps has its value
 * any more once the document is saved, and a window that ends at any moment brings it back only from
 * before the step
 */
import '@i18n';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import type {
  DeviceSecretsRefusal,
  DeviceSecretsRequest,
} from '@shared/tools/bitsmixer/device-secrets';
import {
  deviceSecretsDisk,
  fakeDeviceSecrets,
  type DeviceSecretsDisk,
} from '@shared/tools/bitsmixer/device-secrets-test-utils';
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
  ops,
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
import {
  addRequest,
  getReply,
  readPart,
  repliesIn,
  startServer,
  stopServer,
} from '@/bitsmixer/features/document/kept-replies-test-utils';
import { putInSecret } from '@/bitsmixer/features/request/use-secret';
import { runtime } from '@/bitsmixer/engine/runtime';
import { templatePortId } from '@shared/tools/bitsmixer/projection/template';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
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
  title: string;
  fields: { name: string; text: string }[];
  choice?: { isOn: boolean };
  run: (
    typed: { name: string },
    isOn: boolean,
    signal: AbortSignal
  ) => Promise<{ text: string } | null>;
}
/** What is typed in the dialog, null for what it starts with; and whether *Cancel* is pressed */
const mockAnswer = { name: null as string | null, isOn: false, isCancelled: false };
/** What an agent does as soon as the button is pressed */
let mockMeanwhile: () => void = () => undefined;
let mockAsked: Asked | undefined;
let mockProblem: string | undefined;
/** The device's own questions, and how the one to replace a value is answered; the others are left */
const mockQuestions: string[] = [];
let mockReply: () => boolean | null = () => null;
jest.mock('@features/secrets/ask-fields', () => ({
  askFields: async (config: Asked) => {
    if (config.fields[0].name !== 'name') {
      mockQuestions.push(config.title);
      return false;
    }
    mockAsked = config;
    const control = new AbortController();
    const typed = { name: mockAnswer.name ?? config.fields[0].text };
    const running = config.run(typed, mockAnswer.isOn, control.signal);
    if (mockAnswer.isCancelled) control.abort();
    mockMeanwhile();
    mockProblem = (await running)?.text;
    return mockProblem === undefined;
  },
}));
jest.mock('@shared/ui/dialog-system/ask', () => ({
  ask: ({ title }: { title: string }) => {
    mockQuestions.push(title);
    return Promise.resolve(mockReply());
  },
}));
const mockSnack = jest.fn();
jest.mock('@shared/ui/snack', () => ({ showSnack: (...a: unknown[]) => mockSnack(...a) }));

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
  mockSnack.mockReset();
  mockQuestions.length = 0;
  mockReply = () => null;
  mockMeanwhile = () => undefined;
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

describe('a reply to what it was sent in', () => {
  const engineStore = useEngineStore.getState();
  beforeEach(() => {
    startServer(() => ({ value: VALUE }));
    Object.assign(runtime, { whenSynced: () => Promise.resolve() });
    mockReply = () => 'once' as unknown as boolean;
    // The engine has a value for all that is wired
    useEngineStore.setState({ resultOf: () => ({}) as StripResult });
  });
  afterEach(() => {
    stopServer();
    useEngineStore.setState(engineStore);
    Reflect.deleteProperty(runtime, 'whenSynced');
  });
  const sendWith = async (input: InputNode) => {
    const id = addRequest();
    sheet().editRequest(id, { headers: [{ name: 'X-Key', value: '{{key}}' }] });
    sheet().connect({ node: input.id, port: 'out' }, { node: id, port: templatePortId('key') });
    await getReply(id, { body: `you sent ${VALUE}` });
    return id;
  };

  it.each([
    ['as it came', () => Promise.resolve()],
    [
      'once it isn’t wired any more',
      (id: string) => Promise.resolve(sheet().editRequest(id, { headers: [] })),
    ],
    ['after the document was opened again', () => doc().openPath(FILE, true)],
  ])('isn’t in the document any more, and another one is: %s', async (_, happens) => {
    const input = await typedInput(VALUE);
    const other = addRequest();
    await getReply(other, { body: 'kingfisher' });
    const id = await sendWith(input);
    await doc().save();
    expect(repliesIn(disk.files.get(FILE))[id]).toContain(VALUE);
    await happens(id);
    await doc().flush();
    await makeSecret(inputOf(input.id));
    await doc().save();
    expect(findsOf(VALUE)).toEqual([]);
    expect(Object.keys(repliesIn(disk.files.get(FILE)))).toEqual([other]);
  });

  it('is shown until the document is closed, and a text put in a secret does the same', async () => {
    const input = await typedInput(VALUE);
    const id = await sendWith(input);
    await makeSecret(inputOf(input.id));
    expect(await readPart(id)).toContain(VALUE);
    const typed = addRequest();
    const headers = [{ name: 'X-Token', value: VALUE }];
    sheet().editRequest(typed, { headers });
    await getReply(typed, { body: 'kingfisher' });
    await doc().save();
    expect(findsOf(VALUE)).toEqual([FILE]);
    putInSecret({
      ...{ request: typed, meant: 'X-Token', typed: VALUE },
      change: value => ({ headers: [{ name: 'X-Token', value }] }),
    });
    ops.length = 0;
    await doc().save();
    expect(ops.some(({ op }) => op === 'saveCommit')).toBe(true);
    expect(findsOf(VALUE)).toEqual([]);
  });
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

it('a value that changes while it’s read is the secret’s', async () => {
  const input = await typedInput(VALUE);
  mockMeanwhile = () => setTyped(input.source, '6162', 'text');
  await makeSecret(input);
  expect(useSecrets.getState().values).toEqual({ SECRET: 'ab' });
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

describe('kept on this device', () => {
  let device: DeviceSecretsDisk;
  /** What the host answers in the place of its own answer */
  let refuses: Partial<Record<DeviceSecretsRequest['op'], DeviceSecretsRefusal>>;
  let input: InputNode;

  const kept = () => device.file?.kept.map(({ name, value }) => [name, value]);
  /** Everything of the document that the step changes */
  const all = () => {
    flushHistory();
    const { dirty, message } = useDocStore.getState();
    return {
      nodes: sheet().nodes,
      edges: sheet().edges,
      sources: useSourceStore.getState().sources,
      history: useHistoryStore.getState(),
      copy: lastCopy(),
      written: JSON.stringify([...disk.files, ...disk.work]),
      shown: { dirty, message },
      secrets: useSecrets.getState().values,
    };
  };

  beforeEach(async () => {
    device = deviceSecretsDisk();
    refuses = {};
    const host = fakeDeviceSecrets(device);
    Object.assign(globalThis, {
      bmDeviceSecrets: (request: DeviceSecretsRequest) =>
        refuses[request.op] ?? host.bmDeviceSecrets(request),
    });
    mockAnswer.isOn = true;
    input = await typedInput(VALUE);
    const sources = new Map([[input.source, useSourceStore.getState().sources[input.source]]]);
    const taken = { document: createManifest(), sources, docId: '', place: placeNow() };
    keepCopy({ ...taken, wires: { into: [], outOf: [], ends: new Map() } }, new Map());
  });
  afterEach(() => Reflect.deleteProperty(globalThis, 'bmDeviceSecrets'));

  it('is there before it’s taken out, and has no typed value then', async () => {
    const seen: unknown[] = [];
    const stop = useSheetStore.subscribe(({ nodes }) => {
      if (nodes.some(n => n.kind === 'secret')) seen.push(kept());
    });
    await makeSecret(input);
    stop();
    expect(mockAsked?.choice?.isOn).toBe(true);
    expect(seen[0]).toEqual([['SECRET', VALUE]]);
    expect(nodeOf(input.id)).toMatchObject({ kind: 'secret', name: 'SECRET' });
    expect(useSecrets.getState()).toMatchObject({
      values: { SECRET: VALUE },
      notes: { SECRET: 'device' },
    });
    await doc().save();
    expect(findsOf(VALUE)).toEqual([]);
    expect(mockSnack).not.toHaveBeenCalled();
  });

  it('isn’t unless it’s asked for', async () => {
    mockAnswer.isOn = false;
    await makeSecret(input);
    expect(device.file).toBeNull();
    expect(useSecrets.getState().notes).toEqual({ SECRET: 'typed' });
  });

  const REFUSED = ['noSystem', 'keyLost', 'damaged', 'newer', 'locked', 'failed'] as const;
  it.each([
    ...REFUSED.map(error => ['keep', error] as const),
    ['allow', 'notApproved'] as const,
    ['allow', 'failed'] as const,
  ])('a refusal is said and changes nothing: %s, %s', async (op, error) => {
    // One is there already, so that no first file is asked about
    await fakeDeviceSecrets(device).bmDeviceSecrets({ op: 'keep', name: 'OTHER', value: 'red' });
    refuses[op] = { error };
    const before = all();
    await makeSecret(input);
    await doc().flush();
    expect(all()).toEqual(before);
    expect(nodeOf(input.id)).toBe(input);
    expect(mockSnack).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the password to open them', { by: 'password' as const }],
    ['a first password, where the system keeps no key', { by: undefined }],
    ['whether to replace the one there is', { by: 'system' as const }],
  ])('a question that is cancelled changes nothing: %s', async (_, { by }) => {
    const other = fakeDeviceSecrets(device);
    if (by) await other.bmDeviceSecrets({ op: 'keep', name: 'SECRET', value: 'red' });
    else device.system = { available: false, why: 'noKeyring' };
    if (by === 'password') await other.bmDeviceSecrets({ op: 'protect', by, password: 'pw' });
    const before = all();
    const was = kept();
    await makeSecret(input);
    await doc().flush();
    expect(mockQuestions).toHaveLength(1);
    expect(all()).toEqual(before);
    expect(kept()).toEqual(was);
    expect(mockSnack).not.toHaveBeenCalled();
  });

  it.each([
    ['another value', () => setTyped(input.source, '6162', 'text')],
    ['the Input deleted', () => sheet().removeNodes([input.id])],
    [
      'the name taken',
      () => void sheet().addNode({ kind: 'secret', name: 'SECRET' }, { x: 0, y: 0 }),
    ],
  ])('says so when it’s kept and the document changed meanwhile: %s', async (_, change) => {
    await fakeDeviceSecrets(device).bmDeviceSecrets({ op: 'keep', name: 'SECRET', value: 'red' });
    let after: ReturnType<typeof all> | undefined;
    mockReply = () => {
      change();
      after = all();
      return true;
    };
    await makeSecret(input);
    expect(mockQuestions).toEqual(['Replace the value of SECRET?']);
    expect(kept()).toEqual([['SECRET', VALUE]]);
    expect(sheet().nodes).toEqual(after?.nodes);
    expect(useSourceStore.getState().sources).toEqual(after?.sources);
    expect(all().history).toEqual(after?.history);
    expect(mockSnack.mock.calls).toEqual([
      [expect.stringContaining('kept on this device as SECRET'), { variant: 'warning' }],
    ]);
  });

  it('a value that was moved meanwhile is still made one', async () => {
    await fakeDeviceSecrets(device).bmDeviceSecrets({ op: 'keep', name: 'SECRET', value: 'red' });
    mockReply = () => {
      sheet().moveNode(input.id, 70, 80);
      return true;
    };
    await makeSecret(input);
    expect(nodeOf(input.id)).toMatchObject({ kind: 'secret', x: 70, y: 80 });
  });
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
