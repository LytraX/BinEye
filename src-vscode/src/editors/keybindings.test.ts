/**
 * Redo in a Words editor (package.json's contribution). VS Code binds Ctrl+Y alone on Windows, and
 * the page leaves its undo keys to VS Code, whose text document has the list.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { EDITOR_VIEW_TYPE } from '../view/documents';

jest.mock('vscode', () => ({}), { virtual: true });

interface Manifest {
  contributes: { keybindings: { command: string; key: string; mac?: string; when?: string }[] };
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')
) as Manifest;
const inEditor = `activeCustomEditorId == '${EDITOR_VIEW_TYPE}'`;

it('binds the standard redo command on Ctrl+Shift+Z, only while a Words editor has the focus', () => {
  expect(manifest.contributes.keybindings.filter(k => k.when?.includes(inEditor))).toEqual([
    {
      command: 'redo',
      // VS Code reads the modifiers in any order
      key: 'shift+ctrl+z',
      mac: 'shift+cmd+z',
      when: `${inEditor} && !sideBarFocus && !panelFocus && !auxiliaryBarFocus && !inQuickOpen && !inputFocus`,
    },
  ]);
});
