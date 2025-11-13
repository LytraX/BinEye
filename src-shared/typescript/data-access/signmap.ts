import { BitIntResolution, BlockIndex } from '@shared/tools/words/domain/blocks';
import superjson from 'superjson';

export class SignMap {
  private map: Map<string, boolean>;

  constructor(signMap?: Map<string, boolean>, keepRef?: boolean) {
    if (signMap) {
      this.map = keepRef ? signMap : new Map(signMap);
    } else {
      this.map = new Map<string, boolean>();
    }
  }

  static fromMapRef(signMap: Map<string, boolean>): SignMap {
    return new SignMap(signMap, true);
  }

  static fromMap(signMap: Map<string, boolean>): SignMap {
    return new SignMap(signMap, false);
  }

  getMap(): Map<string, boolean> {
    return this.map;
  }

  setMap(signMap: Map<string, boolean>): void {
    this.map = new Map(signMap);
  }

  setMapRef(signMap: Map<string, boolean>): void {
    this.map = signMap;
  }

  toggle(index: BlockIndex, wordRes: BitIntResolution): void {
    const key = `${index}:${wordRes}`;
    if (this.map.has(key)) {
      this.map.set(key, !this.map.get(key));
    } else {
      this.map.set(key, true);
    }
  }

  set(index: BlockIndex, wordRes: BitIntResolution, value: boolean): void {
    this.map.set(`${index}:${wordRes}`, value);
  }

  get(index: BlockIndex, wordRes: BitIntResolution, defaultValue = false) {
    return this.map.get(`${index}:${wordRes}`) ?? defaultValue;
  }

  has(index: BlockIndex, wordRes: BitIntResolution) {
    return this.map.has(`${index}:${wordRes}`);
  }

  delete(index: BlockIndex, wordRes: BitIntResolution): boolean {
    return this.map.delete(`${index}:${wordRes}`);
  }

  getTop(wordRes: BitIntResolution, defaultValue = false) {
    return this.map.get(`0:${wordRes}`) ?? defaultValue;
  }

  setTop(wordRes: BitIntResolution, value: boolean): void {
    this.map.set(`0:${wordRes}`, value);
  }

  clear(keepUpToResolution?: BitIntResolution): void {
    if (keepUpToResolution === undefined) {
      this.map.clear();
      return;
    }

    for (const key of this.map.keys()) {
      const [, blockSizeStr] = key.split(':');
      const blockSize = Number(blockSizeStr);

      if (blockSize > keepUpToResolution) {
        this.map.delete(key);
      }
    }
  }

  toJSON(): string {
    return superjson.stringify(this.map);
  }

  static fromJSON(json: string): SignMap {
    const data = superjson.parse<Map<string, boolean>>(json);

    if (!(data instanceof Map)) {
      throw new Error('Invalid JSON format for SignMap');
    }

    return new SignMap(data);
  }
}
