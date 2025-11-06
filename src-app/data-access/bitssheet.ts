import superjson from 'superjson';
import {
  BitsSheetDocumentRecord,
  SheetTypeNumber,
  SheetTypes,
} from '@shared/tools/words/domain/sheet';
import {
  BitIntResolution,
  FlagOption,
  NumberDefinition,
  BlockFocus,
} from '@shared/tools/words/domain/blocks';
import { ScrollMap } from './scrollmap';
import { NumberDefinitions } from './number-definitions';
import { SheetBase } from './sheetbase';

export interface BitsSheetRecord extends BitsSheetDocumentRecord {
  focusedBlock: BlockFocus;
  scrollMap: ScrollMap;
  flagOptions: FlagOption[];
}

export class BitsSheet extends SheetBase implements BitsSheetRecord {
  id: string;
  displayName: string;
  type: SheetTypeNumber;
  int: bigint;
  intResolution: BitIntResolution;
  focusedBlock: BlockFocus;
  signMap: Map<string, boolean>;
  scrollMap: ScrollMap;
  numberDefinitions: NumberDefinition[];
  converters?: string[] = [];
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
    super(id, displayName, SheetTypes.Number);
    this.int = int;
    this.intResolution = intResolution;
    this.focusedBlock = focusedBlock;
    this.signMap = signMap;
    this.scrollMap = scrollMap;
    this.numberDefinitions = NumberDefinitions.createDefinitions(intResolution, numberDefinitions);
    this.converters = converters;
    this.flagOptions = flagOptions ?? [];
  }

  toJSON(): string {
    return superjson.stringify({
      id: this.id,
      displayName: this.displayName,
      type: this.type,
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
      type?: SheetTypeNumber;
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

  static dataNeedsStoring(data: Partial<BitsSheetRecord>): boolean {
    return (
      data.id !== undefined ||
      data.displayName !== undefined ||
      data.int !== undefined ||
      data.intResolution !== undefined ||
      data.signMap !== undefined ||
      data.numberDefinitions !== undefined ||
      data.converters !== undefined
    );
  }
}
