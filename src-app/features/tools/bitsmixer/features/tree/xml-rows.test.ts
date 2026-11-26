import type { RecordItem } from '@shared/tools/bitsmixer/record/record';
import { nodeAt, openNode, rowAt, rowOf, setShown, toggle } from './tree-rows';
import {
  lastIndexedStep,
  xmlKeyPath,
  xmlPinName,
  xmlPinType,
  xpathLiteral,
  type XmlPath,
} from './xml-path';
import { xmlRowQueries } from '../query/xml-queries';
import {
  applyXPathOption,
  xpathCompletionOptions,
  xpathContextAt,
} from '../query/xpath-completion';

// An XML element of 5 children (items 10..14): white space, <b>, white space, <c>, white space;
// <c> (item 13) is open, with 3 children (items 20..22): white space, <d>, white space
function tree() {
  let root = openNode(99, 5, 10);
  root = toggle(root, [3], true, { item: 13, count: 3, first: 20 });
  return root;
}

describe("XML's white space between elements, hidden (task 125)", () => {
  it('takes no row, and the paths stay the children’s own places', () => {
    let root = tree();
    expect(root.rows).toBe(1 + 5 + 3);
    root = setShown(root, [], [1, 3]);
    root = setShown(root, [3], [1]);
    expect(root.rows).toBe(1 + 2 + 1);
    expect(rowAt(root, 1)).toMatchObject({ item: 11, path: [1] });
    expect(rowAt(root, 2)).toMatchObject({ item: 13, path: [3], open: true });
    expect(rowAt(root, 3)).toMatchObject({ item: 21, path: [3, 1], depth: 2 });
    expect(rowAt(root, 4)).toBeNull();
    expect(rowOf(root, [3, 1])).toBe(3);
    // A hidden child has no row
    expect(rowOf(root, [0])).toBeNull();
    expect(nodeAt(root, [3])?.shown).toEqual([1]);
  });

  it('shows it again', () => {
    let root = setShown(tree(), [], [1, 3]);
    root = setShown(root, [], null);
    expect(root.rows).toBe(1 + 5 + 3);
    expect(rowOf(root, [3, 1])).toBe(1 + 3 + 1 + 1);
    // The same list again changes nothing
    expect(setShown(root, [], null)).toBe(root);
  });
});

const el = (count: number, attrs = 0): RecordItem =>
  ({ kind: 'element', count, attrs, first: 0 }) as unknown as RecordItem;
const attr = { kind: 'attribute', count: 0, attrs: 0 } as unknown as RecordItem;

// /catalog/book[2]/title
const path: XmlPath = {
  xpath: '/catalog/book[2]/title',
  item: el(1),
  steps: [
    { text: 'catalog', test: 'catalog', index: null, item: el(9), position: 0 },
    { text: 'book[2]', test: 'book', index: 2, item: el(5, 1), position: 3 },
    { text: 'title', test: 'title', index: null, item: el(1), position: 2 },
  ],
};

describe('an XML row’s XPath, its pins and its queries', () => {
  it('writes a key filter in place of a place', () => {
    expect(lastIndexedStep(path.steps)).toBe(1);
    expect(xmlKeyPath(path.steps, 1, "@id='42'")).toBe("/catalog/book[@id='42']/title");
    expect(xmlPinName(path.steps)).toBe('title');
    expect(xmlPinType(el(1))).toBe('text');
    expect(xmlPinType(el(5, 1))).toBe('record');
    expect(xmlPinType(attr)).toBe('text');
  });

  it('quotes a literal either way, concat() with both quotes', () => {
    expect(xpathLiteral('a')).toBe("'a'");
    expect(xpathLiteral("L'Étranger")).toBe('"L\'Étranger"');
    expect(xpathLiteral(`a'b"c`)).toBe(`concat('a', "'", 'b"c')`);
  });

  it('offers the row’s own path, all like it, where it’s its value, and everything named so', () => {
    const q = xmlRowQueries(path, 'Solaris');
    expect(q.map(x => [x.kind, x.expression])).toEqual([
      ['value', '/catalog/book[2]/title'],
      ['likeAll', '/catalog/book/title'],
      ['where', "/catalog/book[title='Solaris']"],
      ['whereBelow', "/catalog/book[title='Solaris']/title"],
      ['named', '//title'],
    ]);
  });
});

describe('XPath completion', () => {
  const data = {
    kind: 'other' as const,
    names: new Map([
      ['book', 3],
      ['magazine', 1],
    ]),
    itemNames: [],
  };

  it('reads the names after a plain path’s `/`, every element’s elsewhere', () => {
    expect(xpathContextAt('/catalog/', 9)).toMatchObject({
      kind: 'name',
      query: '/catalog/*',
      partial: '',
    });
    expect(xpathContextAt('/catalog/bo', 11)).toMatchObject({ query: '/catalog/*', partial: 'bo' });
    expect(xpathContextAt('//book[price>3]/', 16)).toMatchObject({ query: '//*' });
    expect(xpathContextAt('/catalog/book/@', 15)).toMatchObject({
      kind: 'attribute',
      query: '/catalog/book/@*',
    });
    expect(xpathContextAt('cou', 3)).toMatchObject({ kind: 'word' });
    expect(xpathContextAt('', 0)).toBeNull();
  });

  it('offers names, functions and axes, and puts one in', () => {
    const ctx = xpathContextAt('/catalog/bo', 11);
    if (!ctx) throw new Error('no context');
    const o = xpathCompletionOptions(ctx, data);
    expect(o[0]).toMatchObject({ label: 'book', note: '×3' });
    expect(applyXPathOption('/catalog/bo', 11, ctx, o[0])).toEqual({
      text: '/catalog/book',
      caret: 13,
    });
    const word = xpathContextAt('co', 2);
    if (!word) throw new Error('no context');
    const labels = xpathCompletionOptions(word, data).map(x => x.label);
    expect(labels).toContain('count()');
    expect(labels).toContain('concat()');
    const axis = xpathContextAt('foll', 4);
    if (!axis) throw new Error('no context');
    expect(xpathCompletionOptions(axis, null).map(x => x.label)).toEqual([
      'following::',
      'following-sibling::',
    ]);
  });
});
