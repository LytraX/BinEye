import '@i18n';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import {
  deviceSecretsDisk,
  fakeDeviceSecrets,
  type DeviceSecretsDisk,
} from '@shared/tools/bitsmixer/device-secrets-test-utils';
import type { DeviceSecretsRequest } from '@shared/tools/bitsmixer/device-secrets';
import { changeDevice, useDeviceSecrets } from '@features/secrets/device-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { nameNode } from '@/bitsmixer/stores/node-name';
import { clearSecrets, secretOf, setSecret, useSecrets } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import {
  allowOnDocument,
  canKeepOnDevice,
  checkDeviceSecrets,
  keepOnDevice,
  keepTyped,
  leaveOnDocument,
  moveDeviceSecrets,
  openDeviceSecrets,
} from './device';

const mockSnack = jest.fn();
jest.mock('@shared/ui/snack', () => ({ showSnack: (...a: unknown[]) => mockSnack(...a) }));
/** Questions, by their answers; one that isn't expected fails its test */
const mockAsk = jest.fn();
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: (...a: unknown[]) => mockAsk(...a) }));
/** The password typed in a dialog that asks for one; null leaves it */
let mockPassword: string | null = null;
const mockAsked: string[] = [];
jest.mock('@features/secrets/ask-fields', () => ({
  askFields: async (config: {
    title: string;
    about?: string;
    run: (typed: Record<string, string>) => Promise<unknown>;
  }) => {
    mockAsked.push([config.title, config.about].filter(Boolean).join(': '));
    if (mockPassword === null) return false;
    const problem = await config.run({ password: mockPassword, again: mockPassword });
    return problem === null;
  },
}));

const EMPTY: DocSheet = {
  id: 'sheet-1',
  displayName: 'First',
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  hideSpeedNotes: false,
  frames: [],
};
const DOC = 'C:\\work\\a.bitsmixer.bineye';
let disk: DeviceSecretsDisk;
/** What this window's host was asked */
let asked: DeviceSecretsRequest[];
/** Held answers, in their order */
let held: (() => void)[] | null;

const settled = async () => {
  for (let k = 0; k < 60; k++) await Promise.resolve();
};
const add = (name: string) =>
  useSheetStore.getState().addNode({ kind: 'secret', name }, { x: 0, y: 0 });
const open = async (docPath: string, ...names: string[]) => {
  clearSecrets();
  useSheetsStore.getState().loadAll([EMPTY], EMPTY.id);
  names.forEach(add);
  openDeviceSecrets('doc-1', docPath, names.length > 0);
  await settled();
};
const noteOf = (name: string) => useSecrets.getState().device[name];

beforeEach(() => {
  disk = deviceSecretsDisk();
  asked = [];
  held = null;
  const win = fakeDeviceSecrets(disk);
  Object.assign(globalThis, {
    bmDeviceSecrets: async (request: DeviceSecretsRequest) => {
      asked.push(request);
      const answer = await win.bmDeviceSecrets(request);
      if (held && request.op === 'read') await new Promise<void>(go => held?.push(go));
      return answer;
    },
  });
  mockSnack.mockReset();
  mockAsk.mockReset().mockRejectedValue(new Error('not expected to ask'));
  mockPassword = null;
  mockAsked.length = 0;
});

it('keeps a typed value, which is there again when the document is opened', async () => {
  await open(DOC, 'API_KEY');
  setSecret('API_KEY', 'blue');
  await keepTyped('API_KEY');
  expect(useSecrets.getState().notes.API_KEY).toBe('device');
  expect(secretOf('API_KEY')).toBe('blue');
  await open(DOC, 'API_KEY');
  expect(secretOf('API_KEY')).toBe('blue');
  expect(mockSnack).not.toHaveBeenCalled();
});

it('another document is offered it, and has it after one press, until it gives it up', async () => {
  await open(DOC, 'API_KEY');
  await keepOnDevice('API_KEY', 'blue');
  await open('C:\\work\\other.bitsmixer.bineye', 'API_KEY');
  expect(secretOf('API_KEY')).toBeUndefined();
  expect(noteOf('API_KEY')).toBe('offered');
  await allowOnDocument('API_KEY');
  expect(secretOf('API_KEY')).toBe('blue');
  await leaveOnDocument('API_KEY');
  expect(secretOf('API_KEY')).toBeUndefined();
  expect(noteOf('API_KEY')).toBe('offered');
});

