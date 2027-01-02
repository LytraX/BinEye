/**
 * Copying nodes: what goes with those chosen, as a document of one sheet, and that sheet's nodes
 * added to another under ids of its own. Pure; the clipboard and *Duplicate* both go through it.
 */
import { edgeTo, samePort, wouldCreateLoop, type PortRef } from '@shared/domain/edges';
import { wholePlace, type Point } from '@shared/domain/geometry';
import { framesOfNodes, nextFrameId, type NodeRects } from '@shared/domain/frames';
import {
  createManifest,
  isEmbedded,
  type ChainDoc,
  type ManifestDoc,
  type SheetDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer';
import { chainsOf, entryKey, nestedRefs, refKey } from '@shared/format/bitsmixer/chains';
import { FRAMES_MAX, type SheetFrame } from '@shared/format/common/frames';
import { withoutDocumentFlags } from '@shared/tools/bitsmixer/chain-edit';
import {
  NO_VARIABLES,
  VARIABLES_VERSION,
  variablesOf,
  type VariablesRead,
} from '@shared/format/bitsmixer/variables';
import { portNames } from '@shared/tools/bitsmixer/projection/node-names';
import {
  mapNodeSources,
  nodeSources,
  withoutReply,
} from '@shared/tools/bitsmixer/projection/node-sources';
import type { BmEdge, BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  treeOutline,
  treeSockets,
  validTreeRows,
  wiredTreeCell,
  type TreeRow,
} from '@shared/tools/bitsmixer/projection/tree-rows';
import { withGroups } from '@shared/tools/bitsmixer/projection/variables';
import { numberedName } from '@shared/utils/names';
import { withNodeId } from './collapse';
import { patchOfRef, refWithPatch } from './input-value';
import { sheetFromDoc, sheetToDoc, type LoadedSheet } from './manifest-glue';
import type { BoundaryMaker } from './new-node';
import { nodesRemoved } from './sheet-edits';
import { portOf } from './wires';

type SheetGraph = Pick<BmSheet, 'nodes' | 'edges'>;

export interface CopyFrom {
  sheet: LoadedSheet;
  /** The nodes' places as they're drawn: what tells which frames go with them */
  rects: NodeRects;
  /** A frame was chosen, and the nodes only as what is in it */
  isFrameChosen: boolean;
  sourceOf: (id: string) => SourceDoc | undefined;
  versions: readonly ChainDoc[];
  /** Entries of the document's chains that this build can't read */
  unreadable: readonly unknown[];
}

/** The wires that go with copied nodes wherever they go. The others: `wiresOutside` */
const isBetween =
  (copied: ReadonlySet<string>) =>
  ({ from, to }: Pick<BmEdge, 'from' | 'to'>): boolean =>
    copied.has(from.node) && copied.has(to.node);

/** The chosen nodes in the order of `ids`, back to front, with all that they need */
export function copiedDocument(ids: readonly string[], from: CopyFrom): ManifestDoc {
  const chosen = new Set(ids);
  const there = from.sheet.nodes.map(withoutReply);
  // A Reroute left behind is a bend of the wire between two that go
  const bends = there.filter(n => n.kind === 'reroute' && !chosen.has(n.id));
  const whole = nodesRemoved(
    { ...from.sheet, nodes: there },
    bends.map(n => n.id)
  );
  // One node can be all that is in a frame, and choosing it says nothing about the frame
  const isNodeAlone = chosen.size === 1 && !from.isFrameChosen;
  const frames = isNodeAlone ? [] : framesOfNodes(from.sheet.frames, from.rects, chosen);
  // From the whole sheet: with fewer wires, a wire's type can be another, and its conversion gone
  const doc = sheetToDoc(
    { ...from.sheet, ...whole, frames, id: 'sheet-1', displayName: '' },
    undefined
  );
  const nodes = ids.flatMap(id => doc.nodes.find(n => n.id === id) ?? []);
  const own = isBetween(chosen);
  const sheet: SheetDoc = {
    ...doc,
    nodes,
    edges: doc.edges.filter(own),
    ...(doc.convertedEdges && { convertedEdges: doc.convertedEdges.filter(own) }),
    ...(doc.twinSockets && { twinSockets: doc.twinSockets.filter(own) }),
    ...(doc.exactHeights && { exactHeights: doc.exactHeights.filter(id => chosen.has(id)) }),
  };
  const used = new Set(there.flatMap(n => (chosen.has(n.id) ? nodeSources(n) : [])));
  const { chains: _none, ...manifest } = createManifest('copied');
  void _none;
  const chains = usedChains(nodes, from);
  return {
    ...manifest,
    sheets: [sheet],
    sources: [...used].flatMap(id => from.sourceOf(id) ?? []).map(withoutPatch),
    ...(chains.length ? { chains } : {}),
    ...usedGroups(from.sheet, chosen),
  };
}

/** The document's variables with the groups that the nodes show, and no other */
function usedGroups(
  { nodes, variables = NO_VARIABLES }: LoadedSheet,
  chosen: ReadonlySet<string>
): Partial<Pick<ManifestDoc, 'variables'>> {
  const shown = new Set(
    nodes.flatMap(n => (n.kind === 'variables' && chosen.has(n.id) ? [n.group] : []))
  );
  const groups = variables.groups.filter(({ id }) => shown.has(id));
  return groups.length ? { variables: { version: VARIABLES_VERSION, groups } } : {};
}

/**
 * The bytes go with the edits over them made, so under a name of their own: another copy of the same
 * value names the entry too, without these edits
 */
const withoutPatch = (ref: SourceDoc): SourceDoc => {
  if (!isEmbedded(ref) || !patchOfRef(ref).length) return ref;
  return { ...refWithPatch(ref, [], ref.size), entry: `sources/${ref.id}/copied.bin` };
};

/** The versions the nodes name and those they hold, on every path */
function usedChains(
  nodes: readonly unknown[],
  { versions, unreadable }: Pick<CopyFrom, 'versions' | 'unreadable'>
): unknown[] {
  const byKey = new Map<string | undefined, unknown>(
    [...versions.map(withoutDocumentFlags), ...unreadable].map(raw => [entryKey(raw), raw])
  );
  const used = new Set<unknown>();
  const queue = nestedRefs({ sheet: { nodes } });
  // The array's iterator reads its length at each step: what's pushed below is walked too
  for (const ref of queue) {
    const raw = byKey.get(refKey(ref));
    if (raw === undefined || used.has(raw)) continue;
    used.add(raw);
    queue.push(...nestedRefs(raw));
  }
  return [...used];
}

/** A chain reads no document, so a Number linked to one is an ordinary one there */
function withoutLink(node: BmUiNode): BmUiNode {
  if (node.kind !== 'input.number' || !node.extra) return node;
  const { extra, ...own } = node;
  const { link, ...more } = extra;
  void link;
  return Object.keys(more).length ? { ...own, extra: more } : own;
}

/**
 * The sheet of a copied document, with the chains and the variables its nodes use and no others.
 * `inChain`: for a chain's definition
 */
export function copiedSheet(
  document: ManifestDoc,
  inChain = false
): LoadedSheet & { versions: ChainDoc[]; unreadable: unknown[]; variables: VariablesRead } {
  const chains = chainsOf(document.chains);
  const [doc] = document.sheets;
  // Only a definition has Chain inputs and outputs
  const isDefinition =
    inChain || doc.nodes.some(({ type }) => type === 'chainInput' || type === 'chainOutput');
  const sheet = sheetFromDoc(doc, chains, isDefinition);
  const readable = chains.entries.flatMap(e => ('definition' in e ? e.definition : []));
  const used = usedChains(doc.nodes, {
    versions: readable,
    unreadable: chains.entries.flatMap(e => ('reason' in e ? [e.raw] : [])),
  });
  const keys = new Set(used.map(entryKey));
  const variables = variablesOf(document.variables);
  return {
    ...sheet,
    variables,
    nodes: withGroups(isDefinition ? sheet.nodes.map(withoutLink) : sheet.nodes, variables),
    versions: readable.filter(v => keys.has(entryKey(v))),
    unreadable: used.filter(raw => !readable.some(v => entryKey(v) === entryKey(raw))),
  };
}

export interface CopyInto {
  nodes: readonly BmUiNode[];
  frames: readonly SheetFrame[];
  /** The number of the next node's id */
  nextId: number;
  /** How far the copies go from where the copied ones were */
  by: Point;
  /** The copy's source for one of the copied document's */
  sourceOf: (id: string) => string;
  /** Makes a chain's port, inside its definition; null on a sheet */
  boundary: BoundaryMaker | null;
}

export interface PlacedCopies {
  /** The copies' ids, by those of the nodes copied */
  ids: ReadonlyMap<string, string>;
  /** The copies alone, back to front, with the wires between them and their frames */
  nodes: BmUiNode[];
  edges: BmEdge[];
  frames: SheetFrame[];
  nextId: number;
  /** The sheet's own nodes, when a wire that is back changed one of them */
  others?: BmUiNode[];
}

/** Null when a chain's port would come on a sheet, which has none */
export function placedCopies(
  copied: Pick<LoadedSheet, 'nodes' | 'edges' | 'frames'>,
  into: CopyInto
): PlacedCopies | null {
  const { by } = into;
  let { nextId } = into;
  const taken = new Set(into.nodes.map(n => n.id));
  const ids = new Map<string, string>();
  const nodes: BmUiNode[] = [];
  for (const node of copied.nodes) {
    // Where a Save to file may write is kept by its id, for the whole document
    const isSave =
      node.kind === 'monitor.save' || (node.kind === 'opaque' && node.id.startsWith('save-'));
    while (taken.has(`n${nextId}`)) nextId++;
    const id = isSave
      ? `save-${crypto.randomUUID()}`
      : node.kind === 'request.http'
        ? `request-${crypto.randomUUID()}`
        : `n${nextId++}`;
    ids.set(node.id, id);
    const own = withoutReply(node);
    const moved = withNodeId(mapNodeSources(own, into.sourceOf), id, by.x, by.y);
    const copy = { ...moved, ...wholePlace(moved) };
    if (copy.kind !== 'chainInput' && copy.kind !== 'chainOutput') {
      nodes.push(copy);
      continue;
    }
    const there = [...into.nodes, ...nodes];
    const made = into.boundary?.(copy.kind, there);
    if (!made) return null;
    const { port, order } = made;
    const name = numberedName(copy.raw.name, portNames(there, copy.kind));
    if (copy.kind === 'chainInput')
      nodes.push({ ...copy, raw: { ...copy.raw, port, order, name } });
    else nodes.push({ ...copy, raw: { ...copy.raw, port, order, name } });
  }
  const end = <T extends { node: string }>(port: T): T => ({
    ...port,
    node: ids.get(port.node) ?? port.node,
  });
  const frames: SheetFrame[] = [];
  for (const frame of copied.frames.slice(0, FRAMES_MAX - into.frames.length)) {
    const id = nextFrameId([...into.frames, ...frames]);
    frames.push({ ...frame, id, ...wholePlace({ x: frame.x + by.x, y: frame.y + by.y }) });
  }
  const edges = copied.edges.map(e => ({ ...e, from: end(e.from), to: end(e.to) }));
  return { ids, nodes, edges, frames, nextId };
}

// ---- in the sheet they are of ---------------------------------------------------------------------

/** The wires between nodes taken from a sheet and those left there */
export interface WiresOutside {
  into: readonly BmEdge[];
  outOf: readonly BmEdge[];
  /** The nodes at both ends, by id, as they were */
  ends: ReadonlyMap<string, BmUiNode>;
}

export function wiresOutside(sheet: SheetGraph, taken: readonly string[]): WiresOutside {
  const isTaken = new Set(taken);
  const into = sheet.edges.filter(e => isTaken.has(e.to.node) && !isTaken.has(e.from.node));
  const outOf = sheet.edges.filter(e => isTaken.has(e.from.node) && !isTaken.has(e.to.node));
  const ends = new Set([...into, ...outOf].flatMap(e => [e.from.node, e.to.node]));
  return {
    into,
    outOf,
    ends: new Map(sheet.nodes.flatMap(n => (ends.has(n.id) ? [[n.id, n]] : []))),
  };
}

/**
 * The copies in the sheet they are of: also wired from the nodes left there, where these are
 * still. An input takes one wire, so those into the nodes left there are made only for a cut
 * (`isMoved`), into inputs that are empty since. A node takes a wire as it had it (`rewired`)
 */
export function copiesInPlace(
  sheet: SheetGraph,
  placed: PlacedCopies,
  { into, outOf, ends }: WiresOutside,
  isMoved: boolean
): PlacedCopies {
  const nodes = new Map([...sheet.nodes, ...placed.nodes].map(n => [n.id, n]));
  const copies = new Set(placed.ids.values());
  let edges = [...sheet.edges, ...placed.edges];
  /** An id can be another node's since, after an undo */
  const isThere = (id: string): boolean => {
    const now = nodes.get(id);
    const then = ends.get(id);
    return !!now && !!then && isSameNode(now, then);
  };
  const givesOut = ({ node, port }: PortRef): boolean => {
    const from = nodes.get(node);
    return !!from && isThere(node) && portOf(from, port) !== undefined;
  };
  const ofCopy = (end: PortRef): PortRef => ({
    ...end,
    node: placed.ids.get(end.node) ?? end.node,
  });
  /** The Reroute that gives `from`, the one before it, and so on: a loop's once */
  const reroutesTo = function* ({ node }: PortRef, wireInto: (node: string) => BmEdge | undefined) {
    const seen = new Set<string>();
    for (let id: string | undefined = node; id !== undefined; id = wireInto(id)?.from.node) {
      if (nodes.get(id)?.kind !== 'reroute' || seen.has(id)) return;
      seen.add(id);
      yield id;
    }
  };
  /** Whether a Reroute left behind brings what a copy gives out */
  const bringsCopies = (from: PortRef): boolean => {
    const wireInto = (node: string) => edges.find(e => e.to.node === node);
    for (const reroute of reroutesTo(from, wireInto)) {
      const wire = wireInto(reroute);
      if (wire && copies.has(wire.from.node)) return true;
    }
    return false;
  };
  /** What a copied Reroute's wire comes from, past any others before it */
  const comesFrom = (from: PortRef): PortRef | undefined => {
    const wireInto = (node: string) => placed.edges.find(e => e.to.node === node);
    for (const reroute of reroutesTo(from, wireInto)) {
      const outside = into.find(e => ofCopy(e.to).node === reroute);
      if (outside) return outside.from;
    }
    return undefined;
  };
  /** Free, or with the wire that joined the two ends when the Reroute between them was cut */
  const isFree = (to: PortRef, from: PortRef): boolean => {
    const there = edgeTo(edges, to);
    const joined = there && comesFrom(from);
    return !there || (!!joined && samePort(there.from, joined));
  };
  const add = (wire: BmEdge, was: PortRef) => {
    if (wouldCreateLoop(edges, wire.from, wire.to)) return;
    const receiver = nodes.get(wire.to.node);
    const next = edgeTo(edges, wire.to)
      ? receiver
      : receiver && rewired(receiver, was.port, ends.get(was.node));
    if (!next || !portOf(next, was.port)) return;
    nodes.set(next.id, next);
    edges = [...edges.filter(e => !samePort(e.to, wire.to)), wire];
  };
  for (const wire of isMoved ? outOf : []) {
    const from = ofCopy(wire.from);
    if (isThere(wire.to.node) && isFree(wire.to, from)) add({ ...wire, from }, wire.to);
  }
  for (const wire of into) {
    const to = ofCopy(wire.to);
    // Past a Reroute left behind, two copies are wired to each other
    if (givesOut(wire.from) && (!edgeTo(edges, to) || bringsCopies(wire.from)))
      add({ ...wire, to }, wire.to);
  }
  const now = (n: BmUiNode) => nodes.get(n.id) ?? n;
  const others = sheet.nodes.map(now);
  return {
    ...placed,
    nodes: placed.nodes.map(now),
    edges: edges.filter(e => copies.has(e.from.node) || copies.has(e.to.node)),
    ...(others.some((n, i) => n !== sheet.nodes[i]) && { others }),
  };
}

/**
 * A node with what it keeps of a wire into `port`, as it had it then: a node that a wire is taken
 * from forgets it. Null when the port takes none any more
 */
function rewired(node: BmUiNode, port: string, then: BmUiNode | undefined): BmUiNode | null {
  if (node.kind === 'tree') {
    const rows = rewiredRows(node.rows, port, then?.kind === 'tree' ? then.rows : []);
    return rows && { ...node, rows };
  }
  if (node.kind !== 'monitor.check' || then?.kind !== 'monitor.check') return node;
  if (node.inputs.includes(port) || !then.inputs.includes(port)) return node;
  const before = then.inputs.slice(0, then.inputs.indexOf(port));
  const at = Math.max(-1, ...before.map(letter => node.inputs.indexOf(letter))) + 1;
  const inputs = [...node.inputs.slice(0, at), port, ...node.inputs.slice(at)];
  return { ...node, inputs };
}

function rewiredRows(
  rows: readonly TreeRow[],
  port: string,
  then: readonly TreeRow[]
): TreeRow[] | null {
  const cell = treeSockets(treeOutline(rows)).find(s => s.id === port);
  const wired = cell && wiredTreeCell(rows, cell.row, cell.role);
  if (!wired) return null;
  const was = then.find(r => r.id === cell.row);
  const text = cell.role === 'name' ? 'keyText' : 'valueText';
  const kept = {
    ...(was?.[text] !== undefined && { [text]: was[text] }),
    ...(was?.bytesPending?.role === cell.role && { bytesPending: was.bytesPending }),
  };
  const next = wired.map(r => (r.id === cell.row ? { ...r, ...kept } : r));
  return validTreeRows(next) ? next : null;
}

/** By what they do: an Input or a File is the same one with another value */
const isSameNode = (a: BmUiNode, b: BmUiNode): boolean =>
  a.kind === b.kind && worksAs(a) === worksAs(b);

function worksAs(node: BmUiNode): string | null {
  if (node.kind === 'op') return node.op;
  if (node.kind === 'variables') return node.group;
  return node.kind === 'chain' ? node.definition.id : null;
}
