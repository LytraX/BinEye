/**
 * The quiet notice after toggling bypass on a selection with nodes that can't be bypassed (task
 * 122): "2 nodes skipped: they can't be bypassed" (or repeat: "they can't repeat", task 123),
 * along the canvas's bottom, gone after a few
 * seconds. The sheet's notice look (bitsmixer-sheet.module.scss), centred so it never covers the
 * engine's or a source's notice at the left.
 */
import { useEffect } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { useBypassNotice } from '@/bitsmixer/features/nodes/bypass-toggle';
import styles from './bitsmixer-sheet.module.scss';

const SHOWN_MS = 3500;

export function BypassNotice() {
  const { t } = useTranslation();
  const skipped = useBypassNotice(s => s.skipped);
  const what = useBypassNotice(s => s.what);
  const seq = useBypassNotice(s => s.seq);
  useEffect(() => {
    if (skipped === 0) return;
    const timer = setTimeout(() => useBypassNotice.getState().hide(), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [skipped, seq]);
  if (skipped === 0) return null;
  return (
    <div className={cc([styles.notice, styles.bypassNotice])} role="status" data-bm-bypass-notice>
      <span className={styles.noticeQuiet}>
        {what === 'repeat'
          ? t('tools.bitsmixer.repeat.skipped', { count: skipped })
          : t('tools.bitsmixer.bypass.skipped', { count: skipped })}
      </span>
    </div>
  );
}
