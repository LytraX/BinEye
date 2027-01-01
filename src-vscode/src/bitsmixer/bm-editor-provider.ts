/**
 * BitsMixer's editor in VS Code (docs/en/architecture/bitsmixer/VSCODE.md): a binary custom
 * editor for `*.bitsmixer.bineye`, whose webview runs the app's BitsMixer page with its engine in
 * a worker. VS Code owns the document's lifecycle (dirty state, Save, Save As, Revert, backups and
 * hot exit); this provider is the file side, and the page is the document's side:
 *
 * - **Opening:** the page asks for the file (`open`), and copies it into its private file system
 *   4 MiB at a time (`read`), as the web's copy does; the engine reads the copy. A backup the same
 *   way, when VS Code restores one.
 * - **Writing:** nothing is written for a document before its page says that it `opened` it: a page
 *   that couldn't read the file has an empty sheet, which would replace it.
 * - **Edits:** a completed page edit carries its step id and label. VS Code calls back with
 *   that id to undo or redo it.
 * - **Save and Save As:** the page compacts the sheet into a file it serves; this side pulls it
 *   into a temp file in the target's folder, flushes it and renames it over the target.
 * - **Backups:** the page's working copy, which holds the manifest and only what was embedded
 *   since the last save; a later backup of the same working copy writes only its new bytes.
 * - **Links:** section 7's rules here (links-host.ts), Restricted Mode included.
 * - **The chain library** (library-host.ts): in global storage, one for the window's editors; a
 *   change tells them all at once (`library` event).
 *
 * Node's `fs` is used here (decision 9); Words' editor uses none of it.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  savePins,
  type BmFileStamp,
  type BmInit,
  type BmPageCommand,
  type BmRequestMessage,
} from '@shared/tools/bitsmixer/vscode/protocol';
import { getBinEyeContent, appRoot } from '../view';
import type { SettingsSync } from '../settings/settings-sync';
import { bmLog } from './bm-log';
import { BmChannel, BmHostError } from './channel';
import {
  assertSaveDestinationAvailable,
  isOtherVersion,
  markFile,
  OpenFiles,
  statFile,
  writeAtomically,
  writeBackup,
} from './files';
import { EditTracker, readHistoryReply, trackedSave } from './edit-model';
import {
  closeRecord,
  findRecord,
  localBackupFile,
  newSideName,
  readRecord,
  RECORD_KIND,
  sweepSides,
  writeRecord,
} from './backups';
import { LinksHost, platform } from './links-host';
import { folderKey } from '@shared/tools/bitsmixer/links/save-bindings';
import { SaveDestinations } from './save-destinations';
import { SecretsHost } from './secrets-host';
import { LibraryHost } from './library-host';
import { changesLibrary, parseLibraryOp } from '@shared/tools/bitsmixer/library/store';

/** The editor's view type (package.json `customEditors`) */
export const BM_VIEW_TYPE = 'bineye.bitsmixer.editor';
export const BM_EXTENSION = '.bitsmixer.bineye';
/**
 * The dialogs' filter for a BitsMixer document (a chain import or export), named by the page in
 * its own words. The dialogs take a name's last part as its extension, so the filter's is
 * `bineye`: a two-part one would be added again to a name that has it
 */
function documentFilters(name: string): Record<string, string[]> {
  return { [name]: ['bineye'] };
}

/** A new sheet's file, which another program may have filled since */
const EMPTY: BmFileStamp = { size: 0, mtime: '' };

export class BmDocument implements vscode.CustomDocument {
  /** The document's one editor, and its page */
  editor: { panel: vscode.WebviewPanel; channel: BmChannel; files: OpenFiles } | null = null;
  /**
   * The side file the backups of the current working copy mirror it into (VSCODE.md, "Backups"):
   * its path, the working copy's generation, its size
   */
  mirror: { side: string; gen: string; size: number } | null = null;
  /** The backups VS Code holds now (their files) and the side file each names */
  readonly live = new Map<string, string>();
  /** A restore: the side file the page copies in, and the record that named it */
  restoreFrom: string | null = null;
  restoredRecord: string | null = null;
  /** One thing at a time on the file side: a save, a backup, a revert */
  private queue: Promise<unknown> = Promise.resolve();
  /** The document's id, as the page last said it (approvals follow it at Save As) */
  docId = '';
  /** VS Code closed the document, or is ending: what it still wants of the backups, it names */
  closed = false;
  /** The page said that it shows the document; until then nothing is written for it */
  opened = false;
  /** It has shown it since VS Code opened the document, whatever happened after */
  shown = false;
  /**
   * The file as it was when the changes shown were begun over it: as it was read or last written, or
   * a backup's. Another program's version is asked about before a save replaces it
   */
  over: BmFileStamp | null = null;
  /** The file as the page was last given it, which it may not show yet */
  given: BmFileStamp | null = null;
  /** VS Code's list of this document's steps, and whether it shows the document modified */
  tracker: EditTracker | null = null;

