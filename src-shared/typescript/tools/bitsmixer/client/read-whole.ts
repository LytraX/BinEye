import { hexToBytes } from '../../../utils/hex';
import type { BmClient } from './client';
import type { BmInputValue } from './types';

/** The most bytes the engine gives of a file or an entry at once: it refuses to give more */
export const PIECE = 64 * 1024;

/**
 * An input value of `size` bytes, read whole without an engine node for it; null when it isn't of
 * that size
 */
export async function readWhole(
  client: Pick<BmClient, 'readInputBytes'>,
  value: BmInputValue,
  size: number,
  signal?: AbortSignal,
  /** What is before them in the value isn't read */
  from = 0
): Promise<Uint8Array | null> {
  if ('hex' in value) {
    const bytes = hexToBytes(value.hex.slice(2 * from));
    return bytes.length === size ? bytes : null;
  }
  if (!('file' in value || 'entry' in value)) return null;
  const bytes = new Uint8Array(size);
  for (let at = 0; at < size; ) {
    signal?.throwIfAborted();
    const part = await client.readInputBytes(value, from + at, Math.min(PIECE, size - at));
    if (!part.length || part.length > size - at) return null;
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}
