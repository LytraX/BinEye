/**
 * Shared types for anchor-based positioning of connection dots
 */

export type PositionMode = 'relative' | 'anchor';
export type AnchorAlign = 'left' | 'right' | 'center';
export type AnchorVerticalAlign = 'top' | 'bottom' | 'center';

export interface AnchorOffset {
  x?: number;
  y?: number;
}

export interface AnchorPositioning {
  positionMode?: PositionMode;
  anchorId?: string;
  /**
   * Horizontal alignment for anchor-based positioning.
   * - If undefined/null: uses fallback x position (relative positioning)
   * - If defined: uses anchor element's position
   */
  anchorAlign?: AnchorAlign | null;
  /**
   * Vertical alignment for anchor-based positioning.
   * - If undefined/null: uses fallback y position (relative positioning)
   * - If defined: uses anchor element's position
   */
  anchorVerticalAlign?: AnchorVerticalAlign | null;
  anchorOffset?: AnchorOffset;
}
