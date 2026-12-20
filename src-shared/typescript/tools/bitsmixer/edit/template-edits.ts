/**
 * The Template node's edits (projection/template.ts): its template, its syntax, a slot's rename and
 * its slots' rules, one edit each, with the wires that follow a renamed slot and those a removed
 * slot takes away.
 */
import type { PortRef } from '@shared/domain/edges';
import { samePort } from '@shared/domain/edges';
import {
  TEMPLATE_OP,
  templateEdit,
  templatePortId,
  templateRename,
  templateSlotOf,
  withSlotRule,
  type TemplateEdit,
} from '@shared/tools/bitsmixer/projection/template';
import type { SlotSyntax } from '@shared/tools/bitsmixer/projection/text-slots';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { typeGiven } from '@shared/tools/bitsmixer/projection/converters';
import type { BmEdge, BmSheet, BmUiNode, OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { converterOf, outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';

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

type Edited = { nodes: BmUiNode[]; edges: BmEdge[]; removed: number } | null;

/** An edit's parameters and wires: a kept slot's wire under its name now, a removed slot's gone */
function applied(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  node: OpNode,
  edit: TemplateEdit
): Edited {
  if (
    edit.template === node.params.template &&
    edit.slots === node.params.slots &&
    edit.syntax === (node.params.syntax ?? 'dollar')
  )
    return null;
  const renamed = new Map([...edit.kept].map(([name, from]) => [from, name]));
  let removed = 0;
  let moved = false;
  const edges = sheet.edges.flatMap(e => {
    if (e.to.node !== node.id) return [e];
    const slot = templateSlotOf(e.to.port);
    const name = slot === null ? undefined : renamed.get(slot);
    if (name === undefined) {
      removed++;
      return [];
    }
    if (name === slot) return [e];
    moved = true;
    return [{ ...e, to: { ...e.to, port: templatePortId(name) } }];
  });
  const params = {
    ...node.params,
    template: edit.template,
    slots: edit.slots,
    ...(edit.syntax !== 'dollar' || node.params.syntax !== undefined
      ? { syntax: edit.syntax }
      : {}),
  };
  if (removed) templateRemovedWires.set(params, removed);
  return {
    nodes: withParams(sheet.nodes, node.id, params),
    edges: removed || moved ? edges : sheet.edges,
    removed,
  };
}

/**
 * A new template's text, or its syntax with the text read again: its slots' rules, and its wires
 * (a kept slot's under its name now, a removed slot's gone, counted). Null when the text is refused
 * or changes nothing
 */
export function editedTemplate(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  id: string,
  text: string,
  syntax?: SlotSyntax
): Edited {
  const node = templateNode(sheet.nodes, id);
  if (!node) return null;
  const edit = templateEdit(node.params, text, syntax);
  return edit ? applied(sheet, node, edit) : null;
}

/** Every occurrence of a slot renamed, its rules and wire kept; null when it can't be */
export function renamedTemplateSlot(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  id: string,
  from: string,
  to: string
): Edited {
  const node = templateNode(sheet.nodes, id);
  if (!node) return null;
  const edit = templateRename(node.params, from, to);
  return edit ? applied(sheet, node, edit) : null;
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
 * The same source wired again keeps the rule. A list's items are each read by themselves, so the
 * first says nothing of the others: its slot stays on Detect until another rule is picked
 */
export function templateWired(
  before: Pick<BmSheet, 'nodes' | 'edges'>,
  sheet: BmSheet,
  from: PortRef,
  to: PortRef
): BmUiNode[] {
  if (!templateNode(sheet.nodes, to.node)) return sheet.nodes;
  const slot = templateSlotOf(to.port);
  if (slot === null) return sheet.nodes;
  const previous = before.edges.find(e => samePort(e.to, to));
  if (previous && samePort(previous.from, from)) return sheet.nodes;
  const edge = sheet.edges.find(e => samePort(e.to, to));
  const conv = edge && converterOf(sheet, edge);
  const given = typeGiven(outputTypeOf(sheet, from), conv);
  if ((itemOf(given) ?? given) !== 'bytes') return sheet.nodes;
  return withTemplateRule(sheet.nodes, to.node, slot, { bytes: 'detect' }) ?? sheet.nodes;
}
