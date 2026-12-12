/**
 * A new random seed, in hex.
 */
import { bytesToHex } from '@shared/utils/hex';

export function randomSeed(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return bytesToHex(b);
}
