import type { BaseNodeProps } from './base-node';

/** What the canvas needs of a node: its id and its top-left corner in world coordinates */
export interface CanvasNode {
  id: string;
  x: number;
  y: number;
}

/**
 * The props a tool's node component gets from its sheet: the node, the canvas's handlers and
 * state that `BaseNode` takes, and the header's actions
 */
export interface NodeProps<N extends CanvasNode = CanvasNode>
  extends Omit<
    BaseNodeProps,
    'x' | 'y' | 'children' | 'connectionDefinitions' | 'width' | 'height' | 'pan' | 'zoom'
  > {
  node: N;
  zIndex?: number;
  onMoreMenu?: (e: React.MouseEvent<HTMLElement>, nodeId: string) => void;
  onDelete?: (e: React.MouseEvent, nodeId: string) => void;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
}
