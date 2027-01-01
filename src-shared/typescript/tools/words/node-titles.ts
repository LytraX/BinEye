/**
 * The nodes' titles, as their headers read: the kinds' (their definitions' `titleKey`), and a
 * node's own (its name, an operation's mnemonic, a Number Link's sheet). Plain TypeScript, so what only
 * needs a node's name (a port's hover) doesn't load the kinds' components.
 */
import i18n from 'i18next';
import type { TranslationKey } from '@shared/i18n/keys';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { givenName } from '@shared/tools/words/domain/node-names';
import { isKind, kindName, kindOf, type NodeKind } from '@shared/tools/words/node-types/models';
import { isReferencedNumberNode } from '@shared/tools/words/node-types/number/model';
import { operationLabelKey } from '@shared/tools/words/node-types/operation/model';

export const NODE_TITLE_KEYS = {
  number: 'tools.words.nodes.number',
  operation: 'tools.words.nodes.operation',
  'mapper.bits': 'tools.words.nodes.mapperBits',
  'mapper.color32': 'tools.words.nodes.mapperColor32',
  'selector.integer-words': 'tools.words.nodes.selectorIntegerWords',
  'selector.color-rgba': 'tools.words.nodes.selectorColorRGBA',
  'selector.bit-range': 'tools.words.nodes.selectorBitRange',
  'composer.integer-words': 'tools.words.nodes.composerIntegerWords',
  'composer.color-rgba': 'tools.words.nodes.composerColorRGBA',
  'converter.endianness': 'tools.words.nodes.converterEndianness',
  'monitor.number': 'tools.words.nodes.monitorNumber',
  'monitor.color': 'tools.words.nodes.monitorColor',
  'monitor.bits': 'tools.words.nodes.monitorBits',
  'monitor.led': 'tools.words.nodes.monitorLed',
  switch: 'tools.words.nodes.switch',
  reroute: 'tools.words.nodes.reroute',
} as const satisfies Record<NodeKind, TranslationKey>;

/** A node's title: the name it was given, or what it says it is (`unnamedTitle`) */
export function nodeTitle(node: CalculatorNode, linkedSheet?: string): string {
  return givenName(node) ?? unnamedTitle(node, linkedSheet);
}

/**
 * The title of a node without a name. `linkedSheet` is the name of the number sheet a Number Link
 * reads; without one (the sheet is gone) the link says what it is. An unknown kind's is its name in
 * the document.
 */
export function unnamedTitle(node: CalculatorNode, linkedSheet?: string): string {
  if (isKind(node, 'operation')) return i18n.t(operationLabelKey(node.operation));
  if (isReferencedNumberNode(node)) {
    return linkedSheet === undefined ? i18n.t('tools.words.nodes.numberLink') : `"${linkedSheet}"`;
  }
  const kind = kindOf(node);
  return kind ? i18n.t(NODE_TITLE_KEYS[kind]) : kindName(node);
}
