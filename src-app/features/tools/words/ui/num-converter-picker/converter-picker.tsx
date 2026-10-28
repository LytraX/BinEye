import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Button, Divider } from '@mui/joy';
import { ListHeader } from './list-header';
import { OptionItem } from './option-item';
import { NumConverterPickerProps } from './types';

interface ConverterPickerProps extends NumConverterPickerProps {
  inline?: boolean;
  itemsPerRow?: number;
  maxWidth?: number | string;
}

const ASCII_OPTIONS = Array.from({ length: 63 }, (_, i) => `A${i + 2}`);
const ARITHMETIC_OPTIONS = ['FLOAT'];

const OPTION_SX = { width: '100%' };

export function ConverterPicker({
  inline = false,
  itemsPerRow = 6,
  maxWidth = 240,
  value = [],
  onChange,
  onReset,
  onClear,
}: ConverterPickerProps) {
  const { t } = useTranslation();

  const valueSet = useMemo(() => new Set(value), [value]);

  const handleOptionToggle = useCallback(
    (option: string) => {
      const opts = valueSet.has(option) ? value.filter(o => o !== option) : [...value, option];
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
    },
    [value, valueSet, onChange]
  );

  return (
    <Box
      sx={theme => ({
        boxShadow: inline ? 'none' : theme.shadow.xs,
        borderRadius: inline ? 0 : theme.radius.sm,
        border: inline ? 'none' : '1px solid',
        borderColor: inline ? 'transparent' : theme.vars.palette.neutral.outlinedBorder,
        backgroundColor: inline ? 'transparent' : theme.vars.palette.background.surface,
        minWidth: 160,
        maxWidth,
        px: inline ? 0 : 1,
      })}
    >
      <ListHeader>{t('tools.words.converters.asciiAlphabet')}</ListHeader>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: `repeat(${itemsPerRow}, 1fr)`,
          gap: 0.5,
          mt: 1,
          ':last-child': {
            mb: 1,
          },
        }}
      >
        {ASCII_OPTIONS.map(option => (
          <OptionItem
            key={option}
            option={option}
            selected={valueSet.has(option)}
            onToggle={handleOptionToggle}
            sx={OPTION_SX}
          />
        ))}
      </Box>
      <ListHeader>{t('tools.words.converters.arithmetic')}</ListHeader>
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
        {ARITHMETIC_OPTIONS.map(option => (
          <OptionItem
            key={option}
            option={option}
            selected={valueSet.has(option)}
            onToggle={handleOptionToggle}
          />
        ))}
      </Box>
      {Boolean(onReset || onClear) && (
        <>
          <Divider />
          <Box
            sx={{
              display: 'flex',
              gap: 0.5,
              mt: 1,
              mb: inline ? 0 : 1,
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
                {t('ui.reset')}
              </Button>
            )}
            {onClear && (
              <Button size="sm" variant="outlined" onClick={onClear}>
                {t('ui.clear')}
              </Button>
            )}
          </Box>
        </>
      )}
    </Box>
  );
}
