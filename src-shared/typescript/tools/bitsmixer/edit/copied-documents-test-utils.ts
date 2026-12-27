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

const SIZE = { width: 400, height: 300 };
const text = (id: string, value: string) => ({
  ...{ id, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text' },
  value,
});
const input = (id: string, source: string, y: number) => ({ id, type: 'input', x: 0, y, source });
const wire = (from: string, to: string, port = 'in') => ({
  from: { node: from, port: 'out' },
  to: { node: to, port },
});
const row = (id: string, parent: string, more: object) => ({
  ...{ id, parent, kind: 'text', value: '' },
  ...more,
});

/** Every node that keeps something of its wires in itself, and a wire with a converter's settings */
export const wiredDocument = (): ManifestDoc =>
  documentOf(
    {
      nodes: [
        input('n1', 'src-1', 0),
        input('n2', 'src-2', 200),
        input('n3', 'src-3', 400),
        {
          ...{ id: 'n4', type: 'tree', kindVersion: 1, treeVersion: 1, x: 500, y: 0, ...SIZE },
          outline: [
            { id: 'root', parent: null, kind: 'object' },
            row('r1', 'root', {
              ...{ wiredName: true, keyText: '${key}-1', nameMissing: 'omit' },
              ...{ wiredValue: true, valueText: 'is ${value}', bytes: 'hex', missing: 'null' },
            }),
            row('r2', 'root', {
              ...{ name: 'later', wiredValue: true },
              bytesPending: { role: 'value', token: 't1' },
            }),
            { id: 'r3', parent: 'root', kind: 'array', name: 'items' },
            row('r4', 'r3', { wiredValue: true, bytes: 'text' }),
            row('r5', 'root', { name: 'typed', value: 'kept' }),
          ],
        },
        {
          ...{ id: 'n5', type: 'monitor', monitorType: 'check', kindVersion: 1, checkVersion: 1 },
          ...{ x: 500, y: 400, ...SIZE, inputs: ['d', 'a', 'c', 'b'] },
          rows: [
            {
              ...{ id: 'r1', what: { input: 'a', prop: 'size' }, test: 'eq' },
              against: { kind: 'typed', text: '2' },
            },
          ],
        },
        {
          ...{ id: 'n6', type: 'op', x: 500, y: 800, op: 'text.case.change', opVersion: 1 },
          params: { to: 'upper' },
        },
        {
          ...{ id: 'n7', type: 'monitor', monitorType: 'report', kindVersion: 1, x: 1000, y: 0 },
          ...{ ...SIZE, text: '${tree} ${input}', syntax: 'dollar', mode: 'split', images: [] },
          slots: [{ name: 'tree' }, { name: 'input' }],
        },
        {
          id: 'n8',
          type: 'monitor',
          monitorType: 'diff',
          x: 1000,
          y: 400,
          kindVersion: 1,
          ...SIZE,
        },
        {
          ...{ id: 'n9', type: 'op', x: 0, y: 600, op: 'text.template.fill', opVersion: 1 },
          params: {
            template: '${a} ${b}',
            slots: JSON.stringify([
              { name: 'a', bytes: 'hex', escape: 'json' },
              { name: 'b', bytes: 'detect' },
            ]),
          },
        },
      ],
      edges: [
        wire('n1', 'n9', 'slot:a'),
        wire('n3', 'n9', 'slot:b'),
        wire('n1', 'n4', 'r1:name'),
        wire('n2', 'n4', 'r1:value'),
        wire('n3', 'n4', 'r2:value'),
        wire('n1', 'n4', 'r4:value'),
        wire('n1', 'n5', 'd'),
        wire('n2', 'n5', 'a'),
        wire('n3', 'n5', 'c'),
        wire('n6', 'n5', 'b'),
        wire('n4', 'n7', 'slot:tree'),
        wire('n1', 'n7', 'slot:input'),
        wire('n4', 'n8', 'a'),
        wire('n6', 'n8', 'b'),
      ],
      convertedEdges: [
        {
          ...wire('n2', 'n6'),
          converter: {
            ...{ op: 'text.encoding.decode', opVersion: 1 },
            params: { encoding: 'iso-8859-1', invalid: 'error', bom: 'use' },
          },
        },
      ],
    },
    { sources: [text('src-1', 'AA'), text('src-2', 'BB'), text('src-3', 'CC')] }
  );
