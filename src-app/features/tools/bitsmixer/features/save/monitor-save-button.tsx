import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSave } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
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

interface SaveFormat {
  label: string;
  save: () => void;
  disabled?: boolean;
}

export function MonitorSaveButton({
  node,
  formats,
}: {
  node: string;
  formats?: readonly SaveFormat[];
}) {
  const { t } = useTranslation();
  const reasonCode = useMonitorSaveBlocked(node);
  const blocked = formats ? null : reasonCode;
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const label = t('tools.bitsmixer.sources.actions.saveDataAs');
  const reason = blocked ? t(`tools.bitsmixer.nodes.menu.save.${blocked}Hint`) : undefined;
  return (
    <>
      <button
        type="button"
        className={styles.monitorIcon}
        aria-label={label}
        aria-disabled={blocked ? true : undefined}
        aria-description={reason}
        aria-haspopup={formats ? 'menu' : undefined}
        aria-expanded={formats ? !!anchor : undefined}
        data-bm-monitor-save
        onMouseDown={e => e.stopPropagation()}
        onClick={event => {
          if (formats) setAnchor(event.currentTarget);
          else if (!blocked) saveMonitorDataFromMenu(node);
        }}
      >
        <LuSave />
        <HoverHint hint={() => (reason ? `${label}\n${reason}` : label)} />
      </button>
      {anchor && formats && (
        <ContextMenu anchorEl={anchor} triggerEl={anchor} open onClose={() => setAnchor(null)}>
          {formats.map(format => (
            <ContextMenu.Item
              key={format.label}
              label={format.label}
              disabled={format.disabled}
              onAction={() => {
                setAnchor(null);
                format.save();
              }}
            />
          ))}
        </ContextMenu>
      )}
    </>
  );
}
