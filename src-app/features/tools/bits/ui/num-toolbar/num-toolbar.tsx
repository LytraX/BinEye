import { PropsWithChildren, useState } from 'react';
import { IoMdMore } from 'react-icons/io';
import { Box, ButtonGroup, IconButton } from '@mui/joy';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popper } from '@mui/base/Popper';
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

  return (
    <div className={styles.container}>
      <ButtonGroup className={styles.operationalButtons}>{focused && tools}</ButtonGroup>
      <IconButton data-prevent-focus onClick={handleOpen}>
        <IoMdMore />
      </IconButton>
      <Popper
        open={open}
        anchorEl={anchorEl}
        placement="bottom"
        disablePortal
        slotProps={{ root: { style: { zIndex: 100 } } }}
      >
        <ClickAwayListener onClickAway={handleClose}>
          <Box
            sx={theme => ({
              boxShadow: theme.shadow.xs,
              borderRadius: theme.radius.sm,
              border: '1px solid',
              borderColor: theme.vars.palette.neutral.outlinedBorder,
              backgroundColor: theme.vars.palette.background.surface,
              minWidth: 160,
              maxWidth: 240,
              px: 1,
              '& button': {
                fontSize: '1.2rem',
                lineHeight: 'inherit',
              },
            })}
          >
            <ButtonGroup variant="plain">{children}</ButtonGroup>
          </Box>
        </ClickAwayListener>
      </Popper>
    </div>
  );
}

NumToolbar.Item = NumToolbarItem;
