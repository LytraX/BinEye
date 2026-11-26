/**
 * The text of an XML item, read from its bytes (task 125): the page's twin of the engine's
 * `record/xml_text.cpp`, held to the same cases (`xml-text-vectors.json`, from expat). Parse XML
 * keeps every node as the range it was written in; these read it as XML 1.0 gives it to an
 * application. The only references left in a record are the five predefined entities and
 * character references: an entity the DTD declares is refused by the parser, never expanded.
 */

/** XML's style bits (record.h's style::kXml*) */
export const XML_STYLE = {
  /** A text of white space only */
  space: 1,
  /** An attribute the DTD's ATTLIST supplied (its bytes are there) */
  defaulted: 2,
  /** An attribute the DTD declares as not CDATA: its spaces collapsed */
  tokens: 4,
  /** xmlns or xmlns:p: a namespace declaration */
  nsDecl: 8,
  /** A text over CDATA sections (a query's text node) */
  mixed: 16,
  /** An attribute the DTD declares as ID */
  id: 32,
} as const;

const PREDEFINED: Record<string, string> = { lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' };

/** A reference at s[i] ('&'): its text, and the index after it */
function reference(s: string, i: number): [string, number] {
  const semi = s.indexOf(';', i + 1);
  if (semi < 0) return ['&', i + 1];
  const body = s.slice(i + 1, semi);
  if (body.startsWith('#')) {
    const hex = body[1] === 'x';
    const digits = body.slice(hex ? 2 : 1);
    if (!digits || !(hex ? /^[0-9a-fA-F]+$/ : /^[0-9]+$/).test(digits))
      return [s.slice(i, semi + 1), semi + 1];
    const cp = parseInt(digits, hex ? 16 : 10);
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return ['�', semi + 1];
    return [String.fromCodePoint(cp), semi + 1];
  }
  const p = PREDEFINED[body];
  return [p ?? s.slice(i, semi + 1), semi + 1];
}

function lineEnds(s: string): string {
  return s.replace(/\r\n?/g, '\n');
}

/** Character data: references read, CDATA sections' content as it is, line ends as LF */
export function charData(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; ) {
    const c = raw[i];
    if (c === '&') {
      const [t, next] = reference(raw, i);
      out += t;
      i = next;
    } else if (c === '\r') {
      out += '\n';
      i += raw[i + 1] === '\n' ? 2 : 1;
    } else if (c === '<' && raw.startsWith('<![CDATA[', i)) {
      const from = i + 9;
      let end = raw.indexOf(']]>', from);
      if (end < 0) end = raw.length;
      out += lineEnds(raw.slice(from, end));
      i = Math.min(raw.length, end + 3);
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/**
 * An attribute's value with its quotes: references read, a line end and every TAB or LF as a
 * space; `tokens` (not CDATA): no space at the ends, one between tokens. `whole`: false for a
 * preview cut short (no closing quote to take off)
 */
export function attributeValue(quoted: string, tokens: boolean, whole = true): string {
  const raw = whole ? quoted.slice(1, -1) : quoted.slice(1);
  let out = '';
  for (let i = 0; i < raw.length; ) {
    const c = raw[i];
    if (c === '&') {
      const [t, next] = reference(raw, i);
      out += t;
      i = next;
    } else if (c === '\r') {
      out += ' ';
      i += raw[i + 1] === '\n' ? 2 : 1;
    } else if (c === '\n' || c === '\t') {
      out += ' ';
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return tokens ? out.replace(/ +/g, ' ').replace(/^ | $/g, '') : out;
}

export function commentText(raw: string, whole = true): string {
  return lineEnds(raw.slice(4, whole ? raw.length - 3 : raw.length));
}

export function piData(raw: string, whole = true): string {
  const body = raw.slice(2, whole ? raw.length - 2 : raw.length);
  const m = /^[^ \t\r\n]*[ \t\r\n]*/.exec(body);
  return lineEnds(body.slice(m ? m[0].length : 0));
}

export type XmlTextKind = 'text' | 'cdata' | 'attribute' | 'comment' | 'pi';

/** An item's text by its kind (the engine's xml::itemText) */
export function xmlItemText(
  kind: string,
  style: number,
  flags: number,
  raw: string,
  whole = true
): string {
  switch (kind) {
    case 'text':
      // No reference and no CR (flag 4, valueEscapes): the text is its bytes
      if ((flags & 4) === 0 && (style & XML_STYLE.mixed) === 0) return raw;
      return charData(raw);
    case 'cdata':
      return charData(raw);
    case 'attribute':
      return attributeValue(raw, (style & XML_STYLE.tokens) !== 0, whole);
    case 'comment':
      return commentText(raw, whole);
    case 'pi':
      return piData(raw, whole);
    default:
      return raw;
  }
}