  constructor(
    readonly uri: vscode.Uri,
    readonly backupId: string | undefined,
    private readonly onDispose: () => void,
    /** What an untitled sheet starts as (`startFrom`) */
    readonly start?: string
  ) {}

  get untitled(): boolean {
    return this.uri.scheme === 'untitled';
  }

  /** The document's file on disk; null for an untitled document */
  get file(): string | null {
    return this.uri.scheme === 'file' ? this.uri.fsPath : null;
  }

  run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  /** A backup that the page never showed can still be found: nobody chose to lose it */
  closeBackups(): void {
    this.closed = true;
    for (const file of this.live.keys()) closeRecord(file);
    if (this.restoredRecord && this.shown) closeRecord(this.restoredRecord);
  }

  dispose(): void {
    this.closeBackups();
    this.onDispose();
  }
}

/** A backup location's file on this machine, or null when it has none */
function backupPath(uri: vscode.Uri): string | null {
  return localBackupFile(
    uri.scheme,
    () => uri.with({ scheme: 'file' }).fsPath,
    vscode.env.remoteName !== undefined
  );
}

function baseName(uri: vscode.Uri): string {
  return path.posix.basename(uri.path) || uri.path;
}

export class BmEditorProvider implements vscode.CustomEditorProvider<BmDocument> {
  private readonly changes = new vscode.EventEmitter<
    vscode.CustomDocumentEditEvent<BmDocument> | vscode.CustomDocumentContentChangeEvent<BmDocument>
  >();
  /**
   * Every change is an edit with its undo and redo. The one exception is a content change, sent
   * only when the document can no longer be told clean by VS Code's edit list (EditTracker): it
   * stays modified until a save or a revert. VS Code tells the two apart at run time by the
   * event's callbacks; the API's type names one.
   */
  readonly onDidChangeCustomDocument = this.changes.event as vscode.Event<
    vscode.CustomDocumentEditEvent<BmDocument>
  >;
  private readonly documents = new Set<BmDocument>();
  private readonly links: LinksHost;
  private readonly destinations: SaveDestinations;
  private readonly library: LibraryHost;
  readonly secrets: SecretsHost;

  /** Folders whose side files were swept this session */
  private readonly swept = new Set<string>();
  /** The document whose editor is the active one, for a command of the page's */
  private active: BmDocument | null = null;

