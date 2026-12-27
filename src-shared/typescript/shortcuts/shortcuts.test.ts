/** What each of the app's shortcuts is pressed with, on every system, and what isn't it */
import fs from 'node:fs';
import path from 'node:path';
import { CONTROL_KEYS } from './control-keys';
import {
  isShortcut,
  SHORTCUTS,
  waysOf,
  type KeysSpec,
  type Pressed,
  type ShortcutId,
} from './shortcuts';

/** `ctrl+shift+Z`, with the key's place where it isn't the letter's own: `alt+∫@KeyB` */
function press(text: string): Pressed {
  const parts = text.split('+');
  const name = parts.pop() ?? '';
  const [key, code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key] = name.split('@');
  const held = (modifier: string) => parts.includes(modifier);
  return {
    ctrlKey: held('ctrl'),
    metaKey: held('meta'),
    altKey: held('alt'),
    shiftKey: held('shift'),
    ...(key === 'mouse' ? {} : { key: key === 'Space' ? ' ' : key, code }),
  };
}

/** Each with presses that are it, and presses that aren't */
const PRESSES: Record<ShortcutId, { yes: string[]; no: string[] }> = {
  'document.save': {
    yes: ['ctrl+s', 'ctrl+S', 'meta+s', 'ctrl+σ@KeyS'],
    no: ['s', 'ctrl+shift+S', 'ctrl+alt+s'],
  },
  'history.undo': {
    // A Greek or a Cyrillic layout's letter goes by its place, a German or a French one's by itself
    yes: ['ctrl+z', 'ctrl+Z', 'meta+z', 'ctrl+ζ@KeyZ', 'ctrl+я@KeyZ', 'ctrl+z@KeyY', 'ctrl+z@KeyW'],
    no: ['z', 'ctrl+shift+Z', 'ctrl+alt+z', 'ctrl+y', 'ctrl+y@KeyZ', 'ctrl+w@KeyZ', 'ζ@KeyZ'],
  },
  'history.redo': {
    yes: ['ctrl+shift+Z', 'meta+shift+z', 'ctrl+y', 'ctrl+shift+Ζ@KeyZ', 'ctrl+υ@KeyY'],
    no: ['ctrl+z', 'y'],
  },
  'menu.open': {
    yes: ['shift+F10', 'ContextMenu', 'ctrl+shift+F10', 'shift+ContextMenu'],
    no: ['F10', 'ctrl+F10'],
  },
  'settings.close': { yes: ['Escape', 'shift+Escape', 'ctrl+Escape'], no: ['Enter'] },
  'docs.search': { yes: ['/', 'shift+/@Digit7'], no: ['ctrl+/', 'alt+/', 'meta+/', '?'] },
  'canvas.pan': { yes: ['Space', 'shift+Space', 'ctrl+Space'], no: ['mouse', 'Enter'] },
  'canvas.zoom': { yes: ['ctrl+mouse', 'ctrl+shift+mouse'], no: ['mouse', 'meta+mouse'] },
  'wire.reroute': { yes: ['alt+mouse', 'ctrl+alt+mouse'], no: ['mouse', 'ctrl+mouse'] },
  'reroute.fine': { yes: ['shift+mouse', 'alt+shift+mouse'], no: ['mouse', 'alt+mouse'] },
  'selection.add': {
    yes: ['shift+mouse', 'ctrl+mouse', 'meta+mouse', 'ctrl+shift+mouse', 'alt+shift+mouse'],
    no: ['mouse', 'alt+mouse'],
  },
  'selection.box': { yes: ['shift+mouse', 'ctrl+shift+mouse'], no: ['mouse', 'ctrl+mouse'] },
  'selection.clear': { yes: ['Escape', 'alt+Escape'], no: ['Esc', 'Delete'] },
  'selection.delete': {
    yes: ['Delete'],
    no: ['Backspace', 'shift+Delete', 'ctrl+Delete', 'alt+Delete', 'meta+Delete'],
  },
  'selection.all': { yes: ['ctrl+a', 'meta+a'], no: ['a', 'ctrl+shift+a', 'ctrl+alt+a'] },
  'node.rename': { yes: ['F2', 'shift+F2'], no: ['F3'] },
  // A Mac types ∫ with Option, and a Greek layout has another letter there
  'node.bypass': {
    yes: ['alt+b', 'alt+∫@KeyB', 'alt+β@KeyB'],
    no: ['b', 'ctrl+b', 'ctrl+alt+b', 'alt+shift+B', 'alt+b@KeyN'],
  },
  'selection.copy': {
    yes: ['ctrl+c', 'meta+c', 'ctrl+ψ@KeyC'],
    no: ['c', 'ctrl+shift+C', 'ctrl+alt+c'],
  },
  'selection.cut': {
    yes: ['ctrl+x', 'meta+x', 'ctrl+χ@KeyX'],
    no: ['x', 'ctrl+shift+X', 'ctrl+alt+x'],
  },
  'selection.duplicate': {
    yes: ['ctrl+d', 'meta+d', 'ctrl+δ@KeyD'],
    no: ['d', 'ctrl+shift+D', 'ctrl+alt+d'],
  },
  'sheet.paste': {
    yes: ['ctrl+v', 'meta+v', 'ctrl+ω@KeyV'],
    no: ['v', 'ctrl+shift+V', 'ctrl+alt+v'],
  },
  'reroute.turn': { yes: ['alt+r', 'alt+®@KeyR', 'alt+shift+R'], no: ['r', 'ctrl+alt+r'] },
  'chain.collapse': {
    yes: ['ctrl+g', 'meta+g', 'ctrl+γ@KeyG'],
    no: ['g', 'ctrl+shift+G', 'ctrl+alt+g'],
  },
  'chain.open': { yes: ['Enter'], no: ['ctrl+Enter', 'shift+Enter', 'alt+Enter', 'meta+Enter'] },
  'chain.leave': { yes: ['Escape'], no: ['Backspace'] },
  'entry.pin': { yes: ['p', 'P', 'shift+P', 'π@KeyP'], no: ['ctrl+p', 'alt+p', 'meta+p'] },
  'tab.left': {
    yes: ['ctrl+shift+ArrowLeft', 'meta+shift+ArrowLeft'],
    no: ['ArrowLeft', 'ctrl+ArrowLeft', 'shift+ArrowLeft', 'ctrl+alt+shift+ArrowLeft'],
  },
  'tab.right': {
    yes: ['ctrl+shift+ArrowRight', 'meta+shift+ArrowRight'],
    no: ['ArrowRight', 'ctrl+shift+ArrowLeft', 'alt+ArrowRight'],
  },
  'report.bold': { yes: ['ctrl+b', 'meta+b'], no: ['b', 'ctrl+shift+B', 'ctrl+alt+b'] },
  'report.italic': { yes: ['ctrl+i', 'meta+i'], no: ['i', 'ctrl+shift+I', 'ctrl+ı@KeyI'] },
  'report.link': { yes: ['ctrl+k', 'meta+k'], no: ['k', 'ctrl+alt+k'] },
  'report.slot': { yes: ['alt+Enter', 'alt+shift+Enter'], no: ['Enter', 'ctrl+Enter'] },
  'tree.up': { yes: ['alt+ArrowUp'], no: ['ArrowUp', 'alt+ArrowDown'] },
  'tree.down': { yes: ['alt+ArrowDown', 'alt+shift+ArrowDown'], no: ['ArrowDown'] },
  'tree.nest': { yes: ['alt+ArrowRight'], no: ['ArrowRight', 'alt+ArrowLeft'] },
};

