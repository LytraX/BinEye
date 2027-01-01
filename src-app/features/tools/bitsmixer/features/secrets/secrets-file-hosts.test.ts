/** The `.env` file of a document in VS Code and in the browser, from the choice to the values */
import '@i18n';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { bytesToBase64 } from '@shared/utils/base64';
import { idb, type FileEntry } from '@/bitsmixer/features/document/web-host-test-utils';
import type * as VscodeHost from '@/bitsmixer/features/document/vscode-host';
import {
  copyWebSaveDestinations,
  pruneWebSaveDestinations,
  saveDestinationOwner,
} from '@/bitsmixer/features/document/web-storage';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { clearSecrets, useSecrets } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import {
  checkSecretsFile,
  chooseSecretsFile,
  leaveSecretsFile,
  openSecretsFile,
  permitSecretsFile,
} from './secrets-file';
import { inVscode, onWeb, type SecretsFileHost, type WebDocument } from './secrets-file-hosts';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/features/document/vscode-host', () => ({
  ...jest.requireActual<typeof VscodeHost>('@/bitsmixer/features/document/vscode-host'),
  request: (...a: unknown[]) => Promise.resolve(mockRequest(...a)),
}));
const mockSnack = jest.fn();
jest.mock('@shared/ui/snack', () => ({ showSnack: (...a: unknown[]) => mockSnack(...a) }));

const EMPTY: DocSheet = {
  id: 'sheet-1',
  displayName: 'First',
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  hideSpeedNotes: false,
  frames: [],
};
const settled = () => new Promise(resolve => setTimeout(resolve, 5));
const add = (name: string) =>
  useSheetStore.getState().addNode({ kind: 'secret', name }, { x: 0, y: 0 });

async function open(host: SecretsFileHost): Promise<void> {
  clearSecrets();
  useSheetsStore.getState().loadAll([EMPTY], EMPTY.id);
  add('A');
  openSecretsFile(host, true);
  await settled();
}
const values = () => useSecrets.getState().values;
const file = () => useSecrets.getState().file;

beforeEach(() => {
  mockRequest.mockReset();
  mockSnack.mockReset();
  idb.clear();
});
afterEach(() => expect(mockSnack).not.toHaveBeenCalled());

describe('in VS Code', () => {
  const chosen = { path: '/work/.env', name: '.env' };
  const data = bytesToBase64(new TextEncoder().encode('A=one'));
  afterEach(() => useDocStore.getState().set({ isTrusted: true }));

  it('is asked of the extension, by the document', async () => {
    mockRequest.mockImplementation(({ op }: { op: string }) =>
      op === 'secretsFile' ? chosen : { ...chosen, state: 'ready', stamp: 's', data }
    );
    await open(inVscode('doc-1'));
    expect(values()).toEqual({ A: 'one' });
    expect(file()).toEqual(chosen);
    mockRequest.mockReturnValue({ ...chosen, state: 'same' });
    await checkSecretsFile();
    expect(mockRequest).toHaveBeenLastCalledWith({ op: 'secretsRead', doc: 'doc-1', known: 's' });
    expect(values()).toEqual({ A: 'one' });
    mockRequest.mockReturnValue({ cancelled: true });
    await chooseSecretsFile();
    expect(values()).toEqual({ A: 'one' });
    mockRequest.mockReturnValue({});
    await leaveSecretsFile();
    expect(values()).toEqual({});
  });

  it('isn’t asked for in Restricted Mode, until the folder is trusted', async () => {
    useDocStore.getState().set({ isTrusted: false });
    await open(inVscode('doc-1'));
    add('B');
    await checkSecretsFile();
    expect(mockRequest).not.toHaveBeenCalled();
    expect(file()).toBeNull();
  });
});

/** A file as the browser gives it: jsdom's has no `arrayBuffer` */
function fileOf(text: string, lastModified: number): File {
  const given = new File([text], '.env', { lastModified });
  return Object.assign(given, {
    arrayBuffer: () => Promise.resolve(new TextEncoder().encode(text).buffer),
  });
}

