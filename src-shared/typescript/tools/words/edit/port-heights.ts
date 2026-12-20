/**
 * How far down its node each port is, before the node is drawn: at its part of the height under the
 * header, as the canvas has it, or at the row it is anchored to.
 * `words-layout.test.ts` holds them to what was measured in the app
 */
import { BitOperations } from '@shared/domain/blocks';
import { isOperationFlag } from '@shared/format/words';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { getNodeConnectionDefinitions } from './connection-helpers';
import { isKind } from '@shared/tools/words/node-types/models';
import { FLAG_ROW, RANGE_ROW, wordsLayout } from './node-sizes';
import { raisableFlags } from '@shared/tools/words/node-types/operation/operations';
import { bitRanges } from '@shared/tools/words/node-types/selector-bit-range/model';

/** Where a node's body starts */
const BODY = 24.5;
/** Rows told by their place from the node's foot, so that a value's lines don't move them */
const MAPPER_FOOT = 27.5;
const FLAG_FOOT = 19;
/** A row of a colour's parts, and a range's */
const COLOR_ROWS = { first: 71, row: 45.6, parts: ['r', 'g', 'b', 'a'] };
const FIRST_RANGE = 73;

/** The middle of an adder's Carry row from the foot: the row grows with the carry's digits */
const carryFoot = (bits: number) => (bits <= 128 ? 40 : bits <= 256 ? 52 : bits <= 512 ? 69 : 104);

/** The ports at rows of the node, by their ids */
function rowHeights(node: CalculatorNode, height: number, bits: number): Map<string, number> {
  if (isKind(node, 'number')) return new Map([['mapper-a', height - MAPPER_FOOT]]);
  if (isKind(node, 'operation')) {
    if (node.operation === BitOperations.HalfAdder || node.operation === BitOperations.FullAdder)
      return new Map([['carry-out', height - carryFoot(bits)]]);
    const flags = raisableFlags(node.operation).filter(isOperationFlag);
    return new Map(
      flags.map((flag, i) => [flag, height - FLAG_FOOT - (flags.length - 1 - i) * FLAG_ROW])
    );
  }
  if (isKind(node, 'selector.bit-range'))
    return new Map(bitRanges(node).map(({ id }, i) => [id, FIRST_RANGE + i * RANGE_ROW]));
  if (isKind(node, 'selector.integer-words')) return wordsLayout(bits, node.selections ?? []).dots;
  const side = isKind(node, 'selector.color-rgba')
    ? 'output'
    : isKind(node, 'composer.color-rgba')
      ? 'input'
      : null;
  const { first, row, parts } = COLOR_ROWS;
  return new Map(side ? parts.map((part, i) => [`${side}-${part}`, first + i * row]) : []);
}

/** The ports' heights in a node of `height` that shows a value of `bits` */
export function portHeights(
  node: CalculatorNode,
  height: number,
  bits: number
): (port: string) => number {
  if (isKind(node, 'reroute')) return () => height / 2;
  const rows = rowHeights(node, height, bits);
  const parts = new Map(getNodeConnectionDefinitions(node).map(({ id, y }) => [id, y]));
  return port => Math.round(rows.get(port) ?? BODY + (parts.get(port) ?? 0.5) * (height - BODY));
}
