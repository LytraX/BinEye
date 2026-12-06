import { tomlStringText, yamlScalarText, STYLE } from '@shared/tools/bitsmixer/record/scalar-text';
import { attributeValue, charData } from '@shared/tools/bitsmixer/record/xml-text';
import {
  htmlAttrValue,
  htmlNormalized,
  htmlTextOf,
} from '@shared/tools/bitsmixer/record/html-text';

export type DecodeWindow = (text: string, last: boolean) => string;

const white = (c: string) => c === ' ' || c === '\t';
const line = (c: string) => c === '\r' || c === '\n';
const lineEnd = (text: string, i: number) => i + (text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1);

function escapeEnd(text: string, i: number, paired: boolean, last: boolean): number {
  if (i + 1 >= text.length) return last ? text.length : i;
  const e = text[i + 1];
  if (line(e)) return e === '\r' && i + 2 === text.length && !last ? i : lineEnd(text, i + 1);
  let next =
    i +
    (e === 'u'
      ? 6
      : e === 'U'
        ? 10
        : e === 'x'
          ? 4
          : 1 + ((text.codePointAt(i + 1) ?? 0) > 0xffff ? 2 : 1));
  if (next > text.length) return last ? text.length : i;
  if (paired && e === 'u' && /^[dD][89a-bA-B][0-9a-fA-F]{2}$/.test(text.slice(i + 2, next))) {
    if (!last && text.length - next < 6) return i;
    if (/^\\u[dD][c-fC-F][0-9a-fA-F]{2}$/.test(text.slice(next, next + 6))) next += 6;
  }
  return next;
}

/** Carry only incomplete tokens, plus the spaces a YAML line break may discard. */
export function yamlFlowWindows(style: number): DecodeWindow {
  const single = style === STYLE.single;
  const double = style === STYLE.double;
  let carry = '';
  let spaces = '';
  let breaks = 0;
  let escapedFold = false;
  return (chunk, last) => {
    const text = carry + chunk;
    let i = 0;
    let out = '';
    while (i < text.length) {
      const c = text[i];
      if (c === '\r' && i + 1 === text.length && !last) break;
      if (escapedFold || breaks) {
        if (white(c)) {
          i++;
          continue;
        }
        if (line(c)) {
          i = lineEnd(text, i);
          if (escapedFold) out += '\n';
          else breaks++;
          continue;
        }
        if (breaks) out += breaks === 1 ? ' ' : '\n'.repeat(breaks - 1);
        breaks = 0;
        escapedFold = false;
      }
      if (line(c)) {
        breaks = 1;
        spaces = '';
        i = lineEnd(text, i);
      } else if (double && c === '\\') {
        const end = escapeEnd(text, i, true, last);
        if (end === i) break;
        out += spaces;
        spaces = '';
        if (line(text[i + 1])) escapedFold = true;
        else out += yamlScalarText('"' + text.slice(i, end) + '"', STYLE.double, 0);
        i = end;
      } else if (single && c === "'") {
        if (i + 1 === text.length && !last) break;
        out += spaces + c;
        spaces = '';
        i += text[i + 1] === "'" ? 2 : 1;
      } else {
        const run = /^[ \t]+|^[^\\'\r\n \t]+/.exec(text.slice(i))?.[0] ?? c;
        if (white(c)) spaces += run;
        else {
          out += spaces + run;
          spaces = '';
        }
        i += run.length;
      }
    }
    carry = text.slice(i);
    if (last) {
      out += spaces;
      if (breaks) out += breaks === 1 ? ' ' : '\n'.repeat(breaks - 1);
    }
    return out;
  };
}

/** A block's indentation and pending blank lines determine its join and final chomp. */
export function yamlBlockWindows(folded: boolean, knownIndent: number): DecodeWindow {
  let indent = knownIndent;
  let indentKnown = indent > 0;
  let carry = '';
  let header = true;
  let indicators = 2;
  let chomp = '';
  let blank = 0;
  let lastKind = -1;
  let leading = 0;
  let inLine = false;
  const beforeIndent: number[] = [];
  let out = '';
  const start = (kind: number) => {
    if (lastKind < 0) out += '\n'.repeat(blank);
    else if (!folded) out += '\n'.repeat(blank + 1);
    else if (lastKind === 0 && kind === 0) out += blank ? '\n'.repeat(blank) : ' ';
    else out += '\n'.repeat(blank + 1);
    blank = 0;
    lastKind = kind;
    inLine = true;
  };
  const blankLine = (spaces: number) => {
    if (spaces > indent) {
      start(1);
      out += ' '.repeat(spaces - indent);
    } else blank++;
  };
  return (chunk, last) => {
    out = '';
    const text = carry + chunk;
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === '\r' && i + 1 === text.length && !last) break;
      if (header) {
        if (indicators > 0 && c !== '|' && c !== '>') {
          indicators--;
          if (c === '-' || c === '+') chomp = c;
          else if (!/[1-9]/.test(c)) indicators = 0;
        }
        header = !line(c);
        i = header ? i + 1 : lineEnd(text, i);
      } else if (line(c)) {
        if (!inLine) {
          if (indentKnown) blankLine(leading);
          else beforeIndent.push(leading);
        }
        inLine = false;
        leading = 0;
        i = lineEnd(text, i);
      } else if (!inLine && c === ' ' && (!indentKnown || leading < indent)) {
        leading++;
        i++;
      } else {
        if (!inLine) {
          if (!indentKnown) {
            indentKnown = true;
            indent = leading;
            for (const spaces of beforeIndent) blankLine(spaces);
            beforeIndent.length = 0;
          }
          start(white(c) ? 1 : 0);
        }
        const run = /^[^\r\n]+/.exec(text.slice(i))?.[0] ?? c;
        out += run;
        i += run.length;
      }
    }
    carry = text.slice(i);
    if (last && !header) {
      if (!inLine && leading) {
        if (indentKnown) blankLine(leading);
        else beforeIndent.push(leading);
        inLine = false;
      }
      if (lastKind < 0) {
        if (chomp === '+') out += '\n'.repeat(blank + beforeIndent.length);
      } else if (chomp !== '-') {
        out += '\n';
        if (chomp === '+') out += '\n'.repeat(blank);
      }
    }
    return out;
  };
}

