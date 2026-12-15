/** A shortcut as a page has it: its keys by their names, ready for the reader's system */
import { keysOf, type KeysSpec } from '../shortcuts/shortcuts';

/** The names of the keys that aren't called what the browser calls them: `Escape`, `ArrowUp` */
export type KeyNames = Readonly<Record<string, string>>;

export interface KeysData {
  /** The ways to press it, each its modifiers (`Ctrl`, `Alt`, `Shift`, `Control`) and the rest */
  ways: string[][];
  /** On a Mac, where they aren't the same ones */
  mac?: string[][];
}

export function keysData(spec: Pick<KeysSpec, 'keys' | 'mac'>, names: KeyNames): KeysData {
  const named = (ways: readonly string[]) =>
    ways.map(way => {
      const parts = keysOf(way);
      const isModifier = (part: string) => /^(Ctrl|Control|Alt|Shift)$/.test(part);
      const rest = parts.filter(part => !isModifier(part)).map(part => names[part] ?? part);
      // A key held while the mouse does something is one part with it
      return [...parts.filter(isModifier), rest.join('+')];
    });
  const { keys, mac } = spec;
  return { ways: named(keys), ...(mac ? { mac: named(mac) } : {}) };
}

/** In plain text: "Ctrl+Shift+Z, Ctrl+Y (Cmd+Shift+Z on macOS)" */
export function keysText({ ways, mac }: KeysData): string {
  const written = (of: string[][], command: string) =>
    of
      .map(parts =>
        parts
          .map(part => (part === 'Ctrl' ? command : part === 'Control' ? 'Ctrl' : part))
          .join('+')
      )
      .join(', ');
  const here = written(ways, 'Ctrl');
  const there = written(mac ?? ways, 'Cmd');
  return here === there ? here : `${here} (${there} on macOS)`;
}
