/**
 * The BinEye view (docs/en/architecture/HOST.md#the-documents-view): a native TreeView of the
 * workspace's `*.bineye` documents, in the "BinEye" view container on the Activity Bar.
 *
 * - One `workspace.findFiles` per refresh (`documents.ts` rules), never a poll; `exclude` adds
 *   `node_modules` and the user's `search.exclude` to the `files.exclude` findFiles applies by
 *   itself.
 * - A file system watcher on the document glob (DOCUMENT_GLOB) and the user-gesture rename,
 *   workspace-folder and exclude-settings events refresh a debounced beat after the last event.
 * - While the first scan runs the view carries a `message`, so its welcome content (which VS Code
 *   shows only for an empty tree without a message) does not flash and vanish.
 * - The rows open in the BinEye editor; "+" and the refresh button are `view/title` menu items
 *   (`package.json`), the welcome content's buttons run the same commands.
 */
import * as vscode from 'vscode';
import type { Tool } from '@shared/domain/tools';
import {
  DocumentFile,
  DocumentItem,
  DocumentList,
  editorFor,
  findFilesExclude,
  listDocuments,
  MAX_DOCUMENTS,
  runOpenDocument,
} from './documents';
import { logger } from '../utils/logger';

const VIEW_ID = 'bineye.documents';
/** The glob for findFiles and the watcher: every BinEye document of the workspace */
const DOCUMENT_GLOB = '**/*.bineye';
/** Events are folded into one refresh this long after the last one (a pasted folder is one scan) */
const REFRESH_DEBOUNCE_MS = 250;

class DocumentsProvider implements vscode.TreeDataProvider<DocumentItem> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<DocumentItem | undefined>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  private items: DocumentItem[] = [];
  private scanning = false;
  /** A refresh came in during the scan: scan again when it ends */
  private queued = false;
  private debounce: ReturnType<typeof setTimeout> | undefined;
  /** The first findFiles hasn't answered yet */
  private firstScanDone = false;
  private treeView: vscode.TreeView<DocumentItem> | undefined;

  constructor(private readonly icons: Record<Tool, vscode.Uri>) {}

  /**
   * The message keeps the view "not empty" while the first scan runs (VS Code shows the welcome
   * content only when the tree has no children and no message), so it doesn't flash and vanish.
   * Afterwards the message only says when the list is cut at `MAX_DOCUMENTS`.
   */
  attach(treeView: vscode.TreeView<DocumentItem>): void {
    this.treeView = treeView;
    if (!this.firstScanDone) treeView.message = 'Looking for BinEye documents…';
  }

  getChildren(element?: DocumentItem): DocumentItem[] {
    return element ? [] : this.items;
  }

  getTreeItem(item: DocumentItem): vscode.TreeItem {
    const uri = vscode.Uri.file(item.path);
    const treeItem = new vscode.TreeItem(item.name, vscode.TreeItemCollapsibleState.None);
    treeItem.description = item.description;
    treeItem.tooltip = item.path;
    treeItem.resourceUri = uri;
    // Each tool's file its own icon and editor (a BitsMixer sheet isn't Words' text)
    const editor = editorFor(item.path);
    treeItem.iconPath = this.icons[editor.tool];
    // clicking a row opens it in the BinEye editor, like a double click in the Explorer
    treeItem.command = {
      command: 'vscode.openWith',
      title: 'Open in BinEye',
      arguments: [uri, editor.viewType],
    };
    // keeps the selection across refreshes
    treeItem.id = item.path;
    return treeItem;
  }

  /** Refresh now: the view's refresh button, and the first load */
  refreshNow(): void {
    if (this.debounce !== undefined) clearTimeout(this.debounce);
    this.debounce = undefined;
    void this.scan();
  }

  /** One refresh a `REFRESH_DEBOUNCE_MS` after the last call (watcher events of one action) */
  refreshSoon(): void {
    if (this.debounce !== undefined) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = undefined;
      void this.scan();
    }, REFRESH_DEBOUNCE_MS);
  }

  dispose(): void {
    if (this.debounce !== undefined) clearTimeout(this.debounce);
    this.onDidChangeTreeDataEmitter.dispose();
  }

  private async scan(): Promise<void> {
    if (this.scanning) {
      this.queued = true;
      return;
    }
    this.scanning = true;
    try {
      do {
        this.queued = false;
        await this.scanOnce();
      } while (this.queued);
    } finally {
      this.scanning = false;
    }
  }

  private async scanOnce(): Promise<void> {
    let list: DocumentList | undefined;
    try {
      const exclude = findFilesExclude(
        vscode.workspace
          .getConfiguration('search')
          .get<Record<string, boolean | null>>('exclude', {})
      );
      // one more than the cap, so listDocuments can tell the list was cut
      const found = await vscode.workspace.findFiles(DOCUMENT_GLOB, exclude, MAX_DOCUMENTS + 1);
      list = listDocuments(found.map(uri => this.asDocumentFile(uri)));
      this.items = list.items;
    } catch (error) {
      // a search that fails leaves the list as it was
      logger.error('Finding BinEye documents failed:', error);
    }
    this.firstScanDone = true;
    if (this.treeView) {
      this.treeView.message = list?.capped
        ? `Showing the first ${MAX_DOCUMENTS} documents`
        : undefined;
    }
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  /** The workspace folder a found file lies in, as `documents.ts` wants it */
  private asDocumentFile(uri: vscode.Uri): DocumentFile {
    const path = uri.fsPath;
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    // findFiles answers with files of the workspace folders; a miss is only cosmetic: the file
    // still gets a row, with its whole folder as the description
    return folder
      ? { path, rootPath: folder.uri.fsPath, rootName: folder.name }
      : { path, rootPath: path, rootName: '' };
  }
}

