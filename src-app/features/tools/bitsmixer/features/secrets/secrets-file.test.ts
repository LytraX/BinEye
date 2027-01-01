import '@i18n';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { bytesToBase64 } from '@shared/utils/base64';
import { clearSecrets, secretOf, useSecrets } from '@/bitsmixer/stores/secrets';
import { nameNode } from '@/bitsmixer/stores/node-name';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { onDesktop } from './secrets-file-hosts';
import {
  checkSecretsFile,
  chooseSecretsFile,
  leaveSecretsFile,
  moveSecretsFile,
  openSecretsFile,
} from './secrets-file';

const mockSnack = jest.fn();
jest.mock('@shared/ui/snack', () => ({ showSnack: (...a: unknown[]) => mockSnack(...a) }));

/** The host: the file each document has, by the document's path */
const chosen = new Map<string, string>();
const disk = new Map<string, string>();
const asked: { op: string; docPath: string; known?: string }[] = [];
/** Readings wait for these, in their order: a share that is slow */
let held: (() => void)[] | null = null;
let picks: { success: boolean; error?: string; path?: string } = { success: true };

const reply = ({ op, docPath, known }: { op: string; docPath: string; known?: string }) => {
  const path = chosen.get(docPath);
  if (op === 'secretsForget') chosen.delete(docPath);
  if (!path || op === 'secretsForget') return { ok: true };
  const of = { ok: true, path, name: '.env' };
  if (op === 'secretsFile') return of;
  const text = disk.get(path);
  if (text === undefined) return { ...of, state: 'gone' };
  if (known === text) return { ...of, state: 'same' };
  const data = bytesToBase64(new TextEncoder().encode(text));
  return { ...of, state: 'ready', stamp: text, data };
};
Object.assign(globalThis, {
  __bmDocFile: async (request: { op: string; docPath: string; known?: string }) => {
    asked.push(request);
    const answer = reply(request);
    if (held && request.op === 'secretsRead') await new Promise<void>(go => held?.push(go));
    return answer;
  },
  bmChooseSecretsFile: async (_doc: string, docPath: string) => {
    if (picks.success && picks.path) chosen.set(docPath, picks.path);
    return Promise.resolve(picks);
  },
});

const settled = async () => {
  for (let k = 0; k < 20; k++) await Promise.resolve();
};
const EMPTY: DocSheet = {
  id: 'sheet-1',
  displayName: 'First',
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  hideSpeedNotes: false,
  frames: [],
};
const add = (name: string) =>
  useSheetStore.getState().addNode({ kind: 'secret', name }, { x: 0, y: 0 });
const reads = () => asked.filter(({ op }) => op === 'secretsRead').length;

const DOC = 'C:\\work\\a.bitsmixer.bineye';
const ENV = 'C:\\work\\.env';
/** As a document is shown: what was there goes, and its own sheets are read */
const open = async (...names: string[]) => {
  clearSecrets();
  useSheetsStore.getState().loadAll([EMPTY], EMPTY.id);
  names.forEach(add);
  openSecretsFile(onDesktop('doc-1', DOC), names.length > 0);
  await settled();
};

beforeEach(() => {
  chosen.clear();
  disk.clear();
  held = null;
  asked.length = 0;
  picks = { success: true, path: ENV };
  mockSnack.mockReset();
});

it('reads the file of a document as it opens, for the names it has', async () => {
  chosen.set(DOC, ENV);
  disk.set(ENV, 'A=one\nOTHER=two');
  await open('A', 'B');
  expect(useSecrets.getState()).toEqual({
    values: { A: 'one' },
    notes: { A: 'file', B: 'notInFile' },
    file: { name: '.env', path: ENV },
    device: {},
    document: {},
  });
});

it('asks nothing for a document without a secret', async () => {
  chosen.set(DOC, ENV);
  await open();
  expect(asked).toEqual([]);
});

