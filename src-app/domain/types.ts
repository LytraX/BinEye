export type BitIntResolution = 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024;

export const BitIntResolutions: BitIntResolution[] = [
  8, 16, 32, 64, 128, 256, 512, 1024,
];

export const BitIntAvailableResolutions: BitIntResolution[] = [
  32, 64, 128, 256, 512, 1024,
];

export type BlockIndex = number;

export type NumberBase = number; // 2 to 64

export type SignMode = 'signed' | 'unsigned';
