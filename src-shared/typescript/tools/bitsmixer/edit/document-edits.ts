/**
 * A BitsMixer document's edits away from the canvas: its manifest read into sheets, changed by the
 * same rules the sheet's store follows (sheet-edits.ts and the files beside it), and written back.
 * What an agent's `edit_document` does; the app's store actions do the same to the sheet shown.
 *
 * Each edit either changes the document or throws an `EditRefusal`, and leaves it as it was.
 */
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type { ChainDoc, ManifestDoc, SheetDoc, SourceDoc } from '@shared/format/bitsmixer/schema';
import type { PortRef } from '@shared/domain/edges';
import type { NameRefusal } from '@shared/utils/names';
import { repeatReason, bypassReason, specOf } from '@shared/tools/bitsmixer/ops';
import { DEFAULT_ENCODING } from '@shared/tools/bitsmixer/encodings/encodings';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { TEMPLATE_OP } from '@shared/tools/bitsmixer/projection/template';
import { tidyTreeWires } from '@shared/tools/bitsmixer/projection/tree-wires';
import type { CheckRow } from '@shared/tools/bitsmixer/projection/check';
import type {
  BmSheet,
  BmUiNode,
  RepeatMode,
  ReportNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import { canBypass } from './bypass';
import { inlineRef } from './input-value';
import { fromManifest, toManifest, type DocSheet } from './manifest-glue';
import { nextSheetId, nextSheetName } from './sheet-names';
import { newNodeOf, nextNodeId, type NewNode } from './new-node';
import { naming } from './node-name';
import { canRepeat, defaultChainRepeat, defaultRepeat } from './repeat';
import {
  checkRowAdded,
  checkRowRemoved,
  checkRowUpdated,
  connected,
  disconnected,
  inputFieldsSet,
  mapNode,
  nodeNamed,
  nodeRemoved,
  nodesBypassed,
  nodesRepeated,
  paramSet,
  reportEdited,
  tidiedConverters,
  type SheetGraph,
} from './sheet-edits';
import { editedTemplate } from './template-edits';
import { neededConverter, wireRefusal, type DropRefusal } from './wires';

/** The most bytes an Input's value may have here: the most the manifest keeps inline */
export const INLINE_MOST = 4096;

/** Why an edit was refused: a reason the caller words, with its values */
export class EditRefusal extends Error {
  constructor(
    readonly reason: string,
    readonly values: Record<string, unknown> = {},
    /** A wire's refusal, which the canvas words */
    readonly wire?: DropRefusal,
    /** A name's refusal, which the name editor words */
    readonly nameRefusal?: NameRefusal
  ) {
    super(reason);
  }
}

/** A document being edited: what was read, and each sheet as it is now */
export interface EditedDocument {
  readonly base: ManifestDoc;
  sheets: DocSheet[];
  activeSheet: string;
  sources: SourceDoc[];
  /** The sheets an edit changed: the others are written as they were read */
  readonly touched: Set<string>;
  /** Each sheet's next node id, as its store keeps it */
  readonly nextIds: Map<string, number>;
  /** The next source id's number, as the source store keeps it */
  nextSource: number;
  /** Whether a wire may go through a converter, as the canvas's setting says */
  readonly insertConverters: boolean;
  /** The chains' versions the document holds */
  readonly pool: readonly ChainDoc[];
}

export function editDocument(manifest: ManifestDoc, insertConverters: boolean): EditedDocument {
  const read = fromManifest(manifest);
  let nextSource = 1;
  for (const s of read.sources) {
    const m = /^src-(\d+)$/.exec(s.id);
    if (m) nextSource = Math.max(nextSource, Number(m[1]) + 1);
  }
  return {
    base: manifest,
    sheets: read.sheets as DocSheet[],
    activeSheet: read.activeSheet,
    sources: [...read.sources],
    touched: new Set(),
    nextIds: new Map(read.sheets.map(s => [s.id, nextNodeId(s.nodes)])),
    nextSource,
    insertConverters,
    pool: read.chains.entries.flatMap(e => ('definition' in e ? [e.definition] : [])),
  };
}

/** The manifest of the document as edited: a sheet no edit changed is the one read, as it was */
export function editedManifest(doc: EditedDocument): ManifestDoc {
  const out = toManifest(doc.base, doc.sheets, doc.activeSheet, doc.sources);
  const read = new Map(doc.base.sheets.map(s => [s.id, s]));
  out.sheets = out.sheets.map(
    (sheet): SheetDoc => (doc.touched.has(sheet.id) ? sheet : (read.get(sheet.id) ?? sheet))
  );
  return out;
}

export function sheetOf(doc: EditedDocument, id: string): DocSheet {
  const sheet = doc.sheets.find(s => s.id === id);
  if (!sheet) throw new EditRefusal('noSheet', { sheet: id });
  return sheet;
}

export function nodeOf(doc: EditedDocument, sheet: string, id: string): BmUiNode {
  const node = sheetOf(doc, sheet).nodes.find(n => n.id === id);
  if (!node) throw new EditRefusal('noNode', { node: id });
  return node;
}

/**
 * The sheet with its nodes and wires changed, then tidied as the store tidies each change: a
 * Tree record's wires, and the converters whose types stopped differing
 */
function change(doc: EditedDocument, id: string, graph: Partial<SheetGraph>): void {
  const sheet = sheetOf(doc, id);
  const nodes = graph.nodes ?? sheet.nodes;
  const edges = graph.edges ?? sheet.edges;
  if (nodes === sheet.nodes && edges === sheet.edges) return;
  const tidy = { ...sheet, nodes: tidyTreeWires(nodes, edges), edges };
  const next = { ...tidy, edges: tidiedConverters(tidy) };
  doc.sheets = doc.sheets.map(s => (s.id === id ? next : s));
  doc.touched.add(id);
}

function newSourceId(doc: EditedDocument): string {
  const named = new Set([
    ...doc.sources.map(s => s.id),
    ...doc.sheets.flatMap(s => s.nodes.flatMap(nodeSources)),
  ]);
  let n = doc.nextSource;
  while (named.has(`src-${n}`)) n++;
  doc.nextSource = n + 1;
  return `src-${n}`;
}

/** The sources no node of any sheet reads go from the document */
function dropUnread(doc: EditedDocument, sources: readonly string[]): void {
  const read = new Set(doc.sheets.flatMap(s => s.nodes.flatMap(nodeSources)));
  const gone = new Set(sources.filter(s => !read.has(s)));
  if (gone.size) doc.sources = doc.sources.filter(s => !gone.has(s.id));
}

/**
 * Adds a node at `at`, as the picker adds it: its kind's defaults, its id the sheet's next. An
 * Input's or a List input's bytes are a new empty inline source. A chain's version must be one
 * the document holds. Gives its id
 */
export function addNode(
  doc: EditedDocument,
  sheet: string,
  node: Exclude<NewNode, { kind: 'chainInput' | 'chainOutput' | 'monitor.save' }>,
  at: { x: number; y: number }
): string {
  const on = sheetOf(doc, sheet);
  if (node.kind === 'op' && !specOf(node.op)) throw new EditRefusal('noOp', { op: node.op });
  const id = `n${doc.nextIds.get(sheet) ?? nextNodeId(on.nodes)}`;
  let source: string | null = null;
  if (node.kind === 'input' || node.kind === 'input.list') {
    source = newSourceId(doc);
    const form = node.kind === 'input' && node.mode === 'hex' ? 'hex' : 'text';
    doc.sources = [
      ...doc.sources,
      { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form, value: '' } as SourceDoc,
    ];
  }
  const created = newNodeOf(node, { id, at, nodes: on.nodes, source });
  if (!created) throw new EditRefusal('cantAdd');
  doc.nextIds.set(sheet, Number(id.slice(1)) + 1);
  change(doc, sheet, { nodes: [...on.nodes, created] });
  return id;
}

export function removeNode(doc: EditedDocument, sheet: string, id: string): void {
  const gone = nodeOf(doc, sheet, id);
  change(doc, sheet, nodeRemoved(sheetOf(doc, sheet), id));
  dropUnread(doc, nodeSources(gone));
}

export function moveNode(doc: EditedDocument, sheet: string, id: string, x: number, y: number) {
  nodeOf(doc, sheet, id);
  change(doc, sheet, { nodes: mapNode(sheetOf(doc, sheet).nodes, id, n => ({ ...n, x, y })) });
}

/** A node's name, as its title's editor takes it: an empty one removes it */
export function nameNode(doc: EditedDocument, sheet: string, id: string, text: string): void {
  const node = nodeOf(doc, sheet, id);
  const named = naming(sheetOf(doc, sheet).nodes, id, text);
  if (named === null) {
    if (text.trim() && text.trim() !== (('name' in node && node.name) || ''))
      throw new EditRefusal('cantName', { kind: node.kind });
    return;
  }
  if ('refused' in named) throw new EditRefusal('nameRefused', {}, undefined, named.refused);
  if (named.port) throw new EditRefusal('cantName', { kind: node.kind });
  change(doc, sheet, { nodes: nodeNamed(sheetOf(doc, sheet).nodes, id, named.name) });
}

/** A parameter of an op or of a chain instance; a Template's text moves its slots' wires with it */
export function setParam(
  doc: EditedDocument,
  sheet: string,
  id: string,
  param: string,
  value: BmParam
): void {
  const node = nodeOf(doc, sheet, id);
  const on = sheetOf(doc, sheet);
  if (node.kind === 'op' && node.op === TEMPLATE_OP && param === 'template') {
    if (typeof value !== 'string') throw new EditRefusal('paramValue', { param });
    const edited = editedTemplate(on, id, value);
    if (edited) change(doc, sheet, edited);
    return;
  }
  const known =
    node.kind === 'op'
      ? specOf(node.op)?.params.some(p => p.id === param)
      : node.kind === 'chain' && node.definition.params.some(p => p.id === param);
  if (!known) throw new EditRefusal('noParam', { param });
  change(doc, sheet, { nodes: paramSet(on.nodes, id, param, value) });
}

/**
 * An Input's value: its bytes, edited as text (UTF-8) or as hex, kept in the manifest as the
 * Input's editor keeps a short value. A Number input's value is its number's text
 */
export function setInputValue(
  doc: EditedDocument,
  sheet: string,
  id: string,
  value: { bytes: Uint8Array; mode: 'text' | 'hex' } | { number: string }
): void {
  const node = nodeOf(doc, sheet, id);
  if ('number' in value) {
    if (node.kind !== 'input.number') throw new EditRefusal('notInput', { node: id });
    change(doc, sheet, {
      nodes: inputFieldsSet(sheetOf(doc, sheet).nodes, id, { text: value.number }),
    });
    return;
  }
  if (node.kind !== 'input') throw new EditRefusal('notInput', { node: id });
  if (value.bytes.length > INLINE_MOST)
    throw new EditRefusal('valueTooLong', { most: INLINE_MOST });
  const ref = inlineRef(node.source, value.bytes, { mode: value.mode, encoding: DEFAULT_ENCODING });
  const at = doc.sources.findIndex(s => s.id === node.source);
  doc.sources = at < 0 ? [...doc.sources, ref] : doc.sources.map((s, i) => (i === at ? ref : s));
  doc.touched.add(sheet);
}

/**
 * A wire from `from` into `to`, the one there replaced; refused for what the canvas refuses (the
 * types, a loop). Gives whether a converter went between them
 */
export function connect(doc: EditedDocument, sheet: string, from: PortRef, to: PortRef): boolean {
  const on = sheetOf(doc, sheet);
  nodeOf(doc, sheet, from.node);
  const receiver = nodeOf(doc, sheet, to.node);
  if (receiver.kind === 'tree') throw new EditRefusal('treeCells');
  const wired = connected(on, from, to, doc.insertConverters);
  if (!wired) {
    const refusal = wireRefusal(on as BmSheet, from, to, doc.insertConverters);
    throw new EditRefusal(refusal ? 'wireRefused' : 'noPorts', { from, to }, refusal ?? undefined);
  }
  change(doc, sheet, wired);
  const edge = sheetOf(doc, sheet).edges.find(
    e => e.to.node === to.node && e.to.port === to.port && e.from.node === from.node
  );
  return !!edge && neededConverter(sheetOf(doc, sheet), edge) !== null;
}

export function disconnect(doc: EditedDocument, sheet: string, to: PortRef, from?: PortRef): void {
  const on = sheetOf(doc, sheet);
  if (!on.edges.some(e => e.to.node === to.node && e.to.port === to.port))
    throw new EditRefusal('noWire', { to });
  change(doc, sheet, disconnected(on, to, from));
}

/** Repeat on, with the popover's defaults and `mode`'s fields over them, or off */
export function setRepeat(
  doc: EditedDocument,
  sheet: string,
  id: string,
  on: boolean,
  mode: Partial<RepeatMode> = {}
): void {
  const node = nodeOf(doc, sheet, id);
  const nodes = sheetOf(doc, sheet).nodes;
  if (!on) {
    change(doc, sheet, { nodes: nodesRepeated(nodes, [id], null) });
    return;
  }
  const spec = node.kind === 'op' ? specOf(node.op) : undefined;
  if (!canRepeat(node))
    throw new EditRefusal('cantRepeat', { why: spec ? (repeatReason(spec) ?? '') : '' });
  const start =
    node.repeat ??
    (node.kind === 'chain' ? defaultChainRepeat(node.definition, doc.pool) : defaultRepeat(spec));
  change(doc, sheet, { nodes: nodesRepeated(nodes, [id], { ...start, ...mode }) });
}

export function setBypass(doc: EditedDocument, sheet: string, id: string, on: boolean): void {
  const node = nodeOf(doc, sheet, id);
  const spec = node.kind === 'op' ? specOf(node.op) : undefined;
  if (!canBypass(node))
    throw new EditRefusal('cantBypass', { why: spec ? (bypassReason(spec) ?? '') : '' });
  change(doc, sheet, { nodes: nodesBypassed(sheetOf(doc, sheet).nodes, [id], on) });
}

/** A Report's text, and its syntax when given */
export function editReport(
  doc: EditedDocument,
  sheet: string,
  id: string,
  patch: Partial<Pick<ReportNode, 'text' | 'syntax'>>
): void {
  const node = nodeOf(doc, sheet, id);
  if (node.kind !== 'monitor.report') throw new EditRefusal('notReport', { node: id });
  const edited = reportEdited(sheetOf(doc, sheet), id, patch, doc.insertConverters);
  if (edited) change(doc, sheet, edited);
}

/** A Check monitor's row added (its id given back), changed or removed */
export function addCheckRow(
  doc: EditedDocument,
  sheet: string,
  check: string,
  row: Omit<CheckRow, 'id'>
): string {
  if (nodeOf(doc, sheet, check).kind !== 'monitor.check')
    throw new EditRefusal('notCheck', { node: check });
  const added = checkRowAdded(sheetOf(doc, sheet), check, row);
  if (!added) throw new EditRefusal('checkFull');
  change(doc, sheet, { nodes: added.nodes });
  return added.id;
}

export function updateCheckRow(
  doc: EditedDocument,
  sheet: string,
  check: string,
  row: string,
  patch: Partial<Omit<CheckRow, 'id'>>
): void {
  const node = nodeOf(doc, sheet, check);
  if (node.kind !== 'monitor.check' || !node.rows.some(r => r.id === row))
    throw new EditRefusal('noRow', { row });
  change(doc, sheet, { nodes: checkRowUpdated(sheetOf(doc, sheet), check, row, patch) });
}

export function removeCheckRow(doc: EditedDocument, sheet: string, check: string, row: string) {
  const node = nodeOf(doc, sheet, check);
  if (node.kind !== 'monitor.check' || !node.rows.some(r => r.id === row))
    throw new EditRefusal('noRow', { row });
  change(doc, sheet, { nodes: checkRowRemoved(sheetOf(doc, sheet), check, row) });
}

/** A new empty sheet after the others, named `name` or the next "Sheet n"; gives its id */
export function addSheet(doc: EditedDocument, name?: string): string {
  const id = nextSheetId(doc.sheets);
  const displayName = name?.trim() || nextSheetName(doc.sheets);
  if (doc.sheets.some(s => s.displayName === displayName))
    throw new EditRefusal('sheetTaken', { name: displayName });
  doc.sheets = [
    ...doc.sheets,
    {
      id,
      displayName,
      chains: doc.sheets[0]?.chains,
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      hideSpeedNotes: false,
    } as DocSheet,
  ];
  doc.nextIds.set(id, 1);
  doc.touched.add(id);
  doc.activeSheet = id;
  return id;
}

export function renameSheet(doc: EditedDocument, id: string, name: string): void {
  sheetOf(doc, id);
  const displayName = name.trim();
  if (!displayName) throw new EditRefusal('sheetName');
  if (doc.sheets.some(s => s.id !== id && s.displayName === displayName))
    throw new EditRefusal('sheetTaken', { name: displayName });
  doc.sheets = doc.sheets.map(s => (s.id === id ? { ...s, displayName } : s));
  doc.touched.add(id);
}

/** A sheet closed, and the sources only it read; never the last one */
export function removeSheet(doc: EditedDocument, id: string): void {
  const gone = sheetOf(doc, id);
  if (doc.sheets.length <= 1) throw new EditRefusal('lastSheet');
  const at = doc.sheets.indexOf(gone);
  doc.sheets = doc.sheets.filter(s => s.id !== id);
  if (doc.activeSheet === id) doc.activeSheet = (doc.sheets[at - 1] ?? doc.sheets[0]).id;
  dropUnread(doc, gone.nodes.flatMap(nodeSources));
}
