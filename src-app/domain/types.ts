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

export const ColorTypes = {
  RGBA: 'RGBA',
} as const;

export type ColorTypeName = keyof typeof ColorTypes;
export type ColorType = (typeof ColorTypes)[ColorTypeName];

export const BlockTypes = {
  Integer: 'integer',
  Float: 'float',
  Color32: 'color32',
} as const;

export type BlockTypeName = keyof typeof BlockTypes;
export type BlockType = (typeof BlockTypes)[BlockTypeName];

export type BlockIndex = number;

export type NumberBase = number; // 2 to 64

export type SignMode = 'signed' | 'unsigned';

export type BitnumOperations =
  | 'all'
  | 'none'
  | 'random'
  | 'bitwise-not'
  | 'shift-left'
  | 'shift-right'
  | 'shift-right-unsigned';
