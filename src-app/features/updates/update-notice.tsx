/**
 * A newer version, told quietly: an icon in the sidebar, over the settings' gear, only while there
 * is one, and its popover with the download, what's new, and *Skip this version*.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@mui/joy';
import { LuCircleArrowUp } from 'react-icons/lu';
import { ContextMenu } from '@ui/menu';
import { openExternalLink } from '@ui/markdown-links';
import { FlatButton } from '@ui/controls/flat-button/flat-button';
import type { UpdateChecker } from './update-checker';
import { noticedVersion } from './update-state';
import { thisDownloadUrl, WHATS_NEW_URL } from './update-links';
import { CURRENT_VERSION } from './updates';
import styles from './update-notice.module.scss';

export function UpdateNotice({ updates }: { updates: UpdateChecker }) {
  const { t } = useTranslation();
  const version = updates.state(state => noticedVersion(state, CURRENT_VERSION));
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  if (!version) return null;

  const title = t('ui.updates.available', { version });
  const go = (url: string) => {
    setOpen(false);
    openExternalLink(url);
  };
  return (
    <>
      <IconButton
        ref={setButton}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        data-update-notice={version}
      >
        <LuCircleArrowUp size={20} color="var(--joy-palette-primary-300)" />
      </IconButton>
      <ContextMenu
        open={open}
        anchorEl={button}
        placement="right-end"
        onClose={() => setOpen(false)}
      >
        <ContextMenu.Surface>
          <div className={styles.popover} role="dialog" aria-label={title} data-update-popover>
            <strong className={styles.title}>{title}</strong>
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
                  setOpen(false);
                  updates.skip(version);
                }}
              >
                {t('ui.updates.skip')}
              </FlatButton>
            </div>
          </div>
        </ContextMenu.Surface>
      </ContextMenu>
    </>
  );
}
