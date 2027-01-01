import * as vscode from 'vscode';
import { createEmptyDocument } from '@shared/format/words/new-document';
import { serializeDocument } from '@shared/format/words/serialize';
import { enableLogging, logger } from './utils/logger';
import { LEGACY_BACKUPS_KEY, LegacyBackups } from './editors/legacy-backups';
import { BinEyeWordsEditorProvider } from './editors/words-editor-provider';
import { EDITOR_VIEW_TYPE } from './view/documents';
import { registerBinEyeView } from './view/documents-view';
import { BM_VIEW_TYPE, BmEditorProvider } from './bitsmixer/bm-editor-provider';
import { newBitsMixerSheet } from './bitsmixer/new-sheet';
import { createSettingsSync, registerSettingsCommand } from './settings/settings-vscode';
import { registerDocumentation } from './documentation/docs-vscode';

/** The language of `*.words.bineye` (package.json); its extension names the file Save suggests */
const WORDS_LANGUAGE_ID = 'bineye-words-session';

export function activate(context: vscode.ExtensionContext) {
  enableLogging(context.extensionMode !== vscode.ExtensionMode.Production);
  logger.info('Extension activating START');

  try {
    // 1.x's untitled backups: read once, then cleared, so leftovers of documents that are never
    // opened again don't stay in the workspace state (docs/en/architecture/HOST.md#state)
    const storedBackups = context.workspaceState.get<unknown>(LEGACY_BACKUPS_KEY);
    const legacyBackups = new LegacyBackups(storedBackups);
    if (storedBackups !== undefined) {
      logger.info('Read 1.x backups for', legacyBackups.size, 'untitled documents');
      void context.workspaceState.update(LEGACY_BACKUPS_KEY, undefined);
    }

    // The app's settings: VS Code's configuration and globalState, kept in step with every
    // webview; BinEye: Settings opens them in VS Code's Settings editor (docs/en/architecture/SETTINGS.md)
    const settings = createSettingsSync(context);
    registerSettingsCommand(context);

    // The editors ask for a page of the documentation, whose panel opens the examples in them
    const documentation = (message: unknown) => docs.receiveFromEditor(message);

    const editorProvider = new BinEyeWordsEditorProvider(
      context,
      legacyBackups,
      settings,
      documentation
    );
    context.subscriptions.push(
      vscode.window.registerCustomEditorProvider(EDITOR_VIEW_TYPE, editorProvider, {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
        supportsMultipleEditorsPerDocument: false,
      })
    );

    // BitsMixer's editor for *.bitsmixer.bineye (docs/en/architecture/bitsmixer/VSCODE.md): a
    // binary custom editor; the only part of the extension that uses Node's fs
    const bitsMixer = new BmEditorProvider(context, settings, documentation);
    context.subscriptions.push(
      vscode.window.registerCustomEditorProvider(BM_VIEW_TYPE, bitsMixer, {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: false,
      }),
      // Ctrl+G (Cmd+G) in a BitsMixer editor: Collapse; elsewhere it stays Go to Line
      vscode.commands.registerCommand('bineye.bitsmixer.collapse', () =>
        bitsMixer.pageCommand('collapse')
      ),
      vscode.commands.registerCommand('bineye.secrets', () => bitsMixer.secrets.showList()),
      vscode.commands.registerCommand('bineye.bitsmixer.newSheet', async () => {
        try {
          await newBitsMixerSheet(bitsMixer);
        } catch (error) {
          logger.error('New BitsMixer Sheet failed:', error);
          void vscode.window.showErrorMessage(
            `Failed to create a new BitsMixer sheet: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      })
    );

    const docs = registerDocumentation(context, settings, {
      words: text => newDocument(text, uri => editorProvider.openAsExample(uri)),
      bitsmixer: text => newBitsMixerSheet(bitsMixer, text),
    });

    // The BinEye view: the workspace's documents, the New/Open commands (docs/en/architecture/HOST.md)
    registerBinEyeView(context);

    // BitsMixer's web self-test (docs/en/architecture/bitsmixer/WEB.md): test only, in an
    // extension development host, when BINEYE_BM_SELFTEST names its page's folder. Its module is
    // a file of its own that the .vsix leaves out.
    const bmSelftest = process.env.BINEYE_BM_SELFTEST;
    if (context.extensionMode === vscode.ExtensionMode.Development && bmSelftest) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const m = require('./bm-selftest.js') as typeof import('./bm-selftest');
      m.openBmSelftest(bmSelftest);
    }

    context.subscriptions.push(
      vscode.commands.registerCommand('bineye.words.newDocument', async () => {
        try {
          await newDocument();
        } catch (error) {
          logger.error('New BinEye Words Document failed:', error);
          void vscode.window.showErrorMessage(
            `Failed to create a new BinEye Words Document: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      })
    );

    logger.info('BinEye extension activation completed successfully');
  } catch (error) {
    console.error('BinEye extension activation failed:', error);
    void vscode.window.showErrorMessage(
      `BinEye extension failed to activate: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * A new untitled document with `content`, or with a new document as the app's New makes it, in its
 * own BinEye editor; `beforeShown` gets its URI first. VS Code creates it, so it is a plain
 * untitled document like Ctrl+N's: it has its own name (`Untitled-N`) and no associated file, so
 * Save asks where to save (docs/en/architecture/HOST.md#new-documents).
 */
async function newDocument(
  content = serializeDocument(createEmptyDocument()),
  beforeShown?: (uri: vscode.Uri) => void
): Promise<void> {
  const document = await vscode.workspace.openTextDocument({
    language: WORDS_LANGUAGE_ID,
    content,
  });
  beforeShown?.(document.uri);
  await vscode.commands.executeCommand('vscode.openWith', document.uri, EDITOR_VIEW_TYPE);
}

export function deactivate() {
  /* do nothing */
}
