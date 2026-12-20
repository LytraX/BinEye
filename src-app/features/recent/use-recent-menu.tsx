/** The menu of the recent documents beside Open, in both tools' file rows */
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import type { SplitButtonMenu } from '@ui/controls/flat-button/split-button';
import { toolIcon } from '@features/welcome/kind-appearance';
import { askToClear } from './ask-to-empty';
import { freshRecentList, lookForRecent, useRecentList } from './recent-documents';
import { useRecentRow } from './recent-row';
import { useOpenRecent } from './use-open-recent';

/** Undefined with nothing in the list: Open has no arrow then */
export function useRecentMenu(): SplitButtonMenu | undefined {
  const { t } = useTranslation();
  const { documents } = useRecentList();
  const rowOf = useRecentRow();
  const open = useOpenRecent();
  if (!documents.length) return undefined;
  return {
    onOpen: () => void lookForRecent(freshRecentList().documents),
    content: () => [
      ...documents.map(document => {
        const { name, folder, when, missing } = rowOf(document);
        const Icon = toolIcon[document.tool];
        return (
          <ContextMenu.Item
            key={document.id}
            label={name}
            line={folder}
            detail={when}
            quiet={missing}
            hint={document.path}
            icon={<Icon aria-hidden />}
            data={{ 'data-recent': document.id }}
            onAction={() => void open(document)}
          />
        );
      }),
      <ContextMenu.Divider key="end" />,
      <ContextMenu.Item
        key="clear"
        label={t('ui.recent.clear')}
        data={{ 'data-recent-clear': '' }}
        onAction={() => void askToClear()}
      />,
    ],
  };
}
