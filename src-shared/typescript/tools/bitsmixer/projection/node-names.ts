/**
 * The names of a sheet's nodes (UI.md, "Names"): which kinds the app gives one to, and the names they
 * have. Wires and everything else in a document go by id; a name is for people and scripts.
 */
import type { BmNodeKind, BmUiNode } from './sheet';

/**
 * The inputs and what shows or saves a value. An op and a chain's instance say what they do by their
 * title, and have several outputs a name wouldn't tell apart; a chain's port has a name of its own
 */
const NAMEABLE = [
  'file',
  'input',
  'input.number',
  'input.list',
  'secret',
  'request.http',
  'monitor.hex',
  'monitor.text',
  'monitor.tree',
  'monitor.check',
  'monitor.diff',
  'monitor.report',
  'monitor.entropy',
  'monitor.image',
  'monitor.save',
] as const satisfies readonly BmNodeKind[];
export type NameableNode = Extract<BmUiNode, { kind: (typeof NAMEABLE)[number] }>;

export function isNameable(node: BmUiNode): node is NameableNode {
  return (NAMEABLE as readonly string[]).includes(node.kind);
}

/** A node's name as the document has it, whatever its kind; a chain port's is the port's */
export function storedName(node: BmUiNode): string | undefined {
  if (node.kind === 'chainInput' || node.kind === 'chainOutput') return undefined;
  if (node.kind !== 'chain' && node.kind !== 'opaque') return node.name;
  const name = (node.raw as Record<string, unknown>).name;
  return typeof name === 'string' ? name : undefined;
}

/** The name a node's title shows; a blank one in a document is none */
export function givenName(node: BmUiNode): string | undefined {
  // A newer BinEye's node is named when its kind would be: an op and a chain's instance aren't
  const named =
    isNameable(node) ||
    (node.kind === 'opaque' && node.raw.type !== 'op' && node.raw.type !== 'chain');
  const name = named ? storedName(node) : undefined;
  return name?.trim() ? name : undefined;
}

/** The names of a chain's ports of one side, but `except`'s: its inputs' and outputs' are apart */
export function portNames(
  nodes: readonly BmUiNode[],
  side: 'chainInput' | 'chainOutput',
  except?: string
): string[] {
  return nodes.flatMap(node => (node.kind === side && node.id !== except ? [node.raw.name] : []));
}
