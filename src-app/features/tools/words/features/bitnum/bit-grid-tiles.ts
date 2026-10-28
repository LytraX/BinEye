/**
 * The layout of a bit grid canvas: cell edges, and the tiles a grid wider than one canvas's
 * backing store is split into. See docs/en/architecture/sheets/bits/BITS_SHEET.md#integer-block.
 */
import { MAX_BACKING_SIZE } from '@ui/canvas/canvas-scale';

/** A tile: cells `from` to `to - 1` (left to right, most significant first) */
export interface GridTile {
  from: number;
  to: number;
}

/**
 * The x of each cell edge in CSS px, `cells + 1` integers from 0 to `totalWidth`: every cell
 * `floor(totalWidth / cells)` wide, the remainder spread one px each over the first cells
 */
export function cellEdges(totalWidth: number, cells: number): number[] {
  const edges: number[] = new Array(cells + 1);
  edges[0] = 0;
  const baseWidth = Math.floor(totalWidth / cells);
  let remainder = totalWidth - baseWidth * cells;

  for (let i = 0; i < cells; i++) {
    const extra = remainder > 0 ? 1 : 0;

    if (remainder > 0) {
      remainder--;
    }

    edges[i + 1] = edges[i] + baseWidth + extra;
  }

  edges[cells] = totalWidth;
  return edges;
}

/**
 * The grid's drawn width in CSS px for its container's border-box width (`clientWidth`): a whole
 * number of px, one less than the box
 */
export function gridTotalWidth(boxWidth: number): number {
  return Math.max(0, Math.round(boxWidth) - 1);
}

/**
 * The tiles a grid needs at its block's minimum width (the block's right border off), so a grid
 * mounts with its canvases. A block wider than its minimum may need more; the grid adds them then.
 */
export function estimatedTileCount(blockMinWidth: number, cells: number, scale: number): number {
  return gridTiles(cellEdges(gridTotalWidth(blockMinWidth - 1), cells), scale).length;
}

/**
 * Split the cells into tiles of at most `MAX_BACKING_SIZE` device px each at `scale`, breaking at
 * cell edges, so each tile renders at full scale. One tile when the grid fits. A cell wider than
 * the limit gets a tile of its own (rendered below `scale`).
 */
export function gridTiles(edges: number[], scale: number): GridTile[] {
  const cells = edges.length - 1;
  const maxWidth = MAX_BACKING_SIZE / scale;
  const tiles: GridTile[] = [];
  let from = 0;

  while (from < cells) {
    let to = from + 1;

    while (to < cells && edges[to + 1] - edges[from] <= maxWidth) {
      to++;
    }

    tiles.push({ from, to });
    from = to;
  }

  return tiles.length > 0 ? tiles : [{ from: 0, to: cells }];
}
