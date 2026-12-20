import {
  HSLAColor,
  HSLColor,
  HWBAColor,
  HWBColor,
  LABAColor,
  LCHAColor,
  OKLABAColor,
  OKLCHAColor,
  RGBAColor,
  RGBColor,
  XYZColor,
} from '@shared/domain/colors';
import { CssColorViewType, CssColorViewTypes } from '@shared/domain/css-colors';

// Utility functions
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function roundTo(value: number, decimals: number): number {
  return Math.round(value * Math.pow(10, decimals)) / Math.pow(10, decimals);
}

// RGB to Linear RGB (remove gamma correction)
export function rgbToLinear(r: number, g: number, b: number): { r: number; g: number; b: number } {
  const toLinear = (c: number): number => {
    c = c / 255.0;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };

  return {
    r: toLinear(r),
    g: toLinear(g),
    b: toLinear(b),
  };
}

// Linear RGB to XYZ (D65 illuminant, sRGB primaries)
export function linearRgbToXyz(r: number, g: number, b: number): XYZColor {
  // sRGB to XYZ matrix (D65)
  const x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;

  return { x, y, z };
}

// XYZ to LAB
export function xyzToLab(x: number, y: number, z: number): { l: number; a: number; b: number } {
  // D65 reference white
  const xn = 0.95047;
  const yn = 1.0;
  const zn = 1.08883;

  x = x / xn;
  y = y / yn;
  z = z / zn;

  const fx = x > 0.008856 ? Math.pow(x, 1 / 3) : 7.787 * x + 16 / 116;
  const fy = y > 0.008856 ? Math.pow(y, 1 / 3) : 7.787 * y + 16 / 116;
  const fz = z > 0.008856 ? Math.pow(z, 1 / 3) : 7.787 * z + 16 / 116;

  const l = 116 * fy - 16;
  const a = 500 * (fx - fy);
  const b = 200 * (fy - fz);

  return { l, a, b };
}

