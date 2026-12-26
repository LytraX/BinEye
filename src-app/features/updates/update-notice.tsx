/**
 * A newer version, told quietly: an icon in the sidebar, over the settings' gear, only while there
 * is one, and its popover with the download, what's new, and *Skip this version*.
 */
import { useTranslation } from 'react-i18next';
import { LuCircleArrowUp } from 'react-icons/lu';
import { openExternalLink } from '@ui/markdown-links';
import { FlatButton } from '@ui/controls/flat-button/flat-button';
import { SidebarNotice } from '@features/side-bar/sidebar-notice';
import type { UpdateChecker } from './update-checker';
import { noticedVersion } from './update-state';
import { thisDownloadUrl, WHATS_NEW_URL } from './update-links';
import { CURRENT_VERSION } from './updates';
import styles from './update-notice.module.scss';

export function UpdateNotice({ updates }: { updates: UpdateChecker }) {
  const { t } = useTranslation();
  const version = updates.state(state => noticedVersion(state, CURRENT_VERSION));
  if (!version) return null;
  return (
    <SidebarNotice
      title={t('ui.updates.available', { version })}
      icon={<LuCircleArrowUp size={20} color="var(--joy-palette-primary-plainColor)" />}
      data-update-notice={version}
    >
      {close => {
        const go = (url: string) => {
          close();
          openExternalLink(url);
        };
        return (
          <>
            <span className={styles.have}>
              {t('ui.updates.youHave', { version: CURRENT_VERSION })}
            </span>
            <div className={styles.actions}>
              <FlatButton className={styles.download} onClick={() => go(thisDownloadUrl())}>
                {t('ui.updates.download')}
              </FlatButton>
              <FlatButton onClick={() => go(WHATS_NEW_URL)}>{t('ui.updates.whatsNew')}</FlatButton>
              <FlatButton
                onClick={() => {
                  close();
                  updates.skip(version);
                }}
              >
                {t('ui.updates.skip')}
              </FlatButton>
            </div>
          </>
        );
      }}
    </SidebarNotice>
  );
}
