export type BitIntResolution = 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024;

export const BitIntResolutions: BitIntResolution[] = [8, 16, 32, 64, 128, 256, 512, 1024];

export const BitIntAvailableResolutions: BitIntResolution[] = [32, 64, 128, 256, 512, 1024];

export type BitColorResolution = 32;

export const ColorRGBAParts = {
  Red: 'red',
  Green: 'green',
  Blue: 'blue',
  Alpha: 'alpha',
} as const;

export type ColorRGBAPartName = keyof typeof ColorRGBAParts;
export type ColorRGBAPart = (typeof ColorRGBAParts)[ColorRGBAPartName];

export const ColorRGBAByteIndexesBE = {
  R: 0,
  G: 1,
  B: 2,
  A: 3,
} as const;

export type ColorRGBAByteIndexBEName = keyof typeof ColorRGBAByteIndexesBE;
export type ColorRGBAByteIndexBE = (typeof ColorRGBAByteIndexesBE)[ColorRGBAByteIndexBEName];

export const ColorTypes = {
  RGBA: 'RGBA',
} as const;

export type ColorTypeName = keyof typeof ColorTypes;
export type ColorType = (typeof ColorTypes)[ColorTypeName];

export const BlockTypes = {
  Integer: 'integer',
  Color32: 'color32',
} as const;

export type BlockTypeName = keyof typeof BlockTypes;
export type BlockType = (typeof BlockTypes)[BlockTypeName];

export type BlockIndex = number;

export type NumberBase = number; // 2 to 64

export type SignMode = 'signed' | 'unsigned';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface RGBA extends RGB {
  a: number;
}
