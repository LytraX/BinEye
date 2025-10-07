import { BitIntResolution, BlockType } from '@domain/types';

export type MinimapOrientation = 'horizontal' | 'vertical';

export interface MinimapBlockInfo {
  position: number; // 0 to 1
  size: number; // 0 to 1
  bits: BitIntResolution;
  type: BlockType;
}

export interface BlocksMinimapRef {
  redraw: () => void;
}

export interface BlocksMinimapProps {
  ref?: React.Ref<BlocksMinimapRef>;
  contentRef: React.RefObject<HTMLElement | null>;
  containerStyle?: React.CSSProperties;
  orientation: MinimapOrientation;
  size: number;
  thumbColor?: string;
  thumbHoverColor?: string;
  backgroundColor?: string;
  hasScroll: boolean;
  rotateLabels?: boolean;
  focusedBlockIndex?: number | null;
  signes?: boolean[];
  setHasScroll: (hasScroll: boolean) => void;
  onScroll?: (position: number) => void;
}
