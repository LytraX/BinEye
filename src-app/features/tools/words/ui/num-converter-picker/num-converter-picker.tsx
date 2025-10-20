import { useState } from 'react';
import { Box, Button, Chip, Divider } from '@mui/joy';
import { Popper } from '@mui/base/Popper';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { ListOption } from './list-option';
import { ListHeader } from './list-header';

interface NumConverterPickerProps {
  value: string[];
  onChange?: (options: string[]) => void;
  onReset?: () => void;
  onClear?: () => void;
}

export function NumConverterPicker({
  value = [],
  onChange,
  onReset,
  onClear,
}: NumConverterPickerProps) {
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

  const handleOptionToggle = (option: string) => {
    const opts = value.includes(option) ? value.filter(o => o !== option) : [...value, option];
    const newOptions = opts.sort((a, b) => {
      if (b.charAt(0) !== 'A') {
        return -1;
      }
      if (a.charAt(0) !== 'A') {
        return 1;
      }
      const na = a.charCodeAt(0) + parseInt(a.replace(/\D+/g, '') || '0', 10);
      const nb = b.charCodeAt(0) + parseInt(b.replace(/\D+/g, '') || '0', 10);
      return na - nb;
    });

    if (onChange) {
      onChange(newOptions);
    }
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
              None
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
            })}
          >
            <ListHeader>ASCII Alphabet</ListHeader>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(6, 1fr)',
                gap: 0.5,
                mt: 1,
                ':last-child': {
                  mb: 1,
                },
              }}
            >
              {Array.from({ length: 63 }).map((_, i) => {
                const option = `A${i + 2}`;
                const selected = value.includes(option);

                return (
                  <ListOption
                    key={`num-converter-option-A${i}`}
                    sx={{ width: '100%' }}
                    variant={selected ? 'soft' : 'outlined'}
                    color={selected ? 'success' : 'neutral'}
                    onClick={() => handleOptionToggle(option)}
                  >
                    {option}
                  </ListOption>
                );
              })}
            </Box>
            <ListHeader>Arithmetic</ListHeader>
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: 0.5,
                mt: 1,
                mb: 1,
              }}
            >
              {['FLOAT'].map(option => {
                const selected = value.includes(option);

                return (
                  <ListOption
                    key={`num-converter-option-numeric-${option}`}
                    variant={selected ? 'soft' : 'outlined'}
                    color={selected ? 'success' : 'neutral'}
                    onClick={() => handleOptionToggle(option)}
                  >
                    {option}
                  </ListOption>
                );
              })}
            </Box>
            {Boolean(onReset || onClear) && (
              <>
                <Divider />
                <Box
                  sx={{
                    display: 'flex',
                    gap: 0.5,
                    my: 1,
                    '& button': {
                      px: 1,
                      py: 0.5,
                      fontSize: '0.75rem',
                      fontWeight: 'normal',
                      lineHeight: 1,
                      minHeight: 'unset',
                    },
                  }}
                >
                  {onReset && (
                    <Button size="sm" variant="outlined" onClick={onReset}>
                      Reset
                    </Button>
                  )}
                  {onClear && (
                    <Button size="sm" variant="outlined" onClick={onClear}>
                      Clear
                    </Button>
                  )}
                </Box>
              </>
            )}
          </Box>
        </ClickAwayListener>
      </Popper>
    </>
  );
}
