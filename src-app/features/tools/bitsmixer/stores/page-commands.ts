/**
 * Commands a host gives the page from its own keys (VS Code's keybindings, `BmPageCommand`): the
 * sheet shown runs each as its own key would, while it's mounted.
 */
import type { BmPageCommand } from '@shared/tools/bitsmixer/vscode/protocol';

const listeners = new Set<(command: BmPageCommand) => void>();

export function onPageCommand(fn: (command: BmPageCommand) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function runPageCommand(command: BmPageCommand): void {
  for (const fn of [...listeners]) fn(command);
}
