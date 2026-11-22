/**
 * Completion in the Query field on an HTML tree written as CSS (task 129; UI.md, "The Query
 * node"), its pure part, as `xpath-completion.ts` is XPath's:
 *
 * - **After `.`:** the classes the document's elements have (`//@class`'s values, split at white
 *   space); **after `#`:** its ids (`//@id`); **after `[`:** its attributes' names (`//@*`);
 * - **after `:`:** the pseudo-classes BitsMixer takes (`:nth-child(`, `:has(`, ...);
 * - **a word** at the start, after a combinator, `,` or `(`: the elements' names (`//*`).
 * The document's names come from an XPath the completion's Query runs (Query on HTML takes one),
 * the most common first.
 */
import type { CompletionData, CompletionOption } from './completion-model';

export type CssCompletionKind = 'element' | 'class' | 'id' | 'attribute' | 'pseudo';

export interface CssCompletionContext {
  kind: CssCompletionKind;
  /** The XPath whose matches give the names ('' for the pseudo-classes: none is asked) */
  query: string;
  partial: string;
  start: number;
}

/** Query on HTML (task 129): an expression that starts with `/`, `(` or a call is XPath */
export function htmlIsXPath(text: string): boolean {
  const t = text.trimStart();
  if (t === '') return true;
  if (t[0] === '/' || t[0] === '(') return true;
  return /^[A-Za-z0-9_-]+\s*\(/.test(t);
}

export const CSS_PSEUDO_CLASSES = [
  'root',
  'empty',
  'first-child',
  'last-child',
  'only-child',
  'nth-child(',
  'nth-last-child(',
  'first-of-type',
  'last-of-type',
  'only-of-type',
  'nth-of-type(',
  'nth-last-of-type(',
  'not(',
  'is(',
  'where(',
  'has(',
  'scope',
  'lang(',
];

const PARTIAL = /[A-Za-z0-9_\-\u0080-￿]*$/u;

export function cssContextAt(text: string, caret: number): CssCompletionContext | null {
  const before = text.slice(0, caret);
  const partial = PARTIAL.exec(before)?.[0] ?? '';
  const start = caret - partial.length;
  const head = before.slice(0, start);
  const prev = head[head.length - 1];
  if (prev === '.') return { kind: 'class', query: '//@class', partial, start };
  if (prev === '#') return { kind: 'id', query: '//@id', partial, start };
  if (prev === ':' && head[head.length - 2] !== ':') {
    return { kind: 'pseudo', query: '', partial, start };
  }
  if (/\[\s*$/.test(head)) return { kind: 'attribute', query: '//@*', partial, start };
  if (!partial) return null;
  if (head === '' || /[\s>+~,(]$/.test(head)) {
    return { kind: 'element', query: '//*', partial, start };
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

export function cssCompletionOptions(
  ctx: CssCompletionContext,
  data: CompletionData | null
): CompletionOption[] {
  if (ctx.kind === 'pseudo') {
    return filterBy(
      CSS_PSEUDO_CLASSES.map(p => ({ label: `:${p.replace('(', '()')}`, insert: p })),
      ctx.partial
    );
  }
  const names = data
    ? [...data.names.entries()]
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, 256)
        .map(([name, n]) => ({ label: name, insert: name, note: n > 1 ? `×${n}` : undefined }))
    : [];
  return filterBy(names, ctx.partial).slice(0, 64);
}

export function applyCssOption(
  text: string,
  caret: number,
  ctx: CssCompletionContext,
  option: CompletionOption
): { text: string; caret: number } {
  const rest = PARTIAL.exec(text.slice(0, caret))
    ? (/^[\w-]*/u.exec(text.slice(caret))?.[0].length ?? 0)
    : 0;
  const next = text.slice(0, ctx.start) + option.insert + text.slice(caret + rest);
  return { text: next, caret: ctx.start + option.insert.length };
}
