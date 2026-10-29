import * as vscode from 'vscode';
import {
  isDocumentChangedMessage,
  isReadyMessage,
  readyProtocol,
  VSCODE_PROTOCOL_VERSION,
} from '@shared/host/vscode-protocol';
import { appRoot, getBinEyeContent } from '../view';
import { logger } from '../utils/logger';
import { DocumentSync, fileNameOfPath } from './document-sync';
import { SaveFileRequests } from './save-file';
import { saveFileHost } from './save-file-host';

/**
 * The BinEye editor for `*.words.bineye` text documents. The protocol with the webview is in
 * `src-shared/typescript/host/vscode-protocol.ts`; keeping the editors of a document in step with
 * it is `DocumentSync`'s job, and saving exports `SaveFileRequests`'s
 * (docs/en/architecture/HOST.md#vs-code).
 */
export class BinEyeWordsEditorProvider implements vscode.CustomTextEditorProvider {
  // Store backups for untitled documents
  private backups = new Map<string, string>();

  /** The sync of each document with an open BinEye editor, by URI */
  private readonly syncs = new Map<string, DocumentSync>();

  /** The files picked in export save dialogs, for all editors */
  private readonly saveFiles = new SaveFileRequests<vscode.Uri>(undefined, (message, error) =>
    logger.error(message, error)
  );

  private nextEditorId = 1;

  constructor(private readonly context: vscode.ExtensionContext) {
    // Load backups from workspace state on startup
    const savedBackups = this.context.workspaceState.get<Record<string, string>>(
      'bineye.untitledBackups',
      {}
    );
    this.backups = new Map(Object.entries(savedBackups));
    logger.info('Loaded backups for', this.backups.size, 'untitled documents');

    // One listener for all documents: every change goes to the editors that don't show it yet
    context.subscriptions.push(
      vscode.workspace.onDidChangeTextDocument(e => {
        const key = e.document.uri.toString();

        if (e.document.isUntitled && this.syncs.has(key)) {
          this.saveBackup(key, e.document.getText());
        }

        if (e.contentChanges.length > 0) {
          this.syncs.get(key)?.textChanged(e.document.getText());
        }
      }),
      // Remove the backup when an untitled document is saved
      vscode.workspace.onDidSaveTextDocument(savedDoc => {
        const key = savedDoc.uri.toString();
        if (this.backups.delete(key)) {
          void this.context.workspaceState.update(
            'bineye.untitledBackups',
            Object.fromEntries(this.backups)
          );
          logger.info('Removed backup for saved document');
        }
      })
    );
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
      sync = new DocumentSync(fileNameOfPath(document.uri.path), document.isUntitled);
      this.syncs.set(key, sync);
    }
    const documentSync = sync;

    const editorId = String(this.nextEditorId++);
    documentSync.addEditor(editorId, message => void webviewPanel.webview.postMessage(message));
    const saveHost = saveFileHost(document);

    const messageSubscription = webviewPanel.webview.onDidReceiveMessage(
      async (message: unknown) => {
        if (isReadyMessage(message)) {
          await this.restoreBackup(document);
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
      documentSync.removeEditor(editorId);
      this.saveFiles.dropEditor(editorId);
      if (documentSync.editorCount === 0) {
        this.syncs.delete(key);
      }
    });

    const html = await getBinEyeContent(webviewPanel.webview, this.context);
    // Closed while the manifest was read
    if (!disposed) webviewPanel.webview.html = html;
  }

  /** An empty untitled document gets its backup back (before the editor is sent the text) */
  private async restoreBackup(document: vscode.TextDocument): Promise<void> {
    if (!document.isUntitled) return;

    const key = document.uri.toString();
    const text = document.getText();

    if (text.length > 0) {
      this.saveBackup(key, text);
      return;
    }

    const backup = this.backups.get(key);
    if (backup) {
      logger.info('Restoring untitled document from backup, length:', backup.length);
      await vscode.workspace.applyEdit(replaceAll(document, backup));
    }
  }

  private saveBackup(key: string, text: string): void {
    this.backups.set(key, text);
    void this.context.workspaceState.update(
      'bineye.untitledBackups',
      Object.fromEntries(this.backups)
    );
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
