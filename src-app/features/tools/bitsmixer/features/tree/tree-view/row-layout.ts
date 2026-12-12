/**
 * The sizes of the Tree view's rows.
 */

export const TREE_ROW_HEIGHT = 20;
const PAD_TOP = 3;
export const INDENT = 14;

export function treeRowsFor(height: number): number {
  return Math.max(1, Math.floor((height - PAD_TOP) / TREE_ROW_HEIGHT));
}
