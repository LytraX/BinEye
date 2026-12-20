// The documentation's examples as documents, by name ("hash/sha2#abc"), for the checks in this
// folder. Making them needs the repository's node_modules: elsewhere, a check takes the file that
// `build-script.mjs --documents <json>` writes, as its own `--documents`.
import { readFileSync } from 'node:fs';

export async function exampleDocuments(file) {
  if (file) return JSON.parse(readFileSync(file, 'utf8'));
  const { importRepo } = await import('../bitsmixer/lib/ts-hooks.mjs');
  const { loadSite } = await importRepo('scripts/docs/site.ts');
  return (await loadSite()).documents;
}
