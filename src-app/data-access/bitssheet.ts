import superjson from 'superjson';
import { BitIntResolution, BlockIndex } from '@domain/types';

export interface BitsSheetRecord {
  int: bigint;
  intResolution: BitIntResolution;
  focusedBlock: [BitIntResolution | null, BlockIndex | null];
  signMap: Map<string, boolean>;
}

export class BitsSheet implements BitsSheetRecord {
  int: bigint;
  intResolution: BitIntResolution;
  focusedBlock: [BitIntResolution | null, BlockIndex | null];
  signMap: Map<string, boolean>;

  constructor(
    int: bigint,
    intResolution: BitIntResolution,
    focusedBlock: [BitIntResolution | null, BlockIndex | null] = [null, null],
    signMap = new Map<string, boolean>()
  ) {
    this.int = int;
    this.intResolution = intResolution;
    this.focusedBlock = focusedBlock;
    this.signMap = signMap;
  }

  toJSON(): string {
    return superjson.stringify({
      int: this.int,
      intResolution: this.intResolution,
      focusedBlock: this.focusedBlock,
      signMap: this.signMap,
    });
  }

  static fromJSON(json: string): BitsSheet {
    const data = superjson.parse<{
      int: bigint;
      intResolution: BitIntResolution;
      focusedBlock: [BitIntResolution | null, BlockIndex | null];
      signMap?: Map<string, boolean>;
    }>(json);

    if (
      typeof data.int !== 'bigint' ||
      typeof data.intResolution !== 'number' ||
      !Array.isArray(data.focusedBlock) ||
      data.focusedBlock.length !== 2
    ) {
      throw new Error('Invalid JSON format for BitInt');
    }

    return new BitsSheet(
      data.int,
      data.intResolution,
      data.focusedBlock,
      data.signMap
    );
  }
}
