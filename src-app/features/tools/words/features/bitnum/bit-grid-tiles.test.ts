import { MAX_BACKING_SIZE } from '@ui/canvas/canvas-scale';
import { cellEdges, gridTiles } from './bit-grid-tiles';

describe('cellEdges', () => {
  it('spreads the remainder over the first cells', () => {
    expect(cellEdges(10, 4)).toEqual([0, 3, 6, 8, 10]);
    expect(cellEdges(16, 8)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
  });
});

describe('gridTiles', () => {
  /** Checks that the tiles cover every cell once, in order, each within the backing limit */
  function expectValidTiles(edges: number[], scale: number) {
    const tiles = gridTiles(edges, scale);
    expect(tiles[0].from).toBe(0);
    expect(tiles.at(-1)?.to).toBe(edges.length - 1);
    tiles.forEach((tile, i) => {
      expect(tile.to).toBeGreaterThan(tile.from);
      if (i > 0) expect(tile.from).toBe(tiles[i - 1].to);
      expect((edges[tile.to] - edges[tile.from]) * scale).toBeLessThanOrEqual(MAX_BACKING_SIZE);
    });
    return tiles;
  }

  it('keeps one canvas for grids up to 128 bits', () => {
    // The minimum block width is bits / 8 × 140 px; 128 bits: 2,240 px, 4,480 device px at DPR 2
    expect(gridTiles(cellEdges(1119, 64), 1)).toEqual([{ from: 0, to: 64 }]);
    expect(gridTiles(cellEdges(2239, 128), 1)).toEqual([{ from: 0, to: 128 }]);
    expect(gridTiles(cellEdges(2047, 128), 2)).toEqual([{ from: 0, to: 128 }]);
  });

  it('splits wide grids at cell edges, each tile at most 4,096 device px', () => {
    expect(expectValidTiles(cellEdges(17919, 1024), 1)).toHaveLength(5);
    expect(expectValidTiles(cellEdges(17919, 1024), 2)).toHaveLength(9);
    expect(expectValidTiles(cellEdges(8959, 512), 1)).toHaveLength(3);
    expect(expectValidTiles(cellEdges(4479, 256), 1)).toHaveLength(2);
    expect(expectValidTiles(cellEdges(2239, 128), 2)).toHaveLength(2);
    expectValidTiles(cellEdges(30000, 1024), 1.25);
  });

  it('gives a cell wider than the limit a tile of its own', () => {
    expect(gridTiles([0, 5000, 5010], 1)).toEqual([
      { from: 0, to: 1 },
      { from: 1, to: 2 },
    ]);
  });
});
