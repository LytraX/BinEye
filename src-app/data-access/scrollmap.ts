import superjson from 'superjson';
import { BlocksScrollMap, BlocksScrollValue } from './blocks-scrollmap';

export class ScrollMap {
  private _blocks: BlocksScrollMap;
  private _vertical: number | null;

  constructor(blocks?: Map<string, BlocksScrollValue>, vertical?: number | null) {
    this._blocks = new BlocksScrollMap(blocks);
    this._vertical = vertical ?? null;
  }

  getBlocks(): BlocksScrollMap {
    return this._blocks;
  }

  get blocks() {
    return this._blocks;
  }

  get vertical() {
    return this._vertical;
  }

  set vertical(value: number | null) {
    this._vertical = value;
  }

  toJSON(): string {
    return superjson.stringify({
      blocks: this._blocks.getMap(),
      vertical: this._vertical,
    });
  }

  static fromJSON(json: string): ScrollMap {
    const data = superjson.parse<{
      blocks: Map<string, number>;
      vertical: number | null;
    }>(json);

    if (!(data.blocks instanceof Map)) {
      throw new Error('Invalid JSON format for ScrollMap');
    }

    return new ScrollMap(data.blocks, data.vertical);
  }

  static fromScrollMap(scrollMap?: ScrollMap): ScrollMap {
    return new ScrollMap(scrollMap?.blocks.getMap(), scrollMap?.vertical);
  }
}
