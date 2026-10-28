export type DataAttributes = Partial<Record<`data-${string}`, string | number | boolean>>;

export type FSB_ERROR_USER_CANCELLED = 'user-cancelled';
export type FSB_ERROR_INVALID_ARGUMENTS = 'invalid-arguments';
export type FSB_ERROR_FILE_NOT_FOUND = 'file-not-found';
export type FSB_ERROR_FILE_READ_FAILED = 'file-read-failed';
export type FSB_ERROR_FILE_WRITE_FAILED = 'file-write-failed';
export type FSB_ERROR_UNSUPPORTED_PLATFORM = 'unsupported-platform';

export const OsPlatforms = {
  Windows: 'windows',
  MacOS: 'macos',
  Linux: 'linux',
  Android: 'android',
  iOS: 'ios',
  Unknown: 'unknown',
} as const;

export type OsPlatform = (typeof OsPlatforms)[keyof typeof OsPlatforms];

export const PlatformArchitectures = {
  X64: 'x64',
  X86: 'x86',
  Arm64: 'arm64',
  Arm: 'arm',
  Riscv64: 'riscv64',
  Riscv32: 'riscv32',
  Unknown: 'unknown',
} as const;

export type PlatformArchitecture =
  (typeof PlatformArchitectures)[keyof typeof PlatformArchitectures];
