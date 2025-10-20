import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';

export type BlocksScrollValue = number | null;

export class BlocksScrollMap {
  private map: Map<string, BlocksScrollValue>;

  constructor(scrollMap?: Map<string, BlocksScrollValue>) {
    if (scrollMap) {
      this.map = scrollMap;
    } else {
      this.map = new Map<string, BlocksScrollValue>();
    }
  }

  getMap(): Map<string, BlocksScrollValue> {
    return this.map;
  }

  set(type: BlockType, bits: BitIntResolution, value: BlocksScrollValue): void {
    this.map.set(`${type}:${bits}`, value);
  }

  get(type: BlockType, bits: BitIntResolution) {
    return this.map.get(`${type}:${bits}`);
  }

  has(type: BlockType, bits: BitIntResolution) {
    return this.map.has(`${type}:${bits}`);
  }

  delete(key: string): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }
}
