/**
 * Where a file is, in a popover: its path, selectable, or its name where no path is known, with
 * *Copy path* and *Show in folder* (*Open folder* for a folder). Who shows it opens the file manager.
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useClipboardRefusal } from '@ui/clipboard';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import styles from './file-location.module.scss';

export interface FileLocationProps {
  name: string;
  path: string | null;
  folder?: boolean;
  /** Opens the file manager; no button without it */
  onReveal?: () => void;
  /** The file manager is being opened */
  revealing?: boolean;
  /** Between the path and the buttons */
  children?: ReactNode;
}

export function FileLocation({
  name,
  path,
  folder = false,
  onReveal,
  revealing = false,
  children,
}: FileLocationProps) {
  const { t } = useTranslation();
  const copy = useCopyText();
  const refused = useClipboardRefusal(s => s.text);

  return (
    <>
      <div className={path ? styles.path : styles.name} data-file-path={path ? '' : undefined}>
        {path ?? name}
      </div>
      {children}
      {path && (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.action}
            data-file-action="copyPath"
            aria-disabled={refused || undefined}
            aria-description={refused ? t('ui.clipboard.refused') : undefined}
            onClick={refused ? undefined : event => copy(event.currentTarget, path)}
          >
            <CopyIndicator>{t('ui.fileLocation.copyPath')}</CopyIndicator>
            {refused && <HoverHint kind="state" hint={() => t('ui.clipboard.refused')} />}
          </button>
          {onReveal && (
            <button
              type="button"
              className={styles.action}
              data-file-action={folder ? 'openFolder' : 'showInFolder'}
              disabled={revealing}
              onClick={onReveal}
            >
              {t(`ui.fileLocation.${folder ? 'openFolder' : 'showInFolder'}`)}
            </button>
          )}
        </div>
      )}
    </>
  );
}
