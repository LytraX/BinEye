import type { BmChain, BmErrorInfo } from './client/types';
import type { BmSheet } from './projection/sheet';
import { chainTitle } from './chain-texts';
import { unnamedNodeTitle } from './node-titles';
import { errorText, opTitle } from './ops';
import { unreadTextEncoding } from './projection/inline-data';
import { givenName } from './projection/node-names';
import { definitionOfProjection } from './projection/projected-definitions';

/** The definition and inner node to focus when opening an instance's error. */
export function chainErrorTarget(instance: string, path: string | undefined) {
  const parts = path?.split('/');
  if (!parts || parts.length < 2 || parts[0] !== instance || parts.some(id => !id)) return null;
  return { instance, path: parts.slice(0, -1).join('/'), node: parts[parts.length - 1] };
}

/** The localized title of the version named by an engine diagnostic. */
export function chainNameAt(sheet: BmSheet, hash: string): string | undefined {
  const name = sheet.chains?.names[hash];
  const definition = sheet.chains?.graph[hash];
  return name && definition ? chainTitle({ id: definition.id, card: { name } }) : name;
}

/** The Input whose text can't be read, which the engine has as an op */
function inputTitle(chain: BmChain | undefined, id: string): string {
  const made = chain && definitionOfProjection(chain);
  const node = made?.sheet.nodes.find(n => n.id === id);
  return node ? (givenName(node) ?? unnamedNodeTitle(node, undefined)) : '';
}

export function chainPath(sheet: BmSheet, instance: string, path?: string, innerOp?: string) {
  const root = sheet.nodes.find(n => n.id === instance);
  const target = chainErrorTarget(instance, path);
  if (!target || root?.kind !== 'chain') return null;
  const graph = sheet.chains?.graph;
  const titles = [chainTitle(root.definition)];
  let hash = root.definition.hash;
  let op: string | undefined;
  for (const id of [...target.path.split('/').slice(1), target.node]) {
    const node = graph?.[hash]?.nodes[id];
    if (node?.type === 'chain') {
      hash = node.chain;
      titles.push(chainNameAt(sheet, hash) ?? id);
    } else {
      op = node?.type === 'op' ? node.op : id === target.node ? innerOp : undefined;
      titles.push(
        (unreadTextEncoding(op) !== null && inputTitle(graph?.[hash], id)) ||
          (op ? opTitle(op) : id)
      );
    }
  }
  return { titles, op, target };
}

export function chainDiagnosticTitle(
  sheet: BmSheet,
  id: string,
  definition?: string
): string | undefined {
  if (definition) {
    const local = sheet.chains?.graph[definition]?.nodes[id];
    if (local?.type === 'chain') return chainNameAt(sheet, local.chain);
    if (local?.type === 'op') return opTitle(local.op);
    return undefined;
  }
  const rootId = id.split('/')[0];
  const root = sheet.nodes.find(n => n.id === rootId);
  const path = chainPath(sheet, rootId, id);
  if (path) return path.titles.join(' › ');
  if (root?.kind === 'chain') return chainTitle(root.definition);
  return undefined;
}

export function chainErrorText(
  sheet: BmSheet,
  instance: string,
  error: BmErrorInfo,
  innerOp?: string
): string {
  const values = { ...error.values };
  for (const field of ['chain', 'through', 'in', 'op']) {
    const name = chainNameAt(sheet, values[field]);
    if (name) values[field] = name;
  }
  const path = chainPath(sheet, instance, error.node, innerOp);
  const titles = path ? `${path.titles.join(' › ')}: ` : '';
  // The definition by its hash, as `values` has its name now
  return errorText({ ...error, values }, path?.op, text => titles + text, error.values.in);
}
