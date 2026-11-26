import fs from 'node:fs';
import path from 'node:path';
import {
  decodeHtmlError,
  decodeItem,
  decodeTrailer,
  FORMAT,
  HTML_ERROR_SIZE,
  htmlErrorsKept,
  htmlErrorsOffset,
  isContainer,
  ITEM_SIZE,
  keyTextOf,
  textOf,
  TRAILER_QUIRKS,
  TRAILER_SIZE,
  type RecordItem,
} from './record';
import { HTML_STYLE, htmlItemText, htmlKeyText } from './html-text';

interface TextCase {
  kind: string;
  style: number;
  raw: string;
  text: string;
  name?: boolean;
}

// The cases the engine's reader runs too (tests/html_tests.cpp)
const textVectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'html-text-vectors.json'), 'utf8')
) as { cases: TextCase[] };

describe("HTML's texts and names, as the engine reads them (task 129)", () => {
  it.each(
    textVectors.cases.map(
      c => [`${c.name ? 'name' : c.kind} ${JSON.stringify(c.raw).slice(0, 50)}`, c] as const
    )
  )('%s', (_, c) => {
    const got = c.name ? htmlKeyText(c.kind, c.style, c.raw) : htmlItemText(c.kind, c.style, c.raw);
    expect(got).toBe(c.text);
  });
});

// A record Parse HTML wrote (its made vectors, src-shared/ops/parse/html-parse/vectors/made.json)
const made = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, '../../../../ops/parse/html-parse/vectors/made.json'),
    'utf8'
  )
) as { cases: { name: string; out?: { out: { hex: string } } }[] };

function recordOf(name: string): Uint8Array {
  const c = made.cases.find(k => k.name === name);
  if (!c?.out) throw new Error(`no case ${name}`);
  return Uint8Array.from(Buffer.from(c.out.out.hex, 'hex'));
}

function tree(b: Uint8Array): string[] {
  const t = decodeTrailer(b.subarray(b.length - TRAILER_SIZE));
  if (!t) throw new Error('not a record');
  const item = (i: number): RecordItem =>
    decodeItem(b, t.itemsOffset + i * ITEM_SIZE, t.format, t.flags, t.dialect);
  const out: string[] = [];
  const walk = (it: RecordItem, depth: number) => {
    const raw = (o: number, n: number) => b.subarray(o, o + n);
    let line: string;
    if (it.kind === 'element') {
      const name = it.keyLength
        ? keyTextOf(it, raw(it.keyOffset, it.keyLength))
        : htmlKeyText('element', it.style, '');
      const marks = [
        it.style & HTML_STYLE.implied ? ' implied' : '',
        it.style & HTML_STYLE.moved ? ' moved' : '',
        it.style & HTML_STYLE.copy ? ' copy' : '',
      ].join('');
      line = `<${name}>${marks}`;
    } else if (it.kind === 'attribute') {
      line = `@${keyTextOf(it, raw(it.keyOffset, it.keyLength))}=${textOf(it, raw(it.offset, it.length))}`;
    } else if (it.kind === 'document') {
      line = '#document';
    } else {
      line = `${it.kind} ${JSON.stringify(textOf(it, raw(it.offset, it.length)))}`;
    }
    out.push('  '.repeat(depth) + line);
    if (isContainer(it)) for (let k = 0; k < it.count; k++) walk(item(it.first + k), depth + 1);
  };
  walk(item(t.root), 0);
  return out;
}

describe("Parse HTML's record, read by the page (task 129)", () => {
  it('reads the trailer: format 5, its mode, its parse errors', () => {
    const b = recordOf('a table: an implied tbody, foster-parented text');
    const t = decodeTrailer(b.subarray(b.length - TRAILER_SIZE));
    expect(t?.format).toBe(FORMAT.html);
    expect(t && t.flags & TRAILER_QUIRKS).toBeTruthy();
    expect(t?.htmlErrors).toBe(2);
    if (!t) return;
    expect(htmlErrorsKept(t)).toBe(2);
    const at = htmlErrorsOffset(t);
    expect(decodeHtmlError(b, at)).toEqual({
      offset: 0,
      code: 'missing-doctype',
      line: 1,
      column: 1,
    });
    expect(decodeHtmlError(b, at + HTML_ERROR_SIZE).code).toBe('foster-parented');
  });

  it('reads implied, moved and copied elements, and their texts', () => {
    expect(tree(recordOf('a table: an implied tbody, foster-parented text'))).toEqual([
      '#document',
      '  <html> implied',
      '    <head> implied',
      '    <body> implied',
      '      text "x"',
      '      <table>',
      '        <tbody> implied',
      '          <tr>',
      '            <td>',
      '              text "1"',
    ]);
    expect(tree(recordOf('misnested tags: the adoption agency’s copy'.replace('’', "'")))).toEqual([
      '#document',
      '  doctype "<!DOCTYPE html>"',
      '  <html> implied',
      '    <head> implied',
      '    <body> implied',
      '      <b>',
      '      <p> moved',
      '        <b> copy',
      '          text "x"',
      '        text "y"',
    ]);
  });

  it('reads attributes three ways, references in RCDATA, SVG’s names', () => {
    const lines = tree(recordOf('implied elements, attributes three ways'));
    expect(lines).toContain('        text "A & B"');
    expect(lines).toContain('        @class=x');
    expect(lines).toContain('        @id=y');
    expect(lines).toContain('        @hidden=');
    const svg = tree(recordOf('svg: case fixed names, CDATA'));
    expect(svg).toContain('        @viewBox=0 0 1 1');
    expect(svg).toContain('        <foreignObject>');
    expect(svg).toContain('          cdata "x<y"');
  });

  it('reads UTF-16 ranges', () => {
    expect(tree(recordOf('UTF-16 with a byte order mark'))).toContain('        text "hi"');
  });
});
