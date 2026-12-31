import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSave } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { useOutputState } from '@/bitsmixer/features/nodes/use-wired-source';
import { useShownViews } from '@/bitsmixer/features/secrets/covers';
import {
  monitorSaveBlocked,
  savedOutput,
  saveMonitorDataFromMenu,
  useMonitorTexts,
  type SaveItem,
} from './save-monitor';
import type { BmEdge } from '@shared/tools/bitsmixer/projection/sheet';

export function useMonitorSaveBlocked(node: string, input?: BmEdge['to']) {
  useSheetStore(() => monitorSaveBlocked(node, input));
  useSourceStore(() => monitorSaveBlocked(node, input));
  useMonitorTexts(() => monitorSaveBlocked(node, input));
  useShownViews(() => monitorSaveBlocked(node, input));
  const blocked = useEngineStore(() => monitorSaveBlocked(node, input));
  useMonitorTexts(() => savedOutput(node, input));
  const output = useSheetStore(() => savedOutput(node, input));
  const [source, port] = output ? (JSON.parse(output) as [string, string | null]) : [null, null];
  const own = useOutputState(port === null ? null : source, port ?? undefined);
  const isFailed = own?.error && errorKind(own.error.key) !== 'covered';
  return blocked ?? (isFailed ? 'failed' : null);
}

interface SaveFormat {
  label: string;
  save: () => void;
  disabled?: boolean;
}

export function MonitorSaveButton({
  node,
  formats,
  input,
  item,
  label: ownLabel,
}: {
  node: string;
  formats?: readonly SaveFormat[];
  input?: BmEdge['to'];
  /** A view on a list: the item it shows, saved in place of the list; null while it has none */
  item?: SaveItem | null;
  /** In place of the usual words, when the file holds more than the view shows */
  label?: string;
}) {
  const { t } = useTranslation();
  const reasonCode = useMonitorSaveBlocked(node, input);
  const blocked = formats ? null : (reasonCode ?? (item === null ? 'noItem' : null));
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const label = ownLabel ?? t('tools.bitsmixer.sources.actions.saveDataAs');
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
          else if (!blocked) {
            if (item) saveMonitorDataFromMenu(node, input, item);
            else if (input) saveMonitorDataFromMenu(node, input);
            else saveMonitorDataFromMenu(node);
          }
        }}
      >
        <LuSave />
        <HoverHint
          kind="both"
          stateHint={() => reason}
          hint={() => (reason ? `${label}\n${reason}` : label)}
        />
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
