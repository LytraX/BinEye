/**
 * A new BitsMixer document: its id and its empty manifest; a document of chains (an export).
 */
import { MANIFEST_VERSION, MASKING_ALGORITHM, type ChainDoc, type ManifestDoc } from './schema';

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

/** The room between an export's instances in their row: a chain node's width and a gap */
const EXPORT_STEP = 360;

/**
 * A document of chains (bitsmixer-chains.md 2.7, an export): an ordinary document whose `chains`
 * hold the versions and every version they hold, and whose one sheet (`sheetName`, "Chains") has
 * one unwired instance of each, in a row. A BinEye that doesn't know chains opens it with opaque
 * frames and writes it back as read; the write's own rules (`serializeManifest`) keep what it holds
 */
export function chainsDocument(
  versions: readonly ChainDoc[],
  uses: readonly ChainDoc[],
  sheetName: string,
  id: string = newDocumentId()
): ManifestDoc {
  const manifest = createManifest(id);
  const nodes = versions.map((v, i) => ({
    id: `n${i + 1}`,
    type: 'chain' as const,
    x: i * EXPORT_STEP,
    y: 0,
    chain: v.id,
    hash: v.hash,
    params: {},
  }));
  const chains = new Map<string, ChainDoc>();
  for (const v of [...versions, ...uses]) chains.set(`${v.id}@${v.hash}`, v);
  return {
    ...manifest,
    sheets: [{ ...manifest.sheets[0], displayName: sheetName, nodes, edges: [] }],
    chains: [...chains.values()],
  } as ManifestDoc;
}
