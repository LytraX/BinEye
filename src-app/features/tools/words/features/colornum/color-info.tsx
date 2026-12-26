import { Box, BoxProps } from '@mui/joy';
import { RGBAColor } from '@shared/domain/colors';
import { SheetId } from '@shared/tools/words/domain/sheet';
import {
  formatHex,
  formatHsl,
  formatLab,
  formatLch,
  formatOklab,
  formatOklch,
  formatRgb,
} from '@shared/utils/color/convert';
import { ColorInput } from './color-input';
import { useColorInfo } from './use-color-info';
import { themeCssColor } from '@shared/theme/theme';

/** Behind the list and its scrollbar's thumb: the thumb's border is in it, so the thumb is narrower */
const GROUND = themeCssColor('tools.words.colorInfo.ground');

interface ColorInfoProps extends Omit<BoxProps, 'color'> {
  sheetId: SheetId;
  index: number;
  color: RGBAColor;
}

export function ColorInfo({ sheetId, index, color }: ColorInfoProps) {
  const colorInfo = useColorInfo(color);
  const inputDefs = [
    { type: 'HEX', value: formatHex(color, false), hasAlpha: false },
    { type: 'HEXA', value: formatHex(color, true), hasAlpha: true },
    { type: 'RGB', value: formatRgb(color, false), hasAlpha: false },
    { type: 'RGBA', value: formatRgb(color, true), hasAlpha: true },
    { type: 'HSL', value: formatHsl(colorInfo.hsl, false), hasAlpha: false },
    { type: 'HSLA', value: formatHsl(colorInfo.hsl, true), hasAlpha: true },
    { type: 'LAB', value: formatLab(colorInfo.lab, false), hasAlpha: false },
    { type: 'LABA', value: formatLab(colorInfo.lab, true), hasAlpha: true },
    { type: 'LCH', value: formatLch(colorInfo.lch, false), hasAlpha: false },
    { type: 'LCHA', value: formatLch(colorInfo.lch, true), hasAlpha: true },
    { type: 'OKLAB', value: formatOklab(colorInfo.oklab, false), hasAlpha: false },
    { type: 'OKLABA', value: formatOklab(colorInfo.oklab, true), hasAlpha: true },
    { type: 'OKLCH', value: formatOklch(colorInfo.oklch, false), hasAlpha: false },
    { type: 'OKLCHA', value: formatOklch(colorInfo.oklch, true), hasAlpha: true },
  ];

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        maxHeight: 100,
        overflowY: 'hidden',
        scrollbarWidth: 'thin',
        scrollbarColor: 'transparent transparent',
        '&:hover': {
          overflowY: 'scroll',
          scrollbarColor: `${themeCssColor('tools.words.colorInfo.scrollbar')} transparent`,
        },
        '&::-webkit-scrollbar': {
          width: 4,
          height: 4,
        },
        '&::-webkit-scrollbar-corner': {
          backgroundColor: GROUND,
        },
        '&::-webkit-scrollbar-thumb': {
          border: `3px solid ${GROUND}`,
          minHeight: 24,
          borderRadius: 8,
          padding: 0,
          margin: 0,
          backgroundColor: themeCssColor('tools.words.colorInfo.scrollbarThumb'),
        },
      }}
    >
      {inputDefs.map(({ type, value, hasAlpha }) => (
        <ColorInput
          key={`color-${type}-${index}`}
          sheetId={sheetId}
          index={index}
          value={value}
          hasAlpha={hasAlpha}
        />
      ))}
    </Box>
  );
}
