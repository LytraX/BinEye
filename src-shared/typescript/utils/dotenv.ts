/**
 * A `.env` file: `NAME=value` in lines. The format has no standard, and the tools that read it
 * differ: a value that another tool would make a different one of is refused
 */
import { SECRET_NAME } from '../format/bitsmixer/schema';

/** The most a file may hold */
export const DOTENV_MAX = 1024 * 1024;

export interface DotenvRefusal {
  /** The line the value begins in, counted from 1 */
  line: number;
  /** None where the line gives no name that a secret can have */
  name?: string;
  /** `fillsIn`: a `${…}` or `$(…)`, which other tools put something else in the place of */
  why: 'notRead' | 'fillsIn';
}

export interface Dotenv {
  /** By the name as it's written; an empty value is there, as an empty text */
  values: ReadonlyMap<string, string>;
  /** By line. A name's last line counts, so a name is here or in `values`, never in both */
  refused: readonly DotenvRefusal[];
}

/** Why a file isn't read at all */
export class DotenvError extends Error {
  constructor(readonly reason: 'tooLarge' | 'notUtf8') {
    super(reason);
  }
}

/** `export NAME = `, sticky; a name is here whatever has no space in it */
const START = /[ \t]*(?:export[ \t]+(?!=))?([^\s=]+)[ \t]*=[ \t]*/y;
const AFTER_QUOTE = /[ \t]*(?:#[^\n]*)?(?:\n|$)/y;
const FILLS_IN = /\$[{(]/;
const ESCAPES = new Map([
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
]);

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

interface Found {
  value: string;
  fillsIn: boolean;
  /** Where the next line begins */
  next: number;
}

/** What is after the `=`, up to its comment. `spaced`: a space is before it */
function plainValue(text: string, spaced: boolean): string {
  if (spaced && text.startsWith('#')) return '';
  const comment = text.search(/[ \t]#/);
  return (comment < 0 ? text : text.slice(0, comment)).trim();
}

/** The value in the quotes that open at `at`, over as many lines as it has; null without an end */
function quotedValue(text: string, at: number): Found | null {
  const quote = text[at];
  let end = at + 1;
  while (end < text.length && text[end] !== quote)
    end += quote === '"' && text[end] === '\\' ? 2 : 1;
  const after = end < text.length && matchAt(AFTER_QUOTE, text, end + 1);
  if (!after) return null;
  const inside = text.slice(at + 1, end);
  const next = end + 1 + after[0].length;
  if (quote === "'") return { value: inside, fillsIn: false, next };
  const value = inside.replace(/\\([nrt"\\])/g, (_, of: string) => ESCAPES.get(of) ?? of);
  return { value, fillsIn: FILLS_IN.test(inside), next };
}

/** Throws a `DotenvError` for a file that is too large or isn't UTF-8 */
export function parseDotenv(bytes: Uint8Array): Dotenv {
  if (bytes.length > DOTENV_MAX) throw new DotenvError('tooLarge');
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new DotenvError('notUtf8');
  }
  // Inside quotes too: a key over several lines is the same key in a checkout with other line ends
  const text = decoded.replace(/\r\n?/g, '\n');
  const values = new Map<string, string>();
  const refused: DotenvRefusal[] = [];
  let line = 1;
  let at = 0;
  while (at < text.length) {
    const newline = text.indexOf('\n', at);
    const end = newline < 0 ? text.length : newline;
    let next = end + 1;
    if (!/^[ \t]*(?:#|$)/.test(text.slice(at, end))) {
      const start = matchAt(START, text, at);
      let found: Found | null = null;
      if (start) {
        const from = at + start[0].length;
        if (/["']/.test(text.charAt(from))) found = quotedValue(text, from);
        else {
          const value = plainValue(text.slice(from, end), /[ \t]/.test(text[from - 1]));
          found = { value, fillsIn: FILLS_IN.test(value), next };
        }
      }
      const name = start && SECRET_NAME.test(start[1]) ? start[1] : undefined;
      if (name !== undefined) values.delete(name);
      if (!found) refused.push({ line, ...(name === undefined ? {} : { name }), why: 'notRead' });
      else {
        ({ next } = found);
        if (name !== undefined && found.fillsIn) refused.push({ line, name, why: 'fillsIn' });
        else if (name !== undefined) values.set(name, found.value);
      }
    }
    for (let i = at; i < next && i < text.length; i++) if (text[i] === '\n') line++;
    at = next;
  }
  return { values, refused: refused.filter(({ name }) => name === undefined || !values.has(name)) };
}
