// Comments in source files, by language: where they are, the task references in them, and the
// code with them removed. check-comments.mjs runs it over the repository; the proofs that an edit
// changed only comments compare the code with comments removed before and after. The pages of the
// documentation are read whole (taskReferencesInPage).
//
// TS and JS files are read by the TypeScript parser, so strings, template literals, regular
// expressions and JSX text are never taken for comments. The other languages have a small lexer
// each that knows their strings and comments well enough for that:
// - c: C, C++, Objective-C++ and resource scripts (strings, char literals, raw strings, digit
//   separators);
// - css: CSS and SCSS (strings, url(...) unquoted);
// - python: # comments; strings with prefixes, triple-quoted ones; a docstring (a string that is
//   a statement of its own) counts as a comment;
// - cmake: # and #[[...]] comments; quoted and [[...]] bracket arguments;
// - hash: YAML, shell, .htaccess: # at a word's start, outside quotes on its line;
// - powershell: # and <# ... #> comments; quoted strings.
import ts from 'typescript';

export type Syntax = 'ts' | 'c' | 'css' | 'python' | 'cmake' | 'hash' | 'powershell';

/** A comment: its text (markers included) and where it is (offsets into the file's text) */
export interface Comment {
  start: number;
  end: number;
  text: string;
}

/** A task reference in a comment: its line (1-based), the line's text and the reference */
export interface Finding {
  line: number;
  text: string;
  match: string;
}

const BY_EXTENSION: Record<string, Syntax> = {
  ts: 'ts',
  tsx: 'ts',
  mts: 'ts',
  cts: 'ts',
  js: 'ts',
  jsx: 'ts',
  mjs: 'ts',
  cjs: 'ts',
  c: 'c',
  cc: 'c',
  cpp: 'c',
  cxx: 'c',
  h: 'c',
  hh: 'c',
  hpp: 'c',
  inc: 'c',
  m: 'c',
  mm: 'c',
  rc: 'c',
  css: 'css',
  scss: 'css',
  py: 'python',
  cmake: 'cmake',
  yml: 'hash',
  yaml: 'hash',
  sh: 'hash',
  htaccess: 'hash',
  ps1: 'powershell',
  psm1: 'powershell',
};

/** The syntax of a file by its name, or null for a file this module doesn't read */
export function syntaxOf(file: string): Syntax | null {
  const name = file.split(/[\\/]/).pop() ?? '';
  if (name === 'CMakeLists.txt') return 'cmake';
  if (name === '.htaccess') return 'hash';
  // A template keeps its language: version.rc.in, *.cmake.in
  const bare = name.endsWith('.in') ? name.slice(0, -3) : name;
  const dot = bare.lastIndexOf('.');
  if (dot < 0) return null;
  return BY_EXTENSION[bare.slice(dot + 1).toLowerCase()] ?? null;
}

/**
 * A task reference: the word task or tasks, in any case, then a number (or a T and a number),
 * with a space, a "#", a "-" or "no." between them; a fix round or a range after it doesn't
 * matter. Matched on a comment's text with its line breaks and markers folded to spaces, so a
 * reference wrapped over two lines is found too. comments.test.ts has the examples, in strings.
 */
export const TASK_REFERENCE = /\btasks?[ \t]*(?:#|-|no\.?[ \t]*)?[ \t]*T?\d+/gi;

function scriptKindOf(file: string): ts.ScriptKind {
  if (/\.tsx$/i.test(file)) return ts.ScriptKind.TSX;
  if (/\.(jsx|js|mjs|cjs)$/i.test(file)) return ts.ScriptKind.JSX;
  return ts.ScriptKind.TS;
}

/** A TS or JS file's comments, from the TypeScript parser's tokens */
function tsComments(text: string, file: string): Comment[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindOf(file));
  const starts = new Map<number, Comment>();
  // JSX text is the text of a page: "//" in it is no comment
  const jsxText: [number, number][] = [];
  const add = (ranges: ts.CommentRange[] | undefined) => {
    for (const r of ranges ?? []) {
      if (!starts.has(r.pos)) starts.set(r.pos, { start: r.pos, end: r.end, text: '' });
    }
  };
  const visit = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.JsxText) {
      jsxText.push([node.pos, node.end]);
      return;
    }
    add(ts.getLeadingCommentRanges(text, node.pos));
    add(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  const inJsx = (c: Comment) => jsxText.some(([s, e]) => c.start >= s && c.start < e);
  return [...starts.values()]
    .filter(c => !inJsx(c))
    .sort((a, b) => a.start - b.start)
    .map(c => ({ ...c, text: text.slice(c.start, c.end) }));
}

