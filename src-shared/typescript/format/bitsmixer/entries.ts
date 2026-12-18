import type { ManifestDoc } from './schema';

/**
 * The container's entries under `sources/` that no source of the manifest names: a save leaves
 * them out. A source of a kind this build doesn't know names its entry as the known ones do, and
 * keeps it
 */
export function unreferencedEntries(names: readonly string[], manifest: ManifestDoc): string[] {
  const live = new Set(manifest.sources.map(source => (source as { entry?: unknown }).entry));
  return names.filter(name => name.startsWith('sources/') && !live.has(name));
}
