/**
 * The document's name in the file row, with its hover, and the menu of a right-click on it: Show in
 * folder, Copy file name, Copy full path. The first and the last are there
 * only when the file's path is known: a browser gives a page none.
 */
import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Tooltip } from '@mui/joy';
import { enqueueSnackbar } from 'notistack';
import { LuCheck } from 'react-icons/lu';
import { useTranslation } from 'react-i18next';
import { hasDesktopHost, revealFile } from '@shared/tools/bitsmixer/client/desktop';
import { useCopyText } from '@ui/copy-feedback';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import styles from './file-toolbar.module.scss';

export interface DocumentNameProps {
  name: string;
  /** The file's full path, where there is one */
  path?: string | null;
  hint: ReactNode;
  data?: Record<`data-${string}`, string>;
}

type Anchor = HTMLElement | ReturnType<typeof virtualAnchor>;

export function DocumentName({ name, path, hint, data }: DocumentNameProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<Anchor | null>(null);
  const close = useCallback(() => setAt(null), []);
  const copy = useCopyText();

  const reveal = (file: string) => {
    revealFile(globalThis, { path: file }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      enqueueSnackbar(t('ui.fileToolbar.folderFailed', { message }), { variant: 'error' });
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const opens =
      e.key === 'Enter' ||
      e.key === ' ' ||
      e.key === 'ContextMenu' ||
      (e.key === 'F10' && e.shiftKey);
    if (!opens) return;
    e.preventDefault();
    setAt(e.currentTarget);
  };

  return (
    <>
      <Tooltip variant="plain" title={at ? '' : hint}>
        <span
          ref={ref}
          className={styles.name}
          role="button"
          tabIndex={0}
          // Its own: the tooltip would put the path in the name's place
          aria-label={name}
          aria-haspopup="menu"
          aria-expanded={at !== null}
          onKeyDown={onKeyDown}
          // The pointer's click does nothing; a screen reader's has no detail
          onClick={e => e.detail === 0 && setAt(e.currentTarget)}
          onContextMenu={e => {
            e.preventDefault();
            setAt(virtualAnchor({ x: e.clientX, y: e.clientY }));
          }}
          {...data}
        >
          {name}
          <span className={styles.copied} aria-hidden>
            <LuCheck />
          </span>
        </span>
      </Tooltip>
      <ContextMenu open={at !== null} anchorEl={at} onClose={close}>
        <ContextMenu.Item
          label={t('ui.fileToolbar.showInFolder')}
          show={!!path && hasDesktopHost(globalThis)}
          onAction={() => path && reveal(path)}
        />
        <ContextMenu.Item
          label={t('ui.fileToolbar.copyName')}
          onAction={() => copy(ref.current, name)}
        />
        <ContextMenu.Item
          label={t('ui.fileToolbar.copyPath')}
          show={!!path}
          onAction={() => path && copy(ref.current, path)}
        />
      </ContextMenu>
    </>
  );
}