/** A lexer's result: the comments and the code's tokens (strings whole), comments left out */
interface Lexed {
  comments: Comment[];
  tokens: string[];
}

const isIdentStart = (ch: string) => /[A-Za-z_$@]/.test(ch);
const isIdentPart = (ch: string) => /[A-Za-z0-9_$@]/.test(ch);
const isDigit = (ch: string) => ch >= '0' && ch <= '9';

/** Skip a quoted string from its opening quote at i; returns the offset after its closing quote */
function skipQuoted(text: string, i: number, quote: string, escapes = true, multiline = false) {
  let j = i + 1;
  while (j < text.length) {
    const ch = text[j];
    if (escapes && ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === quote) return j + 1;
    if (!multiline && ch === '\n') return j;
    j++;
  }
  return j;
}

/** C, C++, Objective-C++, resource scripts; CSS and SCSS with `css` */
function lexC(text: string, css: boolean): Lexed {
  const comments: Comment[] = [];
  const tokens: string[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      let j = text.indexOf('\n', i);
      if (j < 0) j = n;
      // A line comment ending in a backslash goes on in C; SCSS has no such rule
      while (!css && j < n && text[j - 1] === '\\') {
        const k = text.indexOf('\n', j + 1);
        j = k < 0 ? n : k;
      }
      const end = text[j - 1] === '\r' ? j - 1 : j;
      comments.push({ start: i, end, text: text.slice(i, end) });
      i = j;
      continue;
    }
    if (ch === '/' && next === '*') {
      const j = text.indexOf('*/', i + 2);
      const end = j < 0 ? n : j + 2;
      comments.push({ start: i, end, text: text.slice(i, end) });
      i = end;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const j = skipQuoted(text, i, ch);
      tokens.push(text.slice(i, j));
      i = j;
      continue;
    }
    if (isDigit(ch) || (ch === '.' && isDigit(next ?? ''))) {
      // A number, C++ digit separators (1'000) and exponents (1e+5, 0x1p-3) included
      const hex = /^0[xX]/.test(text.slice(i, i + 2));
      let j = i + 1;
      while (j < n) {
        const c = text[j];
        if (isIdentPart(c) || c === '.') j++;
        else if (!css && c === "'" && isIdentPart(text[j + 1] ?? '')) j += 2;
        else if ((c === '+' || c === '-') && (hex ? /[pP]/ : /[eE]/).test(text[j - 1])) j++;
        else break;
      }
      tokens.push(text.slice(i, j));
      i = j;
      continue;
    }
    if (isIdentStart(ch) || (css && ch === '-' && isIdentStart(next ?? ''))) {
      let j = i + 1;
      while (j < n && (isIdentPart(text[j]) || (css && text[j] === '-'))) j++;
      const word = text.slice(i, j);
      if (!css && text[j] === '"' && /^(R|u8R|uR|UR|LR)$/.test(word)) {
        // A raw string: R"delim( ... )delim"
        const open = text.indexOf('(', j);
        const delim = text.slice(j + 1, open);
        const close = text.indexOf(`)${delim}"`, open);
        const end = close < 0 ? n : close + delim.length + 2;
        tokens.push(text.slice(i, end));
        i = end;
        continue;
      }
      if (!css && text[j] === '"' && /^(u8|u|U|L)$/.test(word)) {
        const end = skipQuoted(text, j, '"');
        tokens.push(text.slice(i, end));
        i = end;
        continue;
      }
      if (css && /^url$/i.test(word) && text[j] === '(') {
        // url(...) unquoted holds "//" without a comment
        const close = text.indexOf(')', j);
        const end = close < 0 ? n : close + 1;
        tokens.push(text.slice(i, end));
        i = end;
        continue;
      }
      tokens.push(word);
      i = j;
      continue;
    }
    tokens.push(ch);
    i++;
  }
  return { comments, tokens };
}

