/**
 * HTML's texts and names, read from an item's bytes (task 129): the page's twin of the engine's
 * `record/html_text.cpp`, held to the same cases (`html-text-vectors.json`: the texts from Python's
 * `html.unescape`, which follows the HTML Standard's references). Parse HTML keeps every node as
 * the range it was written in; these read it as the standard gives it to a page:
 *
 * - character references (13.2.5.72 .. 80): the named table (`html-entities.ts`, the standard's
 *   2,231 names), the numeric ones and their windows-1252 fixes, and an attribute's rule for a
 *   name with no `;` before `=` or a letter or digit;
 * - line ends as LF, NUL as U+FFFD (13.2.3.5);
 * - names lowercased as the tokenizer does them, SVG's and MathML's case fixed.
 */

import { HTML_ENTITIES } from './html-entities';

/** HTML's style bits (record.h's style::kHtml*) */
export const HTML_STYLE = {
  /** A text of white space only (XML's bit) */
  space: 1,
  /** An `id` attribute (XML's ID bit) */
  id: 32,
  nsShift: 6,
  nsMask: 3 << 6,
  /** An element the source doesn't write: no bytes; its name the code in bits 12..14 */
  implied: 1 << 8,
  /** An element the parser made again from a formatting element's start tag */
  copy: 1 << 9,
  /** A node the tree puts away from where its bytes are (foster parenting, the adoption agency) */
  moved: 1 << 10,
  /** A text whose references aren't read (RAWTEXT, script data, PLAINTEXT) */
  raw: 1 << 11,
  impliedShift: 12,
  caseShift: 12,
  headMask: 7,
  tailShift: 3,
} as const;

/** An element's namespace (style bits 6..7); an attribute's */
export const HTML_NS = { html: 0, svg: 1, math: 2 } as const;
export const HTML_ATTR_NS = { none: 0, xlink: 1, xml: 2, xmlns: 3 } as const;
export const NAMESPACE_URI = [
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1998/Math/MathML',
] as const;

export const IMPLIED_NAMES = ['', 'html', 'head', 'body', 'tbody', 'tr', 'colgroup', 'p'] as const;

export function htmlNamespace(style: number): number {
  return (style & HTML_STYLE.nsMask) >> HTML_STYLE.nsShift;
}

// ---- the named references ---------------------------------------------------------------------

interface Entity {
  text: string;
  legacy: boolean;
}
let entities: Map<string, Entity> | null = null;
let longest = 0;
function table(): Map<string, Entity> {
  if (entities) return entities;
  entities = new Map();
  for (const e of HTML_ENTITIES.split(' ')) {
    if (!e) continue;
    const m = /^([A-Za-z0-9]+)([=!])([0-9a-f]+)(?:,([0-9a-f]+))?$/.exec(e);
    if (!m) continue;
    let text = String.fromCodePoint(parseInt(m[3], 16));
    if (m[4]) text += String.fromCodePoint(parseInt(m[4], 16));
    entities.set(m[1], { text, legacy: m[2] === '!' });
    longest = Math.max(longest, m[1].length);
  }
  return entities;
}

const ALNUM = /[A-Za-z0-9]/;

/** 13.2.5.80: the numbers 0x80 .. 0x9F a reference names, as windows-1252 has them */
const C1: Record<number, number> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178,
};

/** A reference at s[i] ('&'): its text (null: none, the `&` stays) and the index after it */
function reference(s: string, i: number, inAttr: boolean): [string | null, number] {
  const k = i + 1;
  if (k < s.length && ALNUM.test(s[k])) {
    const t = table();
    let e = k;
    while (e < s.length && e - k <= longest && ALNUM.test(s[e])) e++;
    const run = s.slice(k, e);
    if (s[e] === ';') {
      const f = t.get(run);
      if (f) return [f.text, e + 1];
    }
    for (let len = Math.min(run.length, 6); len > 0; len--) {
      const f = t.get(run.slice(0, len));
      if (f && f.legacy) {
        const after = k + len;
        if (inAttr && after < s.length && (s[after] === '=' || ALNUM.test(s[after]))) {
          return [null, i + 1];
        }
        return [f.text, after];
      }
    }
    return [null, i + 1];
  }
  if (s[k] === '#') {
    const hex = s[k + 1] === 'x' || s[k + 1] === 'X';
    const from = hex ? k + 2 : k + 1;
    let d = from;
    let code = 0;
    while (d < s.length && (hex ? /[0-9a-fA-F]/ : /[0-9]/).test(s[d])) {
      code = Math.min(code * (hex ? 16 : 10) + parseInt(s[d], 16), 0x110000);
      d++;
    }
    if (d === from) return [null, i + 1];
    const end = s[d] === ';' ? d + 1 : d;
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) code = 0xfffd;
    else if (C1[code]) code = C1[code];
    return [String.fromCodePoint(code), end];
  }
  return [null, i + 1];
}

