/**
 * @jest-environment node
 *
 * The secrets of documents in VS Code: what Restricted Mode refuses, which document may use which
 * secret, the `.env` file, and the command that deletes one.
 */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { SecretsHost } from './secrets-host';

const mockWorkspace = { isTrusted: true };
const mockWindow = {
  showOpenDialog: jest.fn(),
  showQuickPick: jest.fn(),
  showWarningMessage: jest.fn(),
  showInformationMessage: jest.fn(),
  showErrorMessage: jest.fn(),
};
const mockLog: string[] = [];

jest.mock(
  'vscode',
  () => {
    const log = (line: string) => void mockLog.push(line);
    return {
      env: { language: 'en' },
      get workspace() {
        return mockWorkspace;
      },
      get window() {
        return {
          ...mockWindow,
          createOutputChannel: () => ({ info: log, warn: log, error: log }),
        };
      },
      Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath }) },
    };
  },
  { virtual: true }
);

const VALUE = 'made-up-value';
const A = 'doc-a file:///a';
const B = 'doc-b file:///b';
const ownerOf = (docId: string) => Promise.resolve(docId === 'doc-a' ? A : B);

let dir: string;
let entries: Map<string, string>;
let host: SecretsHost;
let changes: number;
let heard: (() => void) | undefined;
let isFailing: boolean;
const disposables: { dispose(): unknown }[] = [];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bineye-secrets-host-'));
  entries = new Map();
  changes = 0;
  isFailing = false;
  mockWorkspace.isTrusted = true;
  mockLog.length = 0;
  Object.values(mockWindow).forEach(mock => mock.mockReset());
  const notes = new Map<string, unknown>();
  const act = <T>(run: () => T) =>
    isFailing ? Promise.reject(new Error(`the keyring has ${VALUE}`)) : Promise.resolve(run());
  const context = {
    globalStorageUri: { fsPath: dir },
    globalState: {
      get: (key: string) => notes.get(key),
      update: (key: string, value: unknown) => Promise.resolve(void notes.set(key, value)),
    },
    secrets: {
      get: (key: string) => act(() => entries.get(key)),
      store: (key: string, value: string) => act(() => void entries.set(key, value)),
      delete: (key: string) => act(() => void entries.delete(key)),
      onDidChange: (listener: () => void) => {
        heard = listener;
        return { dispose: () => (heard = undefined) };
      },
    },
    subscriptions: disposables,
  };
  host = new SecretsHost(context as unknown as vscode.ExtensionContext, () => void changes++);
});
afterEach(async () => {
  disposables.splice(0).forEach(one => one.dispose());
  await fs.rm(dir, { recursive: true, force: true });
});

async function call(op: string, rest: Record<string, unknown> = {}) {
  const { reply } = await host.answer({ op: 'deviceSecrets', call: { op, ...rest } }, ownerOf, dir);
  return reply as Record<string, unknown>;
}
const ask = (
  op: 'secretsFile' | 'secretsForget' | 'secretsChoose' | 'secretsRead',
  known?: string
) => host.answer({ op, doc: 'doc-a', known }, ownerOf, dir);

async function keep(name = 'API_KEY'): Promise<string> {
  const { id } = await call('keep', { name, value: VALUE });
  return String(id);
}

describe('the secrets on this device', () => {
  it('lets each document use those that were allowed for it', async () => {
    const id = await keep();
    await call('allow', { id, doc: 'doc-a', docPath: '' });
    expect((await call('read', { doc: 'doc-a', docPath: '' })).values).toEqual({ API_KEY: VALUE });
    expect((await call('read', { doc: 'doc-b', docPath: '' })).values).toEqual({});
    // Without a document nothing can be allowed
    expect(await call('allow', { id })).toEqual({ error: 'failed' });
    for (const file of await fs.readdir(path.join(dir, 'bitsmixer'), { withFileTypes: true }))
      if (file.isFile())
        expect(await fs.readFile(path.join(dir, 'bitsmixer', file.name), 'utf8')).not.toContain(
          VALUE
        );
  });

  it('takes the choices along with Save As, and drops those of no use at an open', async () => {
    const id = await keep();
    await keep('OTHER');
    await call('allow', { id, doc: 'doc-a' });
    await host.copy(A, B);
    expect((await call('read', { doc: 'doc-b' })).allowed).toEqual([id]);
    await host.prune(B, ['API_KEY']);
    expect((await call('read', { doc: 'doc-b' })).allowed).toEqual([id]);
    await host.prune(B, ['OTHER']);
    expect((await call('read', { doc: 'doc-b' })).allowed).toEqual([]);
    await host.prune(A, []);
    expect((await call('read', { doc: 'doc-a' })).allowed).toEqual([]);
  });

  it('logs no value when the store fails', async () => {
    isFailing = true;
    expect(await call('keep', { name: 'A', value: VALUE })).toEqual({ error: 'failed' });
    expect(mockLog).toEqual(['the secrets on this device: keep failed']);
  });

  it('tells the editors once of what another window changed', async () => {
    heard?.();
    heard?.();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(changes).toBe(1);
  });
});

