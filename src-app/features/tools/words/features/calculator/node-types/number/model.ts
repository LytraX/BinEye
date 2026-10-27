import { nanoid } from 'nanoid';
import { BitInt } from '@shared/data-access/bitint';
import { SignMap } from '@shared/data-access/signmap';
import {
  CalculatorNode,
  CalculatorNodeTypes,
  CalculatorNumberNodeData,
} from '@shared/tools/words/domain/nodes';
import type { BitsSheetReference } from '@/words/stores/calculator-store';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { NodeKindModel } from '../types';

/** A Number (`refId: null`, with its value in `data`) or a Number Link (`refId`: a number sheet) */
export type NumberNode = Extract<CalculatorNode, { type: typeof CalculatorNodeTypes.Number }>;

export interface NumberCreateOptions {
  /** The number sheet a Number Link reads; `null` for a Number */
  refId: string | null;
}

export function isBitIntNumberNode(
  node: CalculatorNode | null | undefined
): node is NumberNode & { data: CalculatorNumberNodeData; refId?: null | undefined } {
  return (
    node?.type === CalculatorNodeTypes.Number &&
    node.refId == null &&
    node.data != null &&
    node.data.int instanceof BitInt
  );
}

export function isReferencedNumberNode(
  node: CalculatorNode | null | undefined
): node is NumberNode & { data?: null; refId: string } {
  return node?.type === CalculatorNodeTypes.Number && node.refId != null && node.data == null;
}

/** Value of a Number node (atomic, or linked through its sheet reference); `null` for a dead link */
export function getNumberNodeValue(
  node: CalculatorNode,
  sheets: Map<string, BitsSheetReference>
): ComputedValue {
  if (isReferencedNumberNode(node)) {
    const referencedSheet = sheets.get(node.refId);
    return referencedSheet
      ? { value: referencedSheet.int.getValue(), bits: referencedSheet.int.getResolution() }
      : null;
  }
  if (isBitIntNumberNode(node)) {
    return { value: node.data.int.getValue(), bits: node.data.int.getResolution() };
  }
  return null;
}

/**
 * Whether a Number node's value is signed: its sign map (atomic: the node's, linked: the
 * reference's) marks its top resolution as signed. Values of other node types are unsigned.
 */
export function isNumberNodeSigned(
  node: CalculatorNode | undefined,
  sheets: Map<string, BitsSheetReference>
): boolean {
  if (isReferencedNumberNode(node)) {
    const referencedSheet = sheets.get(node.refId);
    return referencedSheet?.signMap.getTop(referencedSheet.int.getResolution()) ?? false;
  }
  if (isBitIntNumberNode(node)) {
    return node.data.signMap?.getTop(node.data.int.getResolution()) ?? false;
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
      data: {
        int: new BitInt(0n, 8),
        signMap: new SignMap(),
      },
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
    if (node.refId != null && node.data == null && !references.has(node.refId)) {
      return ['output', 'mapper-a'];
    }
    return [];
  },
};