it('a Secret that is added or renamed is read for', async () => {
  await open(DOC, 'API_KEY');
  await keepOnDevice('API_KEY', 'blue');
  await open(DOC);
  const node = add('OTHER');
  await settled();
  expect(noteOf('OTHER')).toBeUndefined();
  nameNode(node, 'API_KEY');
  await settled();
  expect(secretOf('API_KEY')).toBe('blue');
});

it('asks before it replaces the value others use, and changes nothing without a yes', async () => {
  await open(DOC, 'API_KEY');
  await keepOnDevice('API_KEY', 'blue');
  setSecret('API_KEY', 'red');
  mockAsk.mockResolvedValueOnce(null);
  await keepTyped('API_KEY');
  expect(useSecrets.getState().notes.API_KEY).toBe('typed');
  expect(disk.file?.kept[0].value).toBe('blue');
  mockAsk.mockResolvedValueOnce(true);
  await keepTyped('API_KEY');
  expect(useSecrets.getState().notes.API_KEY).toBe('device');
  expect(disk.file?.kept.map(({ value }) => value)).toEqual(['red']);
});

it('without a keyring it goes on with a master password, or leaves the value as it was', async () => {
  disk.system = { available: false, why: 'noKeyring' };
  await open(DOC, 'API_KEY');
  setSecret('API_KEY', 'blue');
  await keepTyped('API_KEY');
  expect(mockAsked).toEqual([
    'Set a master password: No keyring is set up on this desktop yet.\nA master password works without it.',
  ]);
  expect(useSecrets.getState().notes.API_KEY).toBe('typed');
  expect(mockSnack).not.toHaveBeenCalled();
  mockPassword = 'pw';
  await keepTyped('API_KEY');
  expect(useSecrets.getState().notes.API_KEY).toBe('device');
  expect(disk.file?.by).toBe('password');
});

it('locked, it asks nothing by itself; opened in Settings, the document has its value', async () => {
  await open(DOC, 'API_KEY');
  await keepOnDevice('API_KEY', 'blue');
  await changeDevice({ op: 'protect', by: 'password', password: 'pw' });
  await changeDevice({ op: 'lock' });
  expect(secretOf('API_KEY')).toBeUndefined();
  expect(noteOf('API_KEY')).toBe('locked');
  await open(DOC, 'API_KEY');
  expect(noteOf('API_KEY')).toBe('locked');
  expect(mockAsked).toEqual([]);
  await changeDevice({ op: 'unlock', password: 'pw' });
  expect(secretOf('API_KEY')).toBe('blue');
});

it('Use it here on locked ones asks for the password at once', async () => {
  await open(DOC, 'API_KEY');
  await keepOnDevice('API_KEY', 'blue');
  await changeDevice({ op: 'protect', by: 'password', password: 'pw' });
  await changeDevice({ op: 'lock' });
  await open('C:\\work\\other.bitsmixer.bineye', 'API_KEY');
  mockPassword = 'pw';
  await allowOnDocument('API_KEY');
  expect(mockAsked).toEqual(['Unlock the secrets']);
  expect(secretOf('API_KEY')).toBe('blue');
});

it('sees what another window did when this one has the focus', async () => {
  await open(DOC, 'API_KEY');
  await keepOnDevice('API_KEY', 'blue');
  const other = fakeDeviceSecrets(disk);
  const id = disk.file?.kept[0].id ?? '';
  await other.bmDeviceSecrets({ op: 'keep', name: 'API_KEY', value: 'red', replaces: id });
  await checkDeviceSecrets();
  expect(secretOf('API_KEY')).toBe('red');
  await other.bmDeviceSecrets({ op: 'delete', id });
  await checkDeviceSecrets();
  expect(secretOf('API_KEY')).toBeUndefined();
  expect(noteOf('API_KEY')).toBeUndefined();
});

