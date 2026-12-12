/**
 * Text with slots as the engine reads it (record/text_slots.h): one reading in each syntax, the
 * Tree's cells always `${name}`, the Template's in the syntax its node chooses. A name is
 * `[A-Za-z_][A-Za-z0-9_]*`. The Tree's cells and the Template node read their texts here, so a
 * text the page takes is one the engine takes, refused with the same error at the same place.
 *
 * | Syntax   | A slot                   | A literal                 |
 * | -------- | ------------------------ | ------------------------- |
 * | dollar   | `${name}`                | `$${` for `${`            |
 * | shell    | `$name`, `${name}`       | `$$` for `$`              |
 * | brace    | `{name}`                 | `{{` for `{`, `}}` for `}`|
 * | mustache | `{{name}}`, `{{ name }}` | none                      |
 * | percent  | `%name%`                 | `%%` for `%`              |
 */

export const SLOT_SYNTAXES = ['dollar', 'shell', 'brace', 'mustache', 'percent'] as const;
export type SlotSyntax = (typeof SLOT_SYNTAXES)[number];

/** A syntax's marks as its errors write them: the opener, the closer, the opener's literal */
const MARKS: Record<SlotSyntax, { open: string; close: string; escape: string }> = {
  dollar: { open: '${', close: '}', escape: '$${' },
  shell: { open: '$', close: '}', escape: '$$' },
  brace: { open: '{', close: '}', escape: '{{' },
  mustache: { open: '{{', close: '}}', escape: '' },
  percent: { open: '%', close: '%', escape: '%%' },
};

/** A syntax's marks: what opens a slot, what closes it, what writes the opener as a literal */
export function slotMarks(syntax: SlotSyntax): { open: string; close: string; escape: string } {
  return MARKS[syntax];
}

/** A slot's name as the syntax writes it (the shell's with braces) */
export function slotWord(name: string, syntax: SlotSyntax = 'dollar'): string {
  const m = MARKS[syntax];
  return (syntax === 'shell' ? '${' : m.open) + name + m.close;
}

export function slotSyntaxOf(value: unknown): SlotSyntax {
  return (SLOT_SYNTAXES as readonly unknown[]).includes(value) ? (value as SlotSyntax) : 'dollar';
}

export type TextSlotError =
  | 'slotUnclosed'
  | 'slotUnclosedTag'
  | 'slotName'
  | 'slotStray'
  | 'slotTag';

export interface TextSlotProblem {
  error: TextSlotError;
  /** The slot's first character's place, from 1, in code points (as the engine counts) */
  position: number;
  /** The error's other words, as the engine gives them */
  values: Record<string, string>;
  /** Where it is in the text, in UTF-16 units: from the slot's first character to its end */
  start: number;
  end: number;
  /** The text's pieces read before it (readTextSlots) */
  tokens?: TextSlotToken[];
}

/** A piece of the text as read: text as it is, an escape, or a slot (its name's place too) */
export type TextSlotToken =
  | { kind: 'text' | 'escape'; start: number; end: number }
  | {
      kind: 'slot';
      start: number;
      end: number;
      name: string;
      nameStart: number;
      nameEnd: number;
      options?: string;
      bare?: true;
    };

export interface TextSlotReading {
  names: string[];
  tokens: TextSlotToken[];
}

const nameStart = /[A-Za-z_]/;
const nameChar = /[A-Za-z0-9_]/;
const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;

function refused(
  text: string,
  syntax: SlotSyntax,
  error: TextSlotError,
  start: number,
  end: number
): TextSlotProblem {
  const m = MARKS[syntax];
  const values: Record<string, string> =
    error === 'slotUnclosed'
      ? { open: m.open, close: m.close, escape: m.escape }
      : error === 'slotUnclosedTag'
        ? { close: m.close }
        : error === 'slotStray'
          ? { char: '}', escape: '}}' }
          : {};
  const position = [...text.slice(0, start)].length + 1;
  return { error, position, values: { position: String(position), ...values }, start, end };
}

/**
 * The text read in a syntax: its slots' names, each once, in the order of their first appearance,
 * and its pieces; or the first problem (a slot not closed, a name that isn't one, a brace that
 * closes no slot, a Mustache tag that isn't a slot). When a caller already sits at a possible
 * opening mark, `first` reads only the first piece.
 */
