/**
 * A new random seed, in hex.
 */
import { randomHex } from '@shared/utils/hex';

export const randomSeed = (): string => randomHex(16);
