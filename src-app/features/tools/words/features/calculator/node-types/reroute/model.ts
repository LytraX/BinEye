import { nanoid } from 'nanoid';
import { DEFAULT_JUNCTION_DIRECTIONS } from '@shared/format/common/junction';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { junctionPortDefs } from '@features/node-canvas/nodes/junction';
import { JUNCTION_IN, JUNCTION_OUT } from '@shared/format/common/junction';
import type { NodeKindModel } from '../model-types';

/** A Reroute: a dot a wire passes through, unchanged (REROUTE.md) */
export type RerouteNode = Extract<CalculatorNode, { type: typeof CalculatorNodeTypes.Reroute }>;

export const rerouteModel: NodeKindModel<'reroute', RerouteNode, void> = {
  kind: 'reroute',

  create({ x, y }) {
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Reroute,
      x,
      y,
      ...DEFAULT_JUNCTION_DIRECTIONS,
    };
  },

  // No `dataType`: what it carries is the wire's (reroute/wires.ts)
  ports(node) {
    return junctionPortDefs(node);
  },

  compute(_node, inputs) {
    // With nothing on its input it sends nothing, which isn't the same as a value that is missing
    return inputs.source(JUNCTION_IN) ? [[JUNCTION_OUT, inputs.value(JUNCTION_IN)]] : [];
  },

  value() {
    // The dot shows no value, so one that changes doesn't draw it again
    return null;
  },
};
