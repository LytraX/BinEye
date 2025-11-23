import { ColorRGBAKey, RGBA } from '@shared/domain/colors';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';

export interface CompactNumberInputProps {
  containerRef?: React.Ref<HTMLDivElement | null>;
  type: BlockType;
  bits?: BitIntResolution;
  base: number;
  intValue: bigint;
  signed?: boolean;
  locked?: boolean;
  showAnalysis?: boolean;
  showColor?: boolean;
  colorLabel?: string;
  colorPart?: ColorRGBAKey;
  colorValue?: Partial<RGBA>;
  noWrap?: boolean;
  maxNonAutoWidth?: number | string;
  onChange?: (value: bigint, metadata?: { signed: boolean; bits: BitIntResolution }) => void;
  onWidthWillChange?: (widthDelta: number) => void;
}
