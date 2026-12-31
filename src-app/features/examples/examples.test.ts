/**
 * The examples' library (docs/en/architecture/START_SCREEN.md): every folder is whole, and every
 * example opens and works. Their values are in `expected.json` beside each, computed outside the
 * app: the calculator's are checked here, and BitsMixer's, which need the engine, by
 * scripts/examples/check-values.mjs.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseManifest } from '@shared/format/bitsmixer';
import { parseDocument, type DocumentV2 } from '@shared/format/words';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { fromManifest, toManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { selectSheetValues } from '@/words/features/calculator/hooks/sheet-values';
import { closeDocument, openExampleDocument, useDocumentStore } from '@/words/stores';
import { LIBRARY } from '../../../scripts/jest/examples-library';
import { EXAMPLE_KINDS, examples, docExampleId, readExampleDocument } from '.';
import { listExamples } from './examples';

const file = (id: string, name: string) => join(LIBRARY, id, name);
const json = (id: string, name: string) =>
  JSON.parse(readFileSync(file(id, name), 'utf8')) as unknown;
const ids = examples.map(({ id }) => id);
const ofTool = (bitsmixer: boolean) =>
  examples.filter(({ kind }) => (kind === 'bitsmixer') === bitsmixer).map(({ id }) => id);

afterEach(closeDocument);

it('every folder of the library is an example', () => {
  expect([...ids].sort()).toEqual(readdirSync(LIBRARY).sort());
  expect(ids.length).toBeGreaterThanOrEqual(7);
});

it.each(ids)('%s has its texts, its picture, its document and its values', id => {
  const example = examples.find(one => one.id === id);
  expect(EXAMPLE_KINDS).toContain(example?.kind);
  expect(example?.title).toEqual(expect.stringMatching(/\S/));
  expect(example?.line).toEqual(expect.stringMatching(/\S/));
  for (const name of ['document.json', 'expected.json']) {
    expect([name, existsSync(file(id, name))]).toEqual([name, true]);
  }
  // Each PNG's width and height, as make-pictures.mjs cuts it
  for (const name of ['picture.png', 'picture-light.png']) {
    const png = readFileSync(file(id, name));
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect([name, png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([
      name,
      example?.featured ? 1230 : 600,
      360,
    ]);
  }
});

it('no two examples of a kind have the same place', () => {
  const places = examples.map(({ kind, order }) => `${kind} ${order}`);
  expect(new Set(places).size).toBe(places.length);
});

it('the featured one is first, then each kind by its order', () => {
  const info = (kind: 'number' | 'calculator' | 'bitsmixer', order: number, featured = false) => ({
    kind,
    order,
    featured,
    picture: { x: 0, y: 0, width: 1 },
  });
  const listed = listExamples({
    infos: {
      './library/a/example.json': info('bitsmixer', 1),
      './library/b/example.json': info('calculator', 2),
      './library/c/example.json': info('calculator', 1),
      './library/d/example.json': info('bitsmixer', 2, true),
      './library/e/example.json': info('number', 9),
    },
    texts: { './library/a/texts.en.json': { title: 'A', line: 'a' } },
    pictures: {
      './library/a/picture.png': '/a.png',
      './library/a/picture-light.png': '/a-light.png',
    },
    documents: {},
  });
  expect(listed.map(({ id }) => id)).toEqual(['d', 'e', 'c', 'b', 'a']);
  expect(listed[4]).toMatchObject({
    title: 'A',
    line: 'a',
    pictures: { dark: '/a.png', light: '/a-light.png' },
  });
});

it('a document is read by its id: the library’s, an op’s by its page’s name, or none', async () => {
  const [{ id }] = examples;
  expect(await readExampleDocument(id)).toEqual(json(id, 'document.json'));
  const op = await readExampleDocument(docExampleId('record/path-set#set-member'));
  expect(op).toMatchObject({ tool: 'bitsmixer', sheets: [{ displayName: 'Set at path' }] });
  expect(await readExampleDocument(docExampleId('record/path-set#atari'))).toBeNull();
  expect(await readExampleDocument('atari')).toBeNull();
});

describe.each(ofTool(false))('Words: %s', id => {
  function open(): DocumentV2 {
    const parsed = parseDocument(json(id, 'document.json'));
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
    openExampleDocument(parsed.document);
    return parsed.document;
  }

  const sheetValues = (document: DocumentV2) =>
    document.sheets
      .filter(({ type }) => type === 'calculator')
      .map(sheet => selectSheetValues(useDocumentStore.getState(), sheet.id));

  it('every wire and every input is valid', () => {
    for (const values of sheetValues(open())) {
      expect([...values.invalidPorts]).toEqual([]);
      for (const [node, value] of values.nodeValues) {
        // A selector and a composer may show none of their own
        if (value === null) expect(values.ports.get(node)?.size).toBeGreaterThan(0);
      }
    }
  });

  it('gives its values', () => {
    const shown = new Map(sheetValues(open()).flatMap(({ nodeValues }) => [...nodeValues]));
    const expected = Object.entries(
      json(id, 'expected.json') as Record<string, { number: string }>
    );
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.map(([node]) => [node, String(shown.get(node)?.value)])).toEqual(
      expected.map(([node, { number }]) => [node, number])
    );
  });
});

describe.each(ofTool(true))('BitsMixer: %s', id => {
  function read() {
    const parsed = parseManifest(json(id, 'document.json'));
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
    return parsed.manifest;
  }

  it('is a document this build writes the same, with ops it has', () => {
    const manifest = read();
    const { sheets, activeSheet, sources } = fromManifest(manifest);
    expect(toManifest(manifest, sheets, activeSheet, sources)).toEqual(manifest);
    for (const node of manifest.sheets.flatMap(sheet => sheet.nodes)) {
      if (node.type !== 'op') continue;
      const { op, opVersion } = node as unknown as { op: string; opVersion: number };
      expect([op, opVersion]).toEqual([op, specOf(op)?.version]);
    }
  });

  // A node id is a sheet's own in a document; an example's are its own, so a value needs no sheet
  it('no two nodes of its sheets have the same id', () => {
    const nodes = read().sheets.flatMap(sheet => sheet.nodes.map(node => node.id));
    expect(nodes.filter((node, i) => nodes.indexOf(node) !== i)).toEqual([]);
  });

  it('values are expected of every sheet, and only of nodes it has', () => {
    const expected = Object.keys(json(id, 'expected.json') as object).map(o => o.split('.')[0]);
    const sheets = read().sheets.map(sheet => sheet.nodes.map(node => node.id));
    for (const nodes of sheets) expect(nodes.some(node => expected.includes(node))).toBe(true);
    expect(expected.filter(node => !sheets.flat().includes(node))).toEqual([]);
  });
});
