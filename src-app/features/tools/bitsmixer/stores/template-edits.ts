/**
 * The Template node's edits (projection/template.ts): its template and its slots' rules, one
 * edit each, with the wires that follow a renamed slot and those a removed slot takes away.
 */
import type { PortRef } from '@features/node-canvas/graph/edges';
import { samePort } from '@features/node-canvas/graph/edges';
import {
  TEMPLATE_OP,
  templateEdit,
  withSlotRule,
} from '@shared/tools/bitsmixer/projection/template';
import { convertedType, passesThrough } from '@shared/tools/bitsmixer/projection/converters';
import type { BmEdge, BmSheet, BmUiNode, OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { converterOf, outputTypeOf } from './ports';

/**
 * The wires an edit of the template took away, by the node's parameters after it: the node says
 * so until its next edit replaces them
 */
export const templateRemovedWires = new WeakMap<object, number>();

function templateNode(nodes: readonly BmUiNode[], id: string): OpNode | null {
  const node = nodes.find(n => n.id === id);
  return node?.kind === 'op' && node.op === TEMPLATE_OP ? node : null;
}

function withParams(nodes: BmUiNode[], id: string, params: OpNode['params']): BmUiNode[] {
  return nodes.map(n => (n.id === id && n.kind === 'op' ? { ...n, params } : n));
}

/**
 * A new template's text: its slots' rules, and its wires (a kept slot's under its name now, a
 * removed slot's gone, counted). Null when the text is refused or changes nothing
 */
export function editedTemplate(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  id: string,
  text: string
): { nodes: BmUiNode[]; edges: BmEdge[]; removed: number } | null {
  const node = templateNode(sheet.nodes, id);
  if (!node) return null;
  const edit = templateEdit(node.params, text);
  if (!edit || (edit.template === node.params.template && edit.slots === node.params.slots))
    return null;
  const renamed = new Map([...edit.kept].map(([name, from]) => [from, name]));
  let removed = 0;
  let moved = false;
  const edges = sheet.edges.flatMap(e => {
    if (e.to.node !== id) return [e];
    const name = renamed.get(e.to.port);
    if (name === undefined) {
      removed++;
      return [];
    }
    if (name === e.to.port) return [e];
    moved = true;
    return [{ ...e, to: { ...e.to, port: name } }];
  });
  const params = { ...node.params, template: edit.template, slots: edit.slots };
  if (removed) templateRemovedWires.set(params, removed);
  return {
    nodes: withParams(sheet.nodes, id, params),
    edges: removed || moved ? edges : sheet.edges,
    removed,
  };
}

/** A slot's rule changed; null when it's no slot of a Template, or the rule is already so */
export function withTemplateRule(
  nodes: BmUiNode[],
  id: string,
  slot: string,
  patch: Parameters<typeof withSlotRule>[2]
): BmUiNode[] | null {
  const node = templateNode(nodes, id);
  if (!node) return null;
  const slots = withSlotRule(node.params, slot, patch);
  return slots === null ? null : withParams(nodes, id, { ...node.params, slots });
}

/**
 * A new wire into a Template's slot that carries bytes: the slot's bytes rule waits for the first
 * value (the hidden Detect encoding's answer becomes the rule, runtime.ts), as a Tree cell's does.
 * The same source wired again keeps the rule
 */
export function templateWired(
  before: Pick<BmSheet, 'nodes' | 'edges'>,
  sheet: BmSheet,
  from: PortRef,
  to: PortRef
): BmUiNode[] {
  if (!templateNode(sheet.nodes, to.node)) return sheet.nodes;
  const previous = before.edges.find(e => samePort(e.to, to));
  if (previous && samePort(previous.from, from)) return sheet.nodes;
  const edge = sheet.edges.find(e => samePort(e.to, to));
  const conv = edge && converterOf(sheet, edge);
  const carried = outputTypeOf(sheet, from);
  const type = conv && !passesThrough(conv) ? convertedType(carried, conv.op) : carried;
  if (type !== 'bytes') return sheet.nodes;
  return withTemplateRule(sheet.nodes, to.node, to.port, { bytes: 'detect' }) ?? sheet.nodes;
}
