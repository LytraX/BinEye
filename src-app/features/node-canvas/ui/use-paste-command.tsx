/** Paste in a tool's file row and in its sheet's quick add, on and off by what is on the clipboard */
import { useMemo } from 'react';
import { LuClipboardPaste } from 'react-icons/lu';
import { useTranslation } from '@i18n';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { useClipboardKind } from '@ui/clipboard-kind';
import type { FileToolbarIcon } from '@ui/file-toolbar/file-toolbar';
import { formatShortcut } from '@ui/menu/utils';
import { pasteOnSheet } from '../canvas/paste-command';
import type { DropEntry } from '../picker/drop-add-popover';

const keys = shortcutKeys('sheet.paste');

/** The quick add's row of it, by its key */
export const PASTE_ENTRY = 'command:paste';

/** `disabled`: the sheet takes no paste now. Without word of the clipboard's content it's on */
export function usePasteCommand(disabled: boolean): {
  button: FileToolbarIcon;
  /** None while it's off */
  entries: DropEntry[];
} {
  const { t } = useTranslation();
  const kind = useClipboardKind();
  const label = t(
    kind === 'files' || kind === 'picture' || kind === 'text' ? `ui.paste.${kind}` : 'ui.paste.any'
  );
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
      entries: off ? [] : [{ key: PASTE_ENTRY, title: label, command: keys }],
    }),
    [label, off, t]
  );
}