it('reads it again for a new name, and by the focus only when it changed', async () => {
  chosen.set(DOC, ENV);
  disk.set(ENV, 'A=one\nB=two');
  await open('A');
  const node = add('C');
  await settled();
  nameNode(node, 'B');
  await settled();
  expect(secretOf('B')).toBe('two');
  await checkSecretsFile();
  expect(asked.at(-1)?.known).toBe('A=one\nB=two');
  disk.set(ENV, 'A=new\nB=two');
  await checkSecretsFile();
  expect(secretOf('A')).toBe('new');
  disk.delete(ENV);
  await checkSecretsFile();
  expect(useSecrets.getState().values).toEqual({});
  expect(useSecrets.getState().file?.problem).toBe('gone');
  disk.set(ENV, 'A=back');
  await checkSecretsFile();
  expect(secretOf('A')).toBe('back');
});

it('a new name during a slow reading is read too, though the file is as it was', async () => {
  chosen.set(DOC, ENV);
  disk.set(ENV, 'A=one\nB=two');
  await open('A');
  held = [];
  void checkSecretsFile();
  await settled();
  add('B');
  void checkSecretsFile();
  await settled();
  expect(held).toHaveLength(1);
  while (held.length) {
    held.shift()?.();
    await settled();
  }
  expect(secretOf('B')).toBe('two');
});

it('a slow reading for the document before gives nothing to the next one', async () => {
  chosen.set(DOC, ENV);
  disk.set(ENV, 'A=one');
  held = [];
  await open('A');
  const [late] = held;
  held = null;
  chosen.clear();
  await open('A');
  late();
  await settled();
  expect(useSecrets.getState()).toEqual({
    values: {},
    notes: {},
    file: null,
    device: {},
    document: {},
  });
});

it('chooses a file, takes another, and leaves it', async () => {
  disk.set(ENV, 'A=one');
  disk.set('D:\\.env', 'A=two');
  await open('A');
  await chooseSecretsFile();
  expect(secretOf('A')).toBe('one');
  picks = { success: false, error: 'user-cancelled' };
  await chooseSecretsFile();
  expect(secretOf('A')).toBe('one');
  picks = { success: true, path: 'D:\\.env' };
  await chooseSecretsFile();
  expect(secretOf('A')).toBe('two');
  await leaveSecretsFile();
  expect(useSecrets.getState()).toEqual({
    values: {},
    notes: {},
    file: null,
    device: {},
    document: {},
  });
  expect(chosen.size).toBe(0);
  expect(mockSnack).not.toHaveBeenCalled();
  picks = { success: false, error: 'save-destinations-unreadable' };
  await chooseSecretsFile();
  expect(mockSnack).toHaveBeenCalledTimes(1);
});

it('a file that was given up during a slow reading stays given up', async () => {
  chosen.set(DOC, ENV);
  disk.set(ENV, 'A=one');
  await open('A');
  held = [];
  disk.set(ENV, 'A=two');
  void checkSecretsFile();
  await settled();
  await leaveSecretsFile();
  held.forEach(go => go());
  await settled();
  expect(useSecrets.getState().file).toBeNull();
});

it('goes on with the document’s new file after Save As', async () => {
  chosen.set(DOC, ENV);
  disk.set(ENV, 'A=one');
  await open('A');
  chosen.set('C:\\work\\b.bitsmixer.bineye', ENV);
  moveSecretsFile(onDesktop('doc-1', 'C:\\work\\b.bitsmixer.bineye'));
  await checkSecretsFile();
  expect(asked.at(-1)?.docPath).toBe('C:\\work\\b.bitsmixer.bineye');
  expect(secretOf('A')).toBe('one');
});

it('says what is wrong with a file that isn’t text, and reads it once', async () => {
  chosen.set(DOC, ENV);
  disk.set(ENV, 'x'.repeat((1 << 20) + 1));
  await open('A');
  expect(useSecrets.getState().file?.problem).toBe('tooLarge');
  const before = reads();
  await checkSecretsFile();
  expect(reads()).toBe(before + 1);
  expect(useSecrets.getState().file?.problem).toBe('tooLarge');
});
