/**
 * A new BitsMixer document: its id and its empty manifest.
 */
import { MANIFEST_VERSION, MASKING_ALGORITHM, ManifestDoc } from './schema';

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
