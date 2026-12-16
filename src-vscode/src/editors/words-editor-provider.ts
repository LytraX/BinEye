import * as vscode from 'vscode';
import {
  isDocumentChangedMessage,
  isReadyMessage,
  readyProtocol,
  VSCODE_PROTOCOL_VERSION,
} from '@shared/tools/words/vscode/protocol';
import { appRoot, getBinEyeContent } from '../view';
import type { SettingsSync } from '../settings/settings-sync';
import { logger } from '../utils/logger';
import { DocumentSync, fileNameOfPath } from './document-sync';
import { LegacyBackups } from './legacy-backups';
import { SaveFileRequests } from './save-file';
import { saveFileHost } from './save-file-host';

/**
 * The BinEye editor for `*.words.bineye` text documents. The protocol with the webview is in
 * `src-shared/typescript/tools/words/vscode/protocol.ts`; keeping the editors of a document in step with
 * it is `DocumentSync`'s job, and saving exports `SaveFileRequests`'s
 * (docs/en/architecture/HOST.md#vs-code).
 */
export class BinEyeWordsEditorProvider implements vscode.CustomTextEditorProvider {
  /** The sync of each document with an open BinEye editor, by URI */
  private readonly syncs = new Map<string, DocumentSync>();

  /** The files picked in export save dialogs, for all editors */
  private readonly saveFiles = new SaveFileRequests<vscode.Uri>(undefined, (message, error) =>
    logger.error(message, error)
  );

  private nextEditorId = 1;

  /** The untitled documents that open as an example, by URI, until they open */
  private readonly examples = new Set<string>();

  /**
   * `legacyBackups`: what 1.x left in `workspaceState`, read at activation; `settings`: the app's
   * settings, kept in step with every webview; `documentation` takes a message for the
   * documentation, and says whether it was one
   */
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly legacyBackups: LegacyBackups,
    private readonly settings: SettingsSync,
    private readonly documentation: (message: unknown) => boolean
  ) {
    // One listener for all documents: every change goes to the editors that don't show it yet
    context.subscriptions.push(
      vscode.workspace.onDidChangeTextDocument(e => {
        if (e.contentChanges.length > 0) {
          this.syncs.get(e.document.uri.toString())?.textChanged(e.document.getText());
        }
      })
    );
  }

  /** The document at `uri`, which isn't open yet, is an example: it is shown whole as it opens */
  openAsExample(uri: vscode.Uri): void {
    this.examples.add(uri.toString());
  }

  public async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    logger.info('resolveCustomTextEditor', document.uri.toString());

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [appRoot(this.context.extensionUri)],
    };

    const key = document.uri.toString();

    let sync = this.syncs.get(key);
    if (!sync) {
      sync = new DocumentSync(
        fileNameOfPath(document.uri.path),
        document.isUntitled,
        this.examples.delete(key)
      );
      this.syncs.set(key, sync);
    }
    const documentSync = sync;

    const editorId = String(this.nextEditorId++);
    documentSync.addEditor(editorId, message => void webviewPanel.webview.postMessage(message));
    const saveHost = saveFileHost(document);

    const settingsPage = this.settings.attach(m => void webviewPanel.webview.postMessage(m));
    const messageSubscription = webviewPanel.webview.onDidReceiveMessage(
      async (message: unknown) => {
        if (settingsPage.receive(message) || this.documentation(message)) return;
        if (isReadyMessage(message)) {
          if (!documentSync.ready(editorId, message, document.getText())) {
            void vscode.window.showErrorMessage(
              `BinEye: the editor (protocol ${readyProtocol(message)}) doesn't match the extension ` +
                `(protocol ${VSCODE_PROTOCOL_VERSION}). Reload the window; if that doesn't help, ` +
                'reinstall the BinEye extension. The document is not changed by this editor.'
            );
          }
        } else if (isDocumentChangedMessage(message)) {
          await documentSync
            .documentChanged(
              editorId,
              message,
              () => document.getText(),
              text => vscode.workspace.applyEdit(replaceAll(document, text))
            )
            .catch((error: unknown) => {
              logger.error('Writing the document failed:', error);
            });
        } else if (documentSync.isReady(editorId)) {
          const response = await this.saveFiles.handle(editorId, message, saveHost);
          if (response) void webviewPanel.webview.postMessage(response);
        }
      }
    );

    let disposed = false;
    webviewPanel.onDidDispose(() => {
      disposed = true;
      messageSubscription.dispose();
      settingsPage.dispose();
      documentSync.removeEditor(editorId);
      this.saveFiles.dropEditor(editorId);
      if (documentSync.editorCount === 0) {
        this.syncs.delete(key);
      }
    });

    // An empty untitled document gets its 1.x backup back once (before the HTML, so before `ready`
    // and the first `loadDocument`)
    const backup = this.legacyBackups.take(key, document.isUntitled, document.getText());
    if (backup !== undefined) {
      logger.info('Restoring an untitled document from its 1.x backup, length:', backup.length);
      await vscode.workspace.applyEdit(replaceAll(document, backup));
    }

    const html = await getBinEyeContent(
      webviewPanel.webview,
      this.context,
      'words',
      this.settings.snapshot()
    );
    // Closed while the manifest was read
    if (!disposed) webviewPanel.webview.html = html;
  }
}

/** An edit that replaces the whole text of a document */
function replaceAll(document: vscode.TextDocument, text: string): vscode.WorkspaceEdit {
  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    document.uri,
    new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)),
    text
  );
  return edit;
}
