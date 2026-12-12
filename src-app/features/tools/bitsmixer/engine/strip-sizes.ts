/**
 * How much of a value a result strip reads, keeps and shows.
 */

/** The window a result strip reads (bitsmixer-nodes.md 4.1) */
export const STRIP_WINDOW = 64 * 1024;
/** How many bytes the strip shows as hex */
export const STRIP_BYTES = 16;
/** How many bytes a result keeps: a `text` value's strip shows its first line from them, and a
 * number value is whole in them, up to 1024 bits (4 bytes of head and 128) */
export const HEAD_BYTES = 132;
/** A strip's priority: below what a monitor shows on screen */
export const STRIP_PRIORITY = 1;