describe('in a browser', () => {
  const disk = { text: 'A=one', changed: 1, permission: 'granted', error: '' };
  const handle = {
    kind: 'file',
    name: '.env',
    isSameEntry: (other: unknown) => Promise.resolve(other === handle),
    queryPermission: () => Promise.resolve(disk.permission),
    requestPermission: jest.fn(() => Promise.resolve((disk.permission = 'granted'))),
    getFile: () =>
      disk.error
        ? Promise.reject(new DOMException('', disk.error))
        : Promise.resolve(fileOf(disk.text, disk.changed)),
  };
  const documentHandle = (name: string) => {
    const one: Partial<FileEntry> & Record<string, unknown> = { kind: 'file', name };
    one.isSameEntry = (other: unknown) => Promise.resolve(other === one);
    return one as unknown as FileSystemFileHandle;
  };
  const mine = documentHandle('a.bitsmixer.bineye');
  const now: WebDocument = { doc: 'doc-1', slot: 'doc-1', file: mine };
  const picker = jest.fn();
  const pick = () => {
    Object.assign(window, { showOpenFilePicker: picker });
    picker.mockResolvedValue([handle]);
  };
  beforeEach(() => {
    Object.assign(disk, { text: 'A=one', changed: 1, permission: 'granted', error: '' });
    handle.requestPermission.mockClear();
    picker.mockReset();
  });
  afterEach(() => Reflect.deleteProperty(window, 'showOpenFilePicker'));

  it('keeps the handle of the file for the document, and nothing of what is in it', async () => {
    pick();
    await open(onWeb(() => now));
    expect(idb.size).toBe(0);
    await chooseSecretsFile();
    expect(picker).toHaveBeenCalledWith({ startIn: mine });
    expect(file()).toEqual({ name: '.env' });
    expect(values()).toEqual({ A: 'one' });
    const kept = [...idb.values()].flatMap(value =>
      value instanceof Map
        ? [...value.values()].flatMap(of => [...(of as Map<string, unknown>)])
        : []
    );
    expect(kept).toEqual([['secrets:file', handle]]);

    // The page is loaded again
    await open(onWeb(() => now));
    expect(values()).toEqual({ A: 'one' });
    Object.assign(disk, { text: 'A=two', changed: 2 });
    await checkSecretsFile();
    expect(values()).toEqual({ A: 'two' });
    // Another file of the same document has none
    await open(onWeb(() => ({ ...now, file: documentHandle('b.bitsmixer.bineye') })));
    expect(file()).toBeNull();
  });

  it('asks for permission only by a press', async () => {
    pick();
    await open(onWeb(() => now));
    await chooseSecretsFile();
    disk.permission = 'prompt';
    await open(onWeb(() => now));
    expect(file()).toEqual({ name: '.env', problem: 'permission' });
    await checkSecretsFile();
    expect(handle.requestPermission).not.toHaveBeenCalled();
    await permitSecretsFile();
    expect(handle.requestPermission).toHaveBeenCalledWith({ mode: 'read' });
    expect(values()).toEqual({ A: 'one' });
  });

  it.each([
    ['NotFoundError', 'gone'],
    ['NotReadableError', 'locked'],
    ['TypeMismatchError', 'notFile'],
    ['NotAllowedError', 'permission'],
    ['SecurityError', 'denied'],
  ])('%s: the file is %s', async (error, problem) => {
    pick();
    await open(onWeb(() => now));
    await chooseSecretsFile();
    disk.error = error;
    await checkSecretsFile();
    expect(file()).toEqual({ name: '.env', problem });
    expect(values()).toEqual({});
  });

  it('goes along with Save As in the place of the other file’s, and stays while there is a Secret', async () => {
    pick();
    await open(onWeb(() => now));
    await chooseSecretsFile();
    const other = documentHandle('b.bitsmixer.bineye');
    const from = await saveDestinationOwner('doc-1', 'doc-1', mine);
    const to = await saveDestinationOwner('doc-1', 'doc-1', other);
    await copyWebSaveDestinations('doc-1', from, to);
    const there = onWeb(() => ({ ...now, file: other }));
    expect(await there.file()).toEqual({ name: '.env' });
    await pruneWebSaveDestinations('doc-1', from, ['secrets:file']);
    expect(await onWeb(() => now).file()).toEqual({ name: '.env' });
    await pruneWebSaveDestinations('doc-1', from, []);
    expect(await onWeb(() => now).file()).toBeNull();
    // The document that has none now is saved over the one that has
    await copyWebSaveDestinations('doc-1', from, to);
    expect(await onWeb(() => ({ ...now, file: other })).file()).toBeNull();
  });

  it('a cancelled picker leaves it as it was', async () => {
    pick();
    await open(onWeb(() => now));
    await chooseSecretsFile();
    picker.mockRejectedValue(new DOMException('', 'AbortError'));
    await chooseSecretsFile();
    expect(values()).toEqual({ A: 'one' });
    await leaveSecretsFile();
    expect(file()).toBeNull();
    expect(await onWeb(() => now).file()).toBeNull();
  });

  it('without the pickers it has the file until the document is closed', async () => {
    const given = fileOf('A=one\nB=two', 1);
    const click = jest.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement
    ) {
      expect([this.type, this.accept]).toEqual(['file', '']);
      Object.defineProperty(this, 'files', { value: [given] });
      this.onchange?.(new Event('change'));
    });
    await open(onWeb(() => now));
    await chooseSecretsFile();
    expect(file()).toEqual({ name: '.env', isOnlyHeld: true });
    add('B');
    await settled();
    expect(values()).toEqual({ A: 'one', B: 'two' });
    expect(idb.size).toBe(0);
    // It can't be read since it changed on the disk
    given.arrayBuffer = () => Promise.reject(new DOMException('', 'NotReadableError'));
    await checkSecretsFile();
    expect(values()).toEqual({ A: 'one', B: 'two' });
    add('C');
    await settled();
    expect(file()?.problem).toBe('changed');
    await open(onWeb(() => now));
    expect(file()).toBeNull();
    click.mockRestore();
  });
});
