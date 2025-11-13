import { BitIntResolution, BlockIndex } from '@shared/tools/words/domain/blocks';
import superjson from 'superjson';

export class SignMapResolution {
  private resolution: BitIntResolution;
  private map: Map<string, boolean>;

  constructor(resolution: BitIntResolution, signMap?: Map<string, boolean>) {
    this.resolution = resolution;

    if (signMap) {
      this.map = signMap;
    } else {
      this.map = new Map<string, boolean>();
      this.buildMap();
    }
  }

  private buildMap() {
    // Calculate all possible block sizes from 8 up to intResolution
    const blockSizes: number[] = [];
    for (let size = 8; size <= this.resolution; size *= 2) {
      blockSizes.push(size);
    }

    // For each block size, calculate how many blocks fit
    blockSizes.forEach((blockSize: number) => {
      const numBlocks: number = this.resolution / blockSize;

      // Create keys for each block of this size
      for (let blockIndex = 1; blockIndex <= numBlocks; blockIndex++) {
        const key = `${blockIndex}:${blockSize}`;

        // Only set if key doesn't exist (preserve existing values)
        if (!this.map.has(key)) {
          this.map.set(key, false); // default to false
        }
      }
    });

    // Optional: Remove keys that don't match current resolution
    const validKeys: Set<string> = new Set<string>();
    blockSizes.forEach((blockSize: number) => {
      const numBlocks: number = this.resolution / blockSize;
      for (let blockIndex = 1; blockIndex <= numBlocks; blockIndex++) {
        validKeys.add(`${blockIndex}:${blockSize}`);
      }
    });

    // Remove invalid keys from existing map
    for (const key of this.map.keys()) {
      if (!validKeys.has(key)) {
        this.map.delete(key);
      }
    }
  }

  getResolution(): BitIntResolution {
    return this.resolution;
  }

  setResolution(resolution: BitIntResolution): void {
    if (this.resolution !== resolution) {
      this.resolution = resolution;
      this.buildMap();
    }
  }

  getMap(): Map<string, boolean> {
    return this.map;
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

  // delete(key: string): boolean {
  //   return this.map.delete(key);
  // }

  // clear(): void {
  //   this.map.clear();
  // }

  toJSON(): string {
    return superjson.stringify({
      resolution: this.resolution,
      map: this.map,
    });
  }

  static fromJSON(json: string): SignMapResolution {
    const data = superjson.parse<{
      resolution: BitIntResolution;
      map: Map<string, boolean>;
    }>(json);

    if (typeof data.resolution !== 'number' || !(data.map instanceof Map)) {
      throw new Error('Invalid JSON format for SignMapResolution');
    }

    return new SignMapResolution(data.resolution, data.map);
  }
}
