/**
 * Completion in the Query field on an XML tree (task 125; UI.md, "The Query node"), its pure part,
 * as `completion-model.ts` is JSONPath's:
 *
 * - **After `/` or `//`:** the element names there, from the data at that path (`/catalog/book/`
 *   reads `/catalog/book/*`); anywhere the path isn't a plain one (a predicate, a function), every
 *   element's name (`//*`).
 * - **After `@`:** the attribute names, the same way (`/catalog/book/@*`, else `//@*`).
 * - **A word anywhere else** (the start, after an operator, `(`, `[` or `,`): the core functions,
 *   the axes and the element names.
 * The names come from the query's first matches (their own names, the most common first).
 */
import type { CompletionData, CompletionOption } from './completion-model';

export type XPathCompletionKind = 'name' | 'attribute' | 'word';

export interface XPathCompletionContext {
  kind: XPathCompletionKind;
  /** The query whose matches give the names */
  query: string;
  partial: string;
  /** Where the replaced text starts */
  start: number;
}

export const XPATH_FUNCTIONS = [
  'last',
  'position',
  'count',
  'id',
  'local-name',
  'namespace-uri',
  'name',
  'string',
  'concat',
  'starts-with',
  'contains',
  'substring-before',
  'substring-after',
  'substring',
  'string-length',
  'normalize-space',
  'translate',
  'boolean',
  'not',
  'true',
  'false',
  'lang',
  'number',
  'sum',
  'floor',
  'ceiling',
  'round',
];

export const XPATH_AXES = [
  'ancestor',
  'ancestor-or-self',
  'attribute',
  'child',
  'descendant',
  'descendant-or-self',
  'following',
  'following-sibling',
  'namespace',
  'parent',
  'preceding',
  'preceding-sibling',
  'self',
];

const PARTIAL = /[A-Za-z_À-�][\w.\-·À-�]*(?::[\w.\-À-�]*)?$/u;
/** A location path with no predicate, call or operator: its steps can be read as they are */
const PLAIN = /^\/{0,2}(?:[\w.\-:À-�]+\/{1,2})*$/u;

/** Where the caret is: a context to complete, or null */
export function xpathContextAt(text: string, caret: number): XPathCompletionContext | null {
  const before = text.slice(0, caret);
  const m = PARTIAL.exec(before);
  const partial = m ? m[0] : '';
  const start = caret - partial.length;
  const head = before.slice(0, start);
  const prev = head[head.length - 1];
  if (prev === '@') {
    const base = head.slice(0, -1);
    const query = base && PLAIN.test(base) && base.endsWith('/') ? `${base}@*` : '//@*';
    return { kind: 'attribute', query, partial, start };
  }
  if (prev === '/' || head.endsWith('::')) {
    const query = PLAIN.test(head) ? `${head}*` : '//*';
    return { kind: 'name', query, partial, start };
  }
  if (!partial) return null;
  if (head === '' || /[\s([,=<>!|+*-]$/.test(head)) {
    return { kind: 'word', query: '//*', partial, start };
  }
  return null;
}

function filterBy<T extends { label: string }>(list: T[], partial: string): T[] {
  if (!partial) return list;
  const p = partial.toLowerCase();
  const starts = list.filter(o => o.label.toLowerCase().startsWith(p));
  const inside = list.filter(
    o => !o.label.toLowerCase().startsWith(p) && o.label.toLowerCase().includes(p)
  );
  return [...starts, ...inside];
}

export function xpathCompletionOptions(
  ctx: XPathCompletionContext,
  data: CompletionData | null
): CompletionOption[] {
  const names = data
    ? [...data.names.entries()]
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, 256)
        .map(([name, n]) => ({ label: name, insert: name, note: n > 1 ? `×${n}` : undefined }))
    : [];
  if (ctx.kind !== 'word') return filterBy(names, ctx.partial);
  const words: CompletionOption[] = [
    ...XPATH_FUNCTIONS.map(f => ({ label: `${f}()`, insert: `${f}(` })),
    ...XPATH_AXES.map(a => ({ label: `${a}::`, insert: `${a}::` })),
  ];
  // A word needs a letter typed first: the list would be every function otherwise
  return filterBy([...names, ...words], ctx.partial).slice(0, 64);
}

export function applyXPathOption(
  text: string,
  caret: number,
  ctx: XPathCompletionContext,
  option: CompletionOption
): { text: string; caret: number } {
  const rest = /^[\w.\-:]*/u.exec(text.slice(caret))?.[0].length ?? 0;
  const next = text.slice(0, ctx.start) + option.insert + text.slice(caret + rest);
  return { text: next, caret: ctx.start + option.insert.length };
}
