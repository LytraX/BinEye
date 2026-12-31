/**
 * The edits of a sheet as functions of its nodes and wires: what the sheet's store does when the
 * user edits it on the canvas, and what an agent's `edit_document` does to a document's sheet.
 * Each gives the nodes or wires anew, or the same array when nothing changes.
 */
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import {
  connect as connectEdge,
  disconnectReceiver,
  removeNode as removeNodeEdges,
  type EdgeSockets,
  type PortRef,
} from '@shared/domain/edges';
import { dissolveNodeEdges } from '@shared/domain/junction-edges';
import { constantFits } from '@shared/format/bitsmixer/schema';
import { CHAIN_PORT_TYPES } from '@shared/tools/bitsmixer/op-spec';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { isNameable } from '@shared/tools/bitsmixer/projection/node-names';
import { MAX_ROWS, tidyInputs, type CheckRow } from '@shared/tools/bitsmixer/projection/check';
import { tidyConverters } from '@shared/tools/bitsmixer/projection/converters';
import { DEFAULT_REPEAT } from '@shared/tools/bitsmixer/projection/repeat-form';
import { reportMarkdown, reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import { keptSlotNames } from '@shared/tools/bitsmixer/projection/text-slots';
import {
  isLinkedNumber,
  withLinkedNumber,
  type LinkedNumber,
} from '@shared/tools/bitsmixer/links/words-link';
import type { WordsLink } from '@shared/format/bitsmixer/schema';
import type {
  BmSheet,
  BmUiNode,
  CheckMonitorNode,
  InputNode,
  ListInputNode,
  SecretNode,
  NumberInputNode,
  RepeatMode,
  ReportNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import { withKeptConverter, withReadConverter } from './converters';
import { withParam } from './custom-alphabet';
import { hasExactHeight, leastSizeOf } from './node-sizes';
import { templateWired } from './template-edits';
import { canWire, neededConverter, outputTypeOf, portOf, typeKnown, unknownEnd } from './wires';

/** A sheet's nodes and wires: what an edit changes */
export type SheetGraph = Pick<BmSheet, 'nodes' | 'edges'> & Partial<Pick<BmSheet, 'chains'>>;

export function mapNode(nodes: BmUiNode[], id: string, f: (n: BmUiNode) => BmUiNode): BmUiNode[] {
  return nodes.map(n => (n.id === id ? f(n) : n));
}

/**
 * The Check monitors' letters after a change: wired or used by a row, in the order they
 * came; the nodes array is kept when nothing changed
 */
export function tidyChecks(nodes: BmUiNode[], edges: BmSheet['edges']): BmUiNode[] {
  let changed = false;
  const next = nodes.map(n => {
    if (n.kind !== 'monitor.check') return n;
    const inputs = tidyInputs(n, edges);
    if (inputs.length === n.inputs.length && inputs.every((l, i) => l === n.inputs[i])) return n;
    changed = true;
    return { ...n, inputs } as CheckMonitorNode;
  });
  return changed ? next : nodes;
}

/**
 * A wire's converter goes when its types stop differing (converters.ts), whatever changed
 * them (a wire upstream, a bypass, a parameter, another sheet shown): after every change of the
 * nodes or the wires, so it comes back with its defaults when they differ again
 */
export function tidiedConverters(sheet: SheetGraph): BmSheet['edges'] {
  return tidyConverters(
    sheet.edges,
    e => neededConverter(sheet, e),
    e => (unknownEnd(sheet, e) ? null : withReadConverter(e, e.converter?.raw ?? {})) ?? e,
    e => (typeKnown(sheet, e.from) ? null : withKeptConverter(e))
  );
}

/** Whether a Chain input's or output's first wire can give it `type` (a port's value type) */
export function firstWireTypes(type: string): boolean {
  return PORT_TYPES.has(type);
}

const PORT_TYPES = new Set<string>(CHAIN_PORT_TYPES);

/**
 * The nodes with a Chain input's or output's type set from its first wire (the other end's type),
 * its values dropped where they don't fit it; null when this wire sets none
 */
export function firstWireTyped(sheet: SheetGraph, from: PortRef, to: PortRef): BmUiNode[] | null {
  const source = sheet.nodes.find(n => n.id === from.node);
  const receiver = sheet.nodes.find(n => n.id === to.node);
  let node: BmUiNode | undefined;
  let type: string | undefined;
  if (source?.kind === 'chainInput' && !sheet.edges.some(e => e.from.node === source.id)) {
    node = source;
    type = receiver ? portOf(receiver, to.port)?.type : undefined;
  } else if (
    receiver?.kind === 'chainOutput' &&
    !sheet.edges.some(e => e.to.node === receiver.id)
  ) {
    node = receiver;
    type = outputTypeOf(sheet, from);
  }
  if (!node || !type || !PORT_TYPES.has(type)) return null;
  if (node.kind !== 'chainInput' && node.kind !== 'chainOutput') return null;
  if (node.raw.valueType === type) return null;
  const raw = { ...node.raw, valueType: type } as Record<string, unknown>;
  for (const field of ['default', 'test']) {
    const value = raw[field] as Parameters<typeof constantFits>[1] | null | undefined;
    if (value && !constantFits(type as never, value)) delete raw[field];
  }
  const id = node.id;
  return sheet.nodes.map(n => (n.id === id ? ({ ...n, raw } as BmUiNode) : n));
}

/**
 * A wire from `from` into `to`, when the sheet allows it (types, loops; `insert`: through a
 * converter where the canvas's setting adds one); the wire already on `to` is replaced. Null when
 * it doesn't. A Tree record's cells are wired by its own edit
 */
export function connected(
  sheet: SheetGraph,
  from: PortRef,
  to: PortRef,
  insert: boolean,
  sockets?: EdgeSockets
): SheetGraph | null {
  // A Chain input's or output's first wire gives it its type
  const typed = firstWireTyped(sheet, from, to);
  const state = typed ? { ...sheet, nodes: typed } : sheet;
  if (!canWire(state as BmSheet, from, to, insert)) return null;
  const edges = connectEdge(sheet.edges, from, to, sockets);
  const nodes = tidyChecks(typed ?? sheet.nodes, edges);
  return { edges, nodes: templateWired(sheet, { ...sheet, nodes, edges }, from, to) };
}

/** The wire into `to` taken out; with `from`, only the one that comes from there */
export function disconnected(sheet: SheetGraph, to: PortRef, from?: PortRef): SheetGraph {
  const edges = disconnectReceiver(sheet.edges, to, from);
  return { edges, nodes: tidyChecks(sheet.nodes, edges) };
}

/** The sheet without a node and its wires; a Reroute is only a bend, its wires carry on */
export function nodeRemoved(sheet: SheetGraph, id: string): SheetGraph {
  const gone = sheet.nodes.find(n => n.id === id);
  const edges =
    gone?.kind === 'reroute'
      ? dissolveNodeEdges(sheet.edges, id)
      : removeNodeEdges(sheet.edges, id);
  return {
    nodes: tidyChecks(
      sheet.nodes.filter(n => n.id !== id),
      edges
    ),
    edges,
  };
}

/** The sheet without these nodes and their wires (`nodeRemoved`, for each) */
export const nodesRemoved = (sheet: SheetGraph, ids: readonly string[]): SheetGraph =>
  ids.reduce(nodeRemoved, sheet);

/** An op's parameter, or a chain instance's promoted one; nothing for another node */
export function paramSet(nodes: BmUiNode[], id: string, param: string, value: BmParam): BmUiNode[] {
  return mapNode(nodes, id, n =>
    n.kind === 'op'
      ? { ...n, params: withParam(specOf(n.op), n.params, param, value) }
      : n.kind === 'chain' && n.definition.params.some(p => p.id === param)
        ? { ...n, params: { ...n.params, [param]: value } }
        : n
  );
}

/** A node's own size, its width or its height alone where only one is given, never under its least */
export function nodeResized(
  nodes: BmUiNode[],
  id: string,
  { width, height }: { width?: number; height?: number }
): BmUiNode[] {
  return mapNode(nodes, id, n => {
    const least = leastSizeOf(n);
    if (!least) return n;
    return {
      ...n,
      ...(width === undefined ? {} : { width: Math.max(least.width, Math.round(width)) }),
      ...(height === undefined ? {} : { height: Math.max(least.height, Math.round(height)) }),
      ...(height !== undefined && n.kind === 'input' ? { exactHeight: true } : {}),
    } as BmUiNode;
  });
}

/**
 * An Input's or a List's height given back to its lines, the width kept. The same array when it is
 * theirs already; an Input's `height` that is only a limit stays
 */
export function nodeHeightAutomatic(nodes: BmUiNode[], id: string): BmUiNode[] {
  const node = nodes.find(n => n.id === id);
  const given =
    node && (hasExactHeight(node) || (node.kind === 'input.list' && node.height !== undefined));
  if (!given) return nodes;
  return mapNode(nodes, id, n => {
    const { height: _height, exactHeight: _exact, ...rest } = n as InputNode;
    void _height;
    void _exact;
    return rest as BmUiNode;
  });
}

/** A node's name; none removes it, but a Secret's, which always has one */
export function nodeNamed(nodes: BmUiNode[], id: string, name: string | undefined): BmUiNode[] {
  return mapNode(nodes, id, n => {
    if (!isNameable(n) || n.name === name) return n;
    if (n.kind === 'secret') return name === undefined ? n : { ...n, name };
    const { name: _was, ...unnamed } = n;
    void _was;
    return (name === undefined ? unnamed : { ...n, name }) as BmUiNode;
  });
}

/** The own fields of a Number, a List or a Secret. A linked Number's come from its document alone */
export function inputFieldsSet(
  nodes: BmUiNode[],
  id: string,
  fields: Partial<Pick<NumberInputNode, 'text' | 'bits' | 'signed' | 'widthChosen'>> &
    Partial<Pick<ListInputNode, 'itemType' | 'mark' | 'group' | 'as'>> &
    Partial<Pick<SecretNode, 'form'>>
): BmUiNode[] {
  return mapNode(nodes, id, n =>
    (n.kind === 'input.number' && !n.link) || n.kind === 'input.list' || n.kind === 'secret'
      ? ({ ...n, ...fields } as BmUiNode)
      : n
  );
}

/** A Number linked to a Words document's value, which it has from now on */
export function numberLinked(
  nodes: BmUiNode[],
  id: string,
  value: LinkedNumber,
  link: WordsLink
): BmUiNode[] {
  return mapNode(nodes, id, n =>
    n.kind === 'input.number' ? withLinkedNumber(n, value, link) : n
  );
}

export function numberUnlinked(nodes: BmUiNode[], id: string, value: LinkedNumber): BmUiNode[] {
  return mapNode(nodes, id, n => {
    if (!isLinkedNumber(n)) return n;
    const { link, ...own } = n;
    void link;
    return { ...own, ...value };
  });
}

/**
 * Bypasses ops and chain instances or turns them on; a node that isn't one is left as it is. The
 * same array when nothing changes, so nothing marks the document
 */
export function nodesBypassed(nodes: BmUiNode[], ids: readonly string[], on: boolean): BmUiNode[] {
  const change = new Set(ids);
  // A chain instance keeps the flag on its document node
  const flag = (n: BmUiNode) =>
    n.kind === 'op' ? (n.bypass ?? false) : n.kind === 'chain' ? n.raw.bypass === true : on;
  if (!nodes.some(n => change.has(n.id) && flag(n) !== on)) return nodes;
  return nodes.map(n => {
    if (!change.has(n.id) || flag(n) === on) return n;
    if (n.kind === 'chain') {
      const { bypass: _was, ...raw } = n.raw;
      void _was;
      return { ...n, raw: on ? { ...raw, bypass: true } : raw };
    }
    if (n.kind !== 'op') return n;
    if (on) return { ...n, bypass: true };
    const { bypass: _off, ...rest } = n;
    void _off;
    return rest;
  });
}

/**
 * Repeat on ops and chain instances, or off (null); a patch changes only its fields of each
 * node's mode. The same array when nothing changes
 */
export function nodesRepeated(
  nodes: BmUiNode[],
  ids: readonly string[],
  mode: RepeatMode | Partial<RepeatMode> | null
): BmUiNode[] {
  const change = new Set(ids);
  let changed = false;
  const next = nodes.map(n => {
    if ((n.kind !== 'op' && n.kind !== 'chain') || !change.has(n.id)) return n;
    if (mode === null) {
      if (!n.repeat) return n;
      changed = true;
      const { repeat: _off, ...rest } = n;
      void _off;
      return rest;
    }
    const merged: RepeatMode = { ...DEFAULT_REPEAT, ...n.repeat, ...mode };
    if (n.repeat && JSON.stringify(n.repeat) === JSON.stringify(merged)) return n;
    changed = true;
    return { ...n, repeat: merged };
  });
  return changed ? next : nodes;
}

/**
 * A Report's text, syntax, mode or pictures: its slots follow its text, a renamed slot's wire
 * under its new name, a removed one's taken away; `insert` wires a slot as it's added. Null when
 * nothing changes, or the wire isn't allowed
 */
export function reportEdited(
  sheet: SheetGraph,
  id: string,
  patch: Partial<Pick<ReportNode, 'text' | 'syntax' | 'mode' | 'images'>>,
  insertConverters: boolean,
  insert?: { name: string; from: PortRef }
): SheetGraph | null {
  const node = sheet.nodes.find(n => n.id === id);
  if (node?.kind !== 'monitor.report') return null;
  const next = { ...node, ...patch };
  if (
    !insert &&
    next.text === node.text &&
    next.syntax === node.syntax &&
    next.mode === node.mode &&
    next.images === node.images
  )
    return null;

  let edges = sheet.edges;
  if (next.text !== node.text || next.syntax !== node.syntax) {
    const slots = reportMarkdown(next).names;
    const kept = keptSlotNames(reportMarkdown(node).names, slots, next.syntax === node.syntax);
    next.slots = slots.map(name => ({ name }));
    const ports = new Map([...kept].map(([to, from]) => [reportPortId(from), reportPortId(to)]));
    const updated = edges.flatMap(edge => {
      if (edge.to.node !== id) return [edge];
      const port = ports.get(edge.to.port);
      if (!port) return [];
      return port === edge.to.port ? [edge] : [{ ...edge, to: { ...edge.to, port } }];
    });
    if (updated.length !== edges.length || updated.some((edge, i) => edge !== edges[i]))
      edges = updated;
  }
  const nodes = mapNode(sheet.nodes, id, () => next);
  if (insert) {
    const to = { node: id, port: reportPortId(insert.name) };
    if (!canWire({ ...sheet, nodes, edges } as BmSheet, insert.from, to, insertConverters))
      return null;
    edges = connectEdge(edges, insert.from, to);
  }
  return { nodes, edges };
}

/**
 * A Check monitor's new row (its id made here, `r1`, `r2`, ... never reused in the node) at `at`,
 * or at the end; null past its most rows
 */
export function checkRowAdded(
  sheet: SheetGraph,
  check: string,
  row: Omit<CheckRow, 'id'>,
  at?: number
): { nodes: BmUiNode[]; id: string } | null {
  const node = sheet.nodes.find(n => n.id === check);
  if (node?.kind !== 'monitor.check' || node.rows.length >= MAX_ROWS) return null;
  const used = new Set(node.rows.map(r => r.id));
  let k = node.rows.length + 1;
  while (used.has(`r${k}`)) k++;
  const id = `r${k}`;
  const nodes = mapNode(sheet.nodes, check, n => {
    if (n.kind !== 'monitor.check') return n;
    const rows = [...n.rows];
    rows.splice(at ?? rows.length, 0, { id, ...row });
    return { ...n, rows };
  });
  return { nodes: tidyChecks(nodes, sheet.edges), id };
}

export function checkRowUpdated(
  sheet: SheetGraph,
  check: string,
  row: string,
  patch: Partial<Omit<CheckRow, 'id'>>
): BmUiNode[] {
  return tidyChecks(
    mapNode(sheet.nodes, check, n =>
      n.kind === 'monitor.check'
        ? { ...n, rows: n.rows.map(r => (r.id === row ? { ...r, ...patch } : r)) }
        : n
    ),
    sheet.edges
  );
}

export function checkRowRemoved(sheet: SheetGraph, check: string, row: string): BmUiNode[] {
  return tidyChecks(
    mapNode(sheet.nodes, check, n =>
      n.kind === 'monitor.check' ? { ...n, rows: n.rows.filter(r => r.id !== row) } : n
    ),
    sheet.edges
  );
}
