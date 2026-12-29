/**
 * The sheet's one line about its sources (bitsmixer-sources.md 3.2, 7.1), at the canvas's top-left,
 * not a modal: the sheet stays usable meanwhile.
 * - "This sheet links to N files. Review…": a list of each link not read yet (its path), with
 *   Allow, Don't read, and Allow all;
 * - "N linked files need your permission" (the web), with Grant: one prompt each;
 * - "N linked files need attention" (missing, changed, blocked): a list of them, each with its
 *   action and the way to its node; "N inputs need attention" when some of them are embedded (an
 *   embedded file, an Input node's data).
 * - VS Code's Restricted Mode: "Restricted Mode: N linked files are read once you trust this
 *   folder", with nothing to allow (VSCODE.md, "Trust").
 */
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hintProps } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
import * as links from '@/bitsmixer/features/document/links';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { sheetLine } from '@/bitsmixer/features/nodes/status/source-model';
import { AttentionList } from './attention-list';
import styles from './bitsmixer-sheet.module.scss';

export function SourceNotice() {
  const { t } = useTranslation();
  const sources = useSourceStore(s => s.sources);
  // Which line's list is open: another line may take its place meanwhile, with a list of its own
  const [list, setList] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const line = sheetLine(Object.values(sources), links.isNotRead);
  if (!line) return null;
  const open = list === line.kind;
  const close = () => setList(null);
  const awaiting = Object.entries(sources).filter(
    ([id, s]) =>
      s.state === 'awaiting-approval' && !links.isNotRead(id) && s.detail !== 'restricted'
  );
  const text =
    line.kind === 'review'
      ? line.count === 1
        ? t('tools.bitsmixer.sources.reviewOne')
        : t('tools.bitsmixer.sources.review', { count: line.count })
      : line.kind === 'restricted'
        ? line.count === 1
          ? t('tools.bitsmixer.sources.restrictedLineOne')
          : t('tools.bitsmixer.sources.restrictedLine', { count: line.count })
        : line.kind === 'permission'
          ? line.count === 1
            ? t('tools.bitsmixer.sources.permissionLineOne')
            : t('tools.bitsmixer.sources.permissionLine', { count: line.count })
          : line.linkedOnly
            ? line.count === 1
              ? t('tools.bitsmixer.sources.attentionOne')
              : t('tools.bitsmixer.sources.attention', { count: line.count })
            : line.count === 1
              ? t('tools.bitsmixer.sources.attentionInputOne')
              : t('tools.bitsmixer.sources.attentionInputs', { count: line.count });
  return (
    <div className={styles.sourceNotice} role="status" data-bm-source-notice={line.kind}>
      {line.kind === 'review' || line.kind === 'attention' ? (
        <button
          ref={anchor}
          type="button"
          className={styles.noticeAction}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-bm-review
          onClick={() => setList(open ? null : line.kind)}
        >
          {text}
        </button>
      ) : (
        <span>{text}</span>
      )}
      {line.kind === 'permission' && (
        <button type="button" className={styles.noticeAction} onClick={() => void links.grantAll()}>
          {t('tools.bitsmixer.sources.actions.grant')}
        </button>
      )}
      <ContextMenu open={open} anchorEl={anchor.current} placement="bottom-start" onClose={close}>
        <ContextMenu.Surface>
          {line.kind === 'attention' ? (
            <AttentionList onShown={close} />
          ) : (
            <div className={styles.review} data-bm-review-list>
              <div className={styles.reviewTitle}>{t('tools.bitsmixer.sources.reviewTitle')}</div>
              {awaiting.map(([id, s]) => (
                <div key={id} className={styles.reviewRow}>
                  <span className={styles.reviewPath} {...hintProps({ state: s.resolvedPath })}>
                    {s.detail?.startsWith('real:') ? s.detail.slice(5) : (s.resolvedPath ?? id)}
                  </span>
                  <button
                    type="button"
                    className={styles.noticeAction}
                    onClick={() => void links.allow(id)}
                  >
                    {t('tools.bitsmixer.sources.actions.allow')}
                  </button>
                  <button
                    type="button"
                    className={styles.noticeAction}
                    onClick={() => links.dontRead(id)}
                  >
                    {t('tools.bitsmixer.sources.actions.dontRead')}
                  </button>
                </div>
              ))}
              {awaiting.length > 1 && (
                <button
                  type="button"
                  className={styles.noticeAction}
                  onClick={() => {
                    close();
                    void links.allowAll();
                  }}
                >
                  {t('tools.bitsmixer.sources.actions.allowAll')}
                </button>
              )}
            </div>
          )}
        </ContextMenu.Surface>
      </ContextMenu>
    </div>
  );
}
