/**
 * Reading BitsMixer's manifest (schema.ts; DOCUMENT.md, "The manifest"). Reading checks the
 * text's depth before parsing it (the engine caps its size), refuses a newer version, keeps unknown
 * nodes and sources opaque, and normalizes the edges as Words does (an edge to a missing node is
 * dropped; a receiver of a known node keeps its first edge). Writing is serialize.ts, a new document
 * new-document.ts.
 */
import { withoutPrototypes } from '../common/own-fields';
import {
  EdgeDoc,
  ID_PATTERN,
  MANIFEST_VERSION,
  ManifestDoc,
  ManifestSchema,
  NodeDoc,
  OpaqueNodeSchema,
  OpaqueSourceSchema,
  SheetDoc,
  SheetSchema,
  SourceDoc,
  isKnownNodeDoc,
  nodeSchemaOf,
  sourceSchemaOf,
} from './schema';
import {
  chainNodeReason,
  chainsOf,
  issueText,
  resolveManifestChains,
  type ChainReadOptions,
} from './chains';

export const MANIFEST_MAX_DEPTH = 64;

export type ManifestReadError =
  | { code: 'invalidJson' }
  | { code: 'tooDeep' }
  /** Not a BitsMixer manifest: `tool`, `version` (an integer > 0) or the fields every one has */
  | { code: 'invalidStructure'; message?: string }
  | { code: 'newerVersion'; version: number }
  /** A sheet, node or source of a known kind with invalid fields; `where` names it */
  | { code: 'invalidValue'; where: string; message: string };

export type ParseManifestResult =
  | {
      success: true;
      manifest: ManifestDoc;
      /** How many nodes and sources this build keeps opaque */
      opaque: { nodes: number; sources: number };
    }
  | { success: false; error: ManifestReadError };

/** The nesting depth of a JSON text, strings skipped (no parsing): the engine's own rule */
export function jsonDepth(text: string): number {
  let depth = 0;
  let most = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (escaped) escaped = false;
      else if (c === 92) escaped = true;
      else if (c === 34) inString = false;
      continue;
    }
    if (c === 34) inString = true;
    else if (c === 91 || c === 123) most = Math.max(most, ++depth);
    else if (c === 93 || c === 125) depth--;
  }
  return most;
}

/**
 * Edges to missing nodes dropped; a receiver port keeps its first edge (as Words reads them), but
 * for a node of an unknown kind or a newer version, which keeps them all: how many its ports take
 * is for the build that knows it. The wires with a converter come after the plain ones, in the same
 * rule: a receiver an older BinEye wired again keeps that wire
 */
function normalizeEdges<E extends EdgeDoc>(
  edges: E[],
  nodes: NodeDoc[],
  taken = new Set<string>()
): E[] {
  const known = new Map(nodes.map(n => [n.id, isKnownNodeDoc(n)]));
  const out: E[] = [];
  for (const e of edges) {
    const knownReceiver = known.get(e.to.node);
    if (!known.has(e.from.node) || knownReceiver === undefined) continue;
    if (knownReceiver) {
      const key = `${e.to.node}\n${e.to.port}`;
      if (taken.has(key)) continue;
      taken.add(key);
    }
    out.push(e);
  }
  return out;
}

/** Reads a manifest: its text, or the JSON value already parsed */
export function parseManifest(input: unknown, options: ChainReadOptions = {}): ParseManifestResult {
  const fail = (error: ManifestReadError): ParseManifestResult => ({ success: false, error });
  let json: unknown = input;
  if (typeof input === 'string') {
    if (jsonDepth(input) > MANIFEST_MAX_DEPTH) return fail({ code: 'tooDeep' });
    try {
      json = JSON.parse(input);
    } catch {
      return fail({ code: 'invalidJson' });
    }
  }
  json = withoutPrototypes(json);
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return fail({ code: 'invalidStructure' });
  }
  const top = json as Record<string, unknown>;
  if (top.tool !== 'bitsmixer') return fail({ code: 'invalidStructure', message: 'tool' });
  const version = top.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version <= 0) {
    return fail({ code: 'invalidStructure', message: 'version' });
  }
  if (version > MANIFEST_VERSION) return fail({ code: 'newerVersion', version });

  const head = ManifestSchema.safeParse(json);
  if (!head.success) {
    return fail({ code: 'invalidStructure', message: issueText(head.error.issues) });
  }
  let opaqueNodes = 0;
  let opaqueSources = 0;
  const sheets: SheetDoc[] = [];
  const sheetIds = new Set<string>();
  for (const raw of head.data.sheets) {
    const sheet = SheetSchema.safeParse(raw);
    if (!sheet.success) {
      return fail({ code: 'invalidValue', where: 'sheet', message: issueText(sheet.error.issues) });
    }
    if (sheetIds.has(sheet.data.id)) {
      return fail({ code: 'invalidValue', where: `sheet ${sheet.data.id}`, message: 'two sheets' });
    }
    sheetIds.add(sheet.data.id);
    const nodes: NodeDoc[] = [];
    const nodeIds = new Set<string>();
    for (const n of sheet.data.nodes) {
      const node = n as Record<string, unknown>;
      const schema = node.type === 'chain' ? null : nodeSchemaOf(node);
      const r = (schema ?? OpaqueNodeSchema).safeParse(node);
      const where = `sheet ${sheet.data.id}, node ${String(node.id)}`;
      if (!r.success)
        return fail({ code: 'invalidValue', where, message: issueText(r.error.issues) });
      const doc = r.data as NodeDoc;
      if (nodeIds.has(doc.id)) return fail({ code: 'invalidValue', where, message: 'two nodes' });
      if (!schema && !ID_PATTERN.test(doc.id)) {
        // An opaque node's id still names it in edges: the same rule as every id
        return fail({
          code: 'invalidValue',
          where,
          message: 'an id is 1..64 letters, digits, . _ -',
        });
      }
      nodeIds.add(doc.id);
      if (!schema && node.type !== 'chain') opaqueNodes++;
      nodes.push(doc);
    }
    const taken = new Set<string>();
    const edges = normalizeEdges(sheet.data.edges, nodes, taken);
    const converted = sheet.data.convertedEdges;
    sheets.push({
      ...sheet.data,
      nodes,
      edges,
      ...(converted ? { convertedEdges: normalizeEdges(converted, nodes, taken) } : {}),
    });
  }
  const sources: SourceDoc[] = [];
  const sourceIds = new Set<string>();
  for (const s of head.data.sources) {
    const src = s as Record<string, unknown>;
    const schema = sourceSchemaOf(src);
    const r = (schema ?? OpaqueSourceSchema).safeParse(src);
    const where = `source ${String(src.id)}`;
    if (!r.success)
      return fail({ code: 'invalidValue', where, message: issueText(r.error.issues) });
    const doc = r.data as SourceDoc;
    if (sourceIds.has(doc.id) || !ID_PATTERN.test(doc.id)) {
      return fail({
        code: 'invalidValue',
        where,
        message: 'a source id is unique, 1..64 letters, digits, . _ -',
      });
    }
    sourceIds.add(doc.id);
    if (!schema) opaqueSources++;
    sources.push(doc);
  }
  const manifest = resolveManifestChains({ ...head.data, sheets, sources } as ManifestDoc, options);
  const chains = chainsOf(manifest.chains);
  for (const sheet of manifest.sheets)
    for (const node of sheet.nodes) if (chainNodeReason(chains, node)) opaqueNodes++;
  return {
    success: true,
    manifest,
    opaque: { nodes: opaqueNodes, sources: opaqueSources },
  };
}
