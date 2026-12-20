import { nanoid } from 'nanoid';
import {
  CalculatorNode,
  CalculatorNodeMapperTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import type { NodeKindModel } from '../model-types';

export type BitsMapperNode = Extract<
  CalculatorNode,
  { type: typeof CalculatorNodeTypes.Mapper }
> & {
  mapType: typeof CalculatorNodeMapperTypes.Bits;
};

export const bitsMapperModel: NodeKindModel<'mapper.bits', BitsMapperNode, void> = {
  kind: 'mapper.bits',

  create({ x, y }) {
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Mapper,
      x,
      y,
      mapType: CalculatorNodeMapperTypes.Bits,
    };
  },

  ports() {
    return [
      {
        id: 'input-mapper',
        type: 'receiver',
        subType: 'mapper',
        x: 0,
        y: 0.5,
        dataType: 'mapper',
      },
    ];
  },

  compute() {
    // Mappers only receive
    return [];
  },

  value(_node, ports) {
    return ports?.get('input-mapper') ?? null;
  },
};
