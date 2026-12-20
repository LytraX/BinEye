/**
 * The ids of what a calculator sheet can have added, as the sidebar's entries have them: a kind,
 * an operation by its own (`operation.truncate`), and `number.link` for a Number that shows a
 * number sheet
 */
import { NODE_SUBTYPES } from '@shared/format/words';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { isKind, NODE_MODELS } from './models';
import { isReferencedNumberNode } from './number/model';

export const LINK_TYPE = 'number.link';
const OPERATION = 'operation.';

export const NODE_TYPE_IDS: readonly string[] = Object.keys(NODE_MODELS).flatMap(kind =>
  kind === 'operation'
    ? NODE_SUBTYPES.operation.known.map(operation => OPERATION + operation)
    : kind === 'number'
      ? [kind, LINK_TYPE]
      : [kind]
);

/** The id of a node's type; undefined for one this version can't make */
export function typeIdOf(node: CalculatorNode): string | undefined {
  if (isReferencedNumberNode(node)) return LINK_TYPE;
  if (isKind(node, 'operation')) return OPERATION + node.operation;
  return Object.keys(NODE_MODELS).find(kind => isKind(node, kind as 'number'));
}

/** A new node of a type; `link` is the number sheet a link shows */
export function newNodeOfType(
  type: string,
  at: { x: number; y: number },
  link: string | null = null
): CalculatorNode {
  const kind = type.startsWith(OPERATION) ? 'operation' : type === LINK_TYPE ? 'number' : type;
  const model = (NODE_MODELS as Record<string, { create(...args: unknown[]): CalculatorNode }>)[
    kind
  ];
  const options =
    kind === 'operation' ? { operation: type.slice(OPERATION.length) } : { refId: link };
  return model.create(at, options);
}
