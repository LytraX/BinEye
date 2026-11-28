import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import Color from 'color';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import type { PopperProps } from '@mui/base/Popper';
import { Popover } from '@ui/popover/popover';
import { MenuItem, MenuList } from '@mui/joy';
import { SheetType, SheetTypes } from '@shared/tools/words/domain/sheet';
import { themeColor } from '@shared/theme/theme';
import { FlexyScrollbarHandle } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { addSheet } from '@/words/stores';

interface NewSheetSelectionPopupProps extends Pick<PopperProps, 'open' | 'anchorEl'> {
  onClose?: () => void;
  scrollbarRef?: React.RefObject<FlexyScrollbarHandle | null>;
}

export function NewSheetSelectionPopup({
  open,
  anchorEl,
  onClose,
  scrollbarRef,
}: NewSheetSelectionPopupProps) {
  const { t } = useTranslation();
  const color = useMemo(() => {
    const numberColor = themeColor('tools.words.sheets.number.accent');
    const calculatorColor = themeColor('tools.words.sheets.calculator.accent');
    const BG_ALPHA = 0.3;
    const HOVER_BG_ALPHA = 0.8;

    return {
      number: {
        bg: Color(numberColor).alpha(BG_ALPHA).toString(),
        hoverBg: Color(numberColor).alpha(HOVER_BG_ALPHA).toString(),
      },
      calculator: {
        bg: Color(calculatorColor).alpha(BG_ALPHA).toString(),
        hoverBg: Color(calculatorColor).alpha(HOVER_BG_ALPHA).toString(),
      },
    };
  }, []);

  const handleSheetAddClick = (type: SheetType) => () => {
    addSheet(type);
    onClose?.();

    // Scroll to the newly added sheet after DOM updates
    requestAnimationFrame(() => {
      scrollbarRef?.current?.scrollToEnd();
    });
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
          <MenuItem
            sx={{
              '--variant-plainHoverBg': color.number.hoverBg,
              backgroundColor: color.number.bg,
            }}
            onClick={handleSheetAddClick(SheetTypes.Number)}
          >
            {t('tools.words.numberSheet')}
          </MenuItem>
          <MenuItem
            sx={{
              '--variant-plainHoverBg': color.calculator.hoverBg,
              backgroundColor: color.calculator.bg,
            }}
            onClick={handleSheetAddClick(SheetTypes.Calculator)}
          >
            {t('tools.words.calculatorSheet')}
          </MenuItem>
        </MenuList>
      </ClickAwayListener>
    </Popover>
  );
}
