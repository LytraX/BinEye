/** A quiet notice at the sidebar's bottom: an icon, and its popover beside it */
import { useState, type ReactNode } from 'react';
import { IconButton } from '@mui/joy';
import { ContextMenu } from '@ui/menu';
import styles from './sidebar-notice.module.scss';

export function SidebarNotice({
  title,
  icon,
  children,
  ...data
}: {
  title: string;
  icon: ReactNode;
  /** What the popover has under its title; `close` closes it */
  children: (close: () => void) => ReactNode;
  [attribute: `data-${string}`]: string | undefined;
}) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <IconButton
        ref={setButton}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        {...data}
      >
        {icon}
      </IconButton>
      <ContextMenu open={open} anchorEl={button} placement="right-end" onClose={close}>
        <ContextMenu.Surface>
          <div className={styles.popover} role="dialog" aria-label={title} data-sidebar-popover>
            <strong className={styles.title}>{title}</strong>
            {children(close)}
          </div>
        </ContextMenu.Surface>
      </ContextMenu>
    </>
  );
}
