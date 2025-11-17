import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { NodeProps } from '../../types/nodes';

export type MapperNodeValue = { value: bigint; bits: BitIntResolution } | null;

export interface MapperNodeProps extends NodeProps {
  value: MapperNodeValue;
}
