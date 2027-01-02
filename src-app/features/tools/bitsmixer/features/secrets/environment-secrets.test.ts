/**
 * A secret that an environment of the document's variables names, and no node: everything that asks
 * which secrets the document has counts it, also while another environment is picked, and its value is
 * in the file as every kept one is, encrypted, or nowhere
 */
import '@i18n';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import { createManifest } from '@shared/format/bitsmixer';
import { variablesOf } from '@shared/format/bitsmixer/variables';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { parseDotenv } from '@shared/utils/dotenv';
import { hostStorage } from '@utils/store/host-storage';
import { containerOf } from '@/bitsmixer/features/document/container-test-utils';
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
import {
  addRequest,
  getReply,
  repliesIn,
  startServer,
  stopServer,
} from '@/bitsmixer/features/document/kept-replies-test-utils';
import { secretNamesOf } from '@/bitsmixer/features/document/manifest-parts';
import { BM_SESSION_KEY } from '@/bitsmixer/features/document/session-record';
import {
  keepCopy,
  lastCopy,
  placeNow,
} from '@/bitsmixer/features/sheets/bitsmixer-sheet/taken-nodes';
import {
  newSecretAt,
  takeNameAway,
  takeSecretAt,
} from '@/bitsmixer/features/variables/variable-secret';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory, flushHistory, useHistoryStore } from '@/bitsmixer/stores/history';
import {
  secretNamesInUse,
  secretOf,
  setSecret,
  takeDeviceSecrets,
  takeSecretsFile,
  useSecrets,
} from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { documentSecretNames, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import * as variables from '@/bitsmixer/stores/variables';
import { secretsKey } from './block-test-utils';
import { keepInDocument, unlockDocument } from './in-document';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ...jest.requireActual<typeof DesktopHost>(
      '@/bitsmixer/features/document/desktop-host-test-utils'
    ).runtime,
    whenSynced: () => Promise.resolve(),
  },
}));
// Another window's document takes the place of the one before
jest.mock('@/bitsmixer/features/document/document', () => ({
  __esModule: true,
  ...jest.requireActual<typeof DocumentModule>('@/bitsmixer/features/document/document'),
}));
const shown = documentModule as { documents: Documents };
const doc = () => shown.documents;

type Typed = Record<string, string>;
interface Asked {
  title: string;
  note?: string;
  fields: { name: string; text?: string }[];
  other?: { onChoose: () => void };
  run: (typed: Typed, isOn: boolean, signal: AbortSignal) => Promise<{ text: string } | null>;
}
/** What is typed over what stands in each dialog that comes; `other` is its other way out */
const mockTyped: (Typed | 'other')[] = [];
const mockAsked: Asked[] = [];
let mockProblem: string | undefined;
jest.mock('@features/secrets/ask-fields', () => ({
  askFields: async (config: Asked) => {
    mockAsked.push(config);
    const typed = mockTyped.shift() ?? {};
    if (typed === 'other') {
      config.other?.onChoose();
      return false;
    }
    const own = Object.fromEntries(config.fields.map(({ name, text = '' }) => [name, text]));
    mockProblem = (await config.run({ ...own, ...typed }, false, new AbortController().signal))
      ?.text;
    return mockProblem === undefined;
  },
}));
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: () => Promise.resolve(true) }));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const PASSWORD = { password: 'pw-green-lamp', again: 'pw-green-lamp' };
const PLAIN = 'plain-7Vk-kettle';