export function readTextSlots(
  text: string,
  syntax: SlotSyntax = 'dollar',
  first = false,
  occurrenceOptions = true,
  optionSeparator = '|'
): TextSlotReading | TextSlotProblem {
  const names = new Set<string>();
  const tokens: TextSlotToken[] = [];
  let lit = -1;
  const flush = (to: number) => {
    if (lit >= 0 && to > lit) tokens.push({ kind: 'text', start: lit, end: to });
    lit = -1;
  };
  const plain = (at: number) => {
    if (lit < 0) lit = at;
  };
  const escape = (at: number, length: number) => {
    flush(at);
    tokens.push({ kind: 'escape', start: at, end: at + length });
  };
  const slot = (
    start: number,
    end: number,
    name: string,
    nameAt: number,
    extra?: { options: string } | { bare: true }
  ) => {
    flush(start);
    names.add(name);
    tokens.push({
      kind: 'slot',
      start,
      end,
      name,
      nameStart: nameAt,
      nameEnd: nameAt + name.length,
      ...extra,
    });
  };
  // A slot whose name runs from `from` to the closing mark; the index past it, or a problem
  const closed = (start: number, from: number, close: string, trim: boolean) => {
    let end = text.indexOf(close, from);
    const optionAt =
      occurrenceOptions && end >= 0 ? text.slice(from, end).indexOf(optionSeparator) : -1;
    const pipe = optionAt < 0 ? -1 : from + optionAt;
    if (close === '%' && pipe >= 0) {
      // In an option, 50% is a value when followed by a comma or the closing percent.
      let field = pipe + 1;
      let scanned = from;
      while (end >= 0 && !/[\r\n]/.test(text.slice(scanned, end))) {
        let next = end + 1;
        while (text[next] === ' ' || text[next] === '\t') next++;
        const after = text[next];
        if (
          (after !== '%' && after !== ',') ||
          !/(?:^|,)[ \t]*(?:width|height)[ \t]*=[ \t]*\d+$/.test(text.slice(field, end))
        )
          break;
        scanned = end + 1;
        field = next + 1;
        end = text.indexOf(close, end + 1);
        if (after === '%') break;
      }
    }
    if (end < 0)
      return refused(
        text,
        syntax,
        syntax === 'mustache' ? 'slotUnclosedTag' : 'slotUnclosed',
        start,
        start + MARKS[syntax].open.length
      );
    let a = from;
    const withOptions = pipe >= 0 && pipe < end && !/[\r\n]/.test(text.slice(from, end));
    let b = withOptions ? pipe : end;
    if (trim || withOptions) {
      while (a < b && (text[a] === ' ' || text[a] === '\t')) a++;
      while (b > a && (text[b - 1] === ' ' || text[b - 1] === '\t')) b--;
    }
    const name = text.slice(a, b);
    if (!identifier.test(name)) return refused(text, syntax, 'slotName', start, end + close.length);
    slot(
      start,
      end + close.length,
      name,
      a,
      withOptions ? { options: text.slice(pipe + 1, end) } : undefined
    );
    return end + close.length;
  };

  let i = 0;
  while (i < text.length) {
    const c = text[i];
    let next: number | TextSlotProblem = i + 1;
    if (syntax === 'dollar') {
      if (text.startsWith('$${', i)) {
        escape(i, 3);
        next = i + 3;
      } else if (text.startsWith('${', i)) next = closed(i, i + 2, '}', false);
      else plain(i);
    } else if (syntax === 'shell') {
      if (text.startsWith('$$', i)) {
        escape(i, 2);
        next = i + 2;
      } else if (text.startsWith('${', i)) next = closed(i, i + 2, '}', false);
      else if (c === '$' && i + 1 < text.length && nameStart.test(text[i + 1])) {
        let end = i + 2;
        while (end < text.length && nameChar.test(text[end])) end++;
        slot(i, end, text.slice(i + 1, end), i + 1, { bare: true });
        next = end;
      } else plain(i);
    } else if (syntax === 'brace') {
      if (text.startsWith('{{', i) || text.startsWith('}}', i)) {
        escape(i, 2);
        next = i + 2;
      } else if (c === '}') next = refused(text, syntax, 'slotStray', i, i + 1);
      else if (c === '{') next = closed(i, i + 1, '}', false);
      else plain(i);
    } else if (syntax === 'mustache') {
      if (text.startsWith('{{{', i)) next = refused(text, syntax, 'slotTag', i, i + 3);
      else if (text.startsWith('{{', i)) {
        let f = i + 2;
        while (f < text.length && (text[f] === ' ' || text[f] === '\t')) f++;
        if (f < text.length && '#^/>!=&'.includes(text[f])) {
          const close = text.indexOf('}}', f);
          next = refused(text, syntax, 'slotTag', i, close < 0 ? f + 1 : close + 2);
        } else next = closed(i, i + 2, '}}', true);
      } else plain(i);
    } else {
      if (text.startsWith('%%', i)) {
        escape(i, 2);
        next = i + 2;
      } else if (c === '%') next = closed(i, i + 1, '%', false);
      else plain(i);
    }
    if (typeof next !== 'number') {
      flush(next.start);
      return { ...next, tokens };
    }
    i = next;
    if (first) break;
  }
  flush(i);
  return { names: [...names], tokens };
}

/**
 * The slots' names, each once, in the order of their first appearance; or the first problem, with
 * its character's place from 1
 */
export function textSlots(
  text: string,
  syntax: SlotSyntax = 'dollar',
  occurrenceOptions = false
): { names: string[] } | TextSlotProblem {
  const read = readTextSlots(text, syntax, false, occurrenceOptions);
  if (!('error' in read)) return { names: read.names };
  const { tokens: _tokens, ...problem } = read;
  return problem;
}

/**
 * The text with each occurrence of a slot renamed, in the form it's written in (`$a` stays
 * without braces, `{{ a }}` keeps its spaces); null when the text is refused
 */
export function renameTextSlot(
  text: string,
  syntax: SlotSyntax,
  from: string,
  to: string
): string | null {
  const read = readTextSlots(text, syntax);
  if ('error' in read) return null;
  let out = '';
  let at = 0;
  for (const t of read.tokens) {
    if (t.kind !== 'slot' || t.name !== from) continue;
    out += text.slice(at, t.nameStart) + to;
    at = t.nameEnd;
  }
  return out + text.slice(at);
}

/** Match an in-place replacement of one distinct name, without treating a reorder as a rename. */
export function keptSlotNames(
  before: readonly string[],
  after: readonly string[],
  allowRename: boolean
): Map<string, string> {
  const kept = new Map(after.filter(name => before.includes(name)).map(name => [name, name]));
  if (!allowRename || before.length !== after.length || kept.size !== after.length - 1) return kept;
  const at = after.findIndex(name => !kept.has(name));
  if (after.every((name, i) => i === at || name === before[i])) kept.set(after[at], before[at]);
  return kept;
}
