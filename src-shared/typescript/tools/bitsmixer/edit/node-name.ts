/**
 * Naming a node, or a chain's port: the rules of a name, and one name for one node of the sheet.
 * Only a changed name is checked, so a document's that breaks a rule, or that two nodes have, can
 * be confirmed as it is.
 */
import { isNameable, portNames, storedName } from '@shared/tools/bitsmixer/projection/node-names';
import { SECRET_NAME } from '../../../format/bitsmixer/schema';
import { cleanName, nameRefusalOf, namesOf, type NameRefusal } from '@shared/utils/names';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';

/** Whether the node has a name to edit: its own, its port's, or its group's of variables */
export function canRename(node: BmUiNode): boolean {
  if (node.kind === 'variables') return !!node.definition;
  return isNameable(node) || node.kind === 'chainInput' || node.kind === 'chainOutput';
}

/** The name its editor starts with */
export function editedName(node: BmUiNode): string {
  if (node.kind === 'chainInput' || node.kind === 'chainOutput') return node.raw.name;
  if (node.kind === 'variables') return node.definition?.name ?? '';
  return isNameable(node) ? (node.name ?? '') : '';
}

/**
 * Why a node of a sheet can't become a secret of its own with this name, or null: on the sheet no
 * other node has it, and in the document no other secret, as two with one name are one
 */
export function newSecretRefusal(
  name: string,
  id: string,
  nodes: readonly BmUiNode[],
  otherSheets: readonly BmUiNode[]
): NameRefusal | null {
  if (!SECRET_NAME.test(name)) return { key: 'ui.names.secretName', values: {} };
  const isTaken = [...nodes, ...otherSheets].some(n => n.kind === 'secret' && n.name === name);
  if (isTaken) return { key: 'ui.names.secretTaken', values: { name } };
  return nameRefusalOf(name, namesOf(nodes, storedName, id), 'nodeTaken');
}

/**
 * What naming a node `text` does: its name, none taking it away, on the node or its chain port
 * (`port`); why it can't, or null where nothing changes (a port keeps the name it has)
 */
export function naming(
  nodes: readonly BmUiNode[],
  id: string,
  text: string
):
  | { name: string | undefined; port: 'chainInput' | 'chainOutput' | null }
  | { refused: NameRefusal }
  | null {
  const node = nodes.find(n => n.id === id);
  // A group's name is the document's (variables-edits.ts)
  if (!node || node.kind === 'variables' || !canRename(node) || text === editedName(node))
    return null;
  const name = cleanName(text);
  const port = node.kind === 'chainInput' || node.kind === 'chainOutput' ? node.kind : null;
  // A secret's name says which value it is: it always has one, and several nodes can share it
  const isSecret = node.kind === 'secret';
  if (!name) return port || isSecret ? null : { name: undefined, port };
  if (isSecret && !SECRET_NAME.test(name))
    return { refused: { key: 'ui.names.secretName', values: {} } };
  const others = isSecret ? nodes.filter(({ kind }) => kind !== 'secret') : nodes;
  const refused = port
    ? nameRefusalOf(
        name,
        portNames(nodes, port, id),
        port === 'chainInput' ? 'inputTaken' : 'outputTaken'
      )
    : nameRefusalOf(name, namesOf(others, storedName, id), 'nodeTaken');
  return refused ? { refused } : { name, port };
}