const group = () => variables.variablesNow().groups[0];
const environment = (name: string) => {
  const found = group().environments.find(one => one.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const at = (name: string) => ({
  ...{ group: group().id, variable: group().variables[0].id },
  environment: environment(name).id,
});
const place = (name: string) => ({
  ...{ group: group(), environment: environment(name) },
  variable: group().variables[0],
});
const pick = (name: string) => {
  variables.pickEnvironment(at(name));
  flushHistory();
};
const manifestIn = () =>
  JSON.parse(containerOf(disk.files.get(FILE) ?? '').manifest) as ManifestDoc & {
    secrets?: { names: string[] };
  };
const written = () =>
  [...disk.files, ...disk.work]
    .filter(([name]) => !name.includes('#'))
    .map(([, held]) => (typeof held === 'string' ? held : JSON.stringify(held)))
    .join('\n');

async function start(): Promise<void> {
  shown.documents = new Documents();
  doc().start();
  await doc().flush();
}
async function save(): Promise<void> {
  await doc().save();
  expect(useDocStore.getState()).toMatchObject({ dirty: false, message: null });
}
async function openAgain(): Promise<void> {
  doc().retire();
  killed()();
  hostStorage.removeItem(BM_SESSION_KEY);
  secretsKey.salt = null;
  await start();
  approve(FILE);
  await doc().openPath(FILE);
}
async function keep(name: string): Promise<void> {
  await keepInDocument(name);
  await doc().flush();
}

/** *Local* is picked, with a text, and *Staging* names a secret; no node shows the group */
beforeEach(async () => {
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  mockTyped.length = mockAsked.length = 0;
  secretsKey.salt = null;
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  await start();
  const added = variables.addGroup('Servers', 'Local');
  if (!('id' in added)) throw new Error(added.refused);
  variables.addVariable(added.id, 'token');
  variables.setValue(at('Local'), 'local-text');
  variables.addEnvironment(added.id, 'Staging');
  variables.nameSecret(at('Staging'), 'STAGING_TOKEN');
  flushHistory();
  setSecret('STAGING_TOKEN', 'value-staging');
  approve(FILE);
  await doc().saveTo(FILE);
});
afterEach(() => {
  expect(written()).not.toMatch(/value-|pw-/);
  doc().retire();
  jest.restoreAllMocks();
});

it('every place that asks for the document’s secrets has it while another is picked', () => {
  expect(environment('Local').id).toBe(group().picked);
  expect(secretOf('STAGING_TOKEN')).toBe('value-staging');
  expect([...secretNamesInUse()]).toEqual(['STAGING_TOKEN']);
  expect([...documentSecretNames()]).toEqual(['STAGING_TOKEN']);
  expect(secretNamesOf(manifestIn())).toEqual(['STAGING_TOKEN']);
  // From another sheet too, and by the next Secret's own name
  useSheetsStore.getState().add();
  variables.nameSecret(at('Staging'), 'SECRET');
  const id = useSheetStore.getState().addNode({ kind: 'secret' }, { x: 0, y: 0 });
  expect(useSheetStore.getState().nodes.find(n => n.id === id)).toMatchObject({ name: 'SECRET_2' });
  variables.nameSecret(at('Staging'), 'OTHER_TOKEN');
  takeSecretsFile({ name: '.env' }, parseDotenv(new TextEncoder().encode('OTHER_TOKEN=blue')));
  expect(useSecrets.getState()).toMatchObject({
    values: { OTHER_TOKEN: 'blue' },
    notes: { OTHER_TOKEN: 'file' },
  });
  takeSecretsFile(null);
  takeDeviceSecrets({
    ...{ state: 'ready', ids: new Map([['OTHER_TOKEN', 'id-1']]), allowed: new Set(['id-1']) },
    values: new Map([['OTHER_TOKEN', 'green']]),
  });
  expect(secretOf('OTHER_TOKEN')).toBe('green');
});

it('kept in the document, it’s in the file after a save while another is picked', async () => {
  mockTyped.push(PASSWORD);
  await keep('STAGING_TOKEN');
  await save();
  expect(manifestIn().secrets?.names).toEqual(['STAGING_TOKEN']);
  await openAgain();
  expect(useSecrets.getState().document).toEqual({ STAGING_TOKEN: 'locked' });
  // Saved while it's locked, nothing says that no Secret uses it
  useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  flushHistory();
  await save();
  await openAgain();
  mockTyped.push(PASSWORD);
  expect(await unlockDocument()).toBe(true);
  pick('Staging');
  await save();
  pick('Local');
  await save();
  expect(manifestIn().secrets?.names).toEqual(['STAGING_TOKEN']);
  expect(secretOf('STAGING_TOKEN')).toBe('value-staging');
});

it('is among all that are removed from the document', async () => {
  mockTyped.push(PASSWORD);
  await keep('STAGING_TOKEN');
  await save();
  await openAgain();
  mockTyped.push('other');
  await unlockDocument();
  expect(useSecrets.getState().document).toEqual({});
  await save();
  expect(manifestIn().secrets).toBeUndefined();
});

it.each([
  ['a newer BinEye’s', (raw: object) => ({ ...raw, version: 2 })],
  ['what can’t be read', (raw: object) => ({ version: 1, groups: [{ was: raw }] })],
])('a save keeps those of variables that can’t be used: %s', async (_, changed) => {
  mockTyped.push(PASSWORD);
  await keep('STAGING_TOKEN');
  await save();
  variables.setVariables(variablesOf(changed(variables.variablesNow().raw as object)));
  expect(variables.variablesNow().groups).toEqual([]);
  useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  flushHistory();
  await save();
  expect(manifestIn().secrets?.names).toEqual(['STAGING_TOKEN']);
});

it('as a plain value it’s gone as with its last node, and an undo names it again', async () => {
  mockTyped.push(PASSWORD);
  await keep('STAGING_TOKEN');
  await save();
  takeNameAway(place('Staging'));
  expect(environment('Staging').values).toEqual({});
  expect(secretOf('STAGING_TOKEN')).toBeUndefined();
  await save();
  expect(manifestIn().secrets).toBeUndefined();
  applyHistory('undo');
  expect(secretOf('STAGING_TOKEN')).toBe('value-staging');
  await save();
  expect(manifestIn().secrets?.names).toEqual(['STAGING_TOKEN']);
});

it('another name is another secret, and the first one’s value doesn’t come along', () => {
  variables.nameSecret(at('Staging'), 'NEXT_TOKEN');
  flushHistory();
  expect(useSecrets.getState().values).toEqual({});
  setSecret('NEXT_TOKEN', 'value-next');
  applyHistory('undo');
  expect(useSecrets.getState().values).toEqual({ STAGING_TOKEN: 'value-staging' });
  applyHistory('redo');
  expect(useSecrets.getState().values).toEqual({ NEXT_TOKEN: 'value-next' });
});

it('it’s one secret with the node of its name, which keeps it when the other goes', () => {
  useSheetStore.getState().addNode({ kind: 'secret', name: 'STAGING_TOKEN' }, { x: 0, y: 0 });
  flushHistory();
  takeNameAway(place('Staging'));
  expect(secretOf('STAGING_TOKEN')).toBe('value-staging');
});

describe('a text that is made a secret', () => {
  beforeEach(async () => {
    variables.setValue(at('Local'), PLAIN);
    flushHistory();
    await save();
    useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    flushHistory();
    await doc().flush();
    // The control: it's in the file and in the working copy
    expect(written().split(PLAIN)).toHaveLength(3);
  });

  it('is in no step, no working copy and no file any more, and is the secret’s value', async () => {
    await newSecretAt(place('Local'), jest.fn());
    expect(mockAsked.at(-1)?.fields[0].text).toBe('LOCAL_TOKEN');
    await doc().flush();
    expect(secretOf('LOCAL_TOKEN')).toBe(PLAIN);
    expect(environment('Local').values).toEqual({
      [at('Local').variable]: { secret: 'LOCAL_TOKEN' },
    });
    expect(useHistoryStore.getState()).toMatchObject({ undo: undefined, redo: undefined });
    expect(applyHistory('undo')).toBe(false);
    expect([...disk.work.values()].join('')).not.toContain(PLAIN);
    expect(useDocStore.getState().dirty).toBe(true);
    await save();
    expect(written()).not.toContain(PLAIN);
  });

  it('also when it’s the value of one that is there', async () => {
    setSecret('STAGING_TOKEN', PLAIN);
    await takeSecretAt(place('Local'), 'STAGING_TOKEN');
    expect(applyHistory('undo')).toBe(false);
    await save();
    expect(written()).not.toContain(PLAIN);
  });

  it('stays in its steps when another secret takes its place', async () => {
    await takeSecretAt(place('Local'), 'STAGING_TOKEN');
    expect(environment('Local').values).toEqual({
      [at('Local').variable]: { secret: 'STAGING_TOKEN' },
    });
    applyHistory('undo');
    expect(environment('Local').values).toEqual({ [at('Local').variable]: PLAIN });
  });

  it('is said to stay where another environment has it too', async () => {
    variables.setValue(at('Staging'), PLAIN);
    await newSecretAt(place('Local'), jest.fn());
    expect(mockAsked.at(-1)?.note).toMatch(/^Still plain text in Staging\.\n/);
    expect(environment('Staging').values).toEqual({ [at('Staging').variable]: PLAIN });
  });

  it('is in no copy of its nodes that this window would paste again', async () => {
    const document = { ...createManifest(), variables: variables.variablesNow().raw };
    const copy = { document, sources: new Map(), docId: '', place: placeNow() };
    const taken = { ...copy, wires: { into: [], outOf: [], ends: new Map() } };
    keepCopy({ ...taken, document: createManifest() }, new Map());
    await newSecretAt(place('Local'), jest.fn());
    expect(lastCopy()).not.toBeNull();
    variables.setValue(at('Local'), PLAIN);
    keepCopy(taken, new Map());
    await newSecretAt(place('Local'), jest.fn());
    expect(lastCopy()).toBeNull();
  });

  it('a name that is taken or can’t be changes nothing', async () => {
    for (const name of ['STAGING_TOKEN', '7up']) {
      mockTyped.push({ name });
      await newSecretAt(place('Local'), jest.fn());
      expect(mockProblem).toBeDefined();
    }
    expect(environment('Local').values).toEqual({ [at('Local').variable]: PLAIN });
    expect(useHistoryStore.getState().undo).toBeDefined();
  });

  it('takes the replies it was sent for out of the document', async () => {
    startServer(() => ({ value: PLAIN }));
    try {
      const id = addRequest();
      const headers = [{ name: 'X-Key', value: '{{token}}' }];
      useSheetStore.getState().editRequest(id, { headers });
      const other = addRequest();
      await getReply(other, { body: 'kingfisher' });
      await getReply(id, { body: `you sent ${PLAIN}` });
      await save();
      expect(repliesIn(disk.files.get(FILE))[id]).toContain(PLAIN);
      await newSecretAt(place('Local'), jest.fn());
      await save();
      expect(Object.keys(repliesIn(disk.files.get(FILE)))).toEqual([other]);
      expect(written()).not.toContain(PLAIN);
    } finally {
      stopServer();
    }
  });
});

it('without a text only its name is asked for, and where its value is typed opens', async () => {
  const opened = jest.fn();
  variables.setValue(at('Local'), null);
  await newSecretAt(place('Local'), opened);
  expect(mockAsked.at(-1)).toMatchObject({ title: 'Name the new secret' });
  expect(opened).toHaveBeenCalledWith('LOCAL_TOKEN');
  expect(secretOf('LOCAL_TOKEN')).toBeUndefined();
  applyHistory('undo');
  expect(environment('Local').values).toEqual({});
});
