/** The documents that the repository ships, for tests that take parts of them */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createManifest, parseManifest, type ManifestDoc } from '@shared/format/bitsmixer';

const ROOT = join(__dirname, '../../../../..');

/** The manifest of a document's file: never compressed, its size in the header's ZIP64 field */
function manifestOf(path: string): string {
  const file = readFileSync(path);
  const name = 'manifest.json';
  const at = file.indexOf(name) + name.length;
  const start = at + file.readUInt16LE(at - name.length - 2);
  return file.toString('utf8', start, start + Number(file.readBigUInt64LE(at + 4)));
}

export function parsed(manifest: unknown): ManifestDoc {
  const read = parseManifest(manifest);
  if (!read.success) throw new Error(JSON.stringify(read.error));
  return read.manifest;
}

export function shippedDocuments(): [string, ManifestDoc][] {
  const pictures = join(ROOT, 'scripts/docs/pictures');
  const files = ['app', 'bitsmixer'].flatMap(folder =>
    readdirSync(join(pictures, folder))
      .filter(name => name.endsWith('.bitsmixer.bineye'))
      .map((name): [string, unknown] => [name, manifestOf(join(pictures, folder, name))])
  );
  const library = join(ROOT, 'src-app/features/examples/library');
  const examples = readdirSync(library)
    .map((id): [string, unknown] => [
      id,
      JSON.parse(readFileSync(join(library, id, 'document.json'), 'utf8')),
    ])
    .filter(([, document]) => JSON.stringify(document).includes('"bitsmixer"'));
  return [...examples, ...files].map(([name, manifest]) => [name, parsed(manifest)]);
}

/** A document of one sheet */
export const documentOf = (sheet: object, rest: object = {}): ManifestDoc => {
  const made = createManifest('doc-test');
  return parsed(JSON.stringify({ ...made, ...rest, sheets: [{ ...made.sheets[0], ...sheet }] }));
};
