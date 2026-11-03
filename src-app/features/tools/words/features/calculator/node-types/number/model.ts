import { nanoid } from 'nanoid';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { NodeKindModel, NumberReferences } from '../types';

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

export function isValueNumberNode(
  node: CalculatorNode | null | undefined
): node is ValueNumberNode {
  return node?.type === CalculatorNodeTypes.Number && node.refId === null;
}

export function isReferencedNumberNode(
  node: CalculatorNode | null | undefined
): node is LinkNumberNode {
  return node?.type === CalculatorNodeTypes.Number && node.refId !== null;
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

/**
 * Whether a Number node's value is signed: its sign map (its own, or its linked sheet's) marks its
 * top resolution as signed. Values of other node types are unsigned.
 */
export function isNumberNodeSigned(
  node: CalculatorNode | undefined,
  references: NumberReferences
): boolean {
  if (isReferencedNumberNode(node)) {
    const sheet = references.get(node.refId);
    return sheet ? isTopSigned(sheet.signMap, sheet.intResolution) : false;
  }
  if (isValueNumberNode(node)) {
    return isTopSigned(node.signMap, node.intResolution);
  }
  return false;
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
};
