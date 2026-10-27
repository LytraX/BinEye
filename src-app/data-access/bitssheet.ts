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
  declare type: SheetTypeNumber;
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
