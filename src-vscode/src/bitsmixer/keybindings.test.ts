/**
 * Ctrl+G in a BitsMixer editor (package.json's contribution): Collapse, as the page's own key
 * does, and only there; elsewhere VS Code keeps it for Go to Line. The command reaches the page as
 * a command event.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BM_VSCODE_PROTOCOL, isBmEvent } from '@shared/tools/bitsmixer/vscode/protocol';
import { BmChannel } from './channel';
import { BM_VIEW_TYPE } from './bm-editor-provider';

jest.mock('vscode', () => ({}), { virtual: true });

interface Manifest {
  contributes: {
    commands: { command: string; category?: string; enablement?: string }[];
    keybindings: { command: string; key: string; mac?: string; when?: string }[];
    menus: { commandPalette: { command: string; when?: string }[] };
  };
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')
) as Manifest;
const inEditor = `activeCustomEditorId == '${BM_VIEW_TYPE}'`;
// The focus in the editor itself: not in the sidebar, a panel, the quick input or a text box
const focused = `${inEditor} && !sideBarFocus && !panelFocus && !auxiliaryBarFocus && !inQuickOpen && !inputFocus`;

describe('Chain shortcuts in the BitsMixer editor', () => {
  it('binds Ctrl+G (Cmd+G on macOS) to Collapse, only while a BitsMixer editor has the focus', () => {
    const bindings = manifest.contributes.keybindings.filter(k => k.key === 'ctrl+g');
    expect(bindings).toEqual([
      { command: 'bineye.bitsmixer.collapse', key: 'ctrl+g', mac: 'cmd+g', when: focused },
    ]);
    const command = manifest.contributes.commands.find(
      c => c.command === 'bineye.bitsmixer.collapse'
    );
    expect(command?.enablement).toBe(inEditor);
    // Its category is every command's
    expect(command?.category).toBe('BinEye');
    expect(manifest.contributes.menus.commandPalette).toContainEqual({
      command: 'bineye.bitsmixer.collapse',
      when: inEditor,
    });
  });

  it('binds Undo Collapse only in the focused BitsMixer editor', () => {
    expect(manifest.contributes.keybindings.filter(k => k.key === 'ctrl+z')).toEqual([
      { command: 'bineye.bitsmixer.undoCollapse', key: 'ctrl+z', mac: 'cmd+z', when: focused },
    ]);
  });

  it('sends the page a command event, which the page reads as one', async () => {
    const posted: unknown[] = [];
    const ch = new BmChannel(
      m => posted.push(m),
      () => Promise.resolve({})
    );
    ch.receive({ type: 'bm', id: 1, op: 'ready', protocol: BM_VSCODE_PROTOCOL });
    await new Promise(r => setTimeout(r, 0));
    ch.event({ event: 'command', command: 'collapse' });
    ch.event({ event: 'command', command: 'undoCollapse' });
    const events = posted.filter(isBmEvent);
    expect(events).toEqual([
      { type: 'bmEvent', event: 'command', command: 'collapse' },
      { type: 'bmEvent', event: 'command', command: 'undoCollapse' },
    ]);
    // Only the page's commands: another name isn't an event the page takes
    expect(isBmEvent({ type: 'bmEvent', event: 'command', command: 'goToLine' })).toBe(false);
  });
});
