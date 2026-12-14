/**
 * The editor of a node's name, over its title: a double-click on the title and *Rename…* in the
 * node's menu open it, in both tools. Enter gives the name to `onName`, whose answer is why it
 * can't be taken, in words: then the editor stays open and says it.
 */
import i18n from 'i18next';
import { NAME_MAX, nameProblem, nameTaken } from '@shared/utils/names';
import { useEditPopperStore } from '@ui/edit-popper/edit-popper-store';

/** Why a cleaned name can't be given, in words, or null; `taken` is what the names in use are of */
export function nameRefusal(
  name: string,
  inUse: readonly string[],
  taken: 'nodeTaken' | 'inputTaken' | 'outputTaken'
): string | null {
  const problem = nameProblem(name);
  if (problem) return i18n.t(`ui.names.${problem}`, { max: NAME_MAX });
  return nameTaken(name, inUse) ? i18n.t(`ui.names.${taken}`, { name }) : null;
}

export interface NameEditor {
  /** The name now, empty when the node has none */
  value: string;
  /** Shown while the field is empty: the title without a name */
  placeholder?: string;
  onName: (text: string) => string | null;
}

export function openNameEditor(nodeId: string, { value, placeholder, onName }: NameEditor): void {
  const title = document
    .getElementById(`calc-node-${nodeId}`)
    ?.querySelector<HTMLElement>('[data-node-canvas-title]');
  if (!title) return;
  const { openPopper, closePopper } = useEditPopperStore.getState();
  openPopper({
    anchorEl: title,
    defaultValue: value,
    placeholder,
    onConfirm: text => {
      const error = onName(text);
      return error === null ? { valid: true } : { valid: false, error };
    },
    onClose: closePopper,
  });
}
