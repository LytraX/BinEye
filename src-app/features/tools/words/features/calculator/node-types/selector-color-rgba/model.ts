import { nanoid } from 'nanoid';
import {
  CalculatorNode,
  CalculatorNodeSelectorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { NodeKindModel } from '../model-types';
import { SELECTOR_INPUT_PORT } from '../selector-integer-words/model';

export type ColorRGBASelectorNode = Extract<
  CalculatorNode,
  { type: typeof CalculatorNodeTypes.Selector }
> & { selectorType: typeof CalculatorNodeSelectorTypes.ColorRGBA };

/** The Color RGBA selector takes exactly one 32-bit color */
export function isColorRGBAInputWidthValid(inputBits: number): boolean {
  return inputBits === 32;
}

/** Color RGBA selector outputs and the first bit of their byte in the 32-bit color */
const RGBA_OUTPUTS: [string, number][] = [
  ['output-r', 0],
  ['output-g', 8],
  ['output-b', 16],
  ['output-a', 24],
];

export const colorRGBASelectorModel: NodeKindModel<
  'selector.color-rgba',
  ColorRGBASelectorNode,
  void
> = {
  kind: 'selector.color-rgba',

  create({ x, y }) {
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Selector,
      x,
      y,
      selectorType: CalculatorNodeSelectorTypes.ColorRGBA,
    };
  },

  ports() {
    // One input on the left, and the fixed RGBA outputs anchored to their rows
    const definitions: ConnectionPointDefinition[] = [{ ...SELECTOR_INPUT_PORT }];

    const rgbaOutputs = [
      { id: 'output-r', label: 'R', y: 0.2 },
      { id: 'output-g', label: 'G', y: 0.4 },
      { id: 'output-b', label: 'B', y: 0.6 },
      { id: 'output-a', label: 'A', y: 0.8 },
    ];

    rgbaOutputs.forEach(output => {
      definitions.push({
        id: output.id,
        type: 'transmitter',
        x: 1,
        y: output.y,
        dataType: 'number',
        bitResolution: 8,
        label: output.label,
        positionMode: 'anchor',
        anchorId: output.id,
        anchorAlign: null,
        anchorVerticalAlign: 'center',
      });
    });

    return definitions;
  },

  compute(_node, inputs) {
    const input = inputs.value('input');
    const valid = input !== null && isColorRGBAInputWidthValid(input.bits);
    return RGBA_OUTPUTS.map(([port, startBit]) => [
      port,
      valid ? { value: (input.value >> BigInt(startBit)) & 0xffn, bits: 8, signed: false } : null,
    ]);
  },

  value(_node, ports) {
    return ports?.get('input') ?? null;
  },

  invalidPorts(node, { portValues }) {
    // Without an input (or with an input that has no value) nothing is in conflict
    const inputBits = portValues.get(node.id)?.get('input')?.bits;
    return inputBits !== undefined && !isColorRGBAInputWidthValid(inputBits) ? ['input'] : [];
  },

  invalidReason(node, port, { portValues }) {
    const bits = portValues.get(node.id)?.get(port)?.bits;
    return bits === undefined
      ? undefined
      : { key: 'tools.words.nodes.invalid.wrongWidth', values: { needed: 32, bits } };
  },
};
