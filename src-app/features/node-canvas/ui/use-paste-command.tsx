/** Paste in a tool's file row and in its sheet's quick add, on and off by what is on the clipboard */
import { useMemo } from 'react';
import { LuClipboardPaste } from 'react-icons/lu';
import { useTranslation, type TranslationKey } from '@i18n';
import type { ClipboardKind } from '@shared/host/bindings';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { useClipboardKind, useCopiedNodes } from '@ui/clipboard-kind';
import type { FileToolbarIcon } from '@ui/file-toolbar/file-toolbar';
import { formatShortcut } from '@ui/menu/utils';
import { pasteOnSheet } from '../canvas/paste-command';
import type { DropEntry } from '../picker/drop-add-popover';

const keys = shortcutKeys('sheet.paste');

/** The quick add's row of it, by its key */
export const PASTE_ENTRY = 'command:paste';

function labelOf(kind: ClipboardKind, isOneNode: boolean): TranslationKey {
  switch (kind) {
    case 'nodes':
      return isOneNode ? 'ui.paste.node' : 'ui.paste.nodes';
    case 'files':
    case 'picture':
    case 'text':
      return `ui.paste.${kind}`;
    default:
      return 'ui.paste.any';
  }
}

/** `disabled`: the sheet takes no paste now. Without word of the clipboard's content it's on */
export function usePasteCommand(disabled: boolean): {
  /** Off: nothing to paste, or `disabled` */
  button: FileToolbarIcon;
  entry: DropEntry;
} {
  const { t } = useTranslation();
  const kind = useClipboardKind();
  const isOneNode = useCopiedNodes() === 1;
  const label = t(labelOf(kind, isOneNode));
  const off = disabled || kind === 'none';
  return useMemo(
    () => ({
      button: {
        label,
        hint: t('ui.paste.hint', { label, keys: formatShortcut(keys) }),
        icon: <LuClipboardPaste />,
        disabled: off,
        data: { 'data-paste-command': '' },
        onClick: () => void pasteOnSheet(null),
      },
      entry: { key: PASTE_ENTRY, title: label, command: keys },
    }),
    [label, off, t]
  );
}
