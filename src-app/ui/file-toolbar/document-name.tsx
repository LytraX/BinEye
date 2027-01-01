/**
 * The document's name in the file row, with its hover. A click says where its file is, in the
 * popover the nodes have for theirs; a right-click has a menu: Show in folder, Copy file name, Copy
 * full path. Without a path (a browser gives a page none) the menu copies the name, and is all there is
 * unless the document has something more to say there (`about`).
 */
import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import cc from 'classcat';
import { enqueueSnackbar } from 'notistack';
import { LuCheck } from 'react-icons/lu';
import { useTranslation } from 'react-i18next';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { hasDesktopHost, revealFile } from '@shared/tools/bitsmixer/client/desktop';
import { hintProps } from '@ui/controls/hint-tooltip';
import { useCopyText } from '@ui/copy-feedback';
import { FileLocation } from '@ui/file-location/file-location';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import styles from './file-toolbar.module.scss';

export interface DocumentNameProps {
  name: string;
  /** The file's full path, where there is one */
  path?: string | null;
  hint: ReactNode;
  data?: Record<`data-${string}`, string>;
  /** What more the popover says, asked for as it opens; null for nothing */
  about?: () => Promise<ReactNode>;
}

type Anchor = HTMLElement | ReturnType<typeof virtualAnchor>;

export function DocumentName({ name, path, hint, data, about }: DocumentNameProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<Anchor | null>(null);
  const close = useCallback(() => setAt(null), []);
  const [shown, setShown] = useState(false);
  const [more, setMore] = useState<ReactNode>(null);
  const hasPopover = !!path || more !== null;
  const closeLocation = useCallback(() => setShown(false), []);
  const copy = useCopyText();

  const reveal = (file: string) => {
    revealFile(globalThis, { path: file }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      enqueueSnackbar(t('ui.fileToolbar.folderFailed', { message }), { variant: 'error' });
    });
  };

  const look = async () => {
    const found = (await about?.()) ?? null;
    setMore(found);
    return found;
  };
  const press = async (element: HTMLElement, hasMenu: boolean) => {
    if (shown) return setShown(false);
    // What the document says comes when it is read; the path doesn't wait for it
    if (hasPopover) setShown(true);
    const found = about ? await look() : null;
    if (path || found) setShown(true);
    else if (hasMenu) setAt(element);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const menu = isShortcut(e, 'menu.open');
    if (e.key !== 'Enter' && e.key !== ' ' && !menu) return;
    e.preventDefault();
    if (menu) {
      setShown(false);
      setAt(e.currentTarget);
    } else void press(e.currentTarget, true);
  };

  return (
    <>
      <span
        {...hintProps({
          state: at || shown ? '' : typeof hint === 'string' ? hint : (path ?? name),
        })}
        ref={ref}
        className={cc([styles.name, hasPopover && styles.pressable, shown && styles.open])}
        role="button"
        tabIndex={0}
        // Its own: the tooltip would put the path in the name's place
        aria-label={name}
        aria-haspopup={hasPopover ? 'dialog' : 'menu'}
        aria-expanded={hasPopover ? shown : at !== null}
        onKeyDown={onKeyDown}
        onPointerEnter={about && !shown ? () => void look() : undefined}
        // A pointer's click opens no menu; a screen reader's has no detail
        onClick={e => void press(e.currentTarget, e.detail === 0)}
        onContextMenu={e => {
          e.preventDefault();
          setShown(false);
          setAt(virtualAnchor({ x: e.clientX, y: e.clientY }));
        }}
        {...data}
      >
        {name}
        <span className={styles.copied} aria-hidden>
          <LuCheck />
        </span>
      </span>
      <ContextMenu open={shown && hasPopover} anchorEl={ref.current} onClose={closeLocation}>
        <ContextMenu.Surface>
          <div className={styles.location} role="dialog" aria-label={t('ui.fileLocation.label')}>
            <FileLocation
              name={name}
              path={path ?? null}
              onReveal={path && hasDesktopHost(globalThis) ? () => reveal(path) : undefined}
            />
            {more}
          </div>
        </ContextMenu.Surface>
      </ContextMenu>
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
