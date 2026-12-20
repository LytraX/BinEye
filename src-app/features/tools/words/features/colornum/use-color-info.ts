import {
  HSLAColor,
  HWBAColor,
  LABAColor,
  LCHAColor,
  OKLABAColor,
  OKLCHAColor,
  RGBAColor,
} from '@shared/domain/colors';
import {
  rgbToHsla,
  rgbToHwba,
  rgbToLaba,
  rgbToLcha,
  rgbToOklaba,
  rgbToOklcha,
} from '@shared/utils/color/convert';
import { useMemo } from 'react';

export interface ColorInfo {
  rgb: RGBAColor;
  hsl: HSLAColor;
  hwb: HWBAColor;
  lab: LABAColor;
  lch: LCHAColor;
  oklab: OKLABAColor;
  oklch: OKLCHAColor;
}

export function useColorInfo({ r, g, b, a, alpha }: RGBAColor): ColorInfo {
  return useMemo(() => {
    return {
      rgb: { r, g, b, a, alpha },
      hsl: rgbToHsla(r, g, b, alpha),
      hwb: rgbToHwba(r, g, b, alpha),
      lab: rgbToLaba(r, g, b, alpha),
      lch: rgbToLcha(r, g, b, alpha),
      oklab: rgbToOklaba(r, g, b, alpha),
      oklch: rgbToOklcha(r, g, b, alpha),
    };
  }, [r, g, b, a, alpha]);
}
