/**
 * The editor of a node's name, over its title: a double-click on the title and *Rename…* in the
 * node's menu open it, in both tools. Enter gives the name to `onName`, whose answer is why it
 * can't be taken, in words: then the editor stays open and says it.
 */
import i18n from 'i18next';
import { nameRefusalOf } from '@shared/utils/names';
import { useEditPopperStore, type AnyPopperProps } from '@ui/edit-popper/edit-popper-store';

/** Why a cleaned name can't be given, in words, or null; `taken` is what the names in use are of */
export function nameRefusal(
  name: string,
  inUse: readonly string[],
  taken: 'nodeTaken' | 'inputTaken' | 'outputTaken'
): string | null {
  const refused = nameRefusalOf(name, inUse, taken);
  return refused && i18n.t(refused.key, refused.values);
}

export interface NameEditor {
  /** The name now, empty when the node has none */
  value: string;
  /** Shown while the field is empty: the title without a name */
  placeholder?: string;
  onName: (text: string) => string | null;
  popperProps?: AnyPopperProps;
  /** A press elsewhere gives the text to `onName` too; without it, the text is dropped */
  takesOnLeave?: boolean;
}

export function openNameEditor(nodeId: string, { value, placeholder, onName }: NameEditor): void {
  const title = document
    .getElementById(`calc-node-${nodeId}`)
    ?.querySelector<HTMLElement>('[data-node-canvas-title]');
  if (title) openTitleEditor(title, { value, placeholder, onName });
}

/** The same editor over any title on the canvas: a frame's */
export function openTitleEditor(
  title: HTMLElement,
  { value, placeholder, onName, popperProps, takesOnLeave }: NameEditor
): void {
  const { openPopper, closePopper } = useEditPopperStore.getState();
  openPopper({
    anchorEl: title,
    defaultValue: value,
    placeholder,
    popperProps,
    takesOnLeave,
    onConfirm: text => {
      // Confirmed as it was opened: the name may be another by now
      if (text === value) return;
      const error = onName(text);
      return error === null ? { valid: true } : { valid: false, error };
    },
    onClose: closePopper,
  });
}
