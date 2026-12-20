import { nanoid } from 'nanoid';
import { BitIntResolution } from '@shared/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeSelectorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { NodeKindModel } from '../model-types';
import {
  integerWordsPortDescription,
  integerWordsPortId,
  integerWordsPortLabel,
  isIntegerWordsOutputValid,
  sortedSelections,
} from './ports';

export type IntegerWordsSelectorNode = Extract<
  CalculatorNode,
  { type: typeof CalculatorNodeTypes.Selector }
> & { selectorType: typeof CalculatorNodeSelectorTypes.IntegerWords };

/** The selector's input (every selector kind has the same one) */
export const SELECTOR_INPUT_PORT: ConnectionPointDefinition = {
  id: 'input',
  type: 'receiver',
  x: 0,
  y: 0.5,
  dataType: 'number',
};

/** Word `index` (from the least significant end) of `input`, `bits` wide; `null` past its width */
function extractWord(
  input: NonNullable<ComputedValue>,
  bits: number,
  index: number
): ComputedValue {
  const startBit = index * bits;
  if (startBit + bits > input.bits) {
    return null;
  }
  const wordMask = (1n << BigInt(bits)) - 1n;
  return {
    value: (input.value >> BigInt(startBit)) & wordMask,
    // Selector word sizes are valid resolutions, except 4-bit words (of an 8-bit input): 8.
    // The floor is deliberate - the same rule keeps a 1-bit value (a value width, OPERATION.md
    // "1-bit values") out of a stored word size: this is the one floor that must stay load-bearing
    bits: bits >= 8 ? (bits as BitIntResolution) : 8,
    signed: false,
  };
}

/**
 * The ports of an Integer Words selector. With `inputBits` (the input's width, which the node
 * knows when it renders) the tooltips name the input's halves Hi and Lo
 */
export function integerWordsPorts(
  node: IntegerWordsSelectorNode,
  inputBits?: number
): ConnectionPointDefinition[] {
  // One input on the left
  const definitions: ConnectionPointDefinition[] = [{ ...SELECTOR_INPUT_PORT }];

  // And one output on the right per selected word, largest words first
  const selections = sortedSelections(node.selections ?? []);

  // Each dot is anchored to its word's marker in the words UI (at its block's height, or below
  // the blocks when the word isn't shown). Until measured, and in the export, the dots are
  // spaced evenly (like CSS space-evenly: N dots, N+1 equal gaps), in relative units (0-1)
  const gap = 1 / (selections.length + 1);

  selections.forEach((selection, index) => {
    const id = integerWordsPortId(selection);
    definitions.push({
      id,
      type: 'transmitter',
      x: 1,
      y: gap * (index + 1),
      positionMode: 'anchor',
      anchorId: id,
      anchorAlign: null,
      anchorVerticalAlign: 'center',
      dataType: 'number',
      bitResolution: selection.bits,
      label: integerWordsPortLabel(selection),
      description: integerWordsPortDescription(selection, inputBits),
    });
  });

  return definitions;
}

export const integerWordsSelectorModel: NodeKindModel<
  'selector.integer-words',
  IntegerWordsSelectorNode,
  void
> = {
  kind: 'selector.integer-words',

  create({ x, y }) {
    // An Integer Words selector starts with no words selected
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Selector,
      x,
      y,
      selectorType: CalculatorNodeSelectorTypes.IntegerWords,
      selections: [],
    };
  },

  ports(node) {
    return integerWordsPorts(node);
  },

  compute(node, inputs) {
    const input = inputs.value('input');
    return (node.selections ?? []).map(selection => [
      integerWordsPortId(selection),
      input && extractWord(input, selection.bits, selection.index),
    ]);
  },

  value(_node, ports) {
    return ports?.get('input') ?? null;
  },

  invalidPorts(node, { portValues }) {
    // Without an input (or with an input that has no value) nothing is in conflict
    const inputBits = portValues.get(node.id)?.get('input')?.bits;
    if (inputBits === undefined) return [];

    // Selected words that don't exist for the input width
    return (node.selections ?? [])
      .map(integerWordsPortId)
      .filter(portId => !isIntegerWordsOutputValid(portId, inputBits));
  },

  invalidReason(node, _port, { portValues }) {
    const bits = portValues.get(node.id)?.get('input')?.bits;
    return bits === undefined
      ? undefined
      : { key: 'tools.words.nodes.invalid.wordPastInput', values: { bits } };
  },
};
