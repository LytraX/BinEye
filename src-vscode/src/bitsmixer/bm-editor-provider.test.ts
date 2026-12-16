/**
 * @jest-environment node
 *
 * A BitsMixer document has one editor (VSCODE.md, "The editor"): a second one that VS Code opens
 * for it (a split) is closed and the first is shown, so saves, backups, undo and revert always go
 * to the page that has the work.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { BM_VSCODE_PROTOCOL } from '@shared/tools/bitsmixer/vscode/protocol';
import type { SettingsSync } from '../settings/settings-sync';
import { BmEditorProvider, type BmDocument } from './bm-editor-provider';

const mockShowInformationMessage = jest.fn();

jest.mock(
  'vscode',
  () => ({
    EventEmitter: class {
      private readonly listeners: ((e: unknown) => void)[] = [];
      event = (f: (e: unknown) => void) => void this.listeners.push(f);
      fire(e: unknown) {
        for (const f of this.listeners) f(e);
      }
    },
    commands: { getCommands: () => Promise.resolve([]) },
    env: {},
    window: {
      createOutputChannel: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
      onDidChangeWindowState: () => undefined,
      showInformationMessage: (...args: unknown[]) => mockShowInformationMessage(...args),
    },
    workspace: { isTrusted: true, onDidGrantWorkspaceTrust: () => undefined },
  }),
  { virtual: true }
);
jest.mock('../view', () => ({
  appRoot: () => undefined,
  getBinEyeContent: () => Promise.resolve(''),
}));

const token = {} as vscode.CancellationToken;

let dir: string;
let provider: BmEditorProvider;

beforeEach(() => {
  mockShowInformationMessage.mockClear();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-editor-provider-'));
  provider = new BmEditorProvider(
    { globalStorageUri: uriOf('global'), subscriptions: [] } as unknown as vscode.ExtensionContext,
    {
      attach: () => ({ receive: () => false, dispose: () => undefined }),
      snapshot: () => ({}),
    } as unknown as SettingsSync,
    () => false
  );
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function uriOf(name: string, scheme = 'file'): vscode.Uri {
  return {
    scheme,
    fsPath: path.join(dir, name),
    path: `/${name}`,
    with: (change: { scheme: string }) => uriOf(name, change.scheme),
    toString: () => `${scheme}:/${name}`,
  } as unknown as vscode.Uri;
}

/** An editor as VS Code opens it, with a page in it whose sheet is `content` */
class Editor {
  readonly asked: string[] = [];
  disposed = false;
  revealed = 0;
  private receive: (m: unknown) => void = () => undefined;
  private onDispose: () => void = () => undefined;

  constructor(private readonly content: string) {}

  readonly panel = {
    active: true,
    reveal: () => void this.revealed++,
    onDidChangeViewState: () => ({ dispose: () => undefined }),
    onDidDispose: (f: () => void) => void (this.onDispose = f),
    dispose: () => this.close(),
    webview: {
      onDidReceiveMessage: (f: (m: unknown) => void) => {
        this.receive = f;
        return { dispose: () => undefined };
      },
      postMessage: (m: Record<string, unknown>) => {
        if (m.type === 'bmAsk') this.answer(m);
        return Promise.resolve(true);
      },
    },
  } as unknown as vscode.WebviewPanel;

  async open(document: BmDocument): Promise<this> {
    await provider.resolveCustomEditor(document, this.panel, token);
    this.receive({ type: 'bm', id: 1, op: 'ready', protocol: BM_VSCODE_PROTOCOL });
    return this;
  }

  edit(step: number): void {
    this.receive({ type: 'bm', id: step + 1, op: 'edit', step, label: 'Edit', dirty: true });
  }

  close(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.onDispose();
  }

  private answer(ask: Record<string, unknown>): void {
    const bytes = new TextEncoder().encode(this.content);
    const op = String(ask.op);
    if (op !== 'pull') this.asked.push(op);
    const answers: Record<string, object> = {
      save: { src: 's', size: bytes.length },
      backup: { src: 's', size: bytes.length, from: 0, gen: 'g' },
      pull: { bytes },
      history: { outcome: 'applied', dirty: true },
    };
    this.receive({ type: 'bmAnswer', id: ask.id, ok: true, ...answers[op] });
  }
}

const FILE = 'sheet.bitsmixer.bineye';

async function split(uri = uriOf(FILE)) {
  const document = provider.openCustomDocument(uri, {} as vscode.CustomDocumentOpenContext, token);
  const first = await new Editor('the work').open(document);
  const second = await new Editor('an empty sheet').open(document);
  return { document, first, second };
}

const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');

it('closes a second editor, shows the first and says why', async () => {
  const { first, second } = await split();
  expect(second.disposed).toBe(true);
  expect(first.disposed).toBe(false);
  expect(first.revealed).toBe(1);
  expect(mockShowInformationMessage).toHaveBeenCalledTimes(1);
});

it('saves the first editor’s sheet after a split', async () => {
  const { document } = await split();
  await provider.saveCustomDocument(document, token);
  expect(read(FILE)).toBe('the work');
});

it('saves an untitled sheet’s work with Save As after a split', async () => {
  const { document } = await split(uriOf('Untitled-1.bitsmixer.bineye', 'untitled'));
  await provider.saveCustomDocumentAs(document, uriOf('saved.bitsmixer.bineye'), token);
  expect(read('saved.bitsmixer.bineye')).toBe('the work');
});

it('backs up the first editor’s sheet after a split', async () => {
  const { document } = await split();
  await provider.backupCustomDocument(document, { destination: uriOf('backup/b1') }, token);
  const { side } = JSON.parse(read('backup/b1')) as { side: string };
  expect(read(path.join('backup', side))).toBe('the work');
});

it('undoes, redoes and reverts in the first editor after a split', async () => {
  const events: vscode.CustomDocumentEditEvent<BmDocument>[] = [];
  provider.onDidChangeCustomDocument(e => void events.push(e));
  const { document, first, second } = await split();
  first.edit(1);
  await events[0].undo();
  await events[0].redo();
  await provider.revertCustomDocument(document, token);
  expect(first.asked).toEqual(['history', 'history', 'revert']);
  expect(second.asked).toEqual([]);
});

it('opens another editor once the first is closed', async () => {
  const { document, first } = await split();
  first.close();
  const next = await new Editor('read again').open(document);
  expect(next.disposed).toBe(false);
  await provider.saveCustomDocument(document, token);
  expect(read(FILE)).toBe('read again');
});