// LAB to LCH
export function labToLch(l: number, a: number, b: number): { l: number; c: number; h: number } {
  const c = Math.sqrt(a * a + b * b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;

  return { l, c, h };
}

// XYZ to OKLAB (more complex transformation)
export function xyzToOklab(x: number, y: number, z: number): { l: number; a: number; b: number } {
  // XYZ to LMS matrix
  const l = x * 0.8189330101 + y * 0.3618667424 + z * -0.1288597137;
  const m = x * 0.0329845436 + y * 0.9293118715 + z * 0.0361456387;
  const s = x * 0.0482003018 + y * 0.2643662691 + z * 0.633851707;

  // Apply cube root
  const l_ = Math.sign(l) * Math.pow(Math.abs(l), 1 / 3);
  const m_ = Math.sign(m) * Math.pow(Math.abs(m), 1 / 3);
  const s_ = Math.sign(s) * Math.pow(Math.abs(s), 1 / 3);

  // LMS to OKLAB matrix
  const L = l_ * 0.2104542553 + m_ * 0.793617785 + s_ * -0.0040720468;
  const a = l_ * 1.9779984951 + m_ * -2.428592205 + s_ * 0.4505937099;
  const b = l_ * 0.0259040371 + m_ * 0.7827717662 + s_ * -0.808675766;

  return { l: L, a, b };
}

// OKLAB to OKLCH
export function oklabToOklch(l: number, a: number, b: number): { l: number; c: number; h: number } {
  const c = Math.sqrt(a * a + b * b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;

  return { l, c, h };
}
export function rgbToHsl(r: number, g: number, b: number): HSLColor {
  r /= 255;
  g /= 255;
  b /= 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const diff = max - min;

  let h: number, s: number;
  const l = (max + min) / 2;

  if (diff === 0) {
    h = s = 0; // achromatic
  } else {
    s = l > 0.5 ? diff / (2 - max - min) : diff / (max + min);

    switch (max) {
      case r:
        h = (g - b) / diff + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / diff + 2;
        break;
      case b:
        h = (r - g) / diff + 4;
        break;
      default:
        h = 0;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

// RGB to HWB conversion
export function rgbToHwb(r: number, g: number, b: number): HWBColor {
  const hsl = rgbToHsl(r, g, b);

  r /= 255;
  g /= 255;
  b /= 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);

  const w = min * 100;
  const bl = (1 - max) * 100;

  return {
    h: hsl.h,
    w: Math.round(w),
    b: Math.round(bl),
  };
}

// Main conversion functions
export function rgbToRgba(r: number, g: number, b: number, a: number): RGBAColor {
  return {
    r: clamp(Math.round(r), 0, 255),
    g: clamp(Math.round(g), 0, 255),
    b: clamp(Math.round(b), 0, 255),
    a: clamp(Math.round(a), 0, 255),
    alpha: clamp(a, 0, 1),
  };
}

export function rgbToHsla(r: number, g: number, b: number, a: number): HSLAColor {
  const hsl = rgbToHsl(r, g, b);
  return {
    h: hsl.h,
    s: hsl.s,
    l: hsl.l,
    alpha: clamp(a, 0, 1),
  };
}

export function rgbToHwba(r: number, g: number, b: number, a: number): HWBAColor {
  const hwb = rgbToHwb(r, g, b);
  return {
    h: hwb.h,
    w: hwb.w,
    b: hwb.b,
    alpha: clamp(a, 0, 1),
  };
}

export function rgbToLaba(r: number, g: number, b: number, a: number): LABAColor {
  const linear = rgbToLinear(r, g, b);
  const xyz = linearRgbToXyz(linear.r, linear.g, linear.b);
  const lab = xyzToLab(xyz.x, xyz.y, xyz.z);

  return {
    l: roundTo(lab.l, 2),
    a: roundTo(lab.a, 2),
    b: roundTo(lab.b, 2),
    alpha: clamp(a, 0, 1),
  };
}

export function rgbToLcha(r: number, g: number, b: number, a: number): LCHAColor {
  const linear = rgbToLinear(r, g, b);
  const xyz = linearRgbToXyz(linear.r, linear.g, linear.b);
  const lab = xyzToLab(xyz.x, xyz.y, xyz.z);
  const lch = labToLch(lab.l, lab.a, lab.b);

  return {
    l: roundTo(lch.l, 2),
    c: roundTo(lch.c, 2),
    h: roundTo(lch.h, 1),
    alpha: clamp(a, 0, 1),
  };
}

export function rgbToOklaba(r: number, g: number, b: number, a: number): OKLABAColor {
  const linear = rgbToLinear(r, g, b);
  const xyz = linearRgbToXyz(linear.r, linear.g, linear.b);
  const oklab = xyzToOklab(xyz.x, xyz.y, xyz.z);

  return {
    l: roundTo(oklab.l, 4),
    a: roundTo(oklab.a, 4),
    b: roundTo(oklab.b, 4),
    alpha: clamp(a, 0, 1),
  };
}

export function rgbToOklcha(r: number, g: number, b: number, a: number): OKLCHAColor {
  const linear = rgbToLinear(r, g, b);
  const xyz = linearRgbToXyz(linear.r, linear.g, linear.b);
  const oklab = xyzToOklab(xyz.x, xyz.y, xyz.z);
  const oklch = oklabToOklch(oklab.l, oklab.a, oklab.b);

  return {
    l: roundTo(oklch.l, 4),
    c: roundTo(oklch.c, 4),
    h: roundTo(oklch.h, 1),
    alpha: clamp(a, 0, 1),
  };
}

// Hex conversion functions
export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number): string => {
    const hex = Math.round(clamp(n, 0, 255)).toString(16);
    return hex.length === 1 ? '0' + hex : hex;
  };

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHexa(r: number, g: number, b: number, a: number): string {
  const hex = rgbToHex(r, g, b);
  const alphaHex = Math.round(clamp(a, 0, 255)).toString(16);
  return hex + (alphaHex.length === 1 ? '0' + alphaHex : alphaHex);
}

// CSS string formatters
export function formatHex(color: RGBAColor, applyAlpha: boolean): string {
  if (applyAlpha && color.a) {
    return rgbToHexa(color.r, color.g, color.b, color.a);
  }
  return rgbToHex(color.r, color.g, color.b);
}

export function formatRgb(color: RGBAColor, applyAlpha: boolean): string {
  if (applyAlpha && color.alpha) {
    return `rgb(${color.r} ${color.g} ${color.b} / ${roundTo(color.alpha, 3)})`;
  }
  return `rgb(${color.r} ${color.g} ${color.b})`;
}

export function formatHsl(color: HSLAColor, applyAlpha: boolean): string {
  if (applyAlpha && color.alpha) {
    return `hsl(${color.h} ${color.s}% ${color.l}% / ${roundTo(color.alpha, 3)})`;
  }
  return `hsl(${color.h} ${color.s}% ${color.l}%)`;
}

export function formatHwb(color: HWBAColor, applyAlpha: boolean): string {
  if (applyAlpha && color.alpha) {
    return `hwb(${color.h} ${color.w}% ${color.b}% / ${roundTo(color.alpha, 3)})`;
  }
  return `hwb(${color.h} ${color.w}% ${color.b}%)`;
}

export function formatLab(color: LABAColor, applyAlpha: boolean): string {
  if (applyAlpha && color.alpha) {
    return `lab(${color.l}% ${color.a} ${color.b} / ${roundTo(color.alpha, 3)})`;
  }
  return `lab(${color.l}% ${color.a} ${color.b})`;
}

export function formatLch(color: LCHAColor, applyAlpha: boolean): string {
  if (applyAlpha && color.alpha) {
    return `lch(${color.l}% ${color.c} ${color.h} / ${roundTo(color.alpha, 3)})`;
  }
  return `lch(${color.l}% ${color.c} ${color.h})`;
}

export function formatOklab(color: OKLABAColor, applyAlpha: boolean): string {
  if (applyAlpha && color.alpha) {
    return `oklab(${roundTo(color.l, 3)} ${roundTo(color.a, 3)} ${roundTo(color.b, 3)} / ${roundTo(color.alpha, 3)})`;
  }
  return `oklab(${roundTo(color.l, 3)} ${roundTo(color.a, 3)} ${roundTo(color.b, 3)})`;
}

export function formatOklch(color: OKLCHAColor, applyAlpha: boolean): string {
  if (applyAlpha && color.alpha) {
    return `oklch(${roundTo(color.l, 3)} ${roundTo(color.c, 3)} ${roundTo(color.h, 1)}deg / ${roundTo(color.alpha, 3)})`;
  }
  return `oklch(${roundTo(color.l, 3)} ${roundTo(color.c, 3)} ${roundTo(color.h, 1)}deg)`;
}

// Reverse conversion functions (color space to RGB)

// HSL to RGB
export function hslToRgb(h: number, s: number, l: number): RGBColor {
  h = h / 360;
  s = s / 100;
  l = l / 100;

  const hue2rgb = (p: number, q: number, t: number): number => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };

  let r: number, g: number, b: number;

  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }

  return {
    r: Math.round(r * 255),
    g: Math.round(g * 255),
    b: Math.round(b * 255),
  };
}

// HWB to RGB
export function hwbToRgb(h: number, w: number, b: number): RGBColor {
  h = h / 360;
  w = w / 100;
  b = b / 100;

  if (w + b >= 1) {
    const gray = Math.round((255 * w) / (w + b));
    return { r: gray, g: gray, b: gray };
  }

  // Convert to HSV first, then to RGB
  const v = 1 - b;
  const s = w >= v ? 0 : (v - w) / v;

  // HSV to RGB
  const c = v * s;
  const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
  const m = v - c;

  let r: number, g: number, bl: number;

  if (h < 1 / 6) {
    r = c;
    g = x;
    bl = 0;
  } else if (h < 2 / 6) {
    r = x;
    g = c;
    bl = 0;
  } else if (h < 3 / 6) {
    r = 0;
    g = c;
    bl = x;
  } else if (h < 4 / 6) {
    r = 0;
    g = x;
    bl = c;
  } else if (h < 5 / 6) {
    r = x;
    g = 0;
    bl = c;
  } else {
    r = c;
    g = 0;
    bl = x;
  }

  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((bl + m) * 255),
  };
}

