/**
 * The session's document didn't reopen at start, or VS Code's editor can't open its file: the sheet
 * says why, in words, and waits for the user. Retry (after the cause is undone), for a file of the
 * desktop Locate… (where it went) and Open the unsaved edits (from the working copy, when there are
 * any), for edits that can't be read Open without them (asking first), or New sheet, which drops the
 * old record (asking first when unsaved edits would go). Until then the sheet is covered: nothing
 * typed into an empty sheet in its place could be kept. VS Code's editor has one document, so it
 * offers Retry alone, and Open without them.
 */
import { LuFileWarning } from 'react-icons/lu';
import { useTranslation } from 'react-i18next';
import { isSandboxed } from '@utils/system';
import { docErrorText } from '@/bitsmixer/features/document/document-errors';
import { documents } from '@/bitsmixer/features/document/document';
import { useConfirmLeave } from '@/bitsmixer/features/document/doc-bar';
import { askWithoutKept } from '@/bitsmixer/features/document/open';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import styles from './bitsmixer-sheet.module.scss';

/** Whether something is over the notice, which covers the canvas */
export const overReopenNotice = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[data-bm-reopen]') !== null;

export function ReopenNotice() {
  const { t } = useTranslation();
  const reopen = useDocStore(s => s.reopen);
  const busy = useDocStore(s => s.busy);
  const confirmLeave = useConfirmLeave();
  if (!reopen) return null;
  const act = (fn: () => Promise<void>) => () => {
    void fn().catch(error =>
      useDocStore
        .getState()
        .set({ busy: null, message: { kind: 'error', text: docErrorText(error) } })
    );
  };
  // The file is there: what can't be read is what BinEye kept
  const isVscode = documents.host === 'vscode';
  const isKeptUnread = reopen.reason === 'keptUnread' || reopen.reason === 'keptNewer';
  const isUnseen = isSandboxed && reopen.reason === 'missing';
  const why = isKeptUnread
    ? reopen.detail
    : reopen.reason === 'protocol'
      ? t('tools.bitsmixer.document.protocol', { detail: reopen.detail })
      : reopen.reason === 'otherDocument'
        ? t('tools.bitsmixer.document.reopen.otherDocument', {
            picked: reopen.detail,
            path: reopen.path,
          })
        : t(`tools.bitsmixer.document.reopen.${isUnseen ? 'unseen' : reopen.reason}`, {
            // The web has no path, nor has a document with no file yet
            path: reopen.path || reopen.name,
            detail: reopen.detail,
          });
  return (
    <div className={styles.reopen} data-bm-reopen={reopen.reason}>
      <div className={styles.reopenBox} role="alert">
        {reopen.reason !== 'protocol' && (
          <div className={styles.reopenTitle}>
            <LuFileWarning className={styles.reopenGlyph} aria-hidden />
            <span>
              {t(`tools.bitsmixer.document.reopen.${isVscode ? 'titleOpen' : 'title'}`, {
                name: reopen.name,
              })}
            </span>
          </div>
        )}
        <div className={styles.reopenWhy}>{why}</div>
        {(reopen.hasWork || isKeptUnread) && (
          <div className={styles.reopenEdits}>{t('tools.bitsmixer.document.reopen.edits')}</div>
        )}
        <div className={styles.reopenActions}>
          {reopen.reason !== 'notOnDisk' && (
            <button
              type="button"
              className={styles.noticeAction}
              disabled={busy !== null}
              data-bm-reopen-action="retry"
              onClick={act(() => documents.retryReopen())}
            >
              {t('tools.bitsmixer.document.reopen.retry')}
            </button>
          )}
          {reopen.path && !isKeptUnread && !isVscode && (
            <button
              type="button"
              className={styles.noticeAction}
              disabled={busy !== null}
              data-bm-reopen-action="locate"
              onClick={act(() => documents.locateReopen())}
            >
              {t('tools.bitsmixer.document.reopen.locate')}
            </button>
          )}
          {(reopen.path || isVscode) && reopen.reason === 'keptUnread' && (
            <button
              type="button"
              className={styles.noticeAction}
              disabled={busy !== null}
              data-bm-reopen-action="openWithout"
              onClick={act(async () => {
                if (await askWithoutKept(reopen.name)) await documents.openWithoutKept();
              })}
            >
              {t('tools.bitsmixer.document.openWithout')}
            </button>
          )}
          {reopen.path && reopen.hasWork && !isKeptUnread && !isVscode && (
            <button
              type="button"
              className={styles.noticeAction}
              disabled={busy !== null}
              data-bm-reopen-action="openEdits"
              onClick={act(() => documents.openReopenEdits())}
            >
              {t('tools.bitsmixer.document.reopen.openEdits')}
            </button>
          )}
          {!isVscode && (
            <button
              type="button"
              className={styles.noticeAction}
              disabled={busy !== null}
              data-bm-reopen-action="new"
              onClick={act(async () => {
                if (await confirmLeave()) await documents.newDocument();
              })}
            >
              {t('tools.bitsmixer.document.reopen.newSheet')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
