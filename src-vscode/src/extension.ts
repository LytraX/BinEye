import * as vscode from 'vscode';
import { createEmptyDocument } from '@shared/format/document/new-document';
import { serializeDocument } from '@shared/format/document/serialize';
import { enableLogging, logger } from './utils/logger';
import { fileNameOfPath } from './editors/document-sync';
import { LEGACY_BACKUPS_KEY, LegacyBackups } from './editors/legacy-backups';
import { nextUntitledName } from './editors/untitled-name';
import { BinEyeWordsEditorProvider } from './editors/words-editor-provider';

const EDITOR_VIEW_TYPE = 'bineye.words.editor';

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

    const editorProvider = new BinEyeWordsEditorProvider(context, legacyBackups);
    context.subscriptions.push(
      vscode.window.registerCustomEditorProvider(EDITOR_VIEW_TYPE, editorProvider, {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
        supportsMultipleEditorsPerDocument: false,
      })
    );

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
 * A new untitled `Untitled-N.words.bineye` with a new document, as the app's New makes it, in its
 * own BinEye editor. The name is one that no open untitled document or tab has and that isn't a
 * file in the first workspace folder (the default folder of Save), so a New never reuses an open
 * document, also one that hot exit restored.
 */
async function newDocument(): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const taken = openUntitledNames();
  const isFile = async (name: string) => {
    if (!folder) return false;
    try {
      await vscode.workspace.fs.stat(vscode.Uri.joinPath(folder, name));
      return true;
    } catch {
      return false;
    }
  };

  // A document VS Code already has but that isn't in a tab or `textDocuments` would have text:
  // never write into it, take the next name
  for (let attempt = 0; attempt < 10; attempt++) {
    const name = await nextUntitledName(taken, isFile);
    // A path-like name, so that Save proposes the workspace folder
    const path = folder ? vscode.Uri.joinPath(folder, name).path : `/${name}`;
    const document = await vscode.workspace.openTextDocument(
      vscode.Uri.from({ scheme: 'untitled', path })
    );

    if (document.getText().length > 0) {
      logger.warn('The untitled document has text already, taking another name:', name);
      taken.push(name);
      continue;
    }

    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), serializeDocument(createEmptyDocument()));
    await vscode.workspace.applyEdit(edit);
    await vscode.commands.executeCommand('vscode.openWith', document.uri, EDITOR_VIEW_TYPE);
    return;
  }

  throw new Error('no free untitled name');
}

/** The names of the open untitled documents and of the tabs that show untitled documents */
function openUntitledNames(): string[] {
  const uris = vscode.workspace.textDocuments.map(document => document.uri);
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.input instanceof vscode.TabInputCustom || tab.input instanceof vscode.TabInputText) {
        uris.push(tab.input.uri);
      }
    }
  }
  return uris.filter(uri => uri.scheme === 'untitled').map(uri => fileNameOfPath(uri.path));
}

export function deactivate() {
  /* do nothing */
}
