export const ColorRGBAByteIndexesBE = {
  R: 0,
  G: 1,
  B: 2,
  A: 3,
} as const;

export type ColorRGBAByteIndexBEName = keyof typeof ColorRGBAByteIndexesBE;
export type ColorRGBAByteIndexBE = (typeof ColorRGBAByteIndexesBE)[ColorRGBAByteIndexBEName];

export interface AlphaColor {
  alpha: number; // 0-1
}

export interface RGBColor {
  r: number;
  g: number;
  b: number;
}

export interface RGBAColor extends RGBColor, AlphaColor {
  a: number; // 0-255
}

export interface HSLColor {
  h: number; // 0-360
  s: number; // 0-100
  l: number; // 0-100
}

export interface HSLAColor extends HSLColor, AlphaColor {}

export interface HWBColor {
  h: number; // 0-360
  w: number; // 0-100
  b: number; // 0-100
}

export interface HWBAColor extends HWBColor, AlphaColor {}

export interface LABColor {
  l: number; // 0-100
  a: number; // roughly -125 to +125
  b: number; // roughly -125 to +125
}

export interface LABAColor extends LABColor, AlphaColor {}

export interface LCHColor {
  l: number; // 0-100
  c: number; // 0-150+
  h: number; // 0-360
}

export interface LCHAColor extends LCHColor, AlphaColor {}

export interface XYZColor {
  x: number;
  y: number;
  z: number;
}

export interface OKLABColor {
  l: number; // 0-1
  a: number; // roughly -0.4 to +0.4
  b: number; // roughly -0.4 to +0.4
}

export interface OKLABAColor extends OKLABColor, AlphaColor {}

export interface OKLCHColor {
  l: number; // 0-1
  c: number; // 0-0.4+
  h: number; // 0-360
}

export interface OKLCHAColor extends OKLCHColor, AlphaColor {}

export const CssColorViewTypes = {
  HEX: 'HEX',
  HEXA: 'HEXA',
  RGB: 'RGB',
  RGBA: 'RGBA',
  HSL: 'HSL',
  HSLA: 'HSLA',
  LCH: 'LCH',
  LCHA: 'LCHA',
  LAB: 'LAB',
  LABA: 'LABA',
  HWB: 'HWB',
  HWBA: 'HWBA',
  OKLCH: 'OKLCH',
  OKLCHA: 'OKLCHA',
  OKLAB: 'OKLAB',
  OKLABA: 'OKLABA',
} as const;

export type CssColorViewTypeName = keyof typeof CssColorViewTypes;
export type CssColorViewType = (typeof CssColorViewTypes)[CssColorViewTypeName];
