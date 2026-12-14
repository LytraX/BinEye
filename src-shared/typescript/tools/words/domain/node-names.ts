/**
 * The names of a calculator's nodes: which kinds the app gives one to, and what they are. Wires and
 * everything else in a document go by id; a name is for people and scripts.
 */
import { hasUnknownKind } from '@shared/format/words';
import type { CalculatorNode } from './nodes';

/** The kinds that say what they do by their title; a later build's node of these isn't named either */
const UNNAMED: ReadonlySet<string> = new Set([
  'operation',
  'mapper',
  'selector',
  'composer',
  'converter',
  'reroute',
]);

/**
 * The inputs and what shows a value. A Number Link isn't one: it has its sheet's name, and the sheet
 * is the input
 */
export function isNameable(node: CalculatorNode): boolean {
  if (hasUnknownKind(node)) return false;
  return (
    node.type === 'switch' ||
    node.type === 'monitor' ||
    (node.type === 'number' && node.refId === null)
  );
}

/** A node's name as the document has it, whatever its kind: an unknown one's may be anything */
export function storedName(node: CalculatorNode): string | undefined {
  const name: unknown = node.name;
  return typeof name === 'string' ? name : undefined;
}

/** The name a node's title shows; a blank one in a document is none */
export function givenName(node: CalculatorNode): string | undefined {
  const named = isNameable(node) || (hasUnknownKind(node) && !UNNAMED.has(node.type));
  const name = named ? storedName(node) : undefined;
  return name?.trim() ? name : undefined;
}