// LAB to RGB (via XYZ)
export function labToRgb(l: number, a: number, b: number): RGBColor {
  // LAB to XYZ
  const fy = (l + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const xyz = {
    x: fx > 0.206893 ? Math.pow(fx, 3) : (fx - 16 / 116) / 7.787,
    y: fy > 0.206893 ? Math.pow(fy, 3) : (fy - 16 / 116) / 7.787,
    z: fz > 0.206893 ? Math.pow(fz, 3) : (fz - 16 / 116) / 7.787,
  };

  // Multiply by D65 reference white
  xyz.x *= 0.95047;
  xyz.y *= 1.0;
  xyz.z *= 1.08883;

  return xyzToRgb(xyz.x, xyz.y, xyz.z);
}

// LCH to RGB (via LAB)
export function lchToRgb(l: number, c: number, h: number): RGBColor {
  const hRad = (h * Math.PI) / 180;
  const a = c * Math.cos(hRad);
  const b = c * Math.sin(hRad);
  return labToRgb(l, a, b);
}

// XYZ to RGB
export function xyzToRgb(x: number, y: number, z: number): RGBColor {
  // XYZ to Linear RGB matrix (sRGB)
  let r = x * 3.2404542 + y * -1.5371385 + z * -0.4985314;
  let g = x * -0.969266 + y * 1.8760108 + z * 0.041556;
  let b = x * 0.0556434 + y * -0.2040259 + z * 1.0572252;

  // Apply gamma correction
  const toGamma = (c: number): number => {
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  };

  r = toGamma(r);
  g = toGamma(g);
  b = toGamma(b);

  return {
    r: clamp(Math.round(r * 255), 0, 255),
    g: clamp(Math.round(g * 255), 0, 255),
    b: clamp(Math.round(b * 255), 0, 255),
  };
}

// OKLAB to RGB (via XYZ)
export function oklabToRgb(l: number, a: number, b: number): RGBColor {
  // OKLAB to LMS
  const l_ = l + a * 0.3963377774 + b * 0.2158037573;
  const m_ = l - a * 0.1055613458 - b * 0.0638541728;
  const s_ = l - a * 0.0894841775 - b * 1.291485548;

  // Cube the values
  const lCubed = l_ * l_ * l_;
  const mCubed = m_ * m_ * m_;
  const sCubed = s_ * s_ * s_;

  // LMS to XYZ
  const x = lCubed * 1.2268798733 + mCubed * -0.5578149965 + sCubed * 0.2813910456;
  const y = lCubed * -0.0405757452 + mCubed * 1.1122868293 + sCubed * -0.0717110677;
  const z = lCubed * -0.0763812845 + mCubed * -0.4214933239 + sCubed * 1.5869240244;

  return xyzToRgb(x, y, z);
}

// OKLCH to RGB (via OKLAB)
export function oklchToRgb(l: number, c: number, h: number): RGBColor {
  const hRad = (h * Math.PI) / 180;
  const a = c * Math.cos(hRad);
  const b = c * Math.sin(hRad);
  return oklabToRgb(l, a, b);
}

// Main conversion function - converts any color to RGB
export function convertToRgb(type: CssColorViewType, value: number[]): RGBColor {
  let rgb: RGBColor;

  switch (type) {
    case CssColorViewTypes.RGB:
    case CssColorViewTypes.RGBA:
    case CssColorViewTypes.HEX:
    case CssColorViewTypes.HEXA: {
      const [r, g, b] = value;
      rgb = { r, g, b };
      break;
    }
    case CssColorViewTypes.HSL:
    case CssColorViewTypes.HSLA: {
      const [h, s, l] = value;
      rgb = hslToRgb(h, s, l);
      break;
    }
    case CssColorViewTypes.HWB:
    case CssColorViewTypes.HWBA: {
      const [h, w, b] = value;
      rgb = hwbToRgb(h, w, b);
      break;
    }
    case CssColorViewTypes.LAB:
    case CssColorViewTypes.LABA: {
      const [l, a, b] = value;
      rgb = labToRgb(l, a, b);
      break;
    }
    case CssColorViewTypes.LCH:
    case CssColorViewTypes.LCHA: {
      const [l, c, h] = value;
      rgb = lchToRgb(l, c, h);
      break;
    }
    case CssColorViewTypes.OKLAB:
    case CssColorViewTypes.OKLABA: {
      const [l, a, b] = value;
      rgb = oklabToRgb(l, a, b);
      break;
    }
    case CssColorViewTypes.OKLCH:
    case CssColorViewTypes.OKLCHA: {
      const [l, c, h] = value;
      rgb = oklchToRgb(l, c, h);
      break;
    }
    default:
      throw new Error(`Unsupported color type: ${type as string}`);
  }

  return {
    r: clamp(Math.round(rgb.r), 0, 255),
    g: clamp(Math.round(rgb.g), 0, 255),
    b: clamp(Math.round(rgb.b), 0, 255),
  };
}
