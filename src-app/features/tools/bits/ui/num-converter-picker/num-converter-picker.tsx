import { useState } from 'react';
import { Box } from '@mui/joy';
import { Popper } from '@mui/base/Popper';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Option } from './option';
import { ListOption } from './list-option';
import { ListHeader } from './list-header';

interface NumConverterPickerProps {
  defaultValue?: string[];
  onChange?: (options: string[]) => void;
}

export function NumConverterPicker({ defaultValue = [], onChange }: NumConverterPickerProps) {
  const [options, setOptions] = useState<string[]>(defaultValue);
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
    setOptions(prevOptions => {
      const opts = prevOptions.includes(option)
        ? prevOptions.filter(o => o !== option)
        : [...prevOptions, option];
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

      return newOptions;
    });
  };

  return (
    <>
      <Box
        onClick={handleClick}
        sx={theme => ({
          // display: 'flex',
          flexDirection: 'row',
          // p: 0.5,
          pt: 0.5,
          pl: 0.5,
          // gap: 0.5,
          flexWrap: 'wrap',
          // alignSelf: 'stretch',
          boxShadow: theme.shadow.xs,
          borderRadius: theme.radius.sm,
          border: '1px solid',
          borderColor: theme.vars.palette.neutral.outlinedBorder,
          backgroundColor: theme.vars.palette.background.surface,
          minWidth: 160,
          maxWidth: 240,
          // minHeight: '2rem',
          overflow: 'hidden',
          lineClamp: 2,
          display: '-webkit-box',
          // lineHeight: 'normal',
          lineHeight: '0.675rem',
          whiteSpace: 'normal',
          wordBreak: 'break-word',
          WebkitBoxOrient: 'vertical',
          WebkitLineClamp: 2,
        })}
      >
        {options.length === 0 && (
          <Option
            variant="plain"
            color="neutral"
            sx={theme => ({ mt: 0.1, color: theme.palette.text.tertiary })}
          >
            None
          </Option>
        )}
        {options.map(option => (
          <Option key={option}>{option}</Option>
        ))}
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
                const selected = options.includes(option);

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
                const selected = options.includes(option);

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
          </Box>
        </ClickAwayListener>
      </Popper>
    </>
  );
}
