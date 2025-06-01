import superjson from 'superjson';
import { BlockIndex } from '@data-access/blocks';
import { BitIntResolution } from '@data-access/bitint';

export interface BitsSheetRecord {
  int: bigint;
  intResolution: BitIntResolution;
  focusedBlock: [BitIntResolution | null, BlockIndex | null];
}

export class BitsSheet implements BitsSheetRecord {
  int: bigint;
  intResolution: BitIntResolution;
  focusedBlock: [BitIntResolution | null, BlockIndex | null];
  constructor(
    int: bigint,
    intResolution: BitIntResolution,
    focusedBlock: [BitIntResolution | null, BlockIndex | null] = [null, null]
  ) {
    this.int = int;
    this.intResolution = intResolution;
    this.focusedBlock = focusedBlock;
  }

  toJSON(): string {
    return superjson.stringify({
      int: this.int,
      intResolution: this.intResolution,
      focusedBlock: this.focusedBlock,
    });
  }

  static fromJSON(json: string): BitsSheet {
    const data = superjson.parse<{
      int: bigint;
      intResolution: BitIntResolution;
      focusedBlock: [BitIntResolution | null, BlockIndex | null];
    }>(json);

    if (
      typeof data.int !== 'bigint' ||
      typeof data.intResolution !== 'number' ||
      !Array.isArray(data.focusedBlock) ||
      data.focusedBlock.length !== 2
    ) {
      throw new Error('Invalid JSON format for BitInt');
    }

    return new BitsSheet(data.int, data.intResolution, data.focusedBlock);
  }
}
