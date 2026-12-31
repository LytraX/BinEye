/**
 * The files and inputs behind "N linked files need attention": a click on one shows its node, on
 * whichever sheet it is, and its action is the one the node's own popover offers first. Remove the
 * link stays in that popover: in a list, a misplaced click would empty a node nobody looks at. When
 * several files are to be found, *Pick files…* takes them from one dialog. In a sandbox a document
 * comes without the files beside it: *Pick folder…* gives them all at once.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TranslationKey } from '@i18n';
import { formatSize } from '@shared/utils/format-size';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { isSandboxed, isVSCode } from '@utils/system';
import { engineHost } from '@/bitsmixer/engine/engine-client';
import { pickFiles, pickFolder } from '@/bitsmixer/features/document/links';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { act } from '@/bitsmixer/features/nodes/status/source-actions';
import { needsAttention, sourceView } from '@/bitsmixer/features/nodes/status/source-model';
import { documentTabs } from '@/bitsmixer/stores/open-chain';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { hintProps } from '@ui/controls/hint-tooltip';
import { showOnSheet } from './show-on-sheet';
import styles from './bitsmixer-sheet.module.scss';

type Tt = (key: TranslationKey, v?: Record<string, unknown>) => string;

export function AttentionList({ onShown }: { onShown: () => void }) {
  const { t } = useTranslation();
  const tt = t as unknown as Tt;
  const sources = useSourceStore(s => s.sources);
  const activeId = useSheetsStore(s => s.activeId);
  const tabs = documentTabs();
  // The sheet shown first: a file used on several sheets is then shown where the user is
  const places = [...tabs]
    .sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId))
    .flatMap(tab => tab.nodes.map(node => ({ tab, node, reads: nodeSources(node) })));
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<{ found: number; asked: number } | null>(null);
  const rows = Object.entries(sources).flatMap(([id, s]) => {
    if (!needsAttention(s)) return [];
    const view = sourceView(s, {
      host: isVSCode ? 'vscode' : engineHost(),
      awaiting: 0,
      size: formatSize,
      time: iso => new Date(iso).toLocaleString(),
    });
    return [{ id, s, view, action: view?.actions.find(a => a !== 'removeLink') }];
  });
  const lost = rows.flatMap(({ id, action }) =>
    action === 'locate' || action === 'pickAgain' ? [id] : []
  );
  const isFolderAsked = isSandboxed && lost.length > 0;
  const pick = async (from: typeof pickFiles) => {
    setPicking(true);
    try {
      const result = await from(lost);
      if (result) setPicked({ found: result.found, asked: lost.length });
    } finally {
      setPicking(false);
    }
  };
  let said = '';
  if (picked?.found) said = t('tools.bitsmixer.sources.filesFound', picked);
  else if (picked) said = t('tools.bitsmixer.sources.filesNoMatch');
  return (
    <div className={styles.review} data-bm-attention-list>
      {rows.map(({ id, s, view, action }) => {
        const at = places.find(p => p.reads.includes(id));
        const given = (s.ref as { name?: unknown }).name;
        const name = typeof given === 'string' && given ? given : at ? nodeTitle(at.node) : id;
        const line = view?.lines[0];
        const why =
          line && tt(`tools.bitsmixer.sources.${line.key}` as TranslationKey, line.values);
        return (
          <div key={id} className={styles.reviewRow}>
            <button
              type="button"
              className={styles.attentionFile}
              {...hintProps({ state: why })}
              disabled={!at}
              data-bm-attention={id}
              onClick={() => {
                if (!at) return;
                onShown();
                showOnSheet(at.tab.id, [at.node.id]);
              }}
            >
              <span className={styles.reviewPath}>{name}</span>
              <span className={styles.attentionWhy}>
                {tt(`tools.bitsmixer.sources.attentionState.${s.state}` as TranslationKey)}
                {at && tabs.length > 1 && ` · ${at.tab.place}`}
              </span>
            </button>
            {action && (
              <button
                type="button"
                className={styles.noticeAction}
                data-bm-attention-action={action}
                onClick={() => act(id, action, () => Promise.resolve(false))}
              >
                {tt(`tools.bitsmixer.sources.actions.${action}` as TranslationKey)}
              </button>
            )}
          </div>
        );
      })}
      {isFolderAsked && (
        <div className={styles.attentionHint}>{t('tools.bitsmixer.sources.pickFolderHint')}</div>
      )}
      {(lost.length > 1 || isFolderAsked || picked) && (
        <div className={styles.attentionFoot}>
          <span
            className={styles.attentionWhy}
            role="status"
            data-bm-files-found
            data-short={(picked && picked.found < picked.asked) || undefined}
          >
            {said}
          </span>
          <span className={styles.attentionActions}>
            {isFolderAsked && (
              <button
                type="button"
                className={styles.noticeAction}
                disabled={picking}
                data-bm-pick-folder
                onClick={() => void pick(pickFolder)}
              >
                {t('tools.bitsmixer.sources.pickFolder')}
              </button>
            )}
            {lost.length > 1 && (
              <button
                type="button"
                className={styles.noticeAction}
                disabled={picking}
                data-bm-pick-files
                onClick={() => void pick(pickFiles)}
              >
                {t('tools.bitsmixer.sources.pickFiles')}
              </button>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
