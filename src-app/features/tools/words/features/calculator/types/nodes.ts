import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { NodeProps as CanvasNodeProps } from '@features/node-canvas/nodes/types';

/** A Words node component's props: the node canvas's, for a calculator node */
export type NodeProps = CanvasNodeProps<CalculatorNode>;
