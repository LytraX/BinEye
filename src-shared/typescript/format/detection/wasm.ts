import type { FormatDetection } from './types';

export interface FormatWasm {
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _bm_detect_formats(pointer: number, size: number, complete: number): number;
  UTF8ToString(pointer: number): string;
}

export function detectFormatsInMemory(
  wasm: FormatWasm,
  bytes: Uint8Array,
  complete = true
): FormatDetection {
  const pointer = wasm._malloc(Math.max(1, bytes.length));
  if (!pointer) throw new Error('The format detector could not allocate its input');
  try {
    wasm.HEAPU8.set(bytes, pointer);
    const result = wasm._bm_detect_formats(pointer, bytes.length, complete ? 1 : 0);
    return JSON.parse(wasm.UTF8ToString(result)) as FormatDetection;
  } finally {
    wasm._free(pointer);
  }
}
