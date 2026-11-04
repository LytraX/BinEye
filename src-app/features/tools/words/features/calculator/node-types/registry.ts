/**
 * The node type registry: every node kind's definition (model, view, palette). See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 *
 * It imports the kinds' components, so only the sheet, the toolbar and the minimap read it. Code
 * without React (evaluator, validity, store) uses models.ts.
 */
import { themeColor } from '@shared/theme/theme';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { CreateOptionsOf, kindOf, NodeKind, NodeOfKind } from './models';
import type { NodeColorToken, NodeKindDefinition } from './types';
import { numberDefinition } from './number/definition';
import { operationDefinition } from './operation/definition';
import { bitsMapperDefinition } from './mapper-bits/definition';
import { color32MapperDefinition } from './mapper-color32/definition';
import { integerWordsSelectorDefinition } from './selector-integer-words/definition';
import { colorRGBASelectorDefinition } from './selector-color-rgba/definition';
import { bitRangeSelectorDefinition } from './selector-bit-range/definition';
import { integerWordsComposerDefinition } from './composer-integer-words/definition';
import { colorRGBAComposerDefinition } from './composer-color-rgba/definition';
import { endiannessConverterDefinition } from './converter-endianness/definition';
import { numberMonitorDefinition } from './monitor-number/definition';
import { colorMonitorDefinition } from './monitor-color/definition';
import { bitsMonitorDefinition } from './monitor-bits/definition';
import { ledMonitorDefinition } from './monitor-led/definition';
import { switchDefinition } from './switch/definition';

/** One definition per kind; a kind in models.ts without a definition here doesn't compile */
export const NODE_DEFINITIONS: {
  [K in NodeKind]: NodeKindDefinition<K, NodeOfKind<K>, CreateOptionsOf<K>>;
} = {
  number: numberDefinition,
  operation: operationDefinition,
  'mapper.bits': bitsMapperDefinition,
  'mapper.color32': color32MapperDefinition,
  'selector.integer-words': integerWordsSelectorDefinition,
  'selector.color-rgba': colorRGBASelectorDefinition,
  'selector.bit-range': bitRangeSelectorDefinition,
  'composer.integer-words': integerWordsComposerDefinition,
  'composer.color-rgba': colorRGBAComposerDefinition,
  'converter.endianness': endiannessConverterDefinition,
  'monitor.number': numberMonitorDefinition,
  'monitor.color': colorMonitorDefinition,
  'monitor.bits': bitsMonitorDefinition,
  'monitor.led': ledMonitorDefinition,
  switch: switchDefinition,
};

/** The definition of a node's kind; `null` for an unknown kind (kept opaque, D7) */
export function definitionOf(node: { type: string }): NodeKindDefinition | null {
  const kind = kindOf(node);
  return kind ? (NODE_DEFINITIONS[kind] as NodeKindDefinition) : null;
}

/** Every definition, in registry order */
export function nodeDefinitions(): NodeKindDefinition[] {
  return Object.values(NODE_DEFINITIONS) as NodeKindDefinition[];
}

/** Minimap colour of a node whose kind is unknown (as before the registry) */
const UNKNOWN_NODE_COLOR_TOKEN: NodeColorToken = 'numberAtomic';

/** A node's colour token: its kind's, or the node's own (Number Link) */
export function nodeColorToken(node: CalculatorNode): NodeColorToken {
  const definition = definitionOf(node);
  if (!definition) return UNKNOWN_NODE_COLOR_TOKEN;
  return definition.view.nodeColorToken?.(node) ?? definition.view.colorToken;
}

/** Estimated size (header included) of an unmeasured node of an unknown kind (as before) */
const UNKNOWN_NODE_SIZE = { width: 380, height: 120 };

/** Estimated size (header included) of a node that hasn't been measured: its kind's `minSize` */
export function nodeMinSize(node: { type: string }): { width: number; height: number } {
  return definitionOf(node)?.view.minSize ?? UNKNOWN_NODE_SIZE;
}

/** The theme colour of a colour token */
export function nodeAccentColor(token: NodeColorToken): string {
  return themeColor(`tools.words.sheets.calculator.nodes.${token}.accent`);
}
