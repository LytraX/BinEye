/**
 * BitsMixer's log in VS Code: an output channel of its own ("BinEye BitsMixer", Output view), so
 * what the editor did with a document's file (opened, saved, backed up, how long, how many bytes)
 * and what failed can be read in an installed extension too. Words' editor logs nothing here.
 */
import * as vscode from 'vscode';

let channel: vscode.LogOutputChannel | null = null;

export function bmLog(): vscode.LogOutputChannel {
  channel ??= vscode.window.createOutputChannel('BinEye BitsMixer', { log: true });
  return channel;
}
