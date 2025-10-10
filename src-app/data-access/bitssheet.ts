import superjson from 'superjson';
import { BitIntResolution, FlagOption } from '@domain/types';
import {
  BlockFocus,
  Default64BitNumberDefinitions,
  DefaultIntConverters,
  NumberDefinition,
} from '@/words/stores/bits-store';
import { ScrollMap } from './scrollmap';

export interface BitsSheetRecord {
  id: string;
  displayName: string;
  int: bigint;
  intResolution: BitIntResolution;
  focusedBlock: BlockFocus;
  signMap: Map<string, boolean>;
  scrollMap: ScrollMap;
  numberDefinitions: NumberDefinition[];
  converters: string[];
  flagOptions: FlagOption[];
}

export class BitsSheet implements BitsSheetRecord {
  id: string;
  displayName: string;
  int: bigint;
  intResolution: BitIntResolution;
  focusedBlock: BlockFocus;
  signMap: Map<string, boolean>;
  scrollMap: ScrollMap;
  numberDefinitions: NumberDefinition[];
  converters: string[] = [];
  flagOptions: FlagOption[] = [];

  constructor(
    id: string,
    displayName: string,
    int: bigint,
    intResolution: BitIntResolution,
    focusedBlock: BlockFocus = [null, null, null],
    signMap = new Map<string, boolean>(),
    scrollMap = new ScrollMap(),
    numberDefinitions?: NumberDefinition[],
    converters?: string[],
    flagOptions?: FlagOption[]
  ) {
    this.id = id;
    this.displayName = displayName;
    this.int = int;
    this.intResolution = intResolution;
    this.focusedBlock = focusedBlock;
    this.signMap = signMap;
    this.scrollMap = scrollMap;
    this.numberDefinitions = numberDefinitions ?? Default64BitNumberDefinitions;
    this.converters = converters ?? DefaultIntConverters;
    this.flagOptions = flagOptions ?? [];
  }

  toJSON(): string {
    return superjson.stringify({
      id: this.id,
      displayName: this.displayName,
      int: this.int,
      intResolution: this.intResolution,
      focusedBlock: this.focusedBlock,
      signMap: this.signMap,
      scrollMap: this.scrollMap,
      numberDefinitions: this.numberDefinitions,
      converters: this.converters,
      flagOptions: this.flagOptions,
    });
  }

  static fromJSON(json: string): BitsSheet {
    const data = superjson.parse<{
      id: string;
      displayName: string;
      int: bigint;
      intResolution: BitIntResolution;
      focusedBlock: BlockFocus;
      signMap?: Map<string, boolean>;
      scrollMap?: ScrollMap;
      numberDefinitions?: NumberDefinition[];
      converters?: string[];
      flagOptions?: FlagOption[];
    }>(json);

    if (
      typeof data.id !== 'string' ||
      typeof data.displayName !== 'string' ||
      typeof data.int !== 'bigint' ||
      typeof data.intResolution !== 'number' ||
      !Array.isArray(data.focusedBlock) ||
      data.focusedBlock.length !== 3
    ) {
      throw new Error('Invalid JSON format for BitInt');
    }

    return new BitsSheet(
      data.id,
      data.displayName,
      data.int,
      data.intResolution,
      data.focusedBlock,
      data.signMap,
      ScrollMap.fromScrollMap(data.scrollMap),
      data.numberDefinitions,
      data.converters,
      data.flagOptions
    );
  }
}
