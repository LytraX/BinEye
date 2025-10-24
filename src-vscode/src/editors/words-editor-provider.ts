import * as vscode from 'vscode';
import { getBinEyeContent } from '../view';
import { logger } from '../utils/logger';

export class BinEyeWordsEditorProvider implements vscode.CustomTextEditorProvider {
  // Store backups for untitled documents
  private backups = new Map<string, string>();

  constructor(private readonly context: vscode.ExtensionContext) {
    // Load backups from workspace state on startup
    const savedBackups = this.context.workspaceState.get<Record<string, string>>(
      'bineye.untitledBackups',
      {}
    );
    this.backups = new Map(Object.entries(savedBackups));
    logger.info('Loaded backups for', this.backups.size, 'untitled documents');
  }

  public resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): void {
    logger.info('resolveCustomTextEditor called');
    logger.info('File path:', document.uri.fsPath);

    // Set up webview options
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        this.context.extensionUri,
        vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
      ],
    };

    // Track if webview is ready to receive messages
    let isWebviewReady = false;

    // Track when we're in the middle of updating from webview
    let isUpdatingFromWebview = false;
    let updateTimeout: NodeJS.Timeout | null = null;

    // Function to send document data to webview
    const sendDocumentData = async () => {
      if (!isWebviewReady) {
        logger.info('Webview not ready yet, waiting...');
        return;
      }

      try {
        let documentText = document.getText();
        logger.info('Document text length:', documentText.length);
        logger.info('Document URI:', document.uri.toString());
        logger.info('Document is untitled:', document.isUntitled);

        // If document is empty and untitled, try to restore from backup
        if (documentText.length === 0 && document.isUntitled) {
          const backup = this.backups.get(document.uri.toString());
          if (backup) {
            logger.info('Restoring document from backup, length:', backup.length);
            documentText = backup;

            // Replace the entire document content with the backup
            const edit = new vscode.WorkspaceEdit();
            const fullRange = new vscode.Range(
              0,
              0,
              document.lineCount,
              document.lineAt(document.lineCount - 1).text.length
            );
            edit.replace(document.uri, fullRange, documentText);
            await vscode.workspace.applyEdit(edit);
          } else {
            logger.info('No backup found for this untitled document');
          }
        } else if (documentText.length > 0 && document.isUntitled) {
          // Document has content, save initial backup
          this.backups.set(document.uri.toString(), documentText);
          const backupsObj = Object.fromEntries(this.backups);
          this.context.workspaceState.update('bineye.untitledBackups', backupsObj);
          logger.info('Saved initial backup for untitled document, length:', documentText.length);
        }

        let sessionData;

        // Try to parse as JSON, fallback to raw text
        try {
          sessionData = JSON.parse(documentText);
        } catch {
          sessionData = { rawContent: documentText };
        }

        logger.info('Sending document data to webview');
        webviewPanel.webview.postMessage({
          type: 'loadSession',
          data: sessionData,
          filePath: document.uri.fsPath,
        });
      } catch (error) {
        logger.error('Error sending document data:', error);
        vscode.window.showErrorMessage(
          `Failed to send document data: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    };

    // Listen for messages from the webview
    webviewPanel.webview.onDidReceiveMessage(
      message => {
        logger.info('Received message from webview:', message.type);

        switch (message.type) {
          case 'ready':
            logger.info('Webview is ready!');
            isWebviewReady = true;
            void sendDocumentData();
            break;

          case 'updateDocument': {
            // Handle document updates from webview
            logger.info('Updating document from webview');

            // Clear any existing timeout
            if (updateTimeout) {
              clearTimeout(updateTimeout);
            }

            // Set flag to prevent circular updates
            isUpdatingFromWebview = true;

            const newContent = JSON.stringify(message.data, null, 2);

            const edit = new vscode.WorkspaceEdit();
            edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), newContent);

            vscode.workspace.applyEdit(edit).then(() => {
              // Reset flag after a delay to handle multiple change events
              updateTimeout = setTimeout(() => {
                isUpdatingFromWebview = false;
                updateTimeout = null;
              }, 500);
            });
            break;
          }
        }
      },
      undefined,
      this.context.subscriptions
    );

    // Listen for document changes
    const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document.uri.toString() === document.uri.toString()) {
        // Save backup for untitled documents
        if (document.isUntitled) {
          const content = document.getText();
          this.backups.set(document.uri.toString(), content);
          // Persist to workspace state
          const backupsObj = Object.fromEntries(this.backups);
          this.context.workspaceState.update('bineye.untitledBackups', backupsObj);
          logger.info('Saved backup for untitled document, length:', content.length);
        }

        // Only send updates to webview if we're not currently updating from webview
        if (!isUpdatingFromWebview) {
          logger.info('Document changed externally, sending updated data');
          void sendDocumentData();
        } else {
          logger.info('Document changed from webview, skipping circular update');
        }
      }
    });

    // Listen for document save to clean up backups
    const saveDocumentSubscription = vscode.workspace.onDidSaveTextDocument(savedDoc => {
      if (savedDoc.uri.toString() === document.uri.toString()) {
        // Remove backup when document is saved
        this.backups.delete(document.uri.toString());
        const backupsObj = Object.fromEntries(this.backups);
        this.context.workspaceState.update('bineye.untitledBackups', backupsObj);
        logger.info('Removed backup for saved document');
      }
    });

    // Clean up when panel is disposed
    webviewPanel.onDidDispose(() => {
      changeDocumentSubscription.dispose();
      saveDocumentSubscription.dispose();
    });

    // Load the actual React app content
    logger.info('Loading React app content');
    webviewPanel.webview.html = getBinEyeContent(webviewPanel.webview, this.context.extensionUri);

    logger.info('Custom editor setup complete');
  }
}
