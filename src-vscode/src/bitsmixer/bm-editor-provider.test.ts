/**
 * @jest-environment node
 *
 * A BitsMixer document has one editor (VSCODE.md, "The editor"): a second one that VS Code opens
 * for it (a split) is closed and the first is shown, so saves, backups, undo and revert always go
 * to the page that has the work. Nothing is written for a document that its page didn't open.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import {
  BM_VSCODE_PROTOCOL,
  type BmFileStamp,
  type BmRequest,
} from '@shared/tools/bitsmixer/vscode/protocol';
import type { SettingsSync } from '../settings/settings-sync';
import { BmEditorProvider, type BmDocument } from './bm-editor-provider';
import { markFile } from './files';

const mockShowInformationMessage = jest.fn();
const mockShowWarningMessage = jest.fn();

jest.mock(
  'vscode',
  () => ({
    EventEmitter: class {
      private readonly listeners: ((e: unknown) => void)[] = [];
      event = (f: (e: unknown) => void) => void this.listeners.push(f);
      fire(e: unknown) {
        for (const f of this.listeners) f(e);
      }
      dispose() {
        this.listeners.length = 0;
      }
    },
    CancellationError: class extends Error {},
    commands: { getCommands: () => Promise.resolve([]) },
    Uri: { parse: (id: string) => mockUriOf(id), file: (file: string) => mockUriOf(file) },
    env: {},
    window: {
      createOutputChannel: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
      onDidChangeWindowState: () => undefined,
      showWarningMessage: (...args: unknown[]) => mockShowWarningMessage(...args),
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

const mockUriOf = (name: string) => uriOf(name);

let dir: string;
let provider: BmEditorProvider;

beforeEach(() => {
  mockShowInformationMessage.mockClear();
  mockShowWarningMessage.mockReset();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-editor-provider-'));
  provider = makeProvider();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function makeProvider(subscriptions: { dispose: () => void }[] = []): BmEditorProvider {
  const secrets = { onDidChange: () => ({ dispose: () => undefined }) };
  const context = { globalStorageUri: uriOf('global'), subscriptions, secrets };
  return new BmEditorProvider(
    context as unknown as vscode.ExtensionContext,
    {
      attach: () => ({ receive: () => false, dispose: () => undefined }),
      snapshot: () => ({}),
    } as unknown as SettingsSync,
    () => false
  );
}

function uriOf(name: string, scheme = 'file'): vscode.Uri {
  return {
    scheme,
    fsPath: path.isAbsolute(name) ? name : path.join(dir, name),
    path: `/${name}`,
    with: (change: { scheme: string }) => uriOf(name, change.scheme),
    toString: () => (path.isAbsolute(name) ? name : `${scheme}:/${name}`),
  } as unknown as vscode.Uri;
}

/** An editor as VS Code opens it, with a page in it whose sheet is `content` */
class Editor {
  readonly asked: string[] = [];
  disposed = false;
  /** An undo leaves the sheet as its file has it */
  clean = false;
  /** What happens while its bytes are on their way */
  during: () => void = () => undefined;
  revealed = 0;
  private readonly replies: Record<string, unknown>[] = [];
  private nextId = 100;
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
        else this.replies.push(m);
        return Promise.resolve(true);
      },
    },
  } as unknown as vscode.WebviewPanel;

  /** `from`: what the page says that it opened; null when it couldn't */
  async open(document: BmDocument, from: 'new' | 'file' | null = 'file'): Promise<this> {
    await provider.resolveCustomEditor(document, this.panel, token);
    this.receive({ type: 'bm', id: 1, op: 'ready', protocol: BM_VSCODE_PROTOCOL });
    if (from && !this.disposed) await this.request({ op: 'opened', from });
    return this;
  }

  /** The error the extension answers with, or null */
  async request(request: BmRequest): Promise<string | null> {
    const id = this.nextId++;
    this.receive({ type: 'bm', id, ...request });
    for (;;) {
      const reply = this.replies.find(r => r.id === id);
      if (reply) return reply.ok ? null : (reply.error as { code: string }).code;
      await new Promise(r => setTimeout(r, 1));
    }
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
    else this.during();
    const answers: Record<string, object> = {
      save: { src: 's', size: bytes.length },
      backup: { src: 's', size: bytes.length, from: 0, gen: 'g' },
      pull: { bytes },
      history: { outcome: 'applied', dirty: !this.clean },
    };
    this.receive({ type: 'bmAnswer', id: ask.id, ok: true, ...answers[op] });
  }
}

const FILE = 'sheet.bitsmixer.bineye';

