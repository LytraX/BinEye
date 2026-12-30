/**
 * The app's shortcuts: what each is pressed with, and where it works. The handlers ask `isShortcut`,
 * the menus show `shortcutKeys`, and the documentation's page lists them all, with the keys of the
 * controls (control-keys.ts). What each does, in words, is in
 * src-app/i18n/languages/en/docs-shortcuts.ts, which doesn't compile without a text for every one.
 * See docs/en/architecture/STRUCTURE.md, "To add a shortcut".
 */

/** Where a shortcut works, in the order the documentation's page has them */
export const SHORTCUT_PLACES = [
  'app',
  'macApp',
  'documentation',
  'sheet',
  'bitsmixer',
  'sidebar',
  'tabs',
  'menus',
  'fields',
  'numbers',
  'wordsFields',
  'panes',
  'hexEditor',
  'queries',
  'report',
  'hexView',
  'textView',
  'treeView',
  'imageView',
  'diff',
  'check',
  'tree',
  'chainProperties',
] as const;
export type ShortcutPlace = (typeof SHORTCUT_PLACES)[number];

/**
 * `Ctrl` is Cmd on a Mac, and either key does on both: a keyboard made for the other system has the
 * other one. `Control` is the key of that name on every system
 */
export type Modifier = 'Ctrl' | 'Control' | 'Alt' | 'Shift';

export interface KeysSpec {
  place: ShortcutPlace;
  /**
   * The ways to press it, each written `Ctrl+Shift+Z`. A key has the name the browser gives it
   * (`KeyboardEvent.key`), Space its word; a gesture is `Click`, `Double-click`, `Middle-click`,
   * `Drag` or `Wheel`
   */
  keys: readonly string[];
  /** On a Mac, where they aren't the same with Cmd for Ctrl */
  mac?: readonly string[];
}

interface ShortcutSpec extends KeysSpec {
  /**
   * The key is told by its place on the keyboard: with Alt, a Mac types another character, and
   * another alphabet's layout has another letter there
   */
  byPlace?: true;
  /** Modifiers that may be held too; the others may not */
  with?: readonly Modifier[];
}

const ANY: readonly Modifier[] = ['Ctrl', 'Alt', 'Shift'];

/** In the order the documentation's page has them, within their place */
const SPECS = {
  'document.save': { place: 'app', keys: ['Ctrl+S'] },
  'history.undo': { place: 'app', keys: ['Ctrl+Z'] },
  'history.redo': { place: 'app', keys: ['Ctrl+Shift+Z', 'Ctrl+Y'], mac: ['Ctrl+Shift+Z'] },
  'menu.open': { place: 'app', keys: ['Shift+F10', 'ContextMenu'], mac: ['Shift+F10'], with: ANY },
  'settings.close': { place: 'app', keys: ['Escape'], with: ANY },

  'docs.search': { place: 'documentation', keys: ['/'], with: ['Shift'] },

  'canvas.pan': { place: 'sheet', keys: ['Space+Drag'], with: ANY },
  // Control on a Mac too: a trackpad's pinch arrives as Ctrl and the wheel
  'canvas.zoom': {
    place: 'sheet',
    keys: ['Control+Wheel'],
    mac: ['Ctrl+Wheel', 'Control+Wheel'],
    with: ANY,
  },
  'wire.reroute': { place: 'sheet', keys: ['Alt+Click', 'Double-click'], with: ANY },
  'reroute.fine': { place: 'sheet', keys: ['Shift+Drag'], with: ANY },
  'selection.add': { place: 'sheet', keys: ['Shift+Click', 'Ctrl+Click'], with: ANY },
  // On the empty canvas; on a Reroute's direction handle the same drag is `reroute.fine`
  'selection.box': { place: 'sheet', keys: ['Shift+Drag'], with: ANY },
  'selection.all': { place: 'sheet', keys: ['Ctrl+A'] },
  'selection.clear': { place: 'sheet', keys: ['Escape'], with: ANY },
  // A Mac's Delete key is the one with ⌫, which the browser calls Backspace
  'selection.delete': { place: 'sheet', keys: ['Delete'], mac: ['Delete', 'Backspace'] },
  'node.rename': { place: 'sheet', keys: ['F2'], with: ANY },
  'reroute.turn': { place: 'sheet', keys: ['Alt+R'], byPlace: true, with: ['Shift'] },

  // Alt, since VS Code has Ctrl+B and Ctrl+Shift+B, and leaves Alt+B to the page; a letter on its own
  // is kept for typing into a selected node
  'node.bypass': { place: 'bitsmixer', keys: ['Alt+B'], byPlace: true },
  'selection.copy': { place: 'bitsmixer', keys: ['Ctrl+C'] },
  'selection.cut': { place: 'bitsmixer', keys: ['Ctrl+X'] },
  'sheet.paste': { place: 'bitsmixer', keys: ['Ctrl+V'] },
  'selection.duplicate': { place: 'bitsmixer', keys: ['Ctrl+D'] },
  'chain.collapse': { place: 'bitsmixer', keys: ['Ctrl+G'], byPlace: true },
  'chain.open': { place: 'bitsmixer', keys: ['Enter'] },
  'chain.leave': { place: 'bitsmixer', keys: ['Escape'], with: ANY },

  'entry.pin': { place: 'sidebar', keys: ['P'], with: ['Shift'] },

  'tab.left': { place: 'tabs', keys: ['Ctrl+Shift+ArrowLeft'] },
  'tab.right': { place: 'tabs', keys: ['Ctrl+Shift+ArrowRight'] },

  'report.bold': { place: 'report', keys: ['Ctrl+B'] },
  'report.italic': { place: 'report', keys: ['Ctrl+I'] },
  'report.link': { place: 'report', keys: ['Ctrl+K'] },
  'report.slot': { place: 'report', keys: ['Alt+Enter'], with: ANY },

  'tree.up': { place: 'tree', keys: ['Alt+ArrowUp'], with: ANY },
  'tree.down': { place: 'tree', keys: ['Alt+ArrowDown'], with: ANY },
  'tree.nest': { place: 'tree', keys: ['Alt+ArrowRight'], with: ANY },
} as const satisfies Record<string, ShortcutSpec>;

