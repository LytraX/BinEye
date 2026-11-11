import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popper } from '@mui/base/Popper';
import { Box, Chip } from '@mui/joy';
import { ConverterPicker } from './converter-picker';
import { NumConverterPickerProps } from './types';

export function NumConverterPicker({
  value = [],
  floatOptions,
  onChange,
  onReset,
  onClear,
}: NumConverterPickerProps) {
  const { t } = useTranslation();
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const open = Boolean(anchorEl);

  const handleClick = (event: React.MouseEvent<HTMLElement>) => {
    setAnchorEl(event.currentTarget);
  };

  const handleClose = () => {
    if (anchorEl) {
      anchorEl.focus();
    }
    setAnchorEl(null);
  };

  return (
    <>
      <Box
        onClick={handleClick}
        sx={theme => ({
          flexDirection: 'row',
          flexWrap: 'wrap',
          boxShadow: theme.shadow.xs,
          borderRadius: theme.radius.sm,
          border: '1px solid',
          borderColor: theme.vars.palette.neutral.outlinedBorder,
          backgroundColor: theme.vars.palette.background.surface,
          minWidth: 160,
          maxWidth: 240,
          minHeight: 20,
          overflow: 'hidden',
          lineClamp: 2,
          paddingBlock: '2px',
          display: '-webkit-box',
          lineHeight: 'normal',
          whiteSpace: 'normal',
          wordBreak: 'break-word',
          WebkitBoxOrient: 'vertical',
          WebkitLineClamp: 2,
        })}
      >
        <Box sx={{ display: 'inline-flex', gap: '4px', padding: '3px' }}>
          {value.length === 0 && (
            <Chip
              variant="plain"
              color="neutral"
              size="sm"
              sx={theme => ({ mt: 0, color: theme.palette.text.tertiary })}
            >
              {t('ui.none')}
            </Chip>
          )}
          {value.map(option => (
            <Chip key={option} size="sm">
              {option}
            </Chip>
          ))}
        </Box>
      </Box>
      <Popper
        open={open}
        anchorEl={anchorEl}
        placement="bottom-end"
        slotProps={{ root: { style: { zIndex: 100 } } }}
      >
        <ClickAwayListener onClickAway={handleClose}>
          <Box>
            <ConverterPicker
              value={value}
              floatOptions={floatOptions}
              onChange={onChange}
              onReset={onReset}
              onClear={onClear}
            />
          </Box>
        </ClickAwayListener>
      </Popper>
    </>
  );
}