  /** `settings`: the app's settings, kept in step with every webview */
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly settings: SettingsSync,
    /** Takes a message for the documentation, and says whether it was one */
    private readonly documentation: (message: unknown) => boolean
  ) {
    this.links = new LinksHost(context.globalStorageUri.fsPath);
    this.destinations = new SaveDestinations(context.globalStorageUri.fsPath);
    this.library = new LibraryHost(context.globalStorageUri.fsPath);
    this.secrets = new SecretsHost(context, () => this.broadcast({ event: 'secrets' }));
    context.subscriptions.push(
      this.changes,
      {
        dispose: () => {
          for (const document of this.documents) document.closeBackups();
        },
      },
      // Trusting the workspace lifts Restricted Mode without reopening (VSCODE.md, "Trust")
      vscode.workspace.onDidGrantWorkspaceTrust(() =>
        this.broadcast({ event: 'trust', trusted: true })
      ),
      // A link's change is checked when the window comes back (3.1 (b))
      vscode.window.onDidChangeWindowState(s => {
        if (s.focused) this.broadcast({ event: 'focus' });
      })
    );
  }

  private broadcast(
    e:
      | { event: 'trust'; trusted: boolean }
      | { event: 'focus' }
      | { event: 'sweep' }
      | { event: 'library' }
      | { event: 'secrets' }
  ): void {
    for (const d of this.documents) d.editor?.channel.event(e);
  }

  /** The sheets new ones start as, by their untitled URIs, until they open */
  private readonly starts = new Map<string, string>();

  /** The sheet a new one at `uri` starts as: a document's manifest as JSON, or nothing */
  startFrom(uri: vscode.Uri, start: string | undefined): void {
    if (start === undefined) this.starts.delete(uri.toString());
    else this.starts.set(uri.toString(), start);
  }

  /** A command of the page (a keybinding's), for the active BitsMixer editor */
  pageCommand(command: BmPageCommand): void {
    this.active?.editor?.channel.event({ event: 'command', command });
  }

  // ---- the document ------------------------------------------------------------------------------

  async openCustomDocument(
    uri: vscode.Uri,
    openContext: vscode.CustomDocumentOpenContext,
    _token: vscode.CancellationToken
  ): Promise<BmDocument> {
    const backupId = await this.newestBackup(uri, openContext.backupId);
    const told = backupId === openContext.backupId ? '' : ' that VS Code didn’t name';
    bmLog().info(`open ${uri.toString()}${backupId ? ` from the backup ${backupId}${told}` : ''}`);
    const start = this.starts.get(uri.toString());
    this.starts.delete(uri.toString());
    const onDispose = () => {
      this.documents.delete(doc);
      void doc.editor?.files.closeAll();
    };
    const doc: BmDocument = new BmDocument(uri, backupId, onDispose, start);
    this.documents.add(doc);
    doc.tracker = new EditTracker(
      {
        edit: (step, label) =>
          this.changes.fire({
            document: doc,
            label,
            undo: () => this.moveHistory(doc, 'undo', step),
            redo: () => this.moveHistory(doc, 'redo', step),
          }),
        keepModified: () => this.changes.fire({ document: doc }),
        log: message => bmLog().warn(message),
      },
      !!openContext.backupId
    );
    return doc;
  }

  /** The backup a file's document opens from: VS Code's, or a newer one that a crash left behind */
  private async newestBackup(
    uri: vscode.Uri,
    named: string | undefined
  ): Promise<string | undefined> {
    const folder = backupPath(this.context.storageUri ?? this.context.globalStorageUri);
    if (uri.scheme !== 'file' || !folder) return named;
    const known = this.backupFile(named);
    const file = await findRecord(folder, uri.toString(), known);
    return !file || file === known ? named : vscode.Uri.file(file).toString();
  }

  /** VS Code undoes or redoes a step: the page does it in its own history */
  private async moveHistory(
    doc: BmDocument,
    direction: 'undo' | 'redo',
    step: number
  ): Promise<void> {
    const tracker = doc.tracker as EditTracker;
    await tracker.move(direction, step, async () => {
      const reply = await this.channelOf(doc).ask({ op: 'history', direction, step });
      bmLog().info(`${direction} step ${step}: ${String(reply.outcome)}`);
      return readHistoryReply(reply);
    });
    // Back at the file: VS Code forgets its backup, which a crash must not bring back
    if (!tracker.model.modified)
      void doc.run(async () => {
        if (!tracker.model.modified) await this.discardBackups(doc);
      });
  }

  async resolveCustomEditor(
    document: BmDocument,
    panel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    if (document.editor) {
      // VS Code can open a second editor even with `supportsMultipleEditorsPerDocument: false`
      // (Split Editor into Next Group, a duplicated group after a window reload). The page holds
      // the document, so a second one would start from the file and take over the saves
      panel.dispose();
      document.editor.panel.reveal();
      void vscode.window.showInformationMessage(
        'BitsMixer shows a document in one editor at a time.'
      );
      return;
    }
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [appRoot(this.context.extensionUri)],
    };
    const files = new OpenFiles();
    const channel = new BmChannel(
      m => void panel.webview.postMessage(m),
      req => this.handle(document, files, req),
      (line, error) => (error ? bmLog().error(line) : bmLog().info(line))
    );
    document.editor = { panel, channel, files };
    const settingsPage = this.settings.attach(m => void panel.webview.postMessage(m));
    const sub = panel.webview.onDidReceiveMessage(m => {
      if (!settingsPage.receive(m) && !this.documentation(m)) channel.receive(m);
    });
    if (panel.active) this.active = document;
    const view = panel.onDidChangeViewState(e => {
      if (e.webviewPanel.active) this.active = document;
      else if (this.active === document) this.active = null;
    });
    let disposed = false;
    panel.onDidDispose(() => {
      disposed = true;
      sub.dispose();
      settingsPage.dispose();
      view.dispose();
      if (this.active === document) this.active = null;
      channel.dispose();
      void files.closeAll();
      if (document.editor?.channel === channel) document.editor = null;
      // The closed page can't remove its private files: another BitsMixer page sweeps them, once
      // the closed one's locks are gone (VSCODE.md, "OPFS")
      this.broadcast({ event: 'sweep' });
    });
    const html = await getBinEyeContent(
      panel.webview,
      this.context,
      'bitsmixer',
      this.settings.snapshot()
    );
    if (!disposed) panel.webview.html = html;
  }

  // ---- the page's requests -----------------------------------------------------------------------

  private async handle(
    doc: BmDocument,
    files: OpenFiles,
    req: BmRequestMessage
  ): Promise<Record<string, unknown>> {
    switch (req.op) {
      case 'ready':
        doc.opened = false;
        return this.init(doc) as unknown as Record<string, unknown>;
      case 'open': {
        const p = req.what === 'document' ? doc.file : doc.restoreFrom;
        // An older version in a comparison (`git:`), or a file system of another extension's
        if (!p && req.what === 'document' && !doc.untitled)
          throw new BmHostError('notOnDisk', `${doc.uri.scheme}: is no file on this computer`);
        if (!p) throw new BmHostError('missing', `no ${req.what} file`);
        const { token, size, mtime } = await files.open(p);
        if (req.what === 'backup') return { token, size, mtime };
        const mark = await files.mark(token);
        doc.given = { size, mtime, mark };
        return { token, size, mtime, mark };
      }
      case 'read':
        return { bytes: await files.read(req.token, req.offset, req.length) };
      case 'close':
        await files.close(req.token);
        return {};
      case 'liveSources':
        files.setLiveSources(req.tokens);
        return {};
      case 'opened':
        // A file that has something in it is never a new sheet
        if (req.from === 'new' && !doc.untitled) {
          const file = doc.file && (await statFile(doc.file));
          if (!file) throw new BmHostError('missing', 'the file is gone');
          if (file.size > 0) throw new BmHostError('short', 'the file is not empty');
        }
        doc.opened = true;
        doc.shown = true;
        doc.over = req.from === 'file' ? doc.given : (req.from === 'backup' && req.over) || EMPTY;
        // The user gave up the changes that couldn't be read
        if (req.from !== 'backup' && doc.restoredRecord) await this.discardBackups(doc);
        return {};
      case 'edit':
        this.assertOpened(doc);
        bmLog().info(`step ${req.step}: ${req.label}${req.dirty ? '' : ' (clean)'}`);
        doc.tracker?.edit(req.step, req.label, req.dirty);
        return {};
      case 'unsaved':
        this.assertOpened(doc);
        doc.tracker?.unsaved();
        return {};
      case 'pick': {
        const picked = await vscode.window.showOpenDialog({
          title: req.title,
          canSelectMany: req.many === true,
          defaultUri: doc.file ? vscode.Uri.file(path.dirname(doc.file)) : undefined,
          ...(req.document ? { filters: documentFilters(req.document) } : {}),
        });
        if (!picked?.length) return { cancelled: true };
        const openPicked = async (uri: vscode.Uri) => {
          if (uri.scheme !== 'file') throw new BmHostError('unsupported', 'only local files');
          this.links.notePicked(uri.fsPath);
          const opened = await files.open(uri.fsPath, !req.document);
          return { ...opened, name: path.basename(uri.fsPath) };
        };
        if (!req.many) return openPicked(picked[0]);
        // One that can't be opened leaves the others: its link stays among those not found
        const all = await Promise.all(
          picked.map(uri =>
            openPicked(uri).catch(error => {
              bmLog().info(`a picked file can't be opened: ${String(error)}`);
              return null;
            })
          )
        );
        return { files: all.filter(one => one !== null) };
      }
      case 'pickSave': {
        const target = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.file(
            path.join(
              doc.file ? path.dirname(doc.file) : this.defaultFolder(),
              path.basename(req.suggestedName)
            )
          ),
          ...(req.document ? { filters: documentFilters(req.document) } : {}),
          ...(req.filter ? { filters: { [req.filter.name]: req.filter.extensions } } : {}),
        });
        if (!target) return { cancelled: true };
        if (target.scheme !== 'file') throw new BmHostError('unsupported', 'only local files');
        const token = this.saveTargets.add(target.fsPath);
        return {
          token,
          path: target.fsPath,
          name: path.basename(target.fsPath),
          replaces: (await statFile(target.fsPath)) !== null,
        };
      }
      case 'writeFile': {
        const target = this.saveTargets.take(req.token);
        if (!target) throw new BmHostError('bad-token', 'not a file the user chose');
        const channel = doc.editor?.channel as BmChannel;
        try {
          const r = await writeAtomically(target, req.size, write =>
            channel.pull(req.src, 0, req.size, write)
          );
          // The user saved it here: a link to it is the user's own (Link to a file instead)
          this.links.notePicked(target);
          return { path: target, size: r.size, mtime: r.mtime };
        } finally {
          void channel.ask({ op: 'release', src: req.src }).catch(() => undefined);
        }
      }
      case 'saveNodeStatus': {
        if (!vscode.workspace.isTrusted) return { restricted: true };
        const owner = await this.owner(doc, req.doc);
        const { target, offer, corrupt } = await this.destinations.status(
          owner,
          req.folder ? folderKey(req.node) : req.node
        );
        if (target) {
          const replaces = (await statFile(target)) !== null;
          return { name: path.basename(target), path: target, replaces, corrupt };
        }
        return { offer: offer ? path.basename(offer) : undefined, corrupt };
      }
      case 'saveNodePrune':
        if (!vscode.workspace.isTrusted) return {};
        await this.destinations.prune(
          await this.owner(doc, req.doc),
          req.nodes,
          doc.file ? req.pins : undefined
        );
        if (req.secrets) void this.secrets.prune(await this.owner(doc, req.doc), req.secrets);
        return {};
      // The sidebar's pins: reading state, kept in Restricted Mode too (no document or user file is
      // written, only the extension's own map). An untitled document has none in the map: its
      // owner, the untitled URI, is never opened again, so its pins are the page's session's and
      // a Save As carries them to the saved file
      case 'saveNodePins':
        if (!doc.file) return { pins: [] };
        return { pins: await this.destinations.pins(await this.owner(doc, req.doc), req.sheet) };
      case 'saveNodeSetPins':
        if (!doc.file) throw new BmHostError('unsupported', 'an untitled sheet keeps no pins');
        await this.destinations.setPins(await this.owner(doc, req.doc), req.sheet, req.pins);
        return {};
      case 'saveFolderChoose': {
        if (!vscode.workspace.isTrusted) throw new BmHostError('restricted', 'Restricted Mode');
        const owner = await this.owner(doc, req.doc);
        await this.destinations.choose(owner, folderKey(req.node), async () => {
          const picked = await vscode.window.showOpenDialog({
            canSelectFiles: false,
            canSelectFolders: true,
            canSelectMany: false,
            defaultUri: vscode.Uri.file(doc.file ? path.dirname(doc.file) : this.defaultFolder()),
          });
          const target = picked?.[0];
          if (!target) return null;
          if (target.scheme !== 'file') throw new BmHostError('unsupported', 'only local folders');
          return target.fsPath;
        });
        return {};
      }
      case 'saveFolderEntries': {
        if (!vscode.workspace.isTrusted) throw new BmHostError('restricted', 'Restricted Mode');
        const owner = await this.owner(doc, req.doc);
        const folder = await this.destinations.get(owner, folderKey(req.node));
        if (!folder) throw new BmHostError('not-approved', 'choose a folder to write first');
        const names = await fs.promises.readdir(folder).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
          throw new BmHostError('save-folder-gone', 'the folder is gone');
        });
        return { names };
      }
      case 'saveNodeChoose': {
        if (!vscode.workspace.isTrusted) throw new BmHostError('restricted', 'Restricted Mode');
        const owner = await this.owner(doc, req.doc);
        await this.destinations.choose(owner, req.node, async () => {
          const target = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(
              path.join(
                doc.file ? path.dirname(doc.file) : this.defaultFolder(),
                path.basename(req.suggestedName)
              )
            ),
          });
          if (!target) return null;
          if (target.scheme !== 'file') throw new BmHostError('unsupported', 'only local files');
          return target.fsPath;
        });
        return {};
      }
      case 'saveNodeAdopt':
      case 'saveNodeForget': {
        if (!vscode.workspace.isTrusted) throw new BmHostError('restricted', 'Restricted Mode');
        const owner = await this.owner(doc, req.doc);
        const key = req.folder ? folderKey(req.node) : req.node;
        if (req.op === 'saveNodeAdopt') await this.destinations.adopt(owner, key);
        else await this.destinations.forget(owner, key);
        return {};
      }
      case 'saveNodeWrite': {
        const channel = doc.editor?.channel as BmChannel;
        try {
          if (!vscode.workspace.isTrusted) throw new BmHostError('restricted', 'Restricted Mode');
          const owner = await this.owner(doc, req.doc);
          const entry = req.entry;
          const destination = await this.destinations.get(
            owner,
            entry ? folderKey(req.node) : req.node
          );
          if (!destination) throw new BmHostError('not-approved', 'choose a destination first');
          const target = entry
            ? path.join(await fs.promises.realpath(destination), entry.name)
            : destination;
          const check = async () => {
            if (entry) {
              const st = await fs.promises.lstat(target).catch((error: NodeJS.ErrnoException) => {
                if (error.code !== 'ENOENT') throw error;
                return null;
              });
              if (st && (!st.isFile() || !entry.replace))
                throw new BmHostError('save-destination', 'a file has this name');
              if (st) await fs.promises.access(target, fs.constants.W_OK);
            }
            await assertSaveDestinationAvailable(target, this.documents);
          };
          await check();
          const result = await writeAtomically(
            target,
            req.size,
            write => channel.pull(req.src, 0, req.size, write),
            check
          );
          return { size: result.size };
        } finally {
          void channel.ask({ op: 'release', src: req.src }).catch(() => undefined);
        }
      }
      case 'resolve': {
        doc.docId = req.doc;
        const owner = await this.owner(doc, req.doc);
        return this.links.resolve(
          owner,
          doc.file ?? '',
          req.ref,
          vscode.workspace.isTrusted,
          files
        );
      }
      case 'allow':
        await this.links.allow(
          await this.owner(doc, req.doc),
          req.path,
          req.real,
          vscode.workspace.isTrusted
        );
        return {};
      case 'linkCreated':
        await this.links.linkCreated(await this.owner(doc, req.doc), req.path);
        return {};
      case 'stat':
        return this.links.stat(
          await this.owner(doc, req.doc),
          req.path,
          vscode.workspace.isTrusted
        );
      case 'reveal': {
        // Show in folder: only a path a node writes to, or one the extension knows (links-host.ts,
        // `known`); a folder, opened rather than shown in the one it's in, only a node's
        const owner = await this.owner(doc, req.doc);
        const written = await this.destinations
          .holds(owner, req.path, !!req.folder)
          .catch(() => false);
        if (!written && (req.folder || !(await this.links.known(owner, req.path)))) {
          throw new BmHostError(
            'not-approved',
            req.folder
              ? 'only a folder this sheet writes to is opened'
              : 'only a file picked in this session or an approved link is shown'
          );
        }
        if (req.folder) {
          const found = await fs.promises.stat(req.path).catch(() => null);
          if (!found?.isDirectory()) {
            throw new BmHostError('unavailable', 'the folder isn’t there');
          }
          if (!(await vscode.env.openExternal(vscode.Uri.file(req.path)))) {
            throw new BmHostError('unavailable', 'the file manager didn’t open');
          }
          return {};
        }
        await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(req.path));
        return {};
      }
      case 'library': {
        const op = parseLibraryOp(req.call);
        if (!op) throw new BmHostError('bad-request', 'a malformed library operation');
        const reply = await this.library.store.run(op);
        // Every editor of this window reads it again at once; other windows when they're focused
        if (changesLibrary(op, reply)) this.broadcast({ event: 'library' });
        return { reply };
      }
      case 'deviceSecrets':
      case 'secretsFile':
      case 'secretsRead':
      case 'secretsForget':
      case 'secretsChoose':
        return this.secrets.answer(
          req,
          docId => this.owner(doc, docId),
          doc.file && path.dirname(doc.file)
        );
    }
  }

  private owner(doc: BmDocument, docId: string): Promise<string> {
    return this.links.owner(docId, doc.file, doc.uri.toString());
  }

  /** Save dialog targets the page may write once, by token */
  private readonly saveTargets = (() => {
    const map = new Map<string, string>();
    return {
      add: (p: string) => {
        const token = crypto.randomBytes(12).toString('hex');
        map.set(token, p);
        return token;
      },
      take: (token: string) => {
        const p = map.get(token);
        map.delete(token);
        return p;
      },
    };
  })();

  private defaultFolder(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
  }

  private backupFile(backupId: string | undefined): string | null {
    if (!backupId) return null;
    try {
      return backupPath(vscode.Uri.parse(backupId));
    } catch {
      return null;
    }
  }

  private async init(doc: BmDocument): Promise<BmInit> {
    const file = doc.file ? await statFile(doc.file) : null;
    let backup: BmInit['backup'] = null;
    const record = this.backupFile(doc.backupId);
    if (record) {
      const r = await readRecord(record);
      const st = r ? await statFile(r.side) : null;
      if (r && st && st.size >= r.record.size) {
        // The side file as the record has it; the page continues the same working copy, so the
        // next backup appends to it
        doc.restoreFrom = r.side;
        doc.restoredRecord = record;
        doc.mirror = { side: r.side, gen: r.record.gen, size: r.record.size };
        backup = { size: r.record.size, gen: r.record.gen };
        bmLog().info(`restore from ${r.side} (${r.record.size} bytes)`);
      } else if (r) {
        bmLog().error(`the backup ${record} names ${r.side}, which is gone or short`);
      }
    }
    return {
      name: baseName(doc.uri),
      path: doc.file,
      untitled: doc.untitled,
      trusted: vscode.workspace.isTrusted,
      platform,
      file,
      backup,
      start: doc.start,
    };
  }

  // ---- save, revert, backup ------------------------------------------------------------------------

  private channelOf(doc: BmDocument): BmChannel {
    const c = doc.editor?.channel;
    if (!c || !c.isReady) throw new Error('The BitsMixer sheet is not open in an editor.');
    return c;
  }

  /** Whatever the page serves, nothing is written for a document that it didn't open */
  private assertOpened(doc: BmDocument): void {
    if (!doc.opened)
      throw new BmHostError(
        'not-opened',
        `BitsMixer hasn’t opened ${baseName(doc.uri)}, so it writes nothing.`
      );
  }

  /**
   * Another program's version of the file is replaced only when the user says so. Which version the
   * save may replace, for the look right before it does
   */
  private async askIfChanged(
    { file, uri }: BmDocument,
    over: BmFileStamp | null
  ): Promise<BmFileStamp | null> {
    if (!over || !file || !(await isOtherVersion(file, over))) return over;
    const [now, mark] = [await statFile(file), await markFile(file)];
    const replace = 'Replace';
    const answer = await vscode.window.showWarningMessage(
      `${baseName(uri)} has changed since these changes were made. Replace it?`,
      { modal: true, detail: 'To see the file as it is now, use File: Revert File.' },
      replace
    );
    if (answer !== replace) throw new vscode.CancellationError();
    return now && mark ? { ...now, mark } : over;
  }

  saveCustomDocument(document: BmDocument, cancellation: vscode.CancellationToken): Thenable<void> {
    if (!document.file) {
      return Promise.reject(
        new Error(
          document.untitled
            ? 'An untitled sheet is saved with Save As.'
            : 'BitsMixer saves to local files only.'
        )
      );
    }
    return this.saveTo(document, document.file, false, cancellation);
  }

  saveCustomDocumentAs(
    document: BmDocument,
    destination: vscode.Uri,
    cancellation: vscode.CancellationToken
  ): Thenable<void> {
    if (destination.scheme !== 'file') {
      return Promise.reject(new Error('BitsMixer saves to local files only.'));
    }
    return this.saveTo(document, destination.fsPath, true, cancellation);
  }

  private saveTo(
    doc: BmDocument,
    target: string,
    saveAs: boolean,
    cancellation: vscode.CancellationToken
  ): Promise<void> {
    // The query reaches the workbench on the same connection as the save result.
    const acknowledge = () => vscode.commands.getCommands(true);
    return trackedSave(doc.tracker, saveAs, acknowledge, began =>
      doc.run(async () => {
        const channel = this.channelOf(doc);
        this.assertOpened(doc);
        const over = saveAs ? null : await this.askIfChanged(doc, doc.over);
        const t0 = performance.now();
        const a = await channel.ask({ op: 'save', saveAs });
        // The cover describes the snapshot taken before compaction. Steps are reported as they occur.
        began({
          standing: Number(a.standing ?? 0),
          next: typeof a.next === 'number' ? a.next : null,
          issued: Number(a.issued ?? 0),
        });
        const src = String(a.src);
        const size = Number(a.size);
        const docId = typeof a.docId === 'string' ? a.docId : '';
        const t1 = performance.now();
        try {
          const w = await writeAtomically(
            target,
            size,
            write => channel.pull(src, 0, size, write, () => cancellation.isCancellationRequested),
            async () => {
              this.assertOpened(doc);
              await this.askIfChanged(doc, over);
            }
          );
          const t2 = performance.now();
          const mark = (await markFile(target).catch(() => null)) ?? undefined;
          // Not for a Save As into another file, which VS Code opens as a document of its own
          if (target === doc.file) doc.over = mark ? { size: w.size, mtime: w.mtime, mark } : null;
          if (saveAs && docId) {
            // The user's own Save As: the document's approvals follow it (an Open never does)
            await this.links
              .copy(
                await this.links.owner(docId, doc.file, doc.uri.toString()),
                await this.links.owner(docId, target, '')
              )
              .catch(e => bmLog().error('the approvals did not follow the sheet', e));
          }
          if (saveAs && docId) {
            try {
              const from = await this.owner(doc, docId);
              const to = await this.links.owner(docId, target, '');
              await this.secrets.copy(from, to);
              await this.destinations.copy(from, to);
            } catch (e) {
              bmLog().error('the save destinations could not be updated', e);
            }
            // The sidebar's pins of the session: VS Code opens the saved file in an editor of its
            // own, which reads them from the map (an untitled sheet's were the session's only)
            const pins = savePins(a);
            try {
              if (pins)
                await this.destinations.setSheetPins(
                  await this.links.owner(docId, target, ''),
                  pins
                );
            } catch (e) {
              bmLog().error('the sidebar pins did not follow the sheet', e);
            }
          }
          await channel.ask({
            op: 'saved',
            src,
            ok: true,
            saveAs,
            name: path.basename(target),
            path: target,
            size: w.size,
            mtime: w.mtime,
            mark,
          });
          // The document is clean: none of its backups is needed (VS Code doesn't always delete
          // them: an untitled sheet's after its Save As stayed)
          await this.discardBackups(doc);
          bmLog().info(
            `saved ${w.size} bytes to ${target}: compact ${(t1 - t0).toFixed(1)} ms, ` +
              `copy ${w.ms.write.toFixed(1)} ms, flush ${w.ms.flush.toFixed(1)} ms, rename ` +
              `${w.ms.rename.toFixed(1)} ms, all ${(t2 - t0).toFixed(1)} ms`
          );
        } catch (e) {
          await channel
            .ask({
              op: 'saved',
              src,
              ok: false,
              saveAs,
              error: e instanceof Error ? e.message : String(e),
            })
            .catch(() => undefined);
          throw e;
        }
      })
    );
  }

  /** A clean document's backups (records and side files), removed */
  private async discardBackups(document: BmDocument): Promise<void> {
    const files = [
      ...document.live.keys(),
      ...(document.restoredRecord ? [document.restoredRecord] : []),
    ];
    const sides = new Set([
      ...document.live.values(),
      ...(document.mirror ? [document.mirror.side] : []),
    ]);
    if (document.restoreFrom) sides.add(document.restoreFrom);
    document.live.clear();
    document.mirror = null;
    document.restoredRecord = null;
    document.restoreFrom = null;
    for (const f of [...files, ...sides])
      await fs.promises.rm(f, { force: true }).catch(() => undefined);
    if (files.length || sides.size) {
      bmLog().info(
        `removed ${files.length} backup record(s) and ${sides.size} side file(s): the sheet is clean`
      );
    }
  }

  /** A side file no backup of the document names any more, removed */
  private dropSide(document: BmDocument, side: string): void {
    if ([...document.live.values()].includes(side) || document.mirror?.side === side) return;
    void fs.promises.rm(side, { force: true }).catch(() => undefined);
  }

  /** Side files no backup record names (a crash's, an old session's), once per folder */
  private async sweep(folder: string): Promise<void> {
    if (this.swept.has(folder)) return;
    this.swept.add(folder);
    const inUse = new Set<string>();
    for (const d of this.documents) {
      if (d.mirror) inUse.add(d.mirror.side);
      if (d.restoreFrom) inUse.add(d.restoreFrom);
    }
    const removed = await sweepSides(folder, inUse);
    if (removed.length) bmLog().info(`removed ${removed.length} side file(s) no backup names`);
  }

  revertCustomDocument(
    document: BmDocument,
    _cancellation: vscode.CancellationToken
  ): Thenable<void> {
    document.tracker?.beginRevert();
    return document.run(async () => {
      document.opened = false;
      try {
        const reply = await this.channelOf(document).ask({ op: 'revert' });
        document.tracker?.reverted(typeof reply.standing === 'number' ? reply.standing : undefined);
        await this.discardBackups(document);
      } finally {
        // After VS Code has handled the result: it clears what was signalled during the revert
        setTimeout(() => document.tracker?.endRevert(), 0);
      }
    });
  }

  backupCustomDocument(
    document: BmDocument,
    context: vscode.CustomDocumentBackupContext,
    cancellation: vscode.CancellationToken
  ): Thenable<vscode.CustomDocumentBackup> {
    return document.run(async () => {
      const dest = context.destination;
      const file = backupPath(dest);
      if (!file) throw new Error(`a backup to ${dest.scheme} isn't supported`);
      const folder = path.dirname(file);
      await fs.promises.mkdir(folder, { recursive: true });
      await this.sweep(folder);
      const channel = this.channelOf(document);
      if (!document.opened) {
        // A backup that the page couldn't show, or doesn't yet, is all there is of the changes: it
        // stays as it is
        const { backupId } = document;
        const kept = this.backupFile(backupId);
        if (!backupId || !kept || !(await readRecord(kept))) this.assertOpened(document);
        else return { id: backupId, delete: () => undefined };
      }
      // What the side file already holds of the same working copy (VSCODE.md, "Backups")
      let have: { gen: string; size: number } | null = null;
      const m = document.mirror;
      if (m && path.dirname(m.side) === folder) {
        const st = await statFile(m.side);
        if (st && st.size >= m.size) have = { gen: m.gen, size: m.size };
      }
      const t0 = performance.now();
      const a = await channel.ask({ op: 'backup', have });
      const src = String(a.src);
      const size = Number(a.size);
      const from = Number(a.from);
      const gen = String(a.gen);
      // Appended to the same side file, or a new one for a new working copy
      const side =
        have && m && from > 0 && gen === have.gen ? m.side : path.join(folder, newSideName());
      if (side !== m?.side && from > 0) throw new Error('a backup from the middle of a new file');
      await writeBackup(side, from, size, write =>
        channel.pull(src, from, size, write, () => cancellation.isCancellationRequested)
      );
      await writeRecord(file, {
        kind: RECORD_KIND,
        version: 1,
        side: path.basename(side),
        size,
        gen,
        open: { uri: document.uri.toString(), pid: process.pid },
      });
      if (document.closed) closeRecord(file);
      const previous = document.mirror?.side;
      document.mirror = { side, gen, size };
      document.live.set(file, side);
      if (previous && previous !== side) this.dropSide(document, previous);
      // The record a restore came from is superseded: VS Code holds this one now
      if (document.restoredRecord && document.restoredRecord !== file) {
        void fs.promises.rm(document.restoredRecord, { force: true }).catch(() => undefined);
        document.restoredRecord = null;
      }
      bmLog().info(
        `backup ${file}: ${size - from} of ${size} bytes written to ${path.basename(side)} in ` +
          `${(performance.now() - t0).toFixed(1)} ms`
      );
      return {
        id: dest.toString(),
        delete: () => {
          document.live.delete(file);
          void fs.promises.rm(file, { force: true }).catch(() => undefined);
          // The side file goes with the last backup that names it (a save, a revert, a close)
          if (![...document.live.values()].includes(side)) {
            if (document.mirror?.side === side) document.mirror = null;
            this.dropSide(document, side);
          }
        },
      };
    });
  }
}
