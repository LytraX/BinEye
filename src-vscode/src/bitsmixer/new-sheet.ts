/**
 * "New BitsMixer Sheet" (VSCODE.md, "New sheets"): an untitled sheet in BitsMixer's editor.
 *
 * VS Code's untitled documents are text, which can't hold a container; a binary custom editor
 * gets an untitled document of its own when it's opened on an `untitled:` URI
 * (`vscode.openWith`). Its first Save is a Save As: VS Code shows the save dialog, proposing the
 * URI's path, and calls `saveCustomDocumentAs`. So the URI names a file in the first workspace
 * folder (the dialog's folder), with a number no open tab has.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BM_EXTENSION, BM_VIEW_TYPE, type BmEditorProvider } from './bm-editor-provider';

/** The URIs the open tabs show (custom editors and text) */
function openUris(): Set<string> {
  const out = new Set<string>();
  for (const g of vscode.window.tabGroups.all) {
    for (const t of g.tabs) {
      const input = t.input as { uri?: vscode.Uri } | undefined;
      if (input?.uri) out.add(input.uri.toString());
    }
  }
  return out;
}

/** The untitled URI of the n-th new sheet, in `folder` (or with no folder) */
export function untitledSheetUri(n: number, folder: vscode.Uri | undefined): vscode.Uri {
  const name = `Untitled-${n}${BM_EXTENSION}`;
  return folder
    ? vscode.Uri.from({ scheme: 'untitled', path: path.posix.join(folder.path, name) })
    : vscode.Uri.from({ scheme: 'untitled', path: name });
}

/** `start`: the sheet it starts as, a document's manifest as JSON; without it an empty one */
export async function newBitsMixerSheet(editor: BmEditorProvider, start?: string): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const open = openUris();
  let n = 1;
  while (open.has(untitledSheetUri(n, folder).toString())) n++;
  const uri = untitledSheetUri(n, folder);
  editor.startFrom(uri, start);
  await vscode.commands.executeCommand('vscode.openWith', uri, BM_VIEW_TYPE);
}
