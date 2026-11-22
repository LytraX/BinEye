/**
 * An HTML row's CSS selector and queries (task 129; UI.md, "HTML in the Tree view"): CSS selectors
 * are HTML's query language, and XPath runs on HTML too (Query takes an expression that starts
 * with `/`, `(` or a function call as XPath). A row's queries are both: CSS for elements, XPath
 * for what CSS can't select (an attribute, a text).
 *
 * - **The row's selector:** its element's path from the root, a child combinator a step, each
 *   step its name with `:nth-of-type(n)` when siblings share it: `html > body > nav > a:nth-of-type(2)`.
 *   An attribute's or a text's row gives its element's (CSS selects elements only).
 * - **The queries:** this element; all like it (the same path, no places); for an attribute's row,
 *   the elements whose attribute has its value (`a[href="/about"]`); every element of its name
 *   (`a`); then the XPath ones (xml-queries.ts).
 */
import type { XmlPath, XmlStep } from '@/bitsmixer/features/tree/xml-path';
import type { RowQuery } from './row-queries';
import { xmlRowQueries } from './xml-queries';

/** A value this long or longer isn't made a filter */
const MAX_VALUE = 200;

/** A name as a CSS identifier (CSS Syntax's escapes for what an identifier can't hold) */
export function cssIdent(name: string): string {
  let out = '';
  for (let i = 0; i < name.length; i++) {
    const c = name[i];
    const code = c.charCodeAt(0);
    const ok = /[A-Za-z0-9_-]/.test(c) || code >= 0x80;
    if (i === 0 && /[0-9]/.test(c)) out += `\\${code.toString(16)} `;
    else if (i === 1 && /[0-9]/.test(c) && name[0] === '-') out += `\\${code.toString(16)} `;
    else out += ok ? c : `\\${c}`;
  }
  return out;
}

/** A CSS string: "…", its quotes and backslashes escaped, line ends as \a */
export function cssString(s: string): string {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\a ') + '"';
}

function elementSteps(steps: readonly XmlStep[]): XmlStep[] {
  const out: XmlStep[] = [];
  for (const s of steps) {
    if (s.item.kind !== 'element') break;
    out.push(s);
  }
  return out;
}

// A step's element name: its XPath test without SVG's or MathML's prefix
function nameOfStep(s: XmlStep): string {
  return s.test.replace(/^(svg|math):/, '');
}

/** The CSS selector of a row's element (null for the document's row) */
export function cssSelectorOf(path: XmlPath, places = true): string | null {
  const els = elementSteps(path.steps);
  if (!els.length) return null;
  return els
    .map(s => {
      const n = cssIdent(nameOfStep(s));
      return places && s.index !== null ? `${n}:nth-of-type(${s.index})` : n;
    })
    .join(' > ');
}

export function htmlRowQueries(path: XmlPath, value: string | null): RowQuery[] {
  const out: RowQuery[] = [];
  const own = cssSelectorOf(path);
  if (own) {
    out.push({ kind: 'cssValue', expression: own, values: {} });
    const like = cssSelectorOf(path, false);
    if (like && like !== own) out.push({ kind: 'cssLike', expression: like, values: {} });
    const last = path.steps[path.steps.length - 1];
    const els = elementSteps(path.steps);
    const el = els[els.length - 1];
    if (last.item.kind === 'attribute' && value !== null && value.length < MAX_VALUE) {
      const attr = last.test.replace(/^@/, '');
      if (!attr.includes(':')) {
        const expression = `${cssIdent(nameOfStep(el))}[${cssIdent(attr)}=${cssString(value)}]`;
        out.push({
          kind: 'cssWhere',
          expression,
          values: { member: attr, value: cssString(value) },
        });
      }
    }
    out.push({
      kind: 'cssNamed',
      expression: cssIdent(nameOfStep(el)),
      values: { name: nameOfStep(el) },
    });
  }
  return out.concat(xmlRowQueries(path, value));
}
