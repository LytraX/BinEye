import { ComputedValue } from '../../hooks/use-node-values';
import { NodeProps } from '../../types/nodes';

export interface SelectorNodeProps extends NodeProps {
  value: ComputedValue | null;
}