/** Python: # comments and docstrings; strings with their prefixes */
function lexPython(text: string): Lexed {
  const comments: Comment[] = [];
  const tokens: string[] = [];
  let i = 0;
  const n = text.length;
  let depth = 0;
  // The last significant character: a string after "=" or "," is a value, not a docstring
  let last = '\n';
  while (i < n) {
    const ch = text[i];
    if (ch === '#') {
      let j = text.indexOf('\n', i);
      if (j < 0) j = n;
      const end = text[j - 1] === '\r' ? j - 1 : j;
      comments.push({ start: i, end, text: text.slice(i, end) });
      i = j;
      continue;
    }
    if (ch === '\n') {
      if (depth === 0 && last !== '\\') last = '\n';
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const prefix = /^(?:[rRbBuUfF]{1,2})?(?="""|'''|"|')/.exec(text.slice(i, i + 5));
    if (prefix && (i === 0 || !isIdentPart(text[i - 1]))) {
      const q = i + prefix[0].length;
      const triple = text.startsWith('"""', q) || text.startsWith("'''", q);
      const raw = /[rR]/.test(prefix[0]);
      let end: number;
      if (triple) {
        const delim = text.slice(q, q + 3);
        let j = q + 3;
        while (j < n && !text.startsWith(delim, j)) j += !raw && text[j] === '\\' ? 2 : 1;
        end = Math.min(n, j + 3);
      } else {
        end = skipQuoted(text, q, text[q], true, false);
      }
      // A string that starts a statement and is the whole of it is a docstring
      const rest = /^[ \t]*(?:#[^\n]*)?(?:\r?\n|$)/.test(text.slice(end));
      if (triple && depth === 0 && (last === '\n' || last === ':') && rest) {
        comments.push({ start: i, end, text: text.slice(i, end) });
      } else {
        tokens.push(text.slice(i, end));
        last = '"';
      }
      i = end;
      continue;
    }
    if (isIdentStart(ch) || isDigit(ch)) {
      let j = i + 1;
      while (j < n && (isIdentPart(text[j]) || (isDigit(ch) && text[j] === '.'))) j++;
      tokens.push(text.slice(i, j));
      last = 'a';
      i = j;
      continue;
    }
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
    tokens.push(ch);
    last = ch;
    i++;
  }
  return { comments, tokens };
}

/** CMake: # and #[[...]] comments; "..." and [[...]] arguments */
function lexCmake(text: string): Lexed {
  const comments: Comment[] = [];
  const tokens: string[] = [];
  let i = 0;
  const n = text.length;
  const bracket = (at: number) => /^\[(=*)\[/.exec(text.slice(at, at + 64));
  while (i < n) {
    const ch = text[i];
    if (ch === '#') {
      const b = bracket(i + 1);
      let end: number;
      if (b) {
        const close = text.indexOf(`]${b[1]}]`, i);
        end = close < 0 ? n : close + b[1].length + 2;
      } else {
        const j = text.indexOf('\n', i);
        end = j < 0 ? n : text[j - 1] === '\r' ? j - 1 : j;
      }
      comments.push({ start: i, end, text: text.slice(i, end) });
      i = end;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"') {
      const j = skipQuoted(text, i, '"', true, true);
      tokens.push(text.slice(i, j));
      i = j;
      continue;
    }
    const b = ch === '[' ? bracket(i) : null;
    if (b) {
      const close = text.indexOf(`]${b[1]}]`, i);
      const end = close < 0 ? n : close + b[1].length + 2;
      tokens.push(text.slice(i, end));
      i = end;
      continue;
    }
    let j = i + 1;
    if (!'()'.includes(ch)) while (j < n && !/[\s()"#]/.test(text[j])) j++;
    tokens.push(text.slice(i, j));
    i = j;
  }
  return { comments, tokens };
}

/** YAML, shell, .htaccess: # at a word's start, outside quotes on its line */
function lexHash(text: string): Lexed {
  const comments: Comment[] = [];
  const tokens: string[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lineEnd = (() => {
      const j = text.indexOf('\n', i);
      return j < 0 ? n : j;
    })();
    let quote = '';
    let j = i;
    let word = '';
    const flush = () => {
      if (word) tokens.push(word);
      word = '';
    };
    while (j < lineEnd) {
      const ch = text[j];
      if (quote) {
        word += ch;
        if (ch === quote) quote = '';
        j++;
        continue;
      }
      if (ch === '#' && (j === i || /\s/.test(text[j - 1]))) {
        flush();
        const end = text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
        comments.push({ start: j, end, text: text.slice(j, end) });
        j = lineEnd;
        break;
      }
      if (/\s/.test(ch)) {
        flush();
        j++;
        continue;
      }
      // An apostrophe inside a word (don't) opens no string
      if ((ch === '"' || ch === "'") && !(ch === "'" && word && /\w$/.test(word))) quote = ch;
      word += ch;
      j++;
    }
    flush();
    i = lineEnd + 1;
  }
  return { comments, tokens };
}

/** PowerShell: # and <# ... #> comments; '...' and "..." strings */
function lexPowerShell(text: string): Lexed {
  const comments: Comment[] = [];
  const tokens: string[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '<' && text[i + 1] === '#') {
      const j = text.indexOf('#>', i + 2);
      const end = j < 0 ? n : j + 2;
      comments.push({ start: i, end, text: text.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === '#') {
      const j = text.indexOf('\n', i);
      const end = j < 0 ? n : text[j - 1] === '\r' ? j - 1 : j;
      comments.push({ start: i, end, text: text.slice(i, end) });
      i = end;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      // PowerShell escapes with a backtick in "..." and doubles the quote in both
      let j = i + 1;
      while (j < n) {
        if (ch === '"' && text[j] === '`') j += 2;
        else if (text[j] === ch && text[j + 1] === ch) j += 2;
        else if (text[j] === ch) break;
        else j++;
      }
      tokens.push(text.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    let j = i + 1;
    if (isIdentPart(ch) || ch === '-')
      while (j < n && (isIdentPart(text[j]) || text[j] === '-')) j++;
    tokens.push(text.slice(i, j));
    i = j;
  }
  return { comments, tokens };
}

function lex(text: string, syntax: Exclude<Syntax, 'ts'>): Lexed {
  switch (syntax) {
    case 'c':
      return lexC(text, false);
    case 'css':
      return lexC(text, true);
    case 'python':
      return lexPython(text);
    case 'cmake':
      return lexCmake(text);
    case 'hash':
      return lexHash(text);
    case 'powershell':
      return lexPowerShell(text);
  }
}

/** A file's comments, in order */
export function commentsOf(text: string, syntax: Syntax, file = 'file.ts'): Comment[] {
  return syntax === 'ts' ? tsComments(text, file) : lex(text, syntax).comments;
}

/**
 * A file's code without its comments, for the proofs that an edit changed comments only: the
 * TypeScript printer's output with comments removed for TS and JS, the lexer's tokens (one per
 * line) for the others. Python's docstrings are left out with its comments.
 */
export function codeWithoutComments(text: string, syntax: Syntax, file = 'file.ts'): string {
  if (syntax === 'ts') {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, scriptKindOf(file));
    return ts.createPrinter({ removeComments: true }).printFile(sf);
  }
  return lex(text, syntax).tokens.join('\n');
}

/**
 * Whether two versions of a file hold the same code, comments aside: the same tokens in the same
 * order (strings and raw strings whole, so a change inside one is a change). A file that's absent
 * on one side (`null`) is a change.
 */
export function sameCode(
  before: string | null,
  after: string | null,
  syntax: Syntax,
  file = 'file.ts'
): boolean {
  if (before === null || after === null) return before === after;
  if (before === after) return true;
  if (syntax === 'ts') {
    return codeWithoutComments(before, syntax, file) === codeWithoutComments(after, syntax, file);
  }
  const a = lex(before, syntax).tokens;
  const b = lex(after, syntax).tokens;
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

/** The line (1-based) of each offset in `text` */
function lineIndex(text: string) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/**
 * The task references in `body`, a stretch of `text` from offset `start` with its markers and line
 * breaks already turned to spaces, one for one. Each is given at its line in `text`.
 */
function referencesIn(body: string, start: number, text: string): Finding[] {
  const lineOf = lineIndex(text);
  const lines = text.split('\n');
  // Fold runs of spaces between words to one for the match, keeping a map back to offsets
  const map: number[] = [];
  for (let k = 0; k < body.length; k++) {
    if (body[k] !== ' ' || body[k - 1] !== ' ') map.push(k);
  }
  const compact = body.replace(/ +/g, ' ');
  return [...compact.matchAll(new RegExp(TASK_REFERENCE.source, 'gi'))].map(m => {
    const line = lineOf(start + map[m.index ?? 0]);
    return { line, text: lines[line - 1].replace(/\r$/, '').trim(), match: m[0] };
  });
}

/**
 * The task references anywhere in a page of the documentation (Markdown or MDX): its prose, its
 * headings, its links' anchors and its code blocks. A reference wrapped over two lines, in a quote
 * or not, or with bold inside it, is found too, at the line it starts on.
 */
export function taskReferencesInPage(text: string): Finding[] {
  const body = text.replace(/\n[ \t]*>+|[\r\n\t*]/g, m => ' '.repeat(m.length));
  return referencesIn(body, 0, text);
}

/**
 * The task references in a file's comments. Adjacent line comments are read as one, so a
 * reference wrapped from one line to the next is found; each is reported at the line it starts on.
 */
export function taskReferences(text: string, syntax: Syntax, file = 'file.ts'): Finding[] {
  // Most files hold no reference anywhere: only those that do are parsed
  TASK_REFERENCE.lastIndex = 0;
  const folded = text.replace(/(?:\r?\n[ \t]*(?:\/\/+|#+|\*(?!\/))?[ \t]*)+/g, m =>
    ' '.repeat(m.length)
  );
  if (!new RegExp(TASK_REFERENCE.source, 'i').test(folded)) return [];
  const comments = commentsOf(text, syntax, file);
  // Group comments separated by whitespace only, so a reference can span them
  const groups: Comment[][] = [];
  for (const c of comments) {
    const g = groups[groups.length - 1];
    if (g && /^\s*$/.test(text.slice(g[g.length - 1].end, c.start))) g.push(c);
    else groups.push([c]);
  }
  const findings: Finding[] = [];
  for (const g of groups) {
    const start = g[0].start;
    const end = g[g.length - 1].end;
    // Keep offsets: everything outside the comments' text (and markers, line breaks) is a space
    let span = '';
    for (let k = start; k < end; k++) span += ' ';
    const chars = span.split('');
    for (const c of g) {
      for (let k = c.start; k < c.end; k++) {
        const ch = text[k];
        chars[k - start] = ch === '\n' || ch === '\r' || ch === '\t' ? ' ' : ch;
      }
    }
    const body = chars
      .join('')
      // Markers: //, /*, */, a leading * of a block's line, #, <# #>, triple quotes
      .replace(/\/\/+|\/\*+|\*+\/|(?<=\s)\*(?=\s)|<#|#>|#+|"""|'''/g, m => ' '.repeat(m.length));
    findings.push(...referencesIn(body, start, text));
  }
  return findings;
}
