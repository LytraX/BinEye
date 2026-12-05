/**
 * The quiet notice after a monitor's Save the data as a file… fails: "The data wasn’t saved: …"
 * with the host's or the engine's reason, along the canvas's bottom, gone after a few seconds. The
 * bypass notice's place and look (bypass-notice.tsx): the two never show at once in practice, and
 * the newer one is the one to read.
 */
import { useEffect } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { useSaveNotice } from '@/bitsmixer/features/save/save-monitor';
import styles from './bitsmixer-sheet.module.scss';

const SHOWN_MS = 6000;

export function SaveNotice() {
  const { t } = useTranslation();
  const failed = useSaveNotice(s => s.failed);
  const seq = useSaveNotice(s => s.seq);
  useEffect(() => {
    if (failed === null) return;
    const timer = setTimeout(() => useSaveNotice.getState().hide(), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [failed, seq]);
  if (failed === null) return null;
  return (
    <div className={cc([styles.notice, styles.bypassNotice])} role="status" data-bm-save-notice>
      <span className={styles.noticeQuiet}>
        {t('tools.bitsmixer.nodes.menu.save.notSaved', { why: failed })}
      </span>
    </div>
  );
}