export type ShortcutId = keyof typeof SPECS;
export const SHORTCUTS: Readonly<Record<ShortcutId, ShortcutSpec>> = SPECS;

/** The ways to press one, on the system asked for */
export const waysOf = ({ keys, mac }: KeysSpec, onMac: boolean): readonly string[] =>
  (onMac && mac) || keys;

/** A way's parts: `Ctrl+G` is Ctrl and G */
export const keysOf = (way: string): string[] => way.split('+');

/** What a menu shows beside the command: the first way to press it */
export const shortcutKeys = (id: ShortcutId): string[] => keysOf(SHORTCUTS[id].keys[0]);

/** What is read of a press: a key's, or the mouse's with the modifiers held */
export interface Pressed {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  key?: string;
  code?: string;
}

const MODIFIERS: readonly string[] = ['Ctrl', 'Control', 'Alt', 'Shift'] satisfies Modifier[];
const GESTURES: readonly string[] = ['Click', 'Double-click', 'Middle-click', 'Drag', 'Wheel'];

/**
 * The letter a press is, in lower case. On a layout of another script (Greek, Cyrillic) it's the
 * Latin letter of the key's place, as the system's own Ctrl+C has it; a Latin layout's is the letter
 * typed, wherever its key is. Any other key keeps its name
 */
export const letterOf = ({ key = '', code = '' }: Pick<Pressed, 'key' | 'code'>): string =>
  (/^Key[A-Z]$/.test(code) && /^(?!\p{Script=Latin})\p{L}$/u.test(key)
    ? code.slice(3)
    : key
  ).toLowerCase();

/**
 * The press's part besides the modifiers: the key of a way that has one. The mouse's is a gesture
 * its handler has heard, so it needs modifiers alone, at least one
 */
function isPressedKey(parts: string[], { key, code }: Pressed, byPlace: boolean | undefined) {
  const name = parts.find(part => !MODIFIERS.includes(part) && !GESTURES.includes(part));
  if (key === undefined) return name === undefined && parts.length > 1;
  if (name === undefined) return false;
  if (byPlace) return code === `Key${name}`;
  if (name === 'Space') return code === 'Space';
  return name.length === 1 ? letterOf({ key, code }) === name.toLowerCase() : key === name;
}

/**
 * Whether a press is the shortcut's: its key with its modifiers, and no other modifier it doesn't
 * allow. For the mouse's, whether its modifiers are held, whichever the gesture; for a drag with a
 * key held, that key
 */
export function isShortcut(event: Pressed, id: ShortcutId, onMac = false): boolean {
  const spec = SHORTCUTS[id];
  const { ctrlKey, metaKey, altKey, shiftKey } = event;
  const free = (modifier: Modifier) => !!spec.with?.includes(modifier);
  return waysOf(spec, onMac).some(way => {
    const parts = keysOf(way);
    const has = (modifier: Modifier) => parts.includes(modifier);
    const command = has('Control') ? ctrlKey : has('Ctrl') ? ctrlKey || metaKey : null;
    return (
      (command ?? (free('Ctrl') || !(ctrlKey || metaKey))) &&
      (has('Alt') ? altKey : free('Alt') || !altKey) &&
      (has('Shift') ? shiftKey : free('Shift') || !shiftKey) &&
      isPressedKey(parts, event, spec.byPlace)
    );
  });
}
