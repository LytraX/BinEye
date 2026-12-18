/**
 * Naming a calculator's node: the rules of a name, and one name for one node of the sheet. Only a
 * changed name is checked, so a document's that breaks a rule, or that two nodes have, can be
 * confirmed as it is.
 */
import { isNameable, storedName } from '@shared/tools/words/domain/node-names';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { cleanName, nameRefusalOf, namesOf, type NameRefusal } from '@shared/utils/names';

/** The name a node gets, none taking its own away; why it can't; or null where nothing changes */
export function naming(
  nodes: readonly CalculatorNode[],
  id: string,
  text: string
): { name: string | undefined } | { refused: NameRefusal } | null {
  const node = nodes.find(n => n.id === id);
  if (!node || !isNameable(node) || text === (node.name ?? '')) return null;
  const name = cleanName(text);
  const refused = name ? nameRefusalOf(name, namesOf(nodes, storedName, id), 'nodeTaken') : null;
  return refused ? { refused } : { name: name || undefined };
}
