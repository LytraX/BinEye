/**
 * Writing BitsMixer's manifest: JSON with a 2-space indent, so it stays readable and diffable
 * (`unzip -p sheet manifest.json`).
 */
import { ManifestDoc } from './schema';

/** The manifest's text: JSON with a 2-space indent, keys in their order */
export function serializeManifest(m: ManifestDoc): string {
  return JSON.stringify(m, null, 2);
}
