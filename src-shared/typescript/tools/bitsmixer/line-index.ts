/**
 * A text's line index (`text.lines.index`, `bytes.lines.index`): the newlines in each block of the
 * value, a 32-bit count each
 */

/** The bytes of a block the index counts in */
export const BLOCK = 64 * 1024;
/** Blocks one request counts: 1024 blocks of 64 KiB, 64 MiB of the value */
export const INDEX_CHUNK = 1024;
