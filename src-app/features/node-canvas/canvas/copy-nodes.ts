/** Copy and Cut of a sheet's nodes as commands, of a button or a menu, and what a tool gives them */
import i18n from 'i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { showSnack } from '@shared/ui/snack';
import { formatShortcut } from '@ui/menu/utils';
import { writeCopied } from './copied-content';

export interface CopyingSheet {
  /** Whether any nodes are selected, whatever can be done with them */
  any(): boolean;
  /** The selected nodes; none where the sheet can't be changed so, which the tool says */
  selected(how: 'copy' | 'cut' | 'duplicate'): readonly string[];
  /** The nodes as a text, which a paste gives the tool back */
  copy(ids: readonly string[]): string;
  /** Takes away what was just copied */
  remove(ids: readonly string[]): void;
  duplicate(ids: readonly string[]): void;
}

/** Whether the nodes are on the clipboard now; else it's said how they get there */
export function copyNodes(
  sheet: CopyingSheet,
  ids: readonly string[],
  how: 'copy' | 'cut'
): boolean {
  if (!writeCopied(sheet.copy(ids), ids.length)) {
    const keys = formatShortcut(shortcutKeys(`selection.${how}`));
    showSnack(i18n.t(how === 'cut' ? 'ui.copyNodes.byKeysCut' : 'ui.copyNodes.byKeys', { keys }));
    return false;
  }
  if (how === 'cut') sheet.remove(ids);
  return true;
}
