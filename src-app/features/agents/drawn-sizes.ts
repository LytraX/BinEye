/** The sizes a sheet's nodes are drawn with now, for the places an agent's nodes are given */
import type { DocumentCopy } from '@shared/mcp/app/messages';

/** By the sheet's id; null where none of its nodes is drawn */
export function drawnSizes(
  sheet: string,
  nodes: readonly { id: string }[]
): DocumentCopy['sizes'] | null {
  const sizes: Record<string, [number, number]> = {};
  for (const { id } of nodes) {
    const drawn = document.getElementById(`calc-node-${id}`);
    if (drawn?.offsetWidth && drawn.offsetHeight)
      sizes[id] = [drawn.offsetWidth, drawn.offsetHeight];
  }
  return Object.keys(sizes).length ? { [sheet]: sizes } : null;
}
