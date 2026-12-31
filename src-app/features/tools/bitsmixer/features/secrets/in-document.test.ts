/**
 * The secrets a document keeps, on the desktop: what is in the file after a Save, what the next one
 * who opens it has, and that nothing BinEye writes has a value, a password or a block that is gone
 */
import '@i18n';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { hostStorage } from '@utils/store/host-storage';
import { containerOf } from '@/bitsmixer/features/document/container-test-utils';
import type * as DesktopHost from '@/bitsmixer/features/document/desktop-host-test-utils';
import {
  approve,
  disk,
  fixed,
  killed,
  ops,
  resetDesktopHost,
} from '@/bitsmixer/features/document/desktop-host-test-utils';
import { Documents } from '@/bitsmixer/features/document/document';
import { BM_SESSION_KEY } from '@/bitsmixer/features/document/session-record';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { nameNode } from '@/bitsmixer/stores/node-name';
import { secretOf, setSecret, useSecrets } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { seals, secretsKey } from './block-test-utils';
import { changeDocumentPassword, keepInDocument, takeOut, unlockDocument } from './in-document';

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

type Typed = Record<string, string>;
/** What is typed in each dialog that comes, in order: null leaves it, `other` is its other way out */
const mockTyped: (Typed | null | 'other')[] = [];
const mockAsked: { title: string; about?: string }[] = [];
let mockProblem: { field: string; text: string } | null = null;
jest.mock('@features/secrets/ask-fields', () => ({
  askFields: async (config: {
    title: string;
    about?: string;
    other?: { onChoose: () => void };
    run: (typed: Typed, isOn: boolean, signal: AbortSignal) => Promise<typeof mockProblem>;
  }) => {
    mockAsked.push({ title: config.title, ...(config.about && { about: config.about }) });
    const typed = mockTyped.shift();
    if (typed === 'other') config.other?.onChoose();
    if (!typed || typed === 'other') return false;
    mockProblem = await config.run(typed, false, new AbortController().signal);
    return mockProblem === null;
  },
}));
let mockYes = true;
jest.mock('@shared/ui/dialog-system/ask', () => ({
  ask: ({ title }: { title: string }) => {
    mockAsked.push({ title });
    return Promise.resolve(mockYes);
  },
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const COPY = 'C:\\Cases\\B.bitsmixer.bineye';
const PASSWORD = 'pw-green-lamp';
const twice = (password: string) => ({ password, again: password });

let doc: Documents;
const start = async () => {
  doc = new Documents();
  doc.start();
  await doc.flush();
};
const sheet = () => useSheetStore.getState();
const add = (name: string, value: string) => {
  const id = sheet().addNode({ kind: 'secret', name }, { x: 0, y: 0 });
  flushHistory();
  setSecret(name, value);
  return id;
};
const rename = (id: string, name: string) => {
  expect(nameNode(id, name)).toBeNull();
  flushHistory();
};
const remove = (id: string) => {
  sheet().removeNode(id);
  flushHistory();
};
const blockIn = (path = FILE) =>
  (
    JSON.parse(containerOf(disk.files.get(path) ?? '').manifest) as {
      secrets?: { names: string[]; values: string };
    }
  ).secrets;
const document = () => useSecrets.getState().document;
/** Everything on the disk but the files that are gone and still open, which have a # */
const written = () =>
  Object.values(disk)
    .flatMap((kept: Map<string, unknown>) => [...kept])
    .filter(([name]) => !name.includes('#'))
    .map(([, held]) => (typeof held === 'string' ? held : JSON.stringify(held)))
    .join('\n');
const isAnew = () => ops.some(({ op }) => op === 'saveCommit');

async function save(): Promise<void> {
  ops.length = 0;
  await doc.save();
  expect(useDocStore.getState().dirty).toBe(false);
}
/** Another person opens it, or the same one the next day */
async function openAgain(path = FILE): Promise<void> {
  doc.retire();
  killed()();
  hostStorage.removeItem(BM_SESSION_KEY);
  secretsKey.salt = null;
  await start();
  approve(path);
  await doc.openPath(path);
}
async function keep(name: string): Promise<void> {
  await keepInDocument(name);
  await doc.flush();
}

/** A document whose file keeps API_KEY and TOKEN */
beforeEach(async () => {
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  mockTyped.length = mockAsked.length = seals.length = 0;
  mockYes = true;
  secretsKey.salt = null;
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  await start();
  add('API_KEY', 'value-api');
  add('TOKEN', 'value-token');
  mockTyped.push(twice(PASSWORD));
  await keep('API_KEY');
  await keep('TOKEN');
  approve(FILE);
  await doc.saveTo(FILE);
});
afterEach(() => {
  // No value and no password was ever written
  expect(written()).not.toMatch(/value-|pw-/);
  doc.retire();
  jest.restoreAllMocks();
});

it('asks for a new password once, and the next one who opens it for that one', async () => {
  expect(mockAsked).toEqual([{ title: 'Set a password for this document' }]);
  expect(useSecrets.getState().notes).toEqual({ API_KEY: 'document', TOKEN: 'document' });
  expect(blockIn()?.names).toEqual(['API_KEY', 'TOKEN']);
  await openAgain();
  // Nothing is asked at Open
  expect(mockAsked).toHaveLength(1);
  expect(document()).toEqual({ API_KEY: 'locked', TOKEN: 'locked' });
  expect(secretOf('API_KEY')).toBeUndefined();
  mockTyped.push({ password: 'pw-other' });
  expect(await unlockDocument()).toBe(false);
  expect(mockProblem).toEqual({ field: 'password', text: 'This isn’t the document’s password.' });
  mockTyped.push({ password: PASSWORD });
  expect(await unlockDocument()).toBe(true);
  expect(useSecrets.getState().values).toEqual({ API_KEY: 'value-api', TOKEN: 'value-token' });
  expect(useDocStore.getState().dirty).toBe(false);
});

it('two passwords that aren’t the same keep nothing', async () => {
  await doc.newDocument();
  add('NEW', 'value-new');
  mockTyped.push({ password: PASSWORD, again: 'pw-other' });
  await keep('NEW');
  expect(mockProblem?.field).toBe('again');
  expect(useSecrets.getState().notes).toEqual({ NEW: 'typed' });
});

it('a new name takes the value along, and the file has it under that one', async () => {
  const [{ id }] = sheet().nodes;
  rename(id, 'NEW_KEY');
  await save();
  expect(seals.at(-1)?.values).toContainEqual({
    ...{ name: 'NEW_KEY', value: 'value-api', was: 'API_KEY' },
  });
  // Nothing is gone, so the file isn't written anew for it
  expect(isAnew()).toBe(false);
  await openAgain();
  expect(document()).toEqual({ NEW_KEY: 'locked', TOKEN: 'locked' });
});

it('one that no node has any more is left out, and an undo brings it back', async () => {
  const old = blockIn()?.values ?? '';
  remove(sheet().nodes[0].id);
  await save();
  expect(blockIn()?.names).toEqual(['TOKEN']);
  expect(isAnew()).toBe(true);
  expect(written()).not.toContain(old);
  applyHistory('undo');
  expect(secretOf('API_KEY')).toBe('value-api');
  await save();
  expect(blockIn()?.names).toEqual(['API_KEY', 'TOKEN']);
});

it('without any node that has one no block is left, and an undo has it again', async () => {
  for (const { id } of [...sheet().nodes]) remove(id);
  await save();
  expect(blockIn()).toBeUndefined();
  applyHistory('undo');
  await save();
  expect(blockIn()?.names).toEqual(['TOKEN']);
  expect(mockAsked).toHaveLength(1);
});

it('locked, it’s written as it was, and what no Secret uses is said once', async () => {
  await openAgain();
  const old = blockIn()?.values;
  const text = 'This document also keeps API_KEY, which no Secret uses. Unlock it to take it out.';
  remove(sheet().nodes[0].id);
  await save();
  expect(blockIn()?.values).toBe(old);
  expect(useDocStore.getState().message).toEqual({ kind: 'info', text, unlocks: true });
  useDocStore.getState().set({ message: null });
  sheet().moveNode(sheet().nodes[0].id, 5, 5);
  flushHistory();
  await save();
  expect(useDocStore.getState().message).toBeNull();
  // Unlocked, the document isn't as its file any more: the Save leaves it out
  mockTyped.push({ password: PASSWORD });
  await unlockDocument();
  expect(useDocStore.getState().dirty).toBe(true);
  await save();
  expect(blockIn()?.names).toEqual(['TOKEN']);
  expect(written()).not.toContain(old);
});

it('taken out, it’s a typed value, and the file has no part of the old block', async () => {
  const old = blockIn()?.values ?? '';
  await takeOut('API_KEY');
  expect(mockAsked.at(-1)?.title).toBe('Take API_KEY out of this document?');
  expect(useSecrets.getState()).toMatchObject({
    notes: { API_KEY: 'typed', TOKEN: 'document' },
    values: { API_KEY: 'value-api' },
  });
  expect(useDocStore.getState().dirty).toBe(true);
  await save();
  expect(blockIn()?.names).toEqual(['TOKEN']);
  expect(isAnew()).toBe(true);
  expect(written()).not.toContain(old);
});

it('with the last one its password goes: the next one kept asks for a new one', async () => {
  await takeOut('API_KEY');
  await takeOut('TOKEN');
  await save();
  expect(blockIn()).toBeUndefined();
  expect(secretsKey.salt).toBeNull();
  mockTyped.push(twice('pw-new'));
  await keep('TOKEN');
  expect(mockAsked.at(-1)?.title).toBe('Set a password for this document');
  await save();
  expect(blockIn()?.names).toEqual(['TOKEN']);
});

it('with a forgotten password all can be removed, and the file has no part of the old block', async () => {
  const old = blockIn()?.values ?? '';
  await openAgain();
  mockTyped.push('other');
  mockYes = false;
  expect(await unlockDocument()).toBe(false);
  expect(mockAsked.at(-1)?.title).toBe('Remove all secrets from this document?');
  expect(document().API_KEY).toBe('locked');
  expect(useDocStore.getState().dirty).toBe(false);
  mockTyped.push('other');
  mockYes = true;
  expect(await unlockDocument()).toBe(false);
  expect(document()).toEqual({});
  expect(useDocStore.getState().dirty).toBe(true);
  // Until the Save the file has them
  expect(blockIn()?.values).toBe(old);
  await save();
  expect(blockIn()).toBeUndefined();
  expect(isAnew()).toBe(true);
  expect(written()).not.toContain(old);
  // The next one kept has a password of its own
  setSecret('TOKEN', 'value-token');
  mockTyped.push(twice('pw-new'));
  await keep('TOKEN');
  expect(mockAsked.at(-1)?.title).toBe('Set a password for this document');
});

it('all removed after another engine came: a value that is there stays, as a typed one', async () => {
  secretsKey.salt = null;
  setSecret('API_KEY', 'value-second');
  mockTyped.push('other');
  await keep('API_KEY');
  mockTyped.push('other');
  await unlockDocument();
  expect(useSecrets.getState()).toMatchObject({
    notes: { TOKEN: 'typed' },
    values: { API_KEY: 'value-second', TOKEN: 'value-token' },
  });
});

it('not taken out when the question, or the password, is left', async () => {
  mockYes = false;
  await takeOut('API_KEY');
  expect(document().API_KEY).toBe('open');
  await openAgain();
  mockYes = true;
  mockTyped.push(null);
  await takeOut('API_KEY');
  expect(document().API_KEY).toBe('locked');
  expect(useDocStore.getState().dirty).toBe(false);
});

it.each([
  ['open', false],
  ['locked', true],
])('another password for one that is %s: the old one opens nothing', async (_, isLocked) => {
  const old = blockIn()?.values ?? '';
  if (isLocked) await openAgain();
  mockTyped.push({ current: 'pw-other', ...twice('pw-new') });
  await changeDocumentPassword();
  expect(mockProblem).toEqual({ field: 'current', text: 'This isn’t the document’s password.' });
  expect(useDocStore.getState().dirty).toBe(false);
  mockTyped.push({ current: PASSWORD, ...twice('pw-new') });
  await changeDocumentPassword();
  expect(secretOf('TOKEN')).toBe('value-token');
  await save();
  expect(isAnew()).toBe(true);
  expect(written()).not.toContain(old);
  await openAgain();
  mockTyped.push({ password: PASSWORD }, { password: 'pw-new' });
  expect(await unlockDocument()).toBe(false);
  expect(await unlockDocument()).toBe(true);
});

it('another value takes the place of the one there was, without a question', async () => {
  setSecret('API_KEY', 'value-second');
  expect(document().API_KEY).toBe('other');
  const old = blockIn()?.values ?? '';
  await keep('API_KEY');
  expect(mockAsked).toHaveLength(1);
  await save();
  expect(written()).not.toContain(old);
  await openAgain();
  mockTyped.push({ password: PASSWORD });
  await unlockDocument();
  expect(secretOf('API_KEY')).toBe('value-second');
});

it('one kept in a locked document asks for its password, and the rest stays in it', async () => {
  await openAgain();
  add('THIRD', 'value-third');
  mockTyped.push({ password: PASSWORD });
  await keep('THIRD');
  expect(mockAsked.at(-1)?.title).toBe('Unlock the document’s secrets');
  await save();
  expect(blockIn()?.names).toEqual(['API_KEY', 'TOKEN', 'THIRD']);
});

it('kept while a Save writes, the document still counts as changed', async () => {
  add('THIRD', 'value-third');
  const saving = doc.save();
  await keepInDocument('THIRD');
  await saving;
  if (!blockIn()?.names.includes('THIRD')) expect(useDocStore.getState().dirty).toBe(true);
  await doc.flush();
  await save();
  expect(blockIn()?.names).toContain('THIRD');
});

it('an undo after it was kept doesn’t make the document as its file is', async () => {
  add('THIRD', 'value-third');
  await save();
  sheet().moveNode(sheet().nodes[0].id, 5, 5);
  flushHistory();
  await keep('THIRD');
  applyHistory('undo');
  expect(useDocStore.getState().dirty).toBe(true);
});

it('another engine has no key: what the block has stays, and the rest is a typed value', async () => {
  secretsKey.salt = null;
  const [{ id }] = sheet().nodes;
  rename(id, 'NEW_KEY');
  await save();
  expect(useSecrets.getState().notes).toEqual({ NEW_KEY: 'typed', TOKEN: 'document' });
  expect(blockIn()?.names).toEqual(['API_KEY', 'TOKEN']);
  // Kept again, its password is asked for
  mockTyped.push({ password: PASSWORD });
  await keep('NEW_KEY');
  await save();
  expect(blockIn()?.names).toEqual(['TOKEN', 'NEW_KEY']);
});

it('taken out with another engine there, the password is asked for first', async () => {
  secretsKey.salt = null;
  mockTyped.push({ password: PASSWORD });
  await takeOut('API_KEY');
  expect(mockAsked.at(-1)?.title).toBe('Unlock the document’s secrets');
  await save();
  expect(blockIn()?.names).toEqual(['TOKEN']);
});

it('Save As takes it along, and another document that opens locks it', async () => {
  approve(COPY);
  await doc.saveTo(COPY);
  expect(blockIn(COPY)?.names).toEqual(['API_KEY', 'TOKEN']);
  expect(document().TOKEN).toBe('open');
  approve(FILE);
  await doc.openPath(FILE);
  await doc.flush();
  expect(document()).toEqual({ API_KEY: 'locked', TOKEN: 'locked' });
  expect(secretsKey.salt).toBeNull();
});

it('unsaved changes that were kept have the block, and still leave the old one with a Save', async () => {
  const old = blockIn()?.values ?? '';
  await takeOut('API_KEY');
  await doc.flush();
  doc.retire();
  killed()();
  await start();
  expect(document()).toEqual({ TOKEN: 'locked' });
  await save();
  expect(isAnew()).toBe(true);
  expect(blockIn()?.names).toEqual(['TOKEN']);
  expect(written()).not.toContain(old);
});

it('where the file can’t be written anew it says that the old one is still in it', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await takeOut('API_KEY');
  fixed.add(FILE);
  await save();
  expect(useDocStore.getState().message?.text).toMatch(/what you removed is still in the file/);
});

it('a block that is damaged says so, and a new one takes its place', async () => {
  const content = disk.files.get(FILE) ?? '';
  const values = blockIn()?.values ?? '';
  await openAgain();
  disk.files.set(COPY, content.replace(values, 'changed'));
  approve(COPY);
  await doc.openPath(COPY);
  mockTyped.push({ password: PASSWORD });
  await unlockDocument();
  expect(mockProblem?.text).toBe('The secrets in this document are damaged.');
  expect(document()).toEqual({ API_KEY: 'damaged', TOKEN: 'damaged' });
  setSecret('TOKEN', 'value-new');
  mockTyped.push(twice('pw-new'));
  await keep('TOKEN');
  expect(mockAsked.at(-1)?.about).toBe(
    'The secrets in this document are damaged.\nThis one takes their place.'
  );
  await save();
  expect(blockIn(COPY)?.names).toEqual(['TOKEN']);
  expect(disk.files.get(COPY)).not.toContain('changed');
});

it('one of a newer version is written again as it is', async () => {
  const newer = { version: 9, names: ['API_KEY'], more: { of: [1, 2] } };
  const { manifest } = containerOf(disk.files.get(FILE) ?? '');
  await openAgain();
  disk.files.set(COPY, JSON.stringify({ ...(JSON.parse(manifest) as object), secrets: newer }));
  approve(COPY);
  await doc.openPath(COPY);
  expect(document()).toEqual({ API_KEY: 'newer' });
  remove(sheet().nodes[0].id);
  await save();
  expect(blockIn(COPY)).toEqual(newer);
  expect(useDocStore.getState().message).toBeNull();
});
