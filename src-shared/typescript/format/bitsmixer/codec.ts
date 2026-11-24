/**
 * Reading and writing BitsMixer's manifest (manifest.ts; DOCUMENT.md, "The manifest"). Reading
 * checks the text's depth before parsing it (the engine caps its size), refuses a newer version,
 * keeps unknown nodes and sources opaque, and normalizes the edges as Words does (an edge to a
 * missing node is dropped; a receiver keeps its first edge). Writing is JSON with a 2-space
 * indent: the manifest stays readable and diffable (`unzip -p sheet manifest.json`).
 */
import {
  EdgeDoc,
  ID_PATTERN,
  MANIFEST_VERSION,
  MASKING_ALGORITHM,
  ManifestDoc,
  ManifestSchema,
  NodeDoc,
  OpaqueNodeSchema,
  OpaqueSourceSchema,
  SheetDoc,
  SheetSchema,
  SourceDoc,
  nodeSchemaOf,
  sourceSchemaOf,
} from './manifest';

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

function issueText(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  const first = issues[0];
  return first ? `${first.path.map(String).join('.') || '(root)'}: ${first.message}` : '';
}

/**
 * Edges to missing nodes dropped; a receiver port keeps its first edge (as Words reads them). The
 * wires with a converter (task 136) come after the plain ones, in the same rule: a receiver an older
 * BinEye wired again keeps that wire
 */
function normalizeEdges<E extends EdgeDoc>(
  edges: E[],
  nodes: NodeDoc[],
  taken = new Set<string>()
): E[] {
  const ids = new Set(nodes.map(n => n.id));
  const out: E[] = [];
  for (const e of edges) {
    if (!ids.has(e.from.node) || !ids.has(e.to.node)) continue;
    const key = `${e.to.node}\n${e.to.port}`;
    if (taken.has(key)) continue;
    taken.add(key);
    out.push(e);
  }
  return out;
}

/** Reads a manifest: its text, or the JSON value already parsed */
export function parseManifest(input: unknown): ParseManifestResult {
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
      const schema = nodeSchemaOf(node);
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
      if (!schema) opaqueNodes++;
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
  return {
    success: true,
    manifest: { ...head.data, sheets, sources } as ManifestDoc,
    opaque: { nodes: opaqueNodes, sources: opaqueSources },
  };
}

/** The manifest's text: JSON with a 2-space indent, keys in their order */
export function serializeManifest(m: ManifestDoc): string {
  return JSON.stringify(m, null, 2);
}

/** A new document's id: "doc-" and 32 hex digits from the platform's random source */
export function newDocumentId(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return `doc-${Array.from(b, x => x.toString(16).padStart(2, '0')).join('')}`;
}

/** An empty document: one sheet, no sources, embedded data masked */
export function createManifest(id: string = newDocumentId()): ManifestDoc {
  return {
    tool: 'bitsmixer',
    version: MANIFEST_VERSION,
    id,
    sheets: [
      { id: 'sheet-1', displayName: 'Sheet 1', zoom: 1, pan: { x: 0, y: 0 }, nodes: [], edges: [] },
    ],
    sources: [],
    masking: { algorithm: MASKING_ALGORITHM, embedded: true },
  };
}
