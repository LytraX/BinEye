import { nanoid } from 'nanoid';
import { hasUnknownKind } from '@shared/format/words';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { ComputedValue } from '@shared/tools/words/node-values';
import type { NodeKindModel, NumberReferences } from '../model-types';

/** A Number (`refId: null`, with its own value) or a Number Link (`refId`: a number sheet) */
export type NumberNode = Extract<CalculatorNode, { type: typeof CalculatorNodeTypes.Number }>;

/** A Number with its own value: `int`, `intResolution`, `signMap` */
export type ValueNumberNode = Extract<NumberNode, { refId: null }>;

/** A Number Link: reads the number sheet `refId` */
export type LinkNumberNode = Exclude<NumberNode, { refId: null }>;

export interface NumberCreateOptions {
  /** The number sheet a Number Link reads; `null` for a Number */
  refId: string | null;
}

/** Number or Number Link; a later build's version of them is neither (D7) */
function isNumberNode(node: CalculatorNode | null | undefined): node is NumberNode {
  return node?.type === CalculatorNodeTypes.Number && !hasUnknownKind(node);
}

export function isValueNumberNode(
  node: CalculatorNode | null | undefined
): node is ValueNumberNode {
  return isNumberNode(node) && node.refId === null;
}

export function isReferencedNumberNode(
  node: CalculatorNode | null | undefined
): node is LinkNumberNode {
  return isNumberNode(node) && node.refId !== null;
}

/** Whether a sign map marks the word of `bits` at index 0 (the whole value) as signed */
export function isTopSigned(signMap: Readonly<Record<string, boolean>>, bits: number): boolean {
  return signMap[`0:${bits}`] ?? false;
}

/** Value of a Number node (its own, or its linked sheet's); `null` for a dead link */
export function getNumberNodeValue(
  node: CalculatorNode,
  references: NumberReferences
): ComputedValue {
  if (isReferencedNumberNode(node)) {
    const sheet = references.get(node.refId);
    return sheet
      ? {
          value: sheet.int,
          bits: sheet.intResolution,
          signed: isTopSigned(sheet.signMap, sheet.intResolution),
        }
      : null;
  }
  if (isValueNumberNode(node)) {
    return {
      value: node.int,
      bits: node.intResolution,
      signed: isTopSigned(node.signMap, node.intResolution),
    };
  }
  return null;
}

export const numberModel: NodeKindModel<'number', NumberNode, NumberCreateOptions> = {
  kind: 'number',

  create({ x, y }, { refId }) {
    if (refId !== null) {
      return { id: nanoid(), type: CalculatorNodeTypes.Number, x, y, refId };
    }
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Number,
      x,
      y,
      refId: null,
      int: 0n,
      intResolution: 8,
      signMap: {},
    };
  },

  ports() {
    return [
      {
        id: 'output',
        type: 'transmitter',
        x: 1,
        y: 0.5,
        dataType: 'number',
      },
      {
        id: 'mapper-a',
        type: 'transmitter',
        subType: 'mapper',
        x: 1,
        y: 1,
        dataType: 'mapper',
        positionMode: 'anchor',
        anchorId: 'mapper-a-anchor',
        anchorAlign: null,
        anchorVerticalAlign: 'center',
      },
    ];
  },

  compute(node, _inputs, { references }) {
    const value = getNumberNodeValue(node, references);
    return [
      ['output', value],
      ['mapper-a', value],
    ];
  },

  value(_node, ports) {
    return ports?.get('output') ?? null;
  },

  invalidPorts(node, { references }) {
    // A Number Link whose sheet is missing
    if (node.refId !== null && !references.has(node.refId)) {
      return ['output', 'mapper-a'];
    }
    return [];
  },

  invalidReason() {
    return { key: 'tools.words.nodes.invalid.sheetGone' };
  },
};
