import { useTranslation } from 'react-i18next';
import { LuSave } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { monitorSaveBlocked, saveMonitorDataFromMenu, useMonitorTexts } from './save-monitor';

export function useMonitorSaveBlocked(node: string) {
  useSheetStore(() => monitorSaveBlocked(node));
  useSourceStore(() => monitorSaveBlocked(node));
  useMonitorTexts(() => monitorSaveBlocked(node));
  return useEngineStore(() => monitorSaveBlocked(node));
}

export function MonitorSaveButton({ node }: { node: string }) {
  const { t } = useTranslation();
  const blocked = useMonitorSaveBlocked(node);
  const label = t('tools.bitsmixer.sources.actions.saveDataAs');
  const reason = blocked ? t(`tools.bitsmixer.nodes.menu.save.${blocked}Hint`) : undefined;
  return (
    <button
      type="button"
      className={styles.monitorIcon}
      aria-label={label}
      aria-disabled={blocked ? true : undefined}
      aria-description={reason}
      data-bm-monitor-save
      onMouseDown={e => e.stopPropagation()}
      onClick={() => {
        if (!blocked) saveMonitorDataFromMenu(node);
      }}
    >
      <LuSave />
      <HoverHint hint={() => (reason ? `${label}\n${reason}` : label)} />
    </button>
  );
}
