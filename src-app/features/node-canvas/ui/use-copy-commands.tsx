/** Cut and Copy in a tool's file row, on while nodes are selected */
import { useMemo } from 'react';
import { LuCopy, LuScissors } from 'react-icons/lu';
import { useTranslation } from '@i18n';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { showCopied } from '@ui/copy-feedback';
import type { FileToolbarIcon } from '@ui/file-toolbar/file-toolbar';
import { formatShortcut } from '@ui/menu/utils';
import { copyNodes, type CopyingSheet } from '../canvas/copy-nodes';

interface CopyCommandsOptions {
  sheet: CopyingSheet;
  /** Whether any nodes are selected */
  any: boolean;
  /** The nodes can't be taken away now */
  fixed: boolean;
}

export function useCopyCommands({ sheet, any, fixed }: CopyCommandsOptions): FileToolbarIcon[] {
  const { t } = useTranslation();
  return useMemo(() => {
    const button = (how: 'cut' | 'copy'): Omit<FileToolbarIcon, 'icon' | 'onClick'> => {
      const label = t(`ui.copyNodes.${how}`);
      const keys = formatShortcut(shortcutKeys(`selection.${how}`));
      return {
        label,
        hint: t('ui.paste.hint', { label, keys }),
        disabled: !any || (how === 'cut' && fixed),
        data: { [`data-${how}-command`]: '' },
      };
    };
    return [
      {
        ...button('cut'),
        icon: <LuScissors />,
        onClick: () => void copyNodes(sheet, sheet.selected('cut'), 'cut'),
      },
      {
        ...button('copy'),
        icon: <LuCopy />,
        onClick: (button: HTMLElement) => {
          if (copyNodes(sheet, sheet.selected('copy'), 'copy')) showCopied(button);
        },
      },
    ];
  }, [sheet, any, fixed, t]);
}
