/**
 * The desktop host's bindings aren't this page's (task 114; HOST.md, "The page and the host"): a
 * debug build of BinEye loading a newer or older dev server's page. One quiet line at the sheet's
 * top left says which is older and what to rebuild, once: dismissed, it stays away for the session.
 * Open and Save are off meanwhile (the toolbar); the sheet itself works.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import styles from './bitsmixer-sheet.module.scss';

/** Dismissed: not again this session, the sheet left and shown again included */
let dismissedForSession = false;

export function HostNotice() {
  const { t } = useTranslation();
  const match = useDocStore(s => s.hostMatch);
  const [dismissed, setDismissed] = useState(dismissedForSession);
  if (match === 'same' || dismissed) return null;
  return (
    <div
      className={`${styles.notice} ${styles.hostNotice}`}
      role="status"
      data-bm-host-notice={match}
    >
      <span>
        {match === 'older'
          ? t('tools.bitsmixer.document.host.older')
          : t('tools.bitsmixer.document.host.newer')}{' '}
        <span className={styles.noticeQuiet}>{t('tools.bitsmixer.document.host.off')}</span>
      </span>
      <button
        type="button"
        className={styles.noticeAction}
        aria-label={t('tools.bitsmixer.document.host.dismiss')}
        onClick={() => {
          dismissedForSession = true;
          setDismissed(true);
        }}
      >
        ×
      </button>
    </div>
  );
}