describe.each(Object.entries(PRESSES))('%s', (id, { yes, no }) => {
  it.each(yes)('is %s', text => expect(isShortcut(press(text), id as ShortcutId)).toBe(true));
  it.each(no)('isn’t %s', text => expect(isShortcut(press(text), id as ShortcutId)).toBe(false));
});

it('redo has one way on a Mac', () => {
  expect(isShortcut(press('meta+y'), 'history.redo', true)).toBe(false);
  expect(isShortcut(press('meta+shift+Z'), 'history.redo', true)).toBe(true);
});

it('a Mac deletes with both its Delete keys, and with neither while another key is held', () => {
  const deletes = (text: string) => isShortcut(press(text), 'selection.delete', true);
  expect(['Delete', 'Backspace'].map(deletes)).toEqual([true, true]);
  expect(['meta+Backspace', 'alt+Backspace', 'shift+Backspace'].some(deletes)).toBe(false);
});

it('the sheet zooms with Cmd or Ctrl on a Mac, and with Ctrl alone elsewhere', () => {
  const zooms = (text: string, onMac: boolean) => isShortcut(press(text), 'canvas.zoom', onMac);
  for (const held of ['meta+mouse', 'meta+shift+mouse', 'ctrl+mouse'])
    expect([held, zooms(held, true)]).toEqual([held, true]);
  expect(zooms('mouse', true)).toBe(false);
  expect(zooms('meta+mouse', false)).toBe(false);
});

it('no two of one place have the same keys, but those that the focus or the selection tells apart', () => {
  const all = Object.entries({ ...SHORTCUTS, ...CONTROL_KEYS });
  const twice = [false, true].flatMap(onMac => {
    const seen = new Map<string, string>();
    return all.flatMap(([id, spec]) =>
      waysOf(spec, onMac).flatMap(way => {
        const at = `${spec.place} ${way}`;
        const other = seen.get(at);
        seen.set(at, id);
        return other ? [[other, id]] : [];
      })
    );
  });
  expect(new Set(twice.map(String))).toEqual(
    new Set([
      'fields.edit,fields.keep',
      'reroute.fine,selection.box',
      'selection.clear,drag.cancel',
      'sidebar.first,sidebar.add',
      'wire.reroute,node.name',
    ])
  );
});

it('VS Code’s keybindings are the list’s', () => {
  const file = path.join(__dirname, '../../../src-vscode/package.json');
  const { contributes } = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    contributes: { keybindings: { command: string; key: string; mac: string }[] };
  };
  const listed: Record<string, KeysSpec> = {
    'bineye.bitsmixer.collapse': SHORTCUTS['chain.collapse'],
    redo: SHORTCUTS['history.redo'],
    'bineye.documentation.back': CONTROL_KEYS['docs.back'],
    'bineye.documentation.forward': CONTROL_KEYS['docs.forward'],
  };
  const inVSCode = (way: string) => way.toLowerCase().replace('arrow', '');
  for (const { command, key, mac } of contributes.keybindings) {
    const { keys, mac: onMac = keys } = listed[command];
    expect([command, key, mac]).toEqual([
      command,
      inVSCode(keys[0]),
      inVSCode(onMac[0]).replace('ctrl', 'cmd'),
    ]);
  }
});
