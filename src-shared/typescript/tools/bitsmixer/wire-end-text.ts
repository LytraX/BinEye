/** An end of a wire that an engine error names ("n3.in"), as the sheet shows it: "Join · Items" */
import i18n from 'i18next';
import { chainNameAt } from './chain-path';
import { chainTitle } from './chain-texts';
import { opText, opTitle, specOf } from './ops';
import { portNameOf } from './port-names';
import { hiddenOwner } from './projection/hidden-ids';
import type { BmSheet, BmUiNode } from './projection/sheet';

const words = (node: string, port: string | undefined) =>
  port && port !== node ? i18n.t('tools.bitsmixer.sheet.wireEnd', { node, port }) : node;

/** The definition an instance's path leads to: the sheet's instance, then those inside it */
function definitionAt(sheet: BmSheet, path: readonly string[]): string | undefined {
  const [root, ...inner] = path;
  const node = sheet.nodes.find(n => n.id === root);
  let hash = node?.kind === 'chain' ? node.definition.hash : undefined;
  for (const id of inner) {
    const next = hash === undefined ? undefined : sheet.chains?.graph[hash]?.nodes[id];
    hash = next?.type === 'chain' ? next.chain : undefined;
  }
  return hash;
}

function innerEnd(sheet: BmSheet, hash: string, id: string, port: string): string | undefined {
  const node = sheet.chains?.graph[hash]?.nodes[id];
  if (node?.type === 'chain') return chainNameAt(sheet, node.chain);
  if (node?.type === 'chainInput') {
    const holder = sheet.nodes.find(n => n.kind === 'chain' && n.definition.hash === hash);
    if (holder?.kind !== 'chain') return undefined;
    return words(chainTitle(holder.definition), portNameOf(holder, node.port));
  }
  if (node?.type !== 'op') return undefined;
  const isParam = specOf(node.op)?.params.some(p => p.id === port);
  return words(opTitle(node.op), opText(node.op, `${isParam ? 'params' : 'ports'}.${port}.label`));
}

/**
 * `at`: the node with the error. An instance's can be its definition's, whose nodes are named by
 * their own ids. Undefined for an end that isn't found
 */
export function wireEndText(
  sheet: BmSheet,
  end: string,
  at: string | undefined,
  titleOf: (node: BmUiNode) => string
): string | undefined {
  const dot = end.lastIndexOf('.');
  const port = end.slice(dot + 1);
  const path = end.slice(0, dot).split('/');
  const id = path[path.length - 1];
  if (path.length > 1) {
    const hash = definitionAt(sheet, path.slice(0, -1));
    return hash === undefined ? undefined : innerEnd(sheet, hash, id, port);
  }
  const around = at?.split('/') ?? [];
  const inside = definitionAt(sheet, around) ?? definitionAt(sheet, around.slice(0, -1));
  const inner = inside === undefined || id === at ? undefined : innerEnd(sheet, inside, id, port);
  if (inner !== undefined) return inner;
  const node = sheet.nodes.find(n => n.id === (hiddenOwner(id) || id));
  return node && words(titleOf(node), portNameOf(node, port));
}
