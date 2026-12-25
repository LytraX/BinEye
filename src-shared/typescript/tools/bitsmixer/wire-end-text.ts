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

/** A port of a chain whose instance isn't on the sheet, named by one of it that is */
function chainPort(sheet: BmSheet, hash: string, port: string): string | undefined {
  const holder = sheet.nodes.find(n => n.kind === 'chain' && n.definition.hash === hash);
  if (holder?.kind !== 'chain') return chainNameAt(sheet, hash);
  return words(chainTitle(holder.definition), portNameOf(holder, port));
}

function innerEnd(sheet: BmSheet, hash: string, id: string, port: string): string | undefined {
  const node = sheet.chains?.graph[hash]?.nodes[id];
  if (node?.type === 'chain') return chainPort(sheet, node.chain, port);
  if (node?.type === 'chainInput') return chainPort(sheet, hash, node.port);
  if (node?.type !== 'op') return undefined;
  const isParam = specOf(node.op)?.params.some(p => p.id === port);
  return words(opTitle(node.op), opText(node.op, `${isParam ? 'params' : 'ports'}.${port}.label`));
}

/** The output of the instance at `path` that gives an inner node's port */
function outputOf(sheet: BmSheet, path: readonly string[], inner: string[], port: string) {
  let source = `${inner[inner.length - 1]}.${port}`;
  for (let depth = inner.length - 1; depth >= 0; depth--) {
    const hash = definitionAt(sheet, [...path, ...inner.slice(0, depth)]);
    const output = hash && sheet.chains?.graph[hash]?.outputs.find(o => o.from === source);
    if (!output) return undefined;
    if (depth === 0) return output.port;
    source = `${inner[depth - 1]}.${output.port}`;
  }
  return undefined;
}

/**
 * `at`: the node with the error, whose own scope the end's id is in. `definition`: the one that has
 * the wire, when an instance is refused for a wire in its definition or in one inside it. Undefined
 * for an end that isn't found
 */
export function wireEndText(
  sheet: BmSheet,
  end: string,
  at: string | undefined,
  titleOf: (node: BmUiNode) => string,
  definition?: string
): string | undefined {
  const dot = end.lastIndexOf('.');
  // A definition's own output, by its port alone
  if (dot < 0) return definition && chainPort(sheet, definition, end);
  const port = end.slice(dot + 1);
  const path = end.slice(0, dot).split('/');
  const id = path[path.length - 1];
  const named = (node: BmUiNode | undefined, one: string) =>
    node && words(titleOf(node), portNameOf(node, one));
  const around = at?.split('/') ?? [];
  if (path.length > 1) {
    // Out of a chain that the error isn't in: the chain is what shows there
    const out = at === undefined ? -1 : path.slice(0, -1).findIndex((one, k) => one !== around[k]);
    const instance = path.slice(0, out + 1);
    const output = out < 0 ? undefined : outputOf(sheet, instance, path.slice(out + 1), port);
    if (output !== undefined && out > 0)
      return chainPort(sheet, definitionAt(sheet, instance) ?? '', output);
    if (output !== undefined)
      return named(
        sheet.nodes.find(n => n.id === path[0]),
        output
      );
    const hash = definitionAt(sheet, path.slice(0, -1));
    return hash === undefined ? undefined : innerEnd(sheet, hash, id, port);
  }
  const inside = definition ?? definitionAt(sheet, around.slice(0, -1));
  const inner = inside === undefined ? undefined : innerEnd(sheet, inside, id, port);
  if (inner !== undefined) return inner;
  return named(
    sheet.nodes.find(n => n.id === (hiddenOwner(id) || id)),
    port
  );
}