it('a late answer for the document before gives nothing to the next one', async () => {
  await open(DOC, 'API_KEY');
  await keepOnDevice('API_KEY', 'blue');
  held = [];
  await open(DOC, 'API_KEY');
  const late = held;
  held = null;
  await open('C:\\work\\other.bitsmixer.bineye', 'API_KEY');
  late.forEach(go => go());
  await settled();
  expect(noteOf('API_KEY')).toBe('offered');
});

it('goes on under the document’s new path after Save As', async () => {
  await open(DOC, 'API_KEY');
  moveDeviceSecrets('C:\\work\\b.bitsmixer.bineye');
  await checkDeviceSecrets();
  expect(asked.at(-1)).toMatchObject({ op: 'read', docPath: 'C:\\work\\b.bitsmixer.bineye' });
});

it.each(['keyLost', 'noSystem', 'damaged', 'newer'] as const)(
  'says %s where the document used one, and says why when one can’t be kept',
  async trouble => {
    await open(DOC, 'API_KEY', 'OTHER');
    await keepOnDevice('API_KEY', 'blue');
    disk.trouble = trouble;
    await checkDeviceSecrets();
    expect(noteOf('API_KEY')).toBe(trouble);
    expect(secretOf('API_KEY')).toBeUndefined();
    setSecret('OTHER', 'red');
    await keepTyped('OTHER');
    expect(mockSnack).toHaveBeenCalledTimes(1);
    expect(useSecrets.getState().notes.OTHER).toBe('typed');
  }
);

it('a host that fails is said, and a typed value stays', async () => {
  await open(DOC, 'API_KEY');
  Object.assign(globalThis, { bmDeviceSecrets: () => Promise.reject(new Error('gone')) });
  setSecret('API_KEY', 'blue');
  await expect(keepOnDevice('API_KEY', 'blue')).resolves.toBe(false);
  expect(mockSnack).toHaveBeenCalledTimes(1);
  expect(secretOf('API_KEY')).toBe('blue');
  expect(useDeviceSecrets.getState().isFailed).toBe(true);
});

it('one that is kept but not allowed stays typed', async () => {
  await open(DOC, 'API_KEY');
  const host = globalThis as unknown as ReturnType<typeof fakeDeviceSecrets>;
  const asIs = host.bmDeviceSecrets.bind(host);
  Object.assign(globalThis, {
    bmDeviceSecrets: (request: DeviceSecretsRequest) =>
      request.op === 'allow' ? Promise.resolve({ error: 'notApproved' }) : asIs(request),
  });
  setSecret('API_KEY', 'blue');
  await expect(keepOnDevice('API_KEY', 'blue')).resolves.toBe(false);
  expect(useSecrets.getState().notes.API_KEY).toBe('typed');
  expect(mockSnack).toHaveBeenCalledTimes(1);
});

it('where only the system can keep them and doesn’t, it isn’t offered and no password is asked for', async () => {
  disk.system = { available: false, why: 'noService', isOnlyWay: true };
  await open(DOC, 'API_KEY');
  expect(canKeepOnDevice()).toBe(false);
  setSecret('API_KEY', 'blue');
  await keepTyped('API_KEY');
  expect(mockAsked).toEqual([]);
  expect(useSecrets.getState().notes.API_KEY).toBe('typed');
  expect(mockSnack).toHaveBeenCalledTimes(1);
});

it('in Restricted Mode nothing is asked of the host, and it is read once the folder is trusted', async () => {
  await open(DOC, 'API_KEY');
  await keepOnDevice('API_KEY', 'blue');
  asked.length = 0;
  useDocStore.getState().set({ isTrusted: false });
  await open(DOC, 'API_KEY');
  await checkDeviceSecrets();
  expect(canKeepOnDevice()).toBe(false);
  expect(asked).toEqual([]);
  expect(useSecrets.getState().device).toEqual({});
  useDocStore.getState().set({ isTrusted: true });
  await open(DOC, 'API_KEY');
  expect(secretOf('API_KEY')).toBe('blue');
});
