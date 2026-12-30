/**
 * The keys of the app's controls: its fields, lists, menus and views. Their handlers are the
 * controls' own; this list is what the documentation's page says of them, beside the app's
 * shortcuts (shortcuts.ts). Only the documentation's build reads it.
 */
import type { KeysSpec } from './shortcuts';

const SPECS = {
  // The menu's of the Mac app (src-bin/system/MacMenu.h); Cmd by its name on the other systems too
  'macApp.settings': { place: 'macApp', keys: ['Cmd+,'], mac: ['Ctrl+,'] },
  'macApp.close': { place: 'macApp', keys: ['Cmd+W'], mac: ['Ctrl+W'] },

  'sheet.zoom': { place: 'sheet', keys: ['Wheel'] },
  'node.name': { place: 'sheet', keys: ['Double-click'] },
  'drag.cancel': { place: 'sheet', keys: ['Escape'] },

  // The browser's own, and the panel's in VS Code (src-vscode/package.json)
  'docs.back': { place: 'documentation', keys: ['Alt+ArrowLeft'], mac: ['Ctrl+['] },
  'docs.forward': { place: 'documentation', keys: ['Alt+ArrowRight'], mac: ['Ctrl+]'] },
  'found.move': { place: 'documentation', keys: ['ArrowUp', 'ArrowDown'] },
  'found.open': { place: 'documentation', keys: ['Enter'] },
  'found.clear': { place: 'documentation', keys: ['Escape'] },

  'sidebar.first': { place: 'sidebar', keys: ['Enter'] },
  'sidebar.clear': { place: 'sidebar', keys: ['Escape'] },
  'sidebar.move': { place: 'sidebar', keys: ['ArrowUp', 'ArrowDown'] },
  'sidebar.add': { place: 'sidebar', keys: ['Enter', 'Space'] },

  'tabs.move': { place: 'tabs', keys: ['ArrowLeft', 'ArrowRight'] },
  'tabs.ends': { place: 'tabs', keys: ['Home', 'End'] },
  'tabs.show': { place: 'tabs', keys: ['Enter', 'Space'] },
  'tabs.rename': { place: 'tabs', keys: ['Double-click'] },
  'tabs.close': { place: 'tabs', keys: ['Delete', 'Middle-click'] },
  'tabs.drag': { place: 'tabs', keys: ['Drag'] },

  'menus.move': { place: 'menus', keys: ['ArrowUp', 'ArrowDown'] },
  'menus.ends': { place: 'menus', keys: ['Home', 'End'] },
  'menus.pick': { place: 'menus', keys: ['Enter', 'Space'] },
  'menus.submenu': { place: 'menus', keys: ['ArrowRight', 'ArrowLeft'] },
  'menus.close': { place: 'menus', keys: ['Escape', 'Tab'] },

  'fields.edit': { place: 'fields', keys: ['Enter', 'Space', 'F2'] },
  'fields.keep': { place: 'fields', keys: ['Enter'] },
  'fields.keepLines': { place: 'fields', keys: ['Ctrl+Enter'] },
  'fields.cancel': { place: 'fields', keys: ['Escape'] },

  'numbers.step': { place: 'numbers', keys: ['ArrowUp', 'ArrowDown', 'Wheel'] },
  'numbers.leap': {
    place: 'numbers',
    keys: ['Shift+ArrowUp', 'Shift+ArrowDown', 'PageUp', 'PageDown', 'Shift+Wheel'],
  },
  'numbers.bounds': { place: 'numbers', keys: ['Home', 'End'] },

  'wordsFields.keep': { place: 'wordsFields', keys: ['Enter'] },
  'wordsFields.cancel': { place: 'wordsFields', keys: ['Escape'] },
  'wordsFields.step': { place: 'wordsFields', keys: ['ArrowUp', 'ArrowDown'] },
  'wordsFields.leap': { place: 'wordsFields', keys: ['Shift+ArrowUp', 'Shift+ArrowDown'] },

  'panes.size': {
    place: 'panes',
    keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'],
  },
  'panes.bounds': { place: 'panes', keys: ['Home', 'End'] },
  'panes.reset': { place: 'panes', keys: ['Double-click'] },

  'hexEditor.move': {
    place: 'hexEditor',
    keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'],
  },
  'hexEditor.row': { place: 'hexEditor', keys: ['Home', 'End'] },
  'hexEditor.ends': { place: 'hexEditor', keys: ['Control+Home', 'Control+End'] },
  'hexEditor.select': { place: 'hexEditor', keys: ['Shift+ArrowRight', 'Shift+Click'] },
  'hexEditor.all': { place: 'hexEditor', keys: ['Ctrl+A'] },
  'hexEditor.insert': { place: 'hexEditor', keys: ['Insert'] },
  'hexEditor.leave': { place: 'hexEditor', keys: ['Escape'] },

  'queries.move': { place: 'queries', keys: ['ArrowUp', 'ArrowDown'] },
  'queries.take': { place: 'queries', keys: ['Enter', 'Tab'] },
  'queries.close': { place: 'queries', keys: ['Escape'] },

  'hexView.scroll': {
    place: 'hexView',
    keys: ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'],
  },
  'hexView.clear': { place: 'hexView', keys: ['Escape'] },

  'textView.scroll': {
    place: 'textView',
    keys: ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'],
  },
  'textView.select': { place: 'textView', keys: ['Shift+Click'] },
  'textView.all': { place: 'textView', keys: ['Ctrl+A'] },
  'textView.copy': { place: 'textView', keys: ['Ctrl+C'] },

  'treeView.move': {
    place: 'treeView',
    keys: ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'],
  },
  'treeView.open': { place: 'treeView', keys: ['ArrowRight', 'Double-click'] },
  'treeView.fold': { place: 'treeView', keys: ['ArrowLeft'] },
  'treeView.copy': { place: 'treeView', keys: ['Ctrl+C'] },

  'imageView.pan': { place: 'imageView', keys: ['Drag', 'Wheel'] },
  'imageView.sideways': { place: 'imageView', keys: ['Shift+Wheel'] },

  'diff.scroll': {
    place: 'diff',
    keys: ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'],
  },
  'diff.sideways': { place: 'diff', keys: ['ArrowLeft', 'ArrowRight', 'Shift+Wheel'] },

  'check.move': { place: 'check', keys: ['ArrowUp', 'ArrowDown'] },
  'check.edit': { place: 'check', keys: ['Enter'] },

  'tree.move': { place: 'tree', keys: ['ArrowUp', 'ArrowDown'] },
  'tree.edit': { place: 'tree', keys: ['Enter'] },
  'tree.newLine': { place: 'tree', keys: ['Shift+Enter'] },

  'chainProperties.order': { place: 'chainProperties', keys: ['ArrowUp', 'ArrowDown'] },
} as const satisfies Record<string, KeysSpec>;

export type ControlKeysId = keyof typeof SPECS;
export const CONTROL_KEYS: Readonly<Record<ControlKeysId, KeysSpec>> = SPECS;
