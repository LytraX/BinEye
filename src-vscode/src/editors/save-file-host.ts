import * as vscode from 'vscode';
import { fileNameOfPath } from './document-sync';
import { SaveFileHost } from './save-file';

/**
 * The save dialog and the write for the BinEye editor of `document`, with `window` and
 * `workspace.fs` only (no Node `fs` or `path`, so it can run in vscode.dev). The dialog opens in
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
    writeFile: (file, bytes) => vscode.workspace.fs.writeFile(file, bytes),
    nameOf: file => fileNameOfPath(file.path),
  };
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
