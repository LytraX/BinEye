import * as vscode from 'vscode';
import { nanoid } from 'nanoid';
import { logger } from './utils/logger';
import { BinEyeWordsEditorProvider } from './editors/words-editor-provider';
import { getBinEyeContent } from './view';

const isDevelopment =
  process.env.NODE_ENV === 'development' || process.env.VSCODE_DEBUG_MODE === 'true';

export function activate(context: vscode.ExtensionContext) {
  logger.info('Extension activating START');

  try {
    // Register custom editor for .bineye files
    logger.info('Registering custom editor provider for bineye.words.editor');
    const editorProvider = new BinEyeWordsEditorProvider(context);
    context.subscriptions.push(
      vscode.window.registerCustomEditorProvider('bineye.words.editor', editorProvider, {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
        supportsMultipleEditorsPerDocument: false,
      })
    );
    logger.info('Custom editor provider registered successfully');

    // Command to create new BinEye session
    logger.info('Registering bineye.words.newDocument command');
    let untitledCounter = 1;
    context.subscriptions.push(
      vscode.commands.registerCommand('bineye.words.newDocument', async () => {
        logger.info('bineye.words.newDocument command triggered');
        try {
          // Generate a unique untitled filename
          let documentFileName = `Untitled-${untitledCounter}.words.bineye`;
          const workspaceFolders = vscode.workspace.workspaceFolders;

          // If workspace folder exists, check for existing files to avoid conflicts
          if (workspaceFolders) {
            while (true) {
              const testUri = vscode.Uri.joinPath(workspaceFolders[0].uri, documentFileName);
              try {
                await vscode.workspace.fs.stat(testUri);
                // File exists, increment counter
                untitledCounter++;
                documentFileName = `Untitled-${untitledCounter}.words.bineye`;
              } catch {
                // File doesn't exist, we can use this name
                break;
              }
            }
          }

          untitledCounter++;

          // Create empty session file content
          const emptySession = {
            version: 1,
            tool: 'words',
            sheets: [
              {
                id: nanoid(),
                displayName: 'Number A',
                int: 0,
                intResolution: 64,
                signMap: {},
                numberDefinitions: [
                  { type: 'integer', bits: 32, visible: true },
                  { type: 'integer', bits: 16, visible: true },
                  { type: 'integer', bits: 8, visible: true },
                  { type: 'color32', bits: 32, visible: true },
                ],
              },
            ],
          };

          const initialContent = JSON.stringify(emptySession, null, 2);

          // Create untitled URI with proper path structure
          // Use a path-like structure so VSCode knows where to save by default
          const workspaceFolder = workspaceFolders?.[0];
          const untitledPath = workspaceFolder
            ? vscode.Uri.joinPath(workspaceFolder.uri, documentFileName).path
            : `/${documentFileName}`;
          const untitledUri = vscode.Uri.parse(`untitled:${untitledPath}`);

          // Open the text document to get a reference to it
          const textDocument = await vscode.workspace.openTextDocument(untitledUri);

          // Now write the content to the document
          const edit = new vscode.WorkspaceEdit();
          edit.insert(textDocument.uri, new vscode.Position(0, 0), initialContent);
          const success = await vscode.workspace.applyEdit(edit);

          logger.info('Content written:', success);

          // Open it with our custom editor
          await vscode.commands.executeCommand(
            'vscode.openWith',
            textDocument.uri,
            'bineye.words.editor'
          );

          logger.info('Untitled document opened');
        } catch (error) {
          console.error('Error in words.newDocument command:', error);
          vscode.window.showErrorMessage(
            `Failed to create new session: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      })
    );

    logger.info('bineye.words.newDocument command registered successfully');

    const provider = new BinEyeSidebarProvider(context.extensionUri);

    context.subscriptions.push(vscode.window.registerWebviewViewProvider('bineyeView', provider));

    const disposable = vscode.commands.registerCommand('bineye.openApp', () => {
      const panel = vscode.window.createWebviewPanel('bineyeApp', 'BinEye', vscode.ViewColumn.One, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: isDevelopment
          ? [] // No local resources needed for dev server
          : [vscode.Uri.joinPath(context.extensionUri, 'dist')],
      });

      panel.webview.html = getBinEyeContent(panel.webview, context.extensionUri);
    });

    context.subscriptions.push(disposable);
    logger.info('BinEye extension activation completed successfully');
  } catch (error) {
    console.error('BinEye extension activation failed:', error);
    vscode.window.showErrorMessage(
      `BinEye extension failed to activate: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

class BinEyeSidebarProvider implements vscode.WebviewViewProvider {
  constructor(private readonly _extensionUri: vscode.Uri) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };

    webviewView.webview.html = this.getSidebarContent(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(data => {
      switch (data.type) {
        // case 'openApp':
        //   vscode.commands.executeCommand('bineye.openApp');
        //   break;
        case 'words.newDocument':
          vscode.commands.executeCommand('bineye.words.newDocument');
          break;
      }
    });
  }

  private getSidebarContent(webview: vscode.Webview): string {
    // Get the logo URI for the webview
    const logoUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'assets', 'bineye-text-logo.png')
    );

    return `<!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>BinEye</title>
            <style>
                body {
                    padding: 20px;
                    font-family: var(--vscode-font-family);
                }
                .logo {
                    text-align: center;
                }
                .logo img {
                    max-width: 200px;
                    margin-bottom: 20px;
                }
                button {
                    width: 100%;
                    padding: 10px;
                    background: var(--vscode-button-background);
                    color: var(--vscode-button-foreground);
                    border: none;
                    border-radius: 4px;
                    cursor: pointer;
                    font-size: 14px;
                }
                button:hover {
                    background: var(--vscode-button-hoverBackground);
                }
            </style>
        </head>
        <body>
            <div class="logo">
                <img src="${logoUri.toString()}" alt="BinEye Logo">
            </div>
            <button onclick="newWordsDocument()">Create new Words Document</button>

            <script>
                const vscode = acquireVsCodeApi();
                function newWordsDocument() {
                    vscode.postMessage({ type: 'words.newDocument' });
                }
            </script>
        </body>
        </html>`;
  }
}

export function deactivate() {
  /* do nothing */
}