async function split(uri = uriOf(FILE)) {
  const document = await provider.openCustomDocument(
    uri,
    {} as vscode.CustomDocumentOpenContext,
    token
  );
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

describe('a document that its page didn’t open', () => {
  const openFile = (context = {} as vscode.CustomDocumentOpenContext) => {
    fs.writeFileSync(path.join(dir, FILE), 'damaged');
    return provider.openCustomDocument(uriOf(FILE), context, token);
  };

  async function refusesAll(document: BmDocument): Promise<void> {
    const other = uriOf('other.bitsmixer.bineye');
    for (const write of [
      () => provider.saveCustomDocument(document, token),
      () => provider.saveCustomDocumentAs(document, document.uri, token),
      () => provider.saveCustomDocumentAs(document, other, token),
      () => provider.backupCustomDocument(document, { destination: uriOf('backup/b1') }, token),
    ])
      await expect(write()).rejects.toThrow('hasn’t opened');
    expect(read(FILE)).toBe('damaged');
    expect(fs.existsSync(other.fsPath)).toBe(false);
  }

  it('takes no edit, no save and no backup', async () => {
    const events: unknown[] = [];
    provider.onDidChangeCustomDocument(e => void events.push(e));
    const document = await openFile();
    const editor = await new Editor('an empty sheet').open(document, null);
    const edit = { op: 'edit', step: 1, label: 'Add sheet', dirty: true } as const;
    expect(await editor.request(edit)).toBe('not-opened');
    expect(await editor.request({ op: 'unsaved' })).toBe('not-opened');
    expect(events).toEqual([]);
    await refusesAll(document);
    expect(editor.asked).toEqual([]);
  });

  it('is an older version that source control gives', async () => {
    const document = await provider.openCustomDocument(
      uriOf(FILE, 'git'),
      {} as vscode.CustomDocumentOpenContext,
      token
    );
    fs.writeFileSync(path.join(dir, FILE), 'damaged');
    const editor = await new Editor('an empty sheet').open(document, null);
    expect(await editor.request({ op: 'open', what: 'document' })).toBe('notOnDisk');
    expect(await editor.request({ op: 'opened', from: 'new' })).toBe('missing');
    await expect(provider.saveCustomDocument(document, token)).rejects.toThrow('local files only');
    const target = uriOf('other.bitsmixer.bineye');
    await expect(provider.saveCustomDocumentAs(document, target, token)).rejects.toThrow('opened');
    expect(fs.readdirSync(dir)).toEqual([FILE]);
    expect(read(FILE)).toBe('damaged');
  });

  it('is never a new sheet while its file has something in it', async () => {
    const document = await openFile();
    const editor = await new Editor('an empty sheet').open(document, null);
    expect(await editor.request({ op: 'opened', from: 'new' })).toBe('short');
    await refusesAll(document);
    fs.writeFileSync(path.join(dir, FILE), '');
    expect(await editor.request({ op: 'opened', from: 'new' })).toBeNull();
    await provider.saveCustomDocument(document, token);
    expect(read(FILE)).toBe('an empty sheet');
  });

  it('is closed again by a page that starts again, and by a revert it couldn’t read', async () => {
    const document = await openFile();
    const editor = await new Editor('the work').open(document);
    await editor.request({ op: 'ready', protocol: BM_VSCODE_PROTOCOL });
    await refusesAll(document);
    await editor.request({ op: 'opened', from: 'file' });
    await provider.revertCustomDocument(document, token);
    await refusesAll(document);
  });

  it('keeps the backup that its page couldn’t show', async () => {
    fs.mkdirSync(path.join(dir, 'backup'));
    const side = `bitsmixer-${'0'.repeat(24)}.work`;
    const record = JSON.stringify({
      kind: 'bitsmixer-backup',
      version: 1,
      side,
      size: 4,
      gen: 'g',
    });
    fs.writeFileSync(path.join(dir, 'backup', side), 'work');
    fs.writeFileSync(path.join(dir, 'backup', 'b0'), record);
    const backupId = path.join('backup', 'b0');
    const document = await openFile({ backupId } as vscode.CustomDocumentOpenContext);
    const editor = await new Editor('an empty sheet').open(document, null);
    const kept = await provider.backupCustomDocument(
      document,
      { destination: uriOf('backup/b1') },
      token
    );
    kept.delete();
    expect(kept.id).toBe(backupId);
    expect(read('backup/b0')).toBe(record);
    expect(read(path.join('backup', side))).toBe('work');
    // The user goes without it
    await editor.request({ op: 'opened', from: 'file' });
    expect(fs.readdirSync(path.join(dir, 'backup'))).toEqual([]);
  });
});

describe('a save over a file that another program changed', () => {
  const file = () => path.join(dir, FILE);
  const stamp = (): BmFileStamp => {
    const { size, mtimeMs } = fs.statSync(file());
    return { size, mtime: new Date(Math.floor(mtimeMs)).toISOString() };
  };

  async function opened(request: BmRequest) {
    const document = await provider.openCustomDocument(
      uriOf(FILE),
      {} as vscode.CustomDocumentOpenContext,
      token
    );
    const editor = await new Editor('the work').open(document, null);
    expect(await editor.request(request)).toBeNull();
    return document;
  }

  it.each<[string, () => BmRequest]>([
    ['empty when it was opened', () => ({ op: 'opened', from: 'new' })],
    ['older when a backup was made', () => ({ op: 'opened', from: 'backup', over: stamp() })],
    ['empty when a backup was made', () => ({ op: 'opened', from: 'backup', over: null })],
  ])('asks when the file was %s', async (_, request) => {
    fs.writeFileSync(file(), '');
    const document = await opened(request());
    fs.writeFileSync(file(), 'theirs');
    await expect(provider.saveCustomDocument(document, token)).rejects.toThrow();
    expect(mockShowWarningMessage).toHaveBeenCalledTimes(1);
    expect(read(FILE)).toBe('theirs');
    mockShowWarningMessage.mockResolvedValue('Replace');
    await provider.saveCustomDocument(document, token);
    expect(read(FILE)).toBe('the work');
    await provider.saveCustomDocument(document, token);
    expect(mockShowWarningMessage).toHaveBeenCalledTimes(2);
  });

  /** The file is read by the page, as it reads it, and shown */
  async function shownFile(during: () => void = () => undefined): Promise<BmDocument> {
    const document = await provider.openCustomDocument(
      uriOf(FILE),
      {} as vscode.CustomDocumentOpenContext,
      token
    );
    const editor = await new Editor('the work').open(document, null);
    editor.during = during;
    await editor.request({ op: 'open', what: 'document' });
    await document.editor?.files.closeAll();
    expect(await editor.request({ op: 'opened', from: 'file' })).toBeNull();
    return document;
  }
  const other = (add: number) => {
    const { mtimeMs } = fs.statSync(file());
    fs.utimesSync(file(), new Date(), new Date(mtimeMs + add));
  };

  it.each([
    ['written into', () => fs.writeFileSync(file(), 'their file')],
    [
      'replaced',
      () => {
        fs.writeFileSync(`${file()}.new`, 'THE FILE');
        fs.renameSync(`${file()}.new`, file());
        other(2000);
      },
    ],
  ])('asks when the file was %s while the sheet stayed open', async (_, change) => {
    fs.writeFileSync(file(), 'the file');
    const document = await shownFile();
    change();
    const theirs = read(FILE);
    await expect(provider.saveCustomDocument(document, token)).rejects.toThrow();
    expect(read(FILE)).toBe(theirs);
    mockShowWarningMessage.mockResolvedValue('Replace');
    await provider.saveCustomDocument(document, token);
    expect(read(FILE)).toBe('the work');
    // Once more after a save of its own
    await provider.saveCustomDocument(document, token);
    expect(mockShowWarningMessage).toHaveBeenCalledTimes(2);
    change();
    await provider.saveCustomDocument(document, token);
    expect(mockShowWarningMessage).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['given a later time', () => other(2000)],
    ['given an earlier time', () => other(-3_600_000)],
    ['written again with the same contents', () => fs.writeFileSync(file(), read(FILE))],
    ['removed', () => fs.rmSync(file())],
  ])('asks nothing when the file was %s', async (_, change) => {
    fs.writeFileSync(file(), 'the file');
    const document = await shownFile();
    for (let save = 0; save < 2; save++) {
      change();
      await provider.saveCustomDocument(document, token);
      expect(read(FILE)).toBe('the work');
    }
    expect(mockShowWarningMessage).not.toHaveBeenCalled();
  });

  it('asks about what came while the file was written', async () => {
    fs.writeFileSync(file(), 'the file');
    const document = await shownFile(() => fs.writeFileSync(file(), 'theirs'));
    await expect(provider.saveCustomDocument(document, token)).rejects.toThrow();
    expect(mockShowWarningMessage).toHaveBeenCalledTimes(1);
    expect(read(FILE)).toBe('theirs');
    expect(fs.readdirSync(path.dirname(file())).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });

  it('asks nothing when only the time is another than the backup’s', async () => {
    fs.writeFileSync(file(), 'the file');
    const mark = (await markFile(file())) ?? undefined;
    const document = await opened({ op: 'opened', from: 'backup', over: { ...stamp(), mark } });
    other(2000);
    await provider.saveCustomDocument(document, token);
    expect(mockShowWarningMessage).not.toHaveBeenCalled();
    expect(read(FILE)).toBe('the work');
  });

  it('asks nothing while the file is the one the backup was made over', async () => {
    fs.writeFileSync(file(), 'the file');
    const document = await opened({ op: 'opened', from: 'backup', over: stamp() });
    await provider.saveCustomDocument(document, token);
    expect(mockShowWarningMessage).not.toHaveBeenCalled();
    expect(read(FILE)).toBe('the work');
  });
});

describe('a backup that VS Code doesn’t name', () => {
  const GONE = 2 ** 31 - 2;
  const steps: vscode.CustomDocumentEditEvent<BmDocument>[] = [];
  const start = () => {
    const subscriptions: { dispose: () => void }[] = [];
    steps.length = 0;
    provider = makeProvider(subscriptions);
    provider.onDidChangeCustomDocument(e => void steps.push(e));
    return () => subscriptions.forEach(s => s?.dispose?.());
  };
  const openFile = (backupId?: string) =>
    provider.openCustomDocument(
      uriOf(FILE),
      { backupId } as vscode.CustomDocumentOpenContext,
      token
    );
  const backUp = (document: BmDocument, name: string) =>
    provider.backupCustomDocument(document, { destination: uriOf(`global/${name}`) }, token);
  const recordOf = (name: string) =>
    JSON.parse(read(`global/${name}`)) as { open?: { pid: number }; side: string };

  /** The program that wrote the backup is killed: nothing more runs in it */
  function killed(name: string, time = 0): void {
    const record = recordOf(name);
    if (record.open) record.open.pid = GONE;
    fs.writeFileSync(path.join(dir, 'global', name), JSON.stringify(record));
    if (time) fs.utimesSync(path.join(dir, 'global', name), time, time);
    start();
  }

  async function edited(name = 'b1') {
    const document = await openFile();
    const editor = await new Editor('the work').open(document);
    editor.edit(1);
    return { document, editor, backup: await backUp(document, name) };
  }

  /** The name of the backup that the document opens from */
  const found = async (backupId?: string) => {
    const document = await openFile(backupId);
    return document.backupId ? path.basename(document.backupId) : null;
  };

  beforeEach(() => void start());

  it('is found after a kill, and again until its page has shown it', async () => {
    await edited();
    killed('b1');
    const document = await openFile();
    expect(document.backupId).toContain('b1');
    // VS Code isn't told of it: the page's own step makes the document a changed one
    expect(document.tracker?.model.modified).toBe(false);
    await new Editor('an empty sheet').open(document, null);
    document.dispose();
    expect(await found()).toBe('b1');
  });

  it('is found in place of an older one that VS Code names', async () => {
    await edited('b1');
    await edited('b2');
    killed('b1', 1000);
    killed('b2', 2000);
    expect(await found('global/b1')).toBe('b2');
    expect(await found('global/gone')).toBe('b2');
    // The older one was closed: it doesn't come back once the newer one is gone
    fs.rmSync(path.join(dir, 'global', 'b2'));
    expect(await found()).toBeNull();
  });

  it('is left to VS Code by a program that ends on its own', async () => {
    const ends = start();
    await edited();
    ends();
    start();
    expect(await found()).toBeNull();
    expect(await found('global/b1')).toBe('b1');
  });

  it('isn’t found once its document was closed', async () => {
    const { document, editor } = await edited();
    editor.close();
    await expect(provider.revertCustomDocument(document, token)).rejects.toThrow('not open');
    document.dispose();
    expect(await found()).toBeNull();
  });

  it('isn’t found once it was saved, reverted or undone', async () => {
    const save = await edited('b1');
    await provider.saveCustomDocument(save.document, token);
    const revert = await edited('b2');
    await provider.revertCustomDocument(revert.document, token);
    const undo = await edited('b3');
    undo.editor.clean = true;
    await steps[steps.length - 1].undo();
    await undo.document.run(() => Promise.resolve());
    expect(fs.readdirSync(path.join(dir, 'global'))).toEqual([]);
  });

  it('isn’t taken from a program that still runs, another document or a file cut short', async () => {
    await edited();
    const record = recordOf('b1');
    const write = (pid: number, name: string) =>
      fs.writeFileSync(
        path.join(dir, 'global', 'b1'),
        JSON.stringify({ ...record, open: { uri: uriOf(name).toString(), pid } })
      );
    write(process.ppid, FILE);
    expect(await found()).toBeNull();
    write(GONE, 'another.bitsmixer.bineye');
    expect(await found()).toBeNull();
    write(GONE, FILE);
    expect(await found()).toBe('b1');
    fs.writeFileSync(path.join(dir, 'global', record.side), 'cut');
    expect(await found()).toBeNull();
  });
});
