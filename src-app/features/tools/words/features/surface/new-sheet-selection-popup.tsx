import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import type { PopperProps } from '@mui/base/Popper';
import { Popover } from '@ui/popover/popover';
import { SheetTypeMenu } from './sheet-type-menu';

interface NewSheetSelectionPopupProps extends Pick<PopperProps, 'open' | 'anchorEl'> {
  onClose?: () => void;
}

export function NewSheetSelectionPopup({ open, anchorEl, onClose }: NewSheetSelectionPopupProps) {
  return (
    <Popover onDismiss={() => onClose?.()} open={open} anchorEl={anchorEl} style={{ zIndex: 100 }}>
      <ClickAwayListener
        onClickAway={() => {
          onClose?.();
        }}
      >
        {/* The listener takes a ref of its child */}
        <div>
          <SheetTypeMenu onAdded={onClose} />
        </div>
      </ClickAwayListener>
    </Popover>
  );
}
