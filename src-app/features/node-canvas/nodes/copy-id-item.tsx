/**
 * *Copy ID* for a node's menu, in both tools: what a script can find the node by, its sheet's id and
 * its own (`sheet-1/n3`). An element, as a menu gives its context to its own items only.
 */
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { useClipboardRefusal } from '@ui/clipboard';
import { useCopyText } from '@ui/copy-feedback';

/** What a node's menu is opened by, where a copy's check shows: its More button, or a dot's own place */
export function nodeMenuControl(nodeId: string): HTMLElement | null {
  return (
    document
      .getElementById(`calc-node-${nodeId}`)
      ?.querySelector<HTMLElement>('[data-header-action="more"], [data-node-copied]') ?? null
  );
}

export function useCopyIdItem(nodeId: string, address: () => string, close: () => void) {
  const { t } = useTranslation();
  const refused = useClipboardRefusal(state => state.text);
  const copy = useCopyText();
  return (
    <ContextMenu.Item
      key="copy-id"
      label={t('ui.names.copyId')}
      disabled={refused}
      detail={refused ? t('ui.clipboard.refused') : undefined}
      onAction={() => {
        close();
        copy(nodeMenuControl(nodeId), address());
      }}
    />
  );
}