export function tomlWindows(style: number): DecodeWindow {
  let carry = '';
  const multiline = style === STYLE.literal || style === STYLE.folded;
  const basic = style === STYLE.double || style === STYLE.folded;
  let first = multiline;
  let continuation = false;
  return (chunk, last) => {
    const text = carry + chunk;
    let i = 0;
    let out = '';
    if (first && text.length) {
      if (text === '\r' && !last) {
        carry = text;
        return '';
      }
      if (text[0] === '\n') i = 1;
      if (text.startsWith('\r\n')) i = 2;
      first = false;
    }
    while (i < text.length) {
      const c = text[i];
      if (c === '\r' && i + 1 === text.length && !last) break;
      if (continuation) {
        if (white(c) || line(c)) {
          i++;
          continue;
        }
        continuation = false;
      }
      if (basic && c === '\\') {
        const end = escapeEnd(text, i, false, last);
        if (end === i) break;
        const next = text[i + 1];
        if (multiline && (white(next) || line(next))) continuation = true;
        else out += tomlStringText('"' + text.slice(i, end) + '"', STYLE.double);
        i = end;
      } else if (c === '\r' && text[i + 1] === '\n') {
        out += '\n';
        i += 2;
      } else {
        const run = /^[^\\\r]+/.exec(text.slice(i))?.[0] ?? c;
        out += run;
        i += run.length;
      }
    }
    carry = text.slice(i);
    return out;
  };
}

export function csvWindows(): DecodeWindow {
  let quote = '';
  return (chunk, last) => {
    let text = quote + chunk;
    quote = '';
    if (!last && /(?:^|[^"])(?:"")*"$/.test(text)) {
      text = text.slice(0, -1);
      quote = '"';
    }
    return text.replace(/""/g, '"');
  };
}

interface MarkupWindowOptions {
  html: boolean;
  refs: boolean;
  attribute?: boolean;
  tokens?: boolean;
  mixed?: boolean;
}

// Named HTML references fit within this limit. A longer unfinished candidate is literal text.
const ENTITY_CARRY = 32;

/** Entities, CRLF and CDATA delimiters can span successive source windows. */
export function markupWindows({
  html,
  refs,
  attribute,
  tokens,
  mixed,
}: MarkupWindowOptions): DecodeWindow {
  let carry = '';
  let cdata = false;
  let wasToken = false;
  let gap = false;
  const normalized = (s: string) => (html ? htmlNormalized(s) : s.replace(/\r\n?/g, '\n'));
  const normal = (s: string) => {
    if (attribute)
      return html ? htmlAttrValue('"' + s + '"') : attributeValue('"' + s + '"', false);
    return refs ? (html ? htmlTextOf(s, false) : charData(s)) : normalized(s);
  };
  return (chunk, last) => {
    let text = carry + chunk;
    carry = '';
    if (!last && text.endsWith('\r')) {
      carry = '\r';
      text = text.slice(0, -1);
    }
    let out = '';
    let start = 0;
    while (start < text.length) {
      const marker = cdata ? ']]>' : '<![CDATA[';
      const at = mixed ? text.indexOf(marker, start) : -1;
      if (at >= 0) {
        out += cdata ? normalized(text.slice(start, at)) : normal(text.slice(start, at));
        cdata = !cdata;
        start = at + marker.length;
        continue;
      }
      let end = text.length;
      if (!last && carry !== '\r') {
        if (mixed) {
          for (let n = Math.min(marker.length - 1, end - start); n > 0; n--) {
            if (text.endsWith(marker.slice(0, n))) {
              end -= n;
              break;
            }
          }
        }
        if (!cdata && refs) {
          const amp = text.lastIndexOf('&', end - 1);
          if (
            amp >= start &&
            /^&(?:#(?:[xX][0-9a-fA-F]*|[0-9]*)?|[A-Za-z0-9]*)$/.test(text.slice(amp, end))
          ) {
            if (end - amp > ENTITY_CARRY) {
              out += normal(text.slice(start, amp)) + normalized(text.slice(amp, end));
              carry = text.slice(end) + carry;
              break;
            }
            end = amp;
          }
        }
      }
      carry = text.slice(end) + carry;
      out += cdata ? normalized(text.slice(start, end)) : normal(text.slice(start, end));
      break;
    }
    if (!tokens) return out;
    return out.replace(/ +|[^ ]+/g, run => {
      if (run[0] === ' ') {
        gap = wasToken;
        return '';
      }
      const result = gap ? ' ' + run : run;
      wasToken = true;
      gap = false;
      return result;
    });
  };
}
