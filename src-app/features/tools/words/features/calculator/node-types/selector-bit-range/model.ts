import { nanoid } from 'nanoid';
import {
  CalculatorNode,
  CalculatorNodeSelectorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { NodeKindModel } from '../model-types';
import { SELECTOR_INPUT_PORT } from '../selector-integer-words/model';
import {
  BitRange,
  bitRangeDescription,
  bitRangeLabel,
  bitRangeResolution,
  bitRangeValue,
  DEFAULT_BIT_RANGE,
  isBitRangeValid,
} from './ranges';

/** Bit Range selector: one output per user-defined range of the input (`ranges`) */
export type BitRangeSelectorNode = Extract<
  CalculatorNode,
  { type: typeof CalculatorNodeTypes.Selector }
> & { selectorType: typeof CalculatorNodeSelectorTypes.BitRange };

const NO_RANGES: readonly BitRange[] = [];

/** The node's ranges, in output order; a stored node without `ranges` has none */
export function bitRanges(node: BitRangeSelectorNode): readonly BitRange[] {
  return node.ranges ?? NO_RANGES;
}

export const bitRangeSelectorModel: NodeKindModel<
  'selector.bit-range',
  BitRangeSelectorNode,
  void
> = {
  kind: 'selector.bit-range',

  create({ x, y }) {
    // A new Bit Range selector starts with one range, bits 0–7
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Selector,
      x,
      y,
      selectorType: CalculatorNodeSelectorTypes.BitRange,
      ranges: [{ id: nanoid(), ...DEFAULT_BIT_RANGE }],
    };
  },

  ports(node) {
    // One input on the left
    const definitions: ConnectionPointDefinition[] = [{ ...SELECTOR_INPUT_PORT }];

    // And one output on the right per range (its id is the range's), anchored to the range's row.
    // Until measured, and in the export, the dots are spaced evenly (N dots, N+1 equal gaps)
    const ranges = bitRanges(node);
    const gap = 1 / (ranges.length + 1);

    ranges.forEach((range, index) => {
      definitions.push({
        id: range.id,
        type: 'transmitter',
        x: 1,
        y: gap * (index + 1),
        positionMode: 'anchor',
        anchorId: range.id,
        anchorAlign: null,
        anchorVerticalAlign: 'center',
        dataType: 'number',
        bitResolution: bitRangeResolution(range.length),
        label: bitRangeLabel(range),
        description: bitRangeDescription(range),
      });
    });

    return definitions;
  },

  compute(node, inputs) {
    const input = inputs.value('input');
    return bitRanges(node).map(range => [range.id, input && bitRangeValue(input, range)]);
  },

  value(_node, ports) {
    return ports?.get('input') ?? null;
  },

  invalidPorts(node, { portValues }) {
    // Without an input (or with an input that has no value) nothing is in conflict
    const inputBits = portValues.get(node.id)?.get('input')?.bits;
    if (inputBits === undefined) return [];

    // Ranges that end past the input's width
    return bitRanges(node)
      .filter(range => !isBitRangeValid(range, inputBits))
      .map(range => range.id);
  },

  invalidReason(node, _port, { portValues }) {
    const bits = portValues.get(node.id)?.get('input')?.bits;
    return bits === undefined
      ? undefined
      : { key: 'tools.words.nodes.invalid.rangePastInput', values: { bits } };
  },
};
