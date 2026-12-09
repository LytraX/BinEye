/**
 * Line ends in a text area (UI.md, "Line ends in Text mode"). Pure.
 *
 * A textarea's value holds LF alone: a browser turns CR LF and CR into LF when it takes a value.
 * The editor keeps the text in two parts, so an edit never changes a line end it didn't touch:
 * - the text the area holds, every line end an LF;
 * - each line end's own kind, in order (the n-th LF of the area's text is the n-th kind).
 *
 * After an edit the area's new text is compared with the one before it: the line ends before the
 * changed stretch and after it keep their kinds; the ones in it (typed with Enter, pasted) are the
 * kind Enter types. The caret after the edit says where the changed stretch ends, so an Enter
 * typed beside another line end is the new one, not the old one.
 */

export type LineEnd = 'lf' | 'crlf' | 'cr';
/** What the chip shows: none when the text has no line end */
export type LineEndsKind = LineEnd | 'mixed' | 'none';

export const LINE_ENDS: readonly LineEnd[] = ['lf', 'crlf', 'cr'];
const BYTES: Record<LineEnd, string> = { lf: '\n', crlf: '\r\n', cr: '\r' };
const LINE_END = /\r\n|\r|\n/g;

export function isLineEnd(v: unknown): v is LineEnd {
  return v === 'lf' || v === 'crlf' || v === 'cr';
}

export interface SplitText {
  /** The text with every line end an LF, as the area holds it */
  text: string;
  /** Each line end's kind, in order */
  ends: LineEnd[];
}

/** A text as the area holds it, and its line ends' kinds (CR LF is one line end) */
export function splitLineEnds(full: string): SplitText {
  const ends: LineEnd[] = [];
  const text = full.replace(LINE_END, m => {
    ends.push(m === '\r\n' ? 'crlf' : m === '\r' ? 'cr' : 'lf');
    return '\n';
  });
  return { text, ends };
}

/** The text with each LF written as its kind (one past the kinds given: `extra`) */
export function joinLineEnds(text: string, ends: readonly LineEnd[], extra: LineEnd = 'lf') {
  let i = 0;
  return text.replace(/\n/g, () => BYTES[ends[i++] ?? extra]);
}

/** Which line ends a text has */
export function lineEndsKind(ends: readonly LineEnd[]): LineEndsKind {
  if (!ends.length) return 'none';
  const first = ends[0];
  return ends.every(e => e === first) ? first : 'mixed';
}

/**
 * The kind Enter types when none was chosen: the text's own when it has one kind; with several,
 * the kind most of them are (a tie: the first of them in the text); with none, LF
 */
export function defaultEnter(ends: readonly LineEnd[]): LineEnd {
  if (!ends.length) return 'lf';
  const count: Record<LineEnd, number> = { lf: 0, crlf: 0, cr: 0 };
  for (const e of ends) count[e]++;
  let best = ends[0];
  for (const e of ends) if (count[e] > count[best]) best = e;
  return best;
}

function countLf(s: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) if (s.charCodeAt(i) === 10) n++;
  return n;
}

/** A stretch of the area's text (from `start` to `end`) and its line ends' kinds */
export function stretchOf(text: string, ends: readonly LineEnd[], start: number, end: number) {
  const first = countLf(text, 0, start);
  return {
    text: text.slice(start, end),
    ends: ends.slice(first, first + countLf(text, start, end)),
  };
}

/** The selection the edit replaced (the area's before it), when the page saw it */
export interface Replaced {
  start: number;
  end: number;
}

/**
 * The line ends' kinds after an edit of the area's text from `before` to `after`. `caret`: where
 * the caret is after the edit (the end of what was typed or pasted), when known. `replaced`: the
 * selection the edit typed over, when known: with the caret it gives the stretch exactly, so a
 * line end selected and typed over is a new one even where the new text has an LF at its place.
 * `inserted`: a text the edit may have put in (copied from this text), with its kinds: when the
 * changed stretch is exactly that text, its line ends take those kinds and not Enter's.
 */
export function editLineEnds(
  before: string,
  ends: readonly LineEnd[],
  after: string,
  enter: LineEnd,
  caret?: number,
  replaced?: Replaced,
  inserted?: SplitText
): LineEnd[] {
  return editedStretch(before, ends, after, enter, caret, replaced, inserted).ends;
}

/** An edit's changed stretch: from `prefix` to the text's end less `suffix`, before and after */
export interface EditedStretch {
  /** The kinds after the edit */
  ends: LineEnd[];
  prefix: number;
  suffix: number;
}

/** `editLineEnds`, with the stretch it found changed */
export function editedStretch(
  before: string,
  ends: readonly LineEnd[],
  after: string,
  enter: LineEnd,
  caret?: number,
  replaced?: Replaced,
  inserted?: SplitText
): EditedStretch {
  if (before === after) return { ends: [...ends], prefix: before.length, suffix: 0 };
  const max = Math.min(before.length, after.length);
  let suffix = -1;
  let prefix = -1;
  // Typed or pasted over the selection: what was before it and after it is unchanged
  if (replaced && caret !== undefined) {
    const { start, end } = replaced;
    if (
      start >= 0 &&
      start <= end &&
      end <= before.length &&
      caret >= start &&
      after.length - caret === before.length - end &&
      before.slice(0, start) === after.slice(0, start) &&
      before.slice(end) === after.slice(caret)
    ) {
      prefix = start;
      suffix = before.length - end;
    }
  }
  // Else the stretch ends at the caret when the text after it is the end of the text before
  if (suffix < 0 && caret !== undefined && caret >= 0 && caret <= after.length) {
    const tail = after.length - caret;
    if (tail <= before.length && before.endsWith(after.slice(caret))) suffix = tail;
  }
  if (prefix < 0) {
    prefix = 0;
    const prefixMax =
      suffix >= 0 ? Math.min(max, after.length - suffix, before.length - suffix) : max;
    while (prefix < prefixMax && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix++;
  }
  if (suffix < 0) {
    suffix = 0;
    const room = max - prefix;
    while (
      suffix < room &&
      before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
    )
      suffix++;
  }
  const kept = countLf(before, 0, prefix);
  const removed = countLf(before, prefix, before.length - suffix);
  const added = countLf(after, prefix, after.length - suffix);
  const known =
    inserted &&
    inserted.ends.length === added &&
    after.slice(prefix, after.length - suffix) === inserted.text;
  const next = [
    ...ends.slice(0, kept),
    ...(known ? inserted.ends : new Array<LineEnd>(added).fill(enter)),
    ...ends.slice(kept + removed),
  ];
  keepApart(after, next, kept, kept + added);
  return { ends: next, prefix, suffix };
}

/**
 * A lone CR straight before a lone LF is one CRLF in bytes, so the text would lose a line when
 * it's read back. Where an edit puts them together (an Enter typed beside the other, or the text
 * between them deleted), one becomes CRLF: the one the edit typed (`added` from `from` to `to`),
 * else the second.
 */
function keepApart(text: string, ends: LineEnd[], from: number, to: number) {
  let i = -1;
  let at = -1;
  for (let p = 0; p < text.length; p++) {
    if (text.charCodeAt(p) !== 10) continue;
    i++;
    if (i > 0 && at === p - 1 && ends[i - 1] === 'cr' && ends[i] === 'lf') {
      const firstNew = i - 1 >= from && i - 1 < to;
      const secondNew = i >= from && i < to;
      if (firstNew && !secondNew) ends[i - 1] = 'crlf';
      else ends[i] = 'crlf';
    }
    at = p;
  }
}
