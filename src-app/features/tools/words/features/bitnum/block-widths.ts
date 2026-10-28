/**
 * Minimum widths of the bits sheet's blocks. Every row of a sheet has the same minimum width,
 * resolution / 8 × `BYTE_MIN_WIDTH`, and a row that scrolls has every block at its minimum, so the
 * blocks' positions are known without measuring (minimaps, row windows).
 */

/** Minimum width of a byte of a block in CSS px (a colour block's byte column too) */
export const BYTE_MIN_WIDTH = 140;

/** An integer block's minimum width, border included */
export const blockMinWidth = (bits: number) => (bits / 8) * BYTE_MIN_WIDTH;