describe('the .env file', () => {
  const env = () => path.join(dir, '.env');
  async function choose(): Promise<void> {
    mockWindow.showOpenDialog.mockResolvedValue([{ scheme: 'file', fsPath: env() }]);
    await ask('secretsChoose');
  }

  it('is the one that was chosen, from the document’s folder on', async () => {
    expect(await ask('secretsFile')).toEqual({});
    expect(await ask('secretsRead')).toEqual({});
    await fs.writeFile(env(), `API_KEY=${VALUE}`);
    await choose();
    expect(mockWindow.showOpenDialog).toHaveBeenCalledWith({
      defaultUri: { scheme: 'file', fsPath: dir },
    });
    expect(await ask('secretsFile')).toEqual({ path: env(), name: '.env' });
    const read = await ask('secretsRead');
    expect(read).toMatchObject({ state: 'ready', path: env(), name: '.env' });
    expect(Buffer.from(String(read.data), 'base64').toString()).toBe(`API_KEY=${VALUE}`);

    expect(await ask('secretsRead', String(read.stamp))).toMatchObject({ state: 'same' });
    await fs.writeFile(env(), 'API_KEY=other-value');
    expect(await ask('secretsRead', String(read.stamp))).toMatchObject({ state: 'ready' });
    await ask('secretsForget');
    expect(await ask('secretsRead')).toEqual({});
  });

  it('stays as it was when the dialog is cancelled', async () => {
    await choose();
    mockWindow.showOpenDialog.mockResolvedValue(undefined);
    expect(await ask('secretsChoose')).toEqual({ cancelled: true });
    expect(await ask('secretsFile')).toMatchObject({ name: '.env' });
  });

  it('says what is wrong with it', async () => {
    await choose();
    expect(await ask('secretsRead')).toEqual({ path: env(), name: '.env', state: 'gone' });
    await fs.mkdir(env());
    expect(await ask('secretsRead')).toMatchObject({ state: 'notFile' });
    await fs.rmdir(env());
    await fs.writeFile(env(), 'x'.repeat((1 << 20) + 1));
    expect(await ask('secretsRead')).toMatchObject({ state: 'tooLarge' });
  });
});

it('reads and gives nothing in Restricted Mode', async () => {
  mockWorkspace.isTrusted = false;
  const refused = { code: 'restricted' };
  await expect(call('list')).rejects.toMatchObject(refused);
  for (const op of ['secretsFile', 'secretsRead', 'secretsChoose', 'secretsForget'] as const)
    await expect(ask(op)).rejects.toMatchObject(refused);
  expect(mockWindow.showOpenDialog).not.toHaveBeenCalled();
});

describe('BinEye: Secrets on This Device', () => {
  const deletes = () => mockWindow.showWarningMessage.mock.calls;
  const pick = (...labels: string[]) =>
    labels.forEach(label =>
      mockWindow.showQuickPick.mockImplementationOnce((items: { label: string }[]) =>
        Promise.resolve(items.find(item => item.label.includes(label)))
      )
    );

  it('shows names and times, and asks before one is deleted', async () => {
    await keep();
    await keep('OTHER');
    pick('API_KEY', 'Delete…');
    mockWindow.showWarningMessage.mockResolvedValueOnce(undefined);
    await host.showList();
    const [shown] = mockWindow.showQuickPick.mock.calls[0] as [Record<string, unknown>[]];
    expect(shown.map(({ label }) => label)).toEqual(['API_KEY', 'OTHER']);
    expect(shown[0].description).toMatch(/^changed on .*\d{4}$/);
    expect(JSON.stringify(mockWindow.showQuickPick.mock.calls)).not.toContain(VALUE);
    expect(deletes()).toEqual([
      [
        'Delete API_KEY from this device?',
        { modal: true, detail: 'Documents that use it won’t have a value.' },
        'Delete',
      ],
    ]);
    expect((await call('list')).secrets).toHaveLength(2);

    pick('API_KEY', 'Delete…');
    mockWindow.showWarningMessage.mockResolvedValueOnce('Delete');
    await host.showList();
    expect((await call('list')).secrets).toMatchObject([{ name: 'OTHER' }]);
    expect([...entries.values()].join()).not.toContain('API_KEY');
    expect(mockWindow.showErrorMessage).not.toHaveBeenCalled();
  });

  it('says that there is none, and that the store fails', async () => {
    await host.showList();
    expect(mockWindow.showInformationMessage).toHaveBeenCalledWith(
      'No secrets are kept on this device yet.'
    );
    isFailing = true;
    await host.showList();
    expect(mockWindow.showErrorMessage).toHaveBeenCalledTimes(1);
    expect(mockWindow.showQuickPick).not.toHaveBeenCalled();
  });
});
