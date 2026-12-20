import { nanoid } from 'nanoid';
import i18n from 'i18next';
import {
  CalculatorNode,
  CalculatorNodeConverterTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { NodeKindModel } from '../model-types';

export type EndiannessConverterNode = Extract<
  CalculatorNode,
  { type: typeof CalculatorNodeTypes.Converter }
> & { converterType: typeof CalculatorNodeConverterTypes.Endianness };

/** Bytes per line of a hex row on screen (a 1024-bit value takes 16 lines) */
export const ENDIANNESS_BYTES_PER_LINE = 8;

/**
 * The value with its byte order reversed: byte `i` (from the least significant end) becomes byte
 * `n − 1 − i`, at the input's width. An 8-bit value is sent unchanged; a width that isn't a whole
 * number of bytes (it can't occur) gives no value. The result is unsigned.
 */
export function swapBytes(input: ComputedValue): ComputedValue {
  if (!input || input.bits % 8 !== 0) return null;
  const count = input.bits / 8;
  let value = 0n;
  for (let i = 0; i < count; i++) {
    value |= ((input.value >> BigInt(8 * i)) & 0xffn) << BigInt(8 * (count - 1 - i));
  }
  return { value, bits: input.bits, signed: false };
}

/** The bytes of a value in upper-case hex, most significant first (`12`, `34`, `56`, `78`) */
function hexBytes({ value, bits }: NonNullable<ComputedValue>): string[] {
  const count = Math.ceil(bits / 8);
  const bytes: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    bytes.push(((value >> BigInt(8 * i)) & 0xffn).toString(16).toUpperCase().padStart(2, '0'));
  }
  return bytes;
}

/**
 * A value's hex row as shown: bytes separated by spaces, most significant first, upper case,
 * `ENDIANNESS_BYTES_PER_LINE` bytes per line (`['12 34 56 78']`)
 */
export function endiannessRows(value: NonNullable<ComputedValue>): string[] {
  const bytes = hexBytes(value);
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += ENDIANNESS_BYTES_PER_LINE) {
    lines.push(bytes.slice(i, i + ENDIANNESS_BYTES_PER_LINE).join(' '));
  }
  return lines;
}

/**
 * "Copy all values": the width, then the input and output rows, each on one line whatever the
 * wrapping; `null` without an input value. `value` is the node's value (its input).
 */
export function endiannessCopyText(
  _node: EndiannessConverterNode,
  value: ComputedValue
): string | null {
  const output = swapBytes(value);
  if (!value || !output) return null;
  return [
    i18n.t('tools.words.nodes.endianness.bits', { bits: value.bits }),
    `${i18n.t('tools.words.nodes.endianness.input')}: ${endiannessRows(value).join(' ')}`,
    `${i18n.t('tools.words.nodes.endianness.output')}: ${endiannessRows(output).join(' ')}`,
  ].join('\n');
}

export const endiannessConverterModel: NodeKindModel<
  'converter.endianness',
  EndiannessConverterNode,
  void
> = {
  kind: 'converter.endianness',

  create({ x, y }) {
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Converter,
      x,
      y,
      converterType: CalculatorNodeConverterTypes.Endianness,
    };
  },

  ports() {
    // Every converter: one input on the left and one output on the right, at mid-height. The
    // output has the input's width, so it declares none
    const definitions: ConnectionPointDefinition[] = [
      { id: 'input', type: 'receiver', x: 0, y: 0.5, dataType: 'number' },
      { id: 'output', type: 'transmitter', x: 1, y: 0.5, dataType: 'number' },
    ];
    return definitions;
  },

  compute(_node, inputs) {
    return [['output', swapBytes(inputs.value('input'))]];
  },

  value(_node, ports) {
    // The node shows its input and the swapped bytes; its value is the input (the output follows
    // from it)
    return ports?.get('input') ?? null;
  },
};
