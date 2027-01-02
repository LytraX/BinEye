/**
 * A BitsMixer document's edits away from the canvas: its manifest read into sheets, changed by the
 * same rules the sheet's store follows (sheet-edits.ts and the files beside it), and written back.
 * What an agent's `edit_document` does; the app's store actions do the same to the sheet shown.
 *
 * Each edit either changes the document or throws an `EditRefusal`, and leaves it as it was.
 */
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import {
  INLINE_MAX_BYTES,
  isBuiltInChainId,
  isKnownSourceDoc,
  sourceSchemaOf,
  type ChainDoc,
  type ManifestDoc,
  type SheetDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer/schema';
import { type EdgeSockets, type PortRef } from '@shared/domain/edges';
import { movedTo } from '@shared/domain/geometry';
import { bytesToHex } from '@shared/utils/hex';
import { nameTaken } from '@shared/utils/names';
import { NO_FRAMES, type SheetFrame } from '@shared/format/common/frames';
import {
  canonicalJson,
  chainsForWrite,
  chainsOf,
  definitionsIn,
} from '@shared/format/bitsmixer/chains';
import { repeatReason, bypassReason, specOf } from '@shared/tools/bitsmixer/ops';
import { chainUses, promotedParams } from '@shared/tools/bitsmixer/chain-texts';
import { lookOf, type InputMode } from '@shared/tools/bitsmixer/input-look';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { secretNamesIn } from '@shared/tools/bitsmixer/projection/secret';
import { TEMPLATE_OP, templateTextOf } from '@shared/tools/bitsmixer/projection/template';
import { slotSyntaxOf } from '@shared/tools/bitsmixer/projection/text-slots';
import { tidyTreeWires } from '@shared/tools/bitsmixer/projection/tree-wires';
import type { CheckRow } from '@shared/tools/bitsmixer/projection/check';
import type {
  BmEdge,
  BmSheet,
  BmUiNode,
  NumberInputNode,
  RepeatMode,
  ReportNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import { canBypass } from './bypass';
import { inlineRef, loadedFrom } from './input-value';
import { fromManifest, toManifest, type DocSheet } from './manifest-glue';
import { nextSheetId, nextSheetName } from './sheet-names';
import { newNodeOf, nextNodeId, withSecretName, type NewNode } from './new-node';
import { naming } from './node-name';
import { paramValue } from './param-value';
import { canRepeat, defaultChainRepeat, defaultRepeat, repeatProblem } from './repeat';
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
  nodeResized,
  nodesBypassed,
  nodesRepeated,
  paramSet,
  reportEdited,
  tidiedConverters,
  type SheetGraph,
} from './sheet-edits';
import { leastSizeOf, rowsOf, type SizeFacts } from './node-sizes';
import { wiredAt, type Wired } from '@shared/tools/bitsmixer/param-rows';
import { editedTemplate } from './template-edits';
import { sidedEdges } from '@shared/domain/wire-paths';
import { wirePaths, type GivenEnds } from './wire-paths';
import { dropTarget } from './wire-words';
import { hasTwinSockets, neededConverter, wireRefusal, type DropRefusal } from './wires';

/** Why an edit was refused: a reason the caller words, with its values */
export class EditRefusal extends Error {
  constructor(
    readonly reason: string,
    readonly values: Record<string, unknown> = {},
    /** A wire's refusal, which the canvas words */
    readonly wire?: DropRefusal,
    /** A refusal the app has a sentence for (a name's, a field's) */
    readonly said?: { key: string; values?: object }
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
  pool: readonly ChainDoc[];
  /** The ids of the chains an edit removed */
  readonly removedChains: Set<string>;
  /** The size a window draws a node with, where it is still that node */
  readonly drawn?: (
    node: BmUiNode,
    sourceOf: (id: string) => SourceDoc | undefined,
    wired?: Wired
  ) => { width: number; height: number } | undefined;
}

/** By sheet, the width and height a window draws each node with */
export type DrawnSizes = Readonly<
  Record<string, Readonly<Record<string, readonly [width: number, height: number]>>>
>;

/**
 * Gives a node's drawn size while nothing but its place changed since it was drawn, nor a wire that
 * folds a row away. After one that may show a row, it is at least as high as its rows: whether a
 * file's own row was drawn already isn't known
 */
function drawnSizes(
  sheets: readonly DocSheet[],
  sources: readonly SourceDoc[],
  drawn: DrawnSizes
): NonNullable<EditedDocument['drawn']> {
  const sourceOf = new Map(sources.map(s => [s.id, s]));
  const known = new Map<
    string,
    { node: BmUiNode; rows: number; size: { width: number; height: number } }[]
  >();
  for (const sheet of sheets) {
    for (const node of sheet.nodes) {
      const size = drawn[sheet.id]?.[node.id];
      if (!size) continue;
      const rows = rowsOf(node, wiredAt(sheet.edges, node.id))?.height ?? 0;
      const of = { node, rows, size: { width: size[0], height: size[1] } };
      known.set(node.id, [...(known.get(node.id) ?? []), of]);
    }
  }
  return (node, sourceNow, wired) => {
    const rows = rowsOf(node, wired)?.height ?? 0;
    const found = known.get(node.id)?.find(one => {
      const was: BmUiNode = { ...one.node, x: node.x, y: node.y };
      return (
        canonicalJson(was) === canonicalJson(node) &&
        rows >= one.rows &&
        nodeSources(node).every(id => sourceNow(id) === sourceOf.get(id))
      );
    });
    if (!found || rows === found.rows) return found?.size;
    return { ...found.size, height: Math.max(found.size.height, rows) };
  };
}

export function editDocument(
  manifest: ManifestDoc,
  insertConverters: boolean,
  drawn?: DrawnSizes
): EditedDocument {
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
    pool: definitionsIn(read.chains),
    removedChains: new Set(),
    ...(drawn ? { drawn: drawnSizes(read.sheets as DocSheet[], read.sources, drawn) } : {}),
  };
}

/** The manifest of the document as edited: a sheet no edit changed is the one read, as it was */
export function editedManifest(doc: EditedDocument): ManifestDoc {
  const out = toManifest(doc.base, doc.sheets, doc.activeSheet, doc.sources);
  const read = new Map(doc.base.sheets.map(s => [s.id, s]));
  out.sheets = out.sheets.map(
    (sheet): SheetDoc => (doc.touched.has(sheet.id) ? sheet : (read.get(sheet.id) ?? sheet))
  );
  if (doc.removedChains.size) {
    const { chains = [], ...rest } = out;
    const left = chains.filter(raw => !doc.removedChains.has(String(chainIdOf(raw))));
    return left.length ? { ...rest, chains: left } : rest;
  }
  return out;
}

export function sheetOf(doc: EditedDocument, id: string): DocSheet {
  const sheet = doc.sheets.find(s => s.id === id);
  if (!sheet) throw new EditRefusal('noSheet', { sheet: id });
  return sheet;
}

/** Finds a source of the document by its id, as the document is now */
export function sourcesOf(doc: EditedDocument): NonNullable<SizeFacts['sourceOf']> {
  const byId = new Map(doc.sources.map(s => [s.id, s]));
  const sourceOf = (id: string) => byId.get(id);
  const { drawn } = doc;
  return drawn
    ? Object.assign(sourceOf, {
        drawn: (node: BmUiNode, wired?: Wired) => drawn(node, sourceOf, wired),
      })
    : sourceOf;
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

// `randomUUID` isn't in the command-line program (headless/globals.ts)
const newRequestId = (): string =>
  `request-${bytesToHex(crypto.getRandomValues(new Uint8Array(16)))}`;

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
  const next = doc.nextIds.get(sheet) ?? nextNodeId(on.nodes);
  // What came back for a Request goes by its id in the whole document
  const id = node.kind === 'request.http' ? newRequestId() : `n${next}`;
  let source: string | null = null;
  if (node.kind === 'input' || node.kind === 'input.list') {
    source = newSourceId(doc);
    const form = node.kind === 'input' && node.mode === 'hex' ? 'hex' : 'text';
    doc.sources = [
      ...doc.sources,
      { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form, value: '' } as SourceDoc,
    ];
  }
  const named = withSecretName(node, () =>
    secretNamesIn(
      doc.sheets.flatMap(s => s.nodes),
      doc.sheets[0]?.variables?.raw
    )
  );
  const created = newNodeOf(named, { id, at, nodes: on.nodes, source });
  if (!created) throw new EditRefusal('cantAdd');
  doc.nextIds.set(sheet, next + 1);
  change(doc, sheet, { nodes: [...on.nodes, created] });
  return id;
}

export function setFrames(doc: EditedDocument, id: string, frames: readonly SheetFrame[]): void {
  if (sheetOf(doc, id).frames === frames) return;
  doc.sheets = doc.sheets.map(s => (s.id === id ? { ...s, frames } : s));
  doc.touched.add(id);
}

export function removeNode(doc: EditedDocument, sheet: string, id: string): void {
  const gone = nodeOf(doc, sheet, id);
  change(doc, sheet, nodeRemoved(sheetOf(doc, sheet), id));
  dropUnread(doc, nodeSources(gone));
}

export function moveNode(doc: EditedDocument, sheet: string, id: string, x: number, y: number) {
  nodeOf(doc, sheet, id);
  change(doc, sheet, {
    nodes: mapNode(sheetOf(doc, sheet).nodes, id, n => ({ ...n, ...movedTo(n, { x, y }) })),
  });
}

/** A node's own size, or one side of it: refused under its least, and for a node that has none */
export function resizeNode(
  doc: EditedDocument,
  sheet: string,
  id: string,
  size: { width?: number; height?: number }
): void {
  const node = nodeOf(doc, sheet, id);
  const least = leastSizeOf(node);
  if (!least) throw new EditRefusal('cantResize');
  for (const side of ['width', 'height'] as const) {
    const given = size[side];
    if (given !== undefined && Math.round(given) < least[side])
      throw new EditRefusal('tooSmall', { side, least: least[side] });
  }
  change(doc, sheet, { nodes: nodeResized(sheetOf(doc, sheet).nodes, id, size) });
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
  const promoted =
    node.kind === 'chain' ? promotedParams(node.definition).find(p => p.id === param) : undefined;
  const spec =
    node.kind === 'op' ? specOf(node.op)?.params.find(p => p.id === param) : promoted?.param;
  // One the node writes from its own controls (a Template's rules) has no field to set it in
  if (!spec || spec.internal) throw new EditRefusal('noParam', { param });
  const read = paramValue(spec, value);
  if ('problem' in read) {
    const op = node.kind === 'op' ? node.op : promoted?.op;
    if (read.problem === 'alphabet')
      throw new EditRefusal('paramAlphabet', {}, undefined, {
        key: `tools.bitsmixer.ops.${op}.errors.${read.error}`,
        values: read.values,
      });
    const { problem, ...values } = read;
    throw new EditRefusal(`param.${problem}`, { param, ...values });
  }
  if (node.kind === 'op' && node.op === TEMPLATE_OP) {
    const text =
      param === 'template' && typeof read.value === 'string'
        ? read.value
        : templateTextOf(node.params);
    const syntax = param === 'syntax' ? slotSyntaxOf(read.value) : undefined;
    const edited = editedTemplate(on, id, text, syntax);
    if (edited) change(doc, sheet, edited);
    return;
  }
  change(doc, sheet, { nodes: paramSet(on.nodes, id, param, read.value) });
}

/** The source's fields this build doesn't know: they stay when its value is set */
function unknownFields(ref: SourceDoc | undefined): Record<string, unknown> {
  const schema = ref && sourceSchemaOf(ref);
  if (!schema) return {};
  // `form` and `view` too: which of them is written follows the value
  const known = new Set([...Object.keys(schema.shape), 'value', 'form', 'view', 'enter']);
  return Object.fromEntries(Object.entries(ref).filter(([field]) => !known.has(field)));
}

export function inputSource(doc: EditedDocument, sheet: string, id: string): SourceDoc | undefined {
  const node = nodeOf(doc, sheet, id);
  if (node.kind !== 'input' && node.kind !== 'input.list')
    throw new EditRefusal('notInput', { node: id });
  const ref = doc.sources.find(s => s.id === node.source);
  if (ref && !isKnownSourceDoc(ref)) throw new EditRefusal('newerInput', { node: id });
  return ref;
}

/**
 * An Input's bytes, or a List's lines, typed in its editor as text or as hex: kept in the manifest as the editor keeps
 * a short value, with the Input's encoding and Enter and the file it was loaded from
 */
export function setInputValue(
  doc: EditedDocument,
  sheet: string,
  id: string,
  bytes: Uint8Array,
  mode: InputMode
): void {
  const was = inputSource(doc, sheet, id);
  const { source } = nodeOf(doc, sheet, id) as { source: string };
  if (bytes.length > INLINE_MAX_BYTES)
    throw new EditRefusal('valueTooLong', { most: INLINE_MAX_BYTES.toLocaleString('en') });
  const ref = {
    ...unknownFields(was),
    ...inlineRef(source, bytes, { ...lookOf(was), mode }, loadedFrom(was)),
  } as SourceDoc;
  const at = doc.sources.findIndex(s => s.id === source);
  doc.sources = at < 0 ? [...doc.sources, ref] : doc.sources.map((s, i) => (i === at ? ref : s));
  doc.touched.add(sheet);
}

/** A Number input's number, as its field leaves it: its text, width and reading */
export function setNumberInput(
  doc: EditedDocument,
  sheet: string,
  id: string,
  fields: Partial<Pick<NumberInputNode, 'text' | 'bits' | 'signed' | 'widthChosen'>>
): void {
  const node = nodeOf(doc, sheet, id);
  if (node.kind !== 'input.number') throw new EditRefusal('notInput', { node: id });
  if (node.link)
    throw new EditRefusal('linkedNumber', { value: node.link.label, file: node.link.name });
  change(doc, sheet, { nodes: inputFieldsSet(sheetOf(doc, sheet).nodes, id, fields) });
}

/**
 * A wire from `from` into `to`, the one there replaced; refused for what the canvas refuses (the
 * types, a loop), and for a twin its node doesn't draw. Gives whether a converter went between them
 */
export function connect(
  doc: EditedDocument,
  sheet: string,
  from: PortRef,
  to: PortRef,
  sockets: EdgeSockets = {}
): boolean {
  const on = sheetOf(doc, sheet);
  const sender = nodeOf(doc, sheet, from.node);
  const receiver = nodeOf(doc, sheet, to.node);
  if (receiver.kind === 'tree') throw new EditRefusal('treeCells');
  if (sockets.fromTwin && !hasTwinSockets(sender.kind))
    throw new EditRefusal('noSide', { side: 'bottom', usual: 'right' });
  if (sockets.toTwin && !hasTwinSockets(receiver.kind))
    throw new EditRefusal('noSide', { side: 'top', usual: 'left' });
  const wired = connected(on, from, to, doc.insertConverters, sockets);
  if (!wired) {
    const refusal = wireRefusal(on as BmSheet, from, to, doc.insertConverters);
    if (!refusal) throw new EditRefusal('noPorts', { from, to });
    throw new EditRefusal('wireRefused', { target: dropTarget(receiver, to.port) }, refusal);
  }
  change(doc, sheet, wired);
  const edge = sheetOf(doc, sheet).edges.find(
    e => e.to.node === to.node && e.to.port === to.port && e.from.node === from.node
  );
  return !!edge && neededConverter(sheetOf(doc, sheet), edge) !== null;
}

/**
 * The sides of a sheet's wires worked out from where their nodes are now, for those `given` gives
 * the chosen ends of; null leaves a wire as it is
 */
export function sideWires(
  doc: EditedDocument,
  sheet: string,
  given: (edge: BmEdge) => GivenEnds | null
): void {
  const on = sheetOf(doc, sheet);
  const next = sidedEdges(on.edges, wirePaths(on, sourcesOf(doc)), given);
  if (next !== on.edges) change(doc, sheet, { edges: [...next] });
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
  mode: { [F in keyof RepeatMode]?: unknown } = {}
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
  const wrong = repeatProblem(node, mode, doc.pool);
  if (wrong) {
    const { field, ...limits } = wrong;
    throw new EditRefusal(`repeat.${field}`, limits);
  }
  const start =
    node.repeat ??
    (node.kind === 'chain' ? defaultChainRepeat(node.definition, doc.pool) : defaultRepeat(spec));
  change(doc, sheet, {
    nodes: nodesRepeated(nodes, [id], { ...start, ...(mode as Partial<RepeatMode>) }),
  });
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

/** A sheet's name, refused where another sheet has it */
function freeSheetName(doc: EditedDocument, name: string, but?: string): string {
  const others = doc.sheets.filter(s => s.id !== but).map(s => s.displayName);
  if (nameTaken(name, others))
    throw new EditRefusal('sheetTaken', {}, undefined, {
      key: 'ui.names.sheetTaken',
      values: { name },
    });
  return name;
}

/** A new empty sheet after the others, named `name` or the next "Sheet n"; gives its id */
export function addSheet(doc: EditedDocument, name?: string): string {
  const id = nextSheetId(doc.sheets);
  const displayName = freeSheetName(doc, name?.trim() || nextSheetName(doc.sheets));
  doc.sheets = [
    ...doc.sheets,
    {
      id,
      displayName,
      chains: doc.sheets[0]?.chains,
      variables: doc.sheets[0]?.variables,
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      hideSpeedNotes: false,
      frames: NO_FRAMES,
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
  freeSheetName(doc, displayName, id);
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

const chainIdOf = (raw: unknown) => (raw as { id?: unknown } | null)?.id;

/** The chains a write of the document as it is now keeps: their readable versions, and the others */
export function heldChains(doc: EditedDocument): { versions: ChainDoc[]; unreadable: unknown[] } {
  const read = chainsOf(chainsForWrite(editedManifest(doc)));
  return {
    versions: definitionsIn(read),
    unreadable: read.entries.flatMap(e => ('definition' in e ? [] : [e.raw])),
  };
}

/** Every version of a chain out of the document; refused while something uses it */
export function removeChain(doc: EditedDocument, id: string, unreadablePlace: string): void {
  if (isBuiltInChainId(id)) throw new EditRefusal('builtInChain');
  const sheets = doc.sheets.map(s => ({ place: s.displayName, nodes: s.nodes }));
  const { count, places } = chainUses(id, { sheets, ...heldChains(doc) }, unreadablePlace);
  if (count) throw new EditRefusal('chainUsed', { count, places: places.join(', ') });
  doc.removedChains.add(id);
  doc.pool = doc.pool.filter(v => v.id !== id);
}
