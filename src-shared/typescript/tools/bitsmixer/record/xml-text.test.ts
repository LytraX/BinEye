import fs from 'node:fs';
import path from 'node:path';
import {
  decodeItem,
  decodeTrailer,
  FORMAT,
  isContainer,
  ITEM_SIZE,
  keyTextOf,
  textOf,
  TRAILER_SIZE,
  XML_STYLE,
  type RecordItem,
} from './record';
import { attributeValue, charData, xmlItemText } from './xml-text';

interface TextCase {
  kind: string;
  style: number;
  flags: number;
  raw: string;
  text: string;
}

// The cases the engine's reader runs too (tests/suite_tests.cpp), the texts expat gives
const textVectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'xml-text-vectors.json'), 'utf8')
) as { cases: TextCase[] };

describe("XML's texts, as the engine reads them (task 125)", () => {
  it.each(
    textVectors.cases.map(c => [`${c.kind} ${JSON.stringify(c.raw).slice(0, 50)}`, c] as const)
  )('%s', (_, c) => {
    expect(xmlItemText(c.kind, c.style, c.flags, c.raw)).toBe(c.text);
  });

  it('reads CDATA inside a text (a query’s merged text node), line ends and references', () => {
    expect(charData('a<![CDATA[<b> &amp;]]>c&lt;\r\nd\re')).toBe('a<b> &amp;c<\nd\ne');
    expect(attributeValue('" a\tb\r\nc&#10; "', false)).toBe(' a b c\n ');
    expect(attributeValue('"  x   y "', true)).toBe('x y');
  });
});

// Parse XML's records as the oracle built them (xml-oracle.py, from expat): the page reads them
interface VectorCase {
  name: string;
  in: { in: { hex?: string } };
  out?: { out: { hex?: string } };
}
const made = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../../ops/parse/xml-parse/vectors/made.json'), 'utf8')
) as { cases: VectorCase[] };

function recordOf(name: string) {
  const c = made.cases.find(x => x.name === name);
  const hex = c?.out?.out.hex;
  if (!hex) throw new Error(`no case ${name}`);
  const b = Uint8Array.from(hex.match(/../g) ?? [], h => parseInt(h, 16));
  const t = decodeTrailer(b.subarray(b.length - TRAILER_SIZE));
  if (!t) throw new Error('not a record');
  const item = (i: number): RecordItem =>
    decodeItem(b, t.itemsOffset + i * ITEM_SIZE, t.format, t.flags);
  const bytes = (it: RecordItem) => b.subarray(it.offset, it.offset + it.length);
  const name0 = (it: RecordItem) =>
    keyTextOf(it, b.subarray(it.keyOffset, it.keyOffset + it.keyLength));
  return { t, item, bytes, name: name0 };
}

describe("the page's reader of an XML record", () => {
  it('reads the trailer, the document and an element with its attributes first', () => {
    const r = recordOf('attributes, quoted both ways');
    expect(r.t.format).toBe(FORMAT.xml);
    const doc = r.item(r.t.root);
    expect(doc.kind).toBe('document');
    expect(isContainer(doc)).toBe(true);
    const el = r.item(doc.first);
    expect(el.kind).toBe('element');
    expect(r.name(el)).toBe('a');
    expect(el.attrs).toBe(3);
    const attrs = [0, 1, 2].map(k => r.item(el.first + k));
    expect(attrs.map(a => r.name(a))).toEqual(['x', 'y', 'z']);
    expect(attrs.map(a => textOf(a, r.bytes(a)))).toEqual(['1', 'two', '3']);
  });

  it('reads text, CDATA, comments and PIs, white space flagged', () => {
    const r = recordOf('nested elements and white space text');
    const doc = r.item(r.t.root);
    const a = r.item(doc.first);
    const kids = Array.from({ length: a.count }, (_, k) => r.item(a.first + k));
    expect(kids.map(k => k.kind)).toEqual(['text', 'element', 'text', 'element', 'text']);
    expect(kids.filter(k => k.kind === 'text').every(k => (k.style & XML_STYLE.space) !== 0)).toBe(
      true
    );
    const p = recordOf('a comment and a PI in content');
    const pa = p.item(p.item(p.t.root).first);
    const pk = Array.from({ length: pa.count }, (_, k) => p.item(pa.first + k));
    expect(pk.map(k => k.kind)).toEqual(['text', 'comment', 'text', 'pi', 'text', 'pi']);
    expect(textOf(pk[1], p.bytes(pk[1]))).toBe(' note - no ');
    expect(p.name(pk[3])).toBe('target');
    expect(textOf(pk[3], p.bytes(pk[3]))).toBe('the data');
  });

  it('reads UTF-16: names after a two-byte `<`, texts decoded', () => {
    const r = recordOf('UTF-16LE with a BOM');
    const doc = r.item(r.t.root);
    const el = r.item(doc.first);
    expect(el.utf16).toBe('le');
    expect(r.name(el)).toBe('r');
    const attr = r.item(el.first);
    expect(r.name(attr)).toBe('a');
    expect(textOf(attr, r.bytes(attr))).toBe('é');
  });

  it('marks a DTD default and a declared ID', () => {
    const r = recordOf('ATTLIST defaults, types and an ID');
    const d = r.item(r.item(r.t.root).first + 1);
    expect(d.kind).toBe('element');
    const e1 = r.item(d.first);
    const attrs = Array.from({ length: e1.attrs }, (_, k) => r.item(e1.first + k));
    const byName = new Map(attrs.map(a => [r.name(a), a]));
    expect(
      textOf(byName.get('list') as RecordItem, r.bytes(byName.get('list') as RecordItem))
    ).toBe('x y');
    expect((byName.get('key') as RecordItem).style & XML_STYLE.id).toBeTruthy();
    expect((byName.get('kind') as RecordItem).style & XML_STYLE.defaulted).toBeTruthy();
  });
});
