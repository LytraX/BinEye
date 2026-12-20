/**
 * The node kinds' models (plain TypeScript, no React), and `kindOf`. The evaluator, validity and
 * the store read kinds from here; the UI and export use the full definitions in registry.ts.
 * See docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 *
 * A kind's model must not import this module: it imports them, so one loaded first would find its
 * own export missing here.
 */
import { hasUnknownKind, NODE_SUBTYPES } from '@shared/format/words';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { NodeKindModel } from './model-types';
import { numberModel } from './number/model';
import { operationModel } from './operation/model';
import { bitsMapperModel } from './mapper-bits/model';
import { color32MapperModel } from './mapper-color32/model';
import { integerWordsSelectorModel } from './selector-integer-words/model';
import { colorRGBASelectorModel } from './selector-color-rgba/model';
import { bitRangeSelectorModel } from './selector-bit-range/model';
import { integerWordsComposerModel } from './composer-integer-words/model';
import { colorRGBAComposerModel } from './composer-color-rgba/model';
import { endiannessConverterModel } from './converter-endianness/model';
import { numberMonitorModel } from './monitor-number/model';
import { colorMonitorModel } from './monitor-color/model';
import { bitsMonitorModel } from './monitor-bits/model';
import { ledMonitorModel } from './monitor-led/model';
import { switchModel } from './switch/model';
import { rerouteModel } from './reroute/model';

/** Every node kind this version knows, by kind id */
export const NODE_MODELS = {
  number: numberModel,
  operation: operationModel,
  'mapper.bits': bitsMapperModel,
  'mapper.color32': color32MapperModel,
  'selector.integer-words': integerWordsSelectorModel,
  'selector.color-rgba': colorRGBASelectorModel,
  'selector.bit-range': bitRangeSelectorModel,
  'composer.integer-words': integerWordsComposerModel,
  'composer.color-rgba': colorRGBAComposerModel,
  'converter.endianness': endiannessConverterModel,
  'monitor.number': numberMonitorModel,
  'monitor.color': colorMonitorModel,
  'monitor.bits': bitsMonitorModel,
  'monitor.led': ledMonitorModel,
  switch: switchModel,
  reroute: rerouteModel,
};

export type NodeKind = keyof typeof NODE_MODELS;

/** The store node of a kind */
export type NodeOfKind<K extends NodeKind> = ReturnType<(typeof NODE_MODELS)[K]['create']>;

/** The options a kind's `create` takes */
export type CreateOptionsOf<K extends NodeKind> = Parameters<(typeof NODE_MODELS)[K]['create']>[1];

/**
 * A node's `type`, plus `.<subtype>` for types that have one (`selector.integer-words`), known or
 * not (`monitor.graph`); the bare type when the subtype field is absent (a `composer` kept opaque,
 * D7). An `operation` is data, not part of the kind: `operation`, or `operation.add` for an
 * operation this version doesn't know. The only place that reads type/subtype pairs.
 */
export function kindName(node: { type: string }): string {
  const subtypes = NODE_SUBTYPES[node.type as keyof typeof NODE_SUBTYPES] as
    | { field: string; known: readonly string[]; inKindName?: boolean }
    | undefined;
  if (!subtypes) return node.type;
  const subtype = (node as Record<string, unknown>)[subtypes.field];
  if (subtype === undefined) return node.type;
  if (subtypes.inKindName === false && subtypes.known.includes(subtype as string)) {
    return node.type;
  }
  return `${node.type}.${typeof subtype === 'string' ? subtype : JSON.stringify(subtype)}`;
}

/**
 * The kind of a node (`kindName`), or `null` for one kept opaque from the document (D7): an unknown
 * type or subtype, or a later version of a known kind
 */
export function kindOf(node: { type: string }): NodeKind | null {
  if (hasUnknownKind(node)) return null;
  const kind = kindName(node);
  return Object.prototype.hasOwnProperty.call(NODE_MODELS, kind) ? (kind as NodeKind) : null;
}

/** Whether a node is of the given kind (narrows it to the kind's node) */
export function isKind<K extends NodeKind>(
  node: CalculatorNode | null | undefined,
  kind: K
): node is NodeOfKind<K> {
  return node != null && kindOf(node) === kind;
}

/** The model of a node's kind; `null` for an unknown kind */
export function modelOf(node: { type: string }): NodeKindModel | null {
  const kind = kindOf(node);
  return kind ? (NODE_MODELS[kind] as NodeKindModel) : null;
}
