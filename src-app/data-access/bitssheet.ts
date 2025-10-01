import superjson from 'superjson';
import { BitIntResolution } from '@domain/types';
import {
  BlockFocus,
  Default64BitNumberDefinitions,
  DefaultIntConverters,
  NumberDefinition,
} from '@/bits/stores/bits-store';

export interface BitsSheetRecord {
  int: bigint;
  intResolution: BitIntResolution;
  focusedBlock: BlockFocus;
  signMap: Map<string, boolean>;
  numberDefinitions: NumberDefinition[];
  converters: string[];
}

export class BitsSheet implements BitsSheetRecord {
  int: bigint;
  intResolution: BitIntResolution;
  focusedBlock: BlockFocus;
  signMap: Map<string, boolean>;
  numberDefinitions: NumberDefinition[];
  converters: string[] = [];

  constructor(
    int: bigint,
    intResolution: BitIntResolution,
    focusedBlock: BlockFocus = [null, null, null],
    signMap = new Map<string, boolean>(),
    numberDefinitions?: NumberDefinition[],
    converters?: string[]
  ) {
    this.int = int;
    this.intResolution = intResolution;
    this.focusedBlock = focusedBlock;
    this.signMap = signMap;
    this.numberDefinitions = numberDefinitions ?? Default64BitNumberDefinitions;
    this.converters = converters ?? DefaultIntConverters;
  }

  toJSON(): string {
    return superjson.stringify({
      int: this.int,
      intResolution: this.intResolution,
      focusedBlock: this.focusedBlock,
      signMap: this.signMap,
      numberDefinitions: this.numberDefinitions,
      converters: this.converters,
    });
  }

  static fromJSON(json: string): BitsSheet {
    const data = superjson.parse<{
      int: bigint;
      intResolution: BitIntResolution;
      focusedBlock: BlockFocus;
      signMap?: Map<string, boolean>;
      numberDefinitions?: NumberDefinition[];
      converters?: string[];
    }>(json);

    if (
      typeof data.int !== 'bigint' ||
      typeof data.intResolution !== 'number' ||
      !Array.isArray(data.focusedBlock) ||
      data.focusedBlock.length !== 3
    ) {
      throw new Error('Invalid JSON format for BitInt');
    }

    return new BitsSheet(
      data.int,
      data.intResolution,
      data.focusedBlock,
      data.signMap,
      data.numberDefinitions,
      data.converters
    );
  }
}
