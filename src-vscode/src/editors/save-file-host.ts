import * as vscode from 'vscode';
import { BmHostError } from '../bitsmixer/channel';
import { writeAtomically } from '../bitsmixer/files';
import { fileNameOfPath } from './document-sync';
import { SaveFileHost } from './save-file';

/**
 * The save dialog and the write for the BinEye editor of `document`. The dialog opens in
 * the document's folder with the suggested name; for an untitled document in the first workspace
 * folder, or else where VS Code chooses (then without the name: it needs a folder to go with).
 */
export function saveFileHost(document: vscode.TextDocument): SaveFileHost<vscode.Uri> {
  return {
    showSaveDialog: (suggestedName, filter) =>
      vscode.window.showSaveDialog({
        defaultUri: defaultSaveUri(document, suggestedName),
        filters: { [filter.name]: filter.extensions },
      }),
    writeFile,
    nameOf: file => fileNameOfPath(file.path),
  };
}

/** `workspace.fs` empties a file before it writes it: a write that fails would lose what it held */
async function writeFile(file: vscode.Uri, bytes: Uint8Array): Promise<void> {
  if (file.scheme === 'file') {
    try {
      await writeAtomically(file.fsPath, bytes.length, write => write(0, bytes));
      return;
    } catch (error) {
      // A file in it may still be writable
      if (!(error instanceof BmHostError && error.code === 'folder-read-only')) throw error;
    }
  }
  await vscode.workspace.fs.writeFile(file, bytes);
}

function defaultSaveUri(
  document: vscode.TextDocument,
  suggestedName: string
): vscode.Uri | undefined {
  // The name only: a suggested name can't point the dialog at another folder
  const name = fileNameOfPath(suggestedName.replace(/\\/g, '/'));
  if (!document.isUntitled) {
    return vscode.Uri.joinPath(document.uri, '..', name);
  }
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  return folder ? vscode.Uri.joinPath(folder, name) : undefined;
}
