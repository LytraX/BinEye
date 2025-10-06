import { Box, BoxProps } from '@mui/joy';
import { RGBAColor } from '@domain/colors';
import { useBitsStore } from '@/words/stores/bits-store';
import {
  formatHex,
  formatHsl,
  formatLab,
  formatLch,
  formatOklab,
  formatOklch,
  formatRgb,
} from '@utils/color/convert';
import { ColorInput } from './color-input';
import { useColorInfo } from './use-color-info';

interface ColorInfoProps extends Omit<BoxProps, 'color'> {
  index: number;
  color: RGBAColor;
}

export function ColorInfo({ index, color }: ColorInfoProps) {
  const sheetId = useBitsStore(state => state.sheetId);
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
          scrollbarColor: 'rgba(255, 255, 255, 0.5) rgba(255, 255, 255, 0)',
        },
        '&::-webkit-scrollbar': {
          // backgroundColor: '#202022',
          width: 4,
          height: 4,
        },
        '&::-webkit-scrollbar-corner': {
          backgroundColor: '#202022',
        },
        '&::-webkit-scrollbar-thumb': {
          border: `3px solid ${'#202022'}`,
          minHeight: 24,
          borderRadius: 8,
          padding: 0,
          margin: 0,
          backgroundColor: '#585859',
        },
        // Maybe add buttons in the future
        // '&::-webkit-scrollbar-button': {
        //   backgroundColor: foreColor,
        // },
      }}
    >
      {inputDefs.map(({ type, value, hasAlpha }) => (
        <ColorInput
          key={`${sheetId}-color-${type}-${index}`}
          index={index}
          value={value}
          hasAlpha={hasAlpha}
        />
      ))}
    </Box>
  );
}
