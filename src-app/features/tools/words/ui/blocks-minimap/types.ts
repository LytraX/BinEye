import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';

export type MinimapOrientation = 'horizontal' | 'vertical';

export interface MinimapBlockInfo {
  position: number; // 0 to 1
  size: number; // 0 to 1
  bits: BitIntResolution;
  type: BlockType;
}

export interface BlocksMinimapRef {
  redraw: () => void;
  reset: () => void;
  init: (position: number | null) => void;
}

export type UpdateMinimapFnSource = 'scroll' | 'resize' | 'mutation' | 'init' | 'reset';
export interface UpdateMinimapFnParams {
  source?: UpdateMinimapFnSource;
}

export type UpdateMinimapFn = (params?: UpdateMinimapFnParams) => void;

export interface BlocksMinimapProps {
  ref?: React.Ref<BlocksMinimapRef>;
  contentRef: React.RefObject<HTMLElement | null>;
  containerStyle?: React.CSSProperties;
  orientation: MinimapOrientation;
  size: number;
  initialPosition?: number | null; // 0 to 1
  thumbColor?: string;
  thumbHoverColor?: string;
  backgroundColor?: string;
  hasScroll: boolean;
  rotateLabels?: boolean;
  focusedBlockIndex?: number | null;
  signes?: boolean[];
  setHasScroll: (hasScroll: boolean) => void;
  onScroll?: (position: number) => void;
  onScrollEnd?: (position: number) => void;
  onUpdateScroll?: (position: number | null) => void;
}
