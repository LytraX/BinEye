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