/** Line ends as LF, NUL as U+FFFD, and (when `refs`) the references read */
function decode(raw: string, refs: boolean, inAttr: boolean): string {
  let out = '';
  for (let i = 0; i < raw.length; ) {
    const c = raw[i];
    if (c === '\r') {
      out += '\n';
      i += raw[i + 1] === '\n' ? 2 : 1;
    } else if (c === '\0') {
      out += '�';
      i++;
    } else if (c === '&' && refs) {
      const [t, next] = reference(raw, i, inAttr);
      out += t ?? raw.slice(i, next);
      i = next;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** A text's characters: references read unless `rawText` (RAWTEXT, script data, PLAINTEXT) */
export function htmlTextOf(raw: string, rawText: boolean): string {
  return decode(raw, !rawText, false);
}

/** An attribute's value from its item's bytes (its quotes, if it has them, included) */
export function htmlAttrValue(raw: string, whole = true): string {
  let v = raw;
  if (v.startsWith('"') || v.startsWith("'")) {
    v = v.slice(1);
    if (whole && v.endsWith(raw[0])) v = v.slice(0, -1);
  }
  return decode(v, true, true);
}

export function htmlNormalized(raw: string): string {
  return decode(raw, false, false);
}

/** A name as the tokenizer writes it: ASCII letters lowercased, NUL as U+FFFD */
export function htmlLowerName(raw: string): string {
  return raw.replace(/[A-Z]/g, c => c.toLowerCase()).replace(/\0/g, '�');
}

const SVG_ELEMENTS = (
  'altGlyph altGlyphDef altGlyphItem animateColor animateMotion animateTransform clipPath ' +
  'feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting ' +
  'feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR ' +
  'feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight ' +
  'feSpecularLighting feSpotLight feTile feTurbulence foreignObject glyphRef linearGradient ' +
  'radialGradient textPath'
).split(' ');
const SVG_ATTRIBUTES = (
  'attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits diffuseConstant ' +
  'edgeMode filterUnits glyphRef gradientTransform gradientUnits kernelMatrix kernelUnitLength ' +
  'keyPoints keySplines keyTimes lengthAdjust limitingConeAngle markerHeight markerUnits ' +
  'markerWidth maskContentUnits maskUnits numOctaves pathLength patternContentUnits ' +
  'patternTransform patternUnits pointsAtX pointsAtY pointsAtZ preserveAlpha ' +
  'preserveAspectRatio primitiveUnits refX refY repeatCount repeatDur requiredExtensions ' +
  'requiredFeatures specularConstant specularExponent spreadMethod startOffset stdDeviation ' +
  'stitchTiles surfaceScale systemLanguage tableValues targetX targetY textLength viewBox ' +
  'viewTarget xChannelSelector yChannelSelector zoomAndPan'
).split(' ');
const SVG_ELEMENT = new Map(SVG_ELEMENTS.map(n => [n.toLowerCase(), n]));
const SVG_ATTRIBUTE = new Map(SVG_ATTRIBUTES.map(n => [n.toLowerCase(), n]));

/** An element's, an attribute's, a doctype's or a PI's name, from its bytes and its style */
export function htmlKeyText(kind: string, style: number, raw: string): string {
  if (kind === 'element') {
    if (style & HTML_STYLE.implied) return IMPLIED_NAMES[(style >> HTML_STYLE.impliedShift) & 7];
    const n = htmlLowerName(raw);
    const ns = htmlNamespace(style);
    if (ns === HTML_NS.svg) return SVG_ELEMENT.get(n) ?? n;
    if (ns === HTML_NS.html && n === 'image') return 'img';
    return n;
  }
  if (kind === 'attribute') {
    const n = htmlLowerName(raw);
    const c = (style >> HTML_STYLE.caseShift) & 3;
    if (c === 1) return SVG_ATTRIBUTE.get(n) ?? n;
    if (c === 2 && n === 'definitionurl') return 'definitionURL';
    return n;
  }
  if (kind === 'doctype') return htmlLowerName(raw);
  return raw;
}

/** An item's text from its bytes (as the engine's Reader::text reads an HTML record) */
export function htmlItemText(kind: string, style: number, raw: string, whole = true): string {
  switch (kind) {
    case 'text':
      return htmlTextOf(raw, (style & HTML_STYLE.raw) !== 0);
    case 'cdata': {
      let v = raw.startsWith('<![CDATA[') ? raw.slice(9) : raw;
      if (whole && v.endsWith(']]>')) v = v.slice(0, -3);
      return htmlNormalized(v);
    }
    case 'attribute':
      return htmlAttrValue(raw, whole);
    case 'comment': {
      const head = style & HTML_STYLE.headMask;
      const tail = (style >> HTML_STYLE.tailShift) & 7;
      if (head + tail > raw.length) return whole ? '' : htmlNormalized(raw.slice(head));
      return htmlNormalized(raw.slice(head, whole ? raw.length - tail : raw.length));
    }
    case 'pi': {
      let i = 2;
      while (i < raw.length && /[A-Za-z0-9_-]/.test(raw[i])) i++;
      while (i < raw.length && /[\t\n\f\r ]/.test(raw[i])) i++;
      let e = raw.length;
      if (whole) {
        if (e > i && raw[e - 1] === '>') e--;
        if (e > i && raw[e - 1] === '?') e--;
      }
      return htmlNormalized(raw.slice(i, e));
    }
    default:
      return raw;
  }
}