/** Register the view, its commands and its refreshes; everything goes to `context.subscriptions` */
export function registerBinEyeView(context: vscode.ExtensionContext): void {
  const provider = new DocumentsProvider({
    words: vscode.Uri.joinPath(context.extensionUri, 'assets', 'wordsicon.png'),
    bitsmixer: vscode.Uri.joinPath(context.extensionUri, 'assets', 'bitsmixericon.png'),
  });
  const treeView = vscode.window.createTreeView(VIEW_ID, {
    treeDataProvider: provider,
  });
  provider.attach(treeView); // shows the "looking for" message while the first scan runs
  context.subscriptions.push(
    treeView,
    { dispose: () => provider.dispose() },
    treeView.onDidChangeVisibility(() => {
      // a folder opened while the view was closed missed its workspace event
      if (treeView.visible) provider.refreshSoon();
    })
  );

  const refreshSoon = () => provider.refreshSoon();
  const watcher = vscode.workspace.createFileSystemWatcher(DOCUMENT_GLOB, false, true, false);
  context.subscriptions.push(
    watcher,
    watcher.onDidCreate(refreshSoon),
    watcher.onDidDelete(refreshSoon),
    // renames the user performs (Explorer, applyEdit) fold into one event; a rename on disk
    // reaches the watcher as a delete and a create
    vscode.workspace.onDidRenameFiles(refreshSoon),
    vscode.workspace.onDidChangeWorkspaceFolders(refreshSoon),
    // findFiles applies files.exclude itself; search.exclude is in our exclude argument
    vscode.workspace.onDidChangeConfiguration(event => {
      if (
        event.affectsConfiguration('files.exclude') ||
        event.affectsConfiguration('search.exclude')
      )
        refreshSoon();
    }),
    vscode.commands.registerCommand('bineye.refreshDocuments', () => provider.refreshNow()),
    vscode.commands.registerCommand('bineye.openDocument', async () => {
      try {
        await runOpenDocument<vscode.Uri>({
          showOpenDialog: async () => {
            const picked = await vscode.window.showOpenDialog({
              title: 'Open BinEye Document',
              openLabel: 'Open',
              canSelectMany: false,
              filters: { 'BinEye documents (*.bineye)': ['bineye'] },
            });
            return picked?.[0];
          },
          openInBinEye: file =>
            vscode.commands.executeCommand(
              'vscode.openWith',
              file,
              editorFor(file.fsPath).viewType
            ),
        });
      } catch (error) {
        logger.error('Open BinEye Document failed:', error);
        void vscode.window.showErrorMessage(
          `Failed to open the BinEye document: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    })
  );

  provider.refreshNow();
}
