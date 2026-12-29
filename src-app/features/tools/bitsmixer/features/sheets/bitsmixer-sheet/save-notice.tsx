/**
 * The save notice along the canvas's bottom (save-monitor.ts): a monitor's save running longer
 * than about a second shows "Saving the data… 12 MiB of 300 MiB" with a Cancel; a save that
 * fails or is cancelled shows "The data wasn’t saved: …" with what became of its file, gone after
 * a few seconds; a save whose web picker wants a new click shows "Ready to save <name>" with a
 * Save… that opens it and a close control (the offer also goes when its value changes or another
 * sheet or document is shown). Only the current save's state shows: a save starting puts the earlier one's
 * words away. The bypass notice's place and look (bypass-notice.tsx), taking clicks while it
 * has a Cancel: the two never show at once in practice, and the newer one is the one to read.
 * The sidebar's window draws one too: each shows the saves asked in its own window.
 */
import { useEffect } from 'react';
import cc from 'classcat';
import { LuX } from 'react-icons/lu';
import { useTranslation } from 'react-i18next';
import { useStore } from 'zustand';
import { hintProps } from '@ui/controls/hint-tooltip';
import { useOwnerWindow } from '@ui/owner-window';
import { saveNoticeOf, type SaveRun } from '@/bitsmixer/features/save/save-notice-store';
import { formatSize } from '@shared/utils/format-size';
import styles from './bitsmixer-sheet.module.scss';

const SHOWN_MS = 6000;

function newestShown(runs: readonly SaveRun[]): SaveRun | null {
  for (let i = runs.length - 1; i >= 0; i--) if (runs[i].shown) return runs[i];
  return null;
}

export function SaveNotice() {
  const { t } = useTranslation();
  const notice = saveNoticeOf(useOwnerWindow());
  const failed = useStore(notice, s => s.failed);
  const seq = useStore(notice, s => s.seq);
  // The newest save running long enough to show
  const run = useStore(notice, s => newestShown(s.runs));
  const offer = useStore(notice, s => s.offer);
  useEffect(() => {
    if (failed === null) return;
    const timer = setTimeout(() => notice.getState().hide(), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [failed, seq, notice]);
  if (run) {
    const written = formatSize(run.written);
    return (
      <div
        className={cc([styles.notice, styles.bypassNotice, styles.saveNotice])}
        role="status"
        data-bm-save-notice="progress"
      >
        <span className={styles.noticeQuiet}>
          {run.files
            ? t('tools.bitsmixer.nodes.save.folder.progress', {
                written: run.written,
                total: run.total,
              })
            : run.total === null
              ? t('tools.bitsmixer.nodes.menu.save.progressUnknown', { written })
              : t(
                  run.stage === 'copy'
                    ? 'tools.bitsmixer.nodes.menu.save.progressCopy'
                    : 'tools.bitsmixer.nodes.menu.save.progress',
                  { written, total: formatSize(run.total) }
                )}
        </span>
        <button type="button" className={styles.noticeAction} onClick={run.cancel}>
          {t('tools.bitsmixer.nodes.menu.save.cancel')}
        </button>
      </div>
    );
  }
  if (offer) {
    return (
      <div
        className={cc([styles.notice, styles.bypassNotice, styles.saveNotice])}
        role="status"
        data-bm-save-notice="ready"
      >
        <span className={styles.noticeQuiet}>
          {t('tools.bitsmixer.nodes.menu.save.ready', { name: offer.name })}
        </span>
        <button type="button" className={styles.noticeAction} onClick={offer.save}>
          {t('tools.bitsmixer.nodes.menu.save.saveAgain')}
        </button>
        <button
          type="button"
          className={cc([styles.noticeAction, styles.noticeClose])}
          aria-label={t('tools.bitsmixer.nodes.menu.save.closeOffer')}
          {...hintProps({ help: t('tools.bitsmixer.nodes.menu.save.closeOffer') })}
          data-bm-save-offer-close
          onClick={() => notice.getState().closeOffer()}
        >
          <LuX aria-hidden />
        </button>
      </div>
    );
  }
  if (failed === null) return null;
  return (
    <div
      className={cc([styles.notice, styles.bypassNotice])}
      role="status"
      data-bm-save-notice="failed"
    >
      <span className={styles.noticeQuiet}>{failed}</span>
    </div>
  );
}
