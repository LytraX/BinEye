/** A Number's link to Words as a document holds it: read, written, kept, and over */
import '@shared/i18n/init';
import { createManifest, parseManifest } from '@shared/format/bitsmixer';
import type { NodeDoc } from '@shared/format/bitsmixer/schema';
import { nodeFromDoc } from '../projection/document-sheet';
import { graphProjection } from '../projection/graph';
import type { BmUiNode, NumberInputNode } from '../projection/sheet';
import * as edits from '../edit/document-edits';
import { nodeToDoc } from '../edit/manifest-glue';
import { numberLinked, numberUnlinked } from '../edit/sheet-edits';
import { isLinkedNumber } from './words-link';

const link = {
  kind: 'words',
  name: 'keys.words.bineye',
  path: { relative: 'keys.words.bineye' },
  ...{ sheet: 's1', node: 'key', port: 'output', label: 'Key length', value: '32' },
};
const number = (more: object = {}) =>
  ({
    ...{ id: 'n1', type: 'numberInput', x: 0, y: 0, text: '32', bits: 8, signed: false },
    ...{ widthChosen: true, link },
    ...more,
  }) as unknown as NodeDoc;
const read = (more?: object) => nodeFromDoc(number(more)) as NumberInputNode;

describe('a Number’s link to Words in a document', () => {
  it('is read, and written as it was, with what a later BinEye put in it', () => {
    const later = { ...link, unit: 'bytes', path: { ...link.path, drive: 'D' } };
    expect(read().link).toEqual(link);
    expect(nodeToDoc(read())).toEqual(number());
    expect(nodeToDoc(read({ link: later, note: 1 }))).toEqual(number({ link: later, note: 1 }));
  });

  it('is over once another number was typed where links aren’t known', () => {
    const typed = read({ text: '48' });
    expect(isLinkedNumber(typed)).toBe(false);
    expect(typed.text).toBe('48');
    expect(nodeToDoc(typed)).toEqual(number({ text: '48', link: undefined }));
  });

  it.each([
    ['of another kind', { kind: 'sheet', name: 'x' }],
    ['that isn’t whole', { ...link, sheet: undefined }],
    ['that isn’t an object', 5],
  ])('%s is kept, and its Number is an ordinary one', (_what, other) => {
    const node = read({ link: other });
    expect(isLinkedNumber(node)).toBe(false);
    expect(node.text).toBe('32');
    expect(nodeToDoc(node)).toEqual(number({ link: other }));
  });

  it.each([...['1.5', '1e3', 'abc', '', ' ', '--5', '300', '-1', '0x120', 'NaN', '1'.repeat(400)]])(
    'is over where the Number has the text “%s”, which Words never gives',
    text => {
      const node = read({ text, link: { ...link, value: text } });
      expect(isLinkedNumber(node)).toBe(false);
      expect(node.text).toBe(text);
    }
  );

  it('stays with the widest numbers', () => {
    for (const [text, signed] of [
      [(2n ** 1024n - 1n).toString(), false],
      [(-(2n ** 1023n)).toString(), true],
    ] as const)
      expect(read({ text, signed, bits: 1024, link: { ...link, value: text } }).link).toBeDefined();
  });

  it.each([
    ...([
      ['name', 5],
      ['name', undefined],
      ['sheet', null],
      ['node', 7],
      ['port', {}],
    ] as const),
    ...([
      ['label', []],
      ['value', 32],
      ['path', 'C:\\x'],
      ['path', { absolute: 5 }],
    ] as const),
  ])('whose %s is %p is kept, and its Number is an ordinary one', (field, wrong) => {
    const other = { ...link, [field]: wrong };
    const node = read({ link: other });
    expect(isLinkedNumber(node)).toBe(false);
    expect(nodeToDoc(node)).toEqual(number({ link: other }));
  });

  it('is none in a chain’s definition, where it’s kept', () => {
    const node = nodeFromDoc(number(), undefined, true);
    expect(isLinkedNumber(node)).toBe(false);
    expect(nodeToDoc(node)).toEqual(number());
  });
});

describe('a linked Number', () => {
  const at = { ...link, kind: 'words' as const };
  it('takes the value’s width and reading, and keeps them when the link is broken', () => {
    const [node] = numberLinked(
      [read({ link: undefined, text: '5' })],
      ...(['n1', { text: '-300', bits: 16, signed: true }, at] as const)
    );
    expect(node).toMatchObject({ text: '-300', bits: 16, signed: true, link: { value: '-300' } });
    const [own] = numberUnlinked([node], 'n1', { text: '-300', bits: 16, signed: true });
    expect(own).toMatchObject({ text: '-300', bits: 16, signed: true, widthChosen: true });
    expect('link' in own).toBe(false);
  });

  it('has no link left of a kind this BinEye doesn’t know', () => {
    const unknown = read({ link: { kind: 'sheet', name: 'x' }, note: 1 });
    const [node] = numberLinked([unknown], 'n1', { text: '7', bits: 8, signed: false }, at);
    expect(nodeToDoc(node)).toMatchObject({ link: { kind: 'words', value: '7' }, note: 1 });
  });

  it('is changed in Words alone: an edit of the document is refused', () => {
    const manifest = createManifest('linked');
    manifest.sheets[0].nodes = [number()];
    const parsed = parseManifest(JSON.stringify(manifest));
    if (!parsed.success) throw new Error('the test document');
    const doc = edits.editDocument(parsed.manifest, true);
    const set = () => edits.setNumberInput(doc, manifest.sheets[0].id, 'n1', { text: '48' });
    expect(set).toThrow(edits.EditRefusal);
    expect(edits.nodeOf(doc, manifest.sheets[0].id, 'n1')).toMatchObject({ text: '32', link });
  });

  it('without a number now gives none, and what it feeds waits', () => {
    const { projectGraph } = graphProjection(() => undefined);
    const view = { id: 'v', kind: 'monitor.hex', x: 0, y: 0, converters: [] };
    const sheet = {
      nodes: [read(), view as unknown as BmUiNode],
      edges: [{ from: { node: 'n1', port: 'out' }, to: { node: 'v', port: 'in' } }],
    };
    const graph = (numberOf: (node: NumberInputNode) => NumberInputNode | null) =>
      projectGraph(sheet as never, () => null, { numberOf } as never).nodes;
    expect(graph(node => ({ ...node, text: '33' })).n1).toEqual({
      type: 'input',
      value: { hex: '0002080021', valueType: 'number' },
    });
    expect(graph(() => null).n1).toBeUndefined();
  });
});
