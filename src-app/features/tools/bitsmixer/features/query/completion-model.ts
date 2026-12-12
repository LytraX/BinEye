/**
 * Completion in the Query field (UI.md, "The Query node"), its pure part: where
 * the caret is in the expression (`contextAt`), the query that reads what can come there
 * (`completionQuery`), the options from the names read (`completionOptions`), and the text an
 * option puts in (`applyOption`).
 *
 * - **After `.` or `['`:** the member names at that point, from the data at the prefix's first
 *   matches (up to 32 of them): the 256 most common, sorted, filtered by what's typed. Inside a
 *   filter, `@.` is the filtered array's items' members.
 * - **After `[`:** `*`, `0`, `-1`, `?@.`, and for an array of objects `?@.<member>` for its first
 *   item's members; for an object, its members as `'name'`.
 * - **A name that needs quoting** goes in as `['…']`, with its escapes.
 */
import { normalizedName } from '@shared/tools/bitsmixer/record/record';

export type CompletionKind = 'member' | 'quoted' | 'bracket';

export interface CompletionContext {
  kind: CompletionKind;
  /** The query that finds where the completion is (`$.users[*]`), as typed */
  prefix: string;
  /** What's typed of the name or the selector so far */
  partial: string;
  /** Where the replaced text starts (the `.` or the `[`) */
  start: number;
  /** In a filter: `@` means the filtered array's items */
  inFilter: boolean;
}

/** RFC 9535 2.5.1.1: a name a dot can write */
const SHORTHAND = /^[A-Za-z_\u0080-퟿-\u{10FFFF}][A-Za-z0-9_\u0080-퟿-\u{10FFFF}]*$/u;
/** A partial name after a dot */
const PARTIAL = /^[A-Za-z0-9_\u0080-퟿-\u{10FFFF}]*$/u;

/**
 * A filter's `@` as a query from the root: the text before the last open `[?` with `[*]` after it
 * (its items), then the `@`'s own path (`$.users[?@.profile.` → `$.users[*].profile`); null when
 * `@` isn't in an open filter
 */
function filterBase(before: string, at: number): string | null {
  const open = before.lastIndexOf('[?', at);
  if (open < 0 || before.indexOf(']', open) >= 0) return null;
  const rel = before.slice(at + 1);
  return before.slice(0, open) + '[*]' + rel;
}

/** Where the caret is: a context to complete, or null */
export function contextAt(text: string, caret: number): CompletionContext | null {
  const before = text.slice(0, caret);
  // ['partial
  const quoted = /\['((?:[^'\\]|\\.)*)$/.exec(before);
  if (quoted) {
    return {
      kind: 'quoted',
      ...prefixOf(before, quoted.index),
      partial: quoted[1],
      start: quoted.index,
    };
  }
  // [partial (an index, a star, a filter's start)
  const bracket = /\[([0-9*?@.-]*)$/.exec(before);
  if (bracket && !bracket[1].includes('@.')) {
    return {
      kind: 'bracket',
      ...prefixOf(before, bracket.index),
      partial: bracket[1],
      start: bracket.index,
    };
  }
  // .partial (not the descendant segment's `..`)
  const dot = before.lastIndexOf('.');
  if (dot > 0 && before[dot - 1] !== '.' && PARTIAL.test(before.slice(dot + 1))) {
    return { kind: 'member', ...prefixOf(before, dot), partial: before.slice(dot + 1), start: dot };
  }
  return null;
}

/** The prefix's query: the text before `at`, or inside a filter the `@`'s query from the root */
function prefixOf(before: string, at: number): { prefix: string; inFilter: boolean } {
  const head = before.slice(0, at);
  const atSign = head.lastIndexOf('@');
  if (atSign >= 0 && /^@(\.[^.[\]]+|\[\d+\]|\['[^']*'\])*$/.test(head.slice(atSign))) {
    const base = filterBase(head, atSign);
    if (base !== null) return { prefix: base, inFilter: true };
  }
  return { prefix: head, inFilter: false };
}

/** The query whose matches the completion reads: the prefix itself */
export function completionQuery(ctx: CompletionContext): string | null {
  return ctx.prefix.startsWith('$') && ctx.prefix.length > 0 ? ctx.prefix : null;
}

/** What the data at the prefix says: the first match's kind, member names and how often */
export interface CompletionData {
  /** The first match's kind */
  kind: 'object' | 'array' | 'other' | 'none';
  /** Member names of the matches (objects), with how many matches have each */
  names: Map<string, number>;
  /** For an array: its first item's member names (an object), in order */
  itemNames: string[];
}

export interface CompletionOption {
  /** What the list shows */
  label: string;
  /** What goes in, from the context's start */
  insert: string;
  /** A quiet note (how many matches have the name) */
  note?: string;
}

/** The 256 most common names, sorted */
export const MOST_NAMES = 256;

function quote(name: string): string {
  return normalizedName(name);
}

/** The options a typed part leaves: those that start with it, then those that contain it */
export function filterBy<T extends { label: string }>(list: T[], partial: string): T[] {
  if (!partial) return list;
  const p = partial.toLowerCase();
  const starts = list.filter(o => o.label.toLowerCase().startsWith(p));
  const inside = list.filter(
    o => !o.label.toLowerCase().startsWith(p) && o.label.toLowerCase().includes(p)
  );
  return [...starts, ...inside];
}

/** The options for a context, from what the data says */
export function completionOptions(
  ctx: CompletionContext,
  data: CompletionData
): CompletionOption[] {
  const common = [...data.names.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, MOST_NAMES)
    .map(([name]) => name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (ctx.kind === 'member' || ctx.kind === 'quoted') {
    if (data.kind !== 'object') return [];
    const options = common.map(name => ({
      label: name,
      insert: ctx.kind === 'member' && SHORTHAND.test(name) ? `.${name}` : quote(name),
      note: (data.names.get(name) ?? 0) > 1 ? `×${data.names.get(name)}` : undefined,
    }));
    return filterBy(options, ctx.partial.replace(/\\(.)/g, '$1'));
  }
  // After `[`
  const options: CompletionOption[] = [];
  if (data.kind === 'array') {
    options.push(
      { label: '*', insert: '[*]' },
      { label: '0', insert: '[0]' },
      { label: '-1', insert: '[-1]' },
      { label: '?@.', insert: '[?@.' }
    );
    for (const name of data.itemNames) {
      const member = SHORTHAND.test(name) ? `.${name}` : quote(name);
      options.push({ label: `?@${member}`, insert: `[?@${member}` });
    }
  } else if (data.kind === 'object') {
    options.push({ label: '*', insert: '[*]' });
    for (const name of common)
      options.push({ label: quote(name).slice(1, -1), insert: quote(name) });
  }
  return filterBy(options, ctx.partial);
}

/** The text with an option put in at the context, and the caret after it */
export function applyOption(
  text: string,
  caret: number,
  ctx: CompletionContext,
  option: CompletionOption
): { text: string; caret: number } {
  // The rest of the name after the caret goes too: a `['…` with its closing `']` already there, or
  // a name the caret is in the middle of
  let end = caret;
  const after = text.slice(caret);
  if (ctx.kind === 'quoted') {
    const rest = /^(?:[^'\\]|\\.)*'\]/.exec(after);
    if (rest) end += rest[0].length;
  } else if (ctx.kind === 'member') {
    end += /^[A-Za-z0-9_\u0080-퟿-\u{10FFFF}]*/u.exec(after)?.[0].length ?? 0;
  }
  const next = text.slice(0, ctx.start) + option.insert + text.slice(end);
  return { text: next, caret: ctx.start + option.insert.length };
}
