import { useTranslation } from 'react-i18next';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import type { PopperProps } from '@mui/base/Popper';
import { Popover } from '@ui/popover/popover';
import { ListItemDecorator, MenuItem, MenuList } from '@mui/joy';
import { SheetType, SheetTypes } from '@shared/tools/words/domain/sheet';
import { addSheet } from '@/words/stores';
import { sheetAppearance } from './sheet-appearance';

interface NewSheetSelectionPopupProps extends Pick<PopperProps, 'open' | 'anchorEl'> {
  onClose?: () => void;
}

export function NewSheetSelectionPopup({ open, anchorEl, onClose }: NewSheetSelectionPopupProps) {
  const { t } = useTranslation();

  const handleSheetAddClick = (type: SheetType) => () => {
    addSheet(type);
    onClose?.();
  };

  return (
    <Popover onDismiss={() => onClose?.()} open={open} anchorEl={anchorEl} style={{ zIndex: 100 }}>
      <ClickAwayListener
        onClickAway={() => {
          onClose?.();
        }}
      >
        <MenuList
          variant="outlined"
          sx={{
            '--List-padding': '0.3rem',
            '--ListItem-radius': '3px',
            gap: '0.3rem',
          }}
        >
          {([SheetTypes.Number, SheetTypes.Calculator] as const).map(type => {
            const { Icon, color } = sheetAppearance[type];
            return (
              <MenuItem key={type} onClick={handleSheetAddClick(type)}>
                <ListItemDecorator aria-hidden sx={{ color }}>
                  <Icon />
                </ListItemDecorator>
                <span>
                  {t(
                    type === SheetTypes.Number
                      ? 'tools.words.numberSheet'
                      : 'tools.words.calculatorSheet'
                  )}
                </span>
              </MenuItem>
            );
          })}
        </MenuList>
      </ClickAwayListener>
    </Popover>
  );
}
