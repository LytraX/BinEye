import { PropsWithChildren, useState } from 'react';
import { IoMdMore } from 'react-icons/io';
import { ButtonGroup, IconButton } from '@mui/joy';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popover } from '@ui/popover/popover';
import { ControlSurface } from '@ui/control-surface';
import { NumToolbarItem } from './num-toolbar-item';
import styles from './num-toolbar.module.scss';

interface NumToolbarProps {
  focused: boolean;
  visibleTools?: number;
}

export function NumToolbar({
  focused,
  children,
  visibleTools,
}: PropsWithChildren<NumToolbarProps>) {
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);

  const handleOpen = (event: React.MouseEvent<HTMLElement>) => {
    if (anchorEl) {
      setAnchorEl(null);
      return;
    }

    setAnchorEl(event.currentTarget);
  };

  const handleClose = () => {
    if (anchorEl) {
      anchorEl.focus();
    }

    setAnchorEl(null);
  };

  const open = Boolean(anchorEl);
  const tools =
    visibleTools && Array.isArray(children) ? children.slice(0, visibleTools) : children;

  // Every block has a toolbar: an unfocused one renders an empty box for the buttons, and the
  // menu only while it is open
  return (
    <div className={styles.container}>
      {focused ? (
        <ButtonGroup className={styles.operationalButtons}>{tools}</ButtonGroup>
      ) : (
        <div className={styles.noButtons} />
      )}
      <IconButton data-prevent-focus onClick={handleOpen}>
        <IoMdMore />
      </IconButton>
      {open && (
        <Popover
          onDismiss={handleClose}
          open
          anchorEl={anchorEl}
          placement="bottom"
          disablePortal
          slotProps={{ root: { style: { zIndex: 100 } } }}
        >
          <ClickAwayListener onClickAway={handleClose}>
            <ControlSurface
              sx={{
                minWidth: 160,
                // maxWidth: 240,
                px: 1,
                '& button': {
                  fontSize: '1.2rem',
                  lineHeight: 'inherit',
                },
              }}
            >
              <ButtonGroup variant="plain">{children}</ButtonGroup>
            </ControlSurface>
          </ClickAwayListener>
        </Popover>
      )}
    </div>
  );
}

NumToolbar.Item = NumToolbarItem;
