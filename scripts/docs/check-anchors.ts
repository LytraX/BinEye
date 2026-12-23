/**
 * Links to a heading of a Markdown page (`HOST.md#bindings`): the ones between the pages of
 * `docs/en`, and the ones the sources name in their comments. The guides' own links go by address
 * (`/help/en/…`) and are check-site.ts's.
 */
import path from 'node:path';

export interface TextFile {
  /** From the repository's folder, with `/` */
  file: string;
  text: string;
}

export interface SourceLine extends TextFile {
  line: number;
}

interface Reading {
  /** The page's text, or undefined when there is none */
  read: (file: string) => string | undefined;
}

const FENCE = /^ {0,3}(?:> ?)*(?:[-*] +|\d+[.)] +)? *(`{3,}|~{3,})(.*)$/;

/** The page's lines, with those of fenced code emptied, so that numbers stay */
function proseLines(markdown: string): string[] {
  let fence = '';
  return markdown.split(/\r?\n/).map(line => {
    const mark = FENCE.exec(line);
    if (fence) {
      const closes =
        mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim();
      if (closes) fence = '';
      return '';
    }
    if (!mark || (mark[1][0] === '`' && mark[2].includes('`'))) return line;
    fence = mark[1];
    return '';
  });
}

/** What a heading shows: its links' words, code without backticks, no tags, images or emphasis */
function shownText(heading: string): string {
  return heading
    .split(/(`+)(.+?)\1(?!`)/)
    .map((part, i) => {
      if (i % 3 === 1) return '';
      if (i % 3 === 2) return part;
      return part
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/<\/?[a-z][^>]*>/gi, '')
        .replace(/(?<![\p{L}\p{N}_\\])(_{1,3})(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu, '$2');
    })
    .join('')
    .replace(/\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1');
}

/** The anchors GitHub gives a page's headings: a repeated one gets `-1`, `-2` */
export function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const repeats = new Map<string, number>();
  for (const line of proseLines(markdown)) {
    const heading = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (!heading) continue;
    const base = shownText(heading[1])
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
      .replace(/ /g, '-');
    let anchor = base;
    while (anchors.has(anchor)) {
      const next = (repeats.get(base) ?? 0) + 1;
      repeats.set(base, next);
      anchor = `${base}-${next}`;
    }
    anchors.add(anchor);
  }
  return anchors;
}

/** The links with a heading in a page, outside code, each with its line */
function linksOf(markdown: string): { href: string; line: number }[] {
  // Code spans may go over a line's end; blanked, each line keeps its number
  const prose = proseLines(markdown)
    .join('\n')
    .replace(/(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n)[\s\S])+?)(?<!`)\1(?!`)/g, code =>
      code.replace(/[^\n]/g, ' ')
    );
  const found: { href: string; line: number }[] = [];
  const LINK = /\]\(\s*<?([^\s()<>]*#[^\s()<>]*)|^ {0,3}\[[^\]]+\]:\s*<?([^\s<>]*#[^\s<>]*)/gm;
  let line = 1;
  let at = 0;
  for (const match of prose.matchAll(LINK)) {
    for (; at < match.index; at++) if (prose[at] === '\n') line++;
    found.push({ href: match[1] ?? match[2], line });
  }
  return found;
}

/** Reads each page's anchors once */
function anchorsBy({ read }: Reading) {
  const known = new Map<string, Set<string> | undefined>();
  return (file: string) => {
    if (!known.has(file)) {
      const text = read(file);
      known.set(file, text === undefined ? undefined : headingAnchors(text));
    }
    return known.get(file);
  };
}

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const MARKDOWN = /\.mdx?$/;

/** The links between pages that name a file or a heading that isn't there, as `file:line: …` */
export function brokenPageLinks(pages: TextFile[], reading: Reading): string[] {
  const anchorsOf = anchorsBy(reading);
  const problems: string[] = [];
  for (const { file, text } of pages)
    for (const { href, line } of linksOf(text)) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(href)) continue;
      const [to, anchor] = [href.slice(0, href.indexOf('#')), href.slice(href.indexOf('#') + 1)];
      const target = to ? path.posix.join(path.posix.dirname(file), decoded(to)) : file;
      if (!MARKDOWN.test(target)) continue;
      const anchors = anchorsOf(target);
      if (!anchors) problems.push(`${file}:${line}: ${href}: there is no ${target}`);
      else if (!anchors.has(decoded(anchor)))
        problems.push(`${file}:${line}: ${href}: ${target} has no such heading`);
    }
  return problems;
}

/**
 * The same for the lines of the sources that name a page's heading: by its path
 * (`docs/en/architecture/HOST.md#bindings`), or by its name alone, when any page of that name has
 * the heading. `docs` are the pages of `docs/en`, by path.
 */
export function brokenSourceLinks(lines: SourceLine[], docs: string[], reading: Reading): string[] {
  const anchorsOf = anchorsBy(reading);
  const problems: string[] = [];
  // A run without spaces, quotes or brackets, so that an address elsewhere is seen whole
  for (const { file, line, text } of lines)
    for (const [token] of text.matchAll(/[^\s`'"()[\]<>{}|]*\.mdx?#[^\s`'"()[\]<>{}|]+/g)) {
      if (/^[a-z][a-z\d+.-]*:/i.test(token)) continue;
      const hash = token.indexOf('#');
      const anchor = token.slice(hash + 1).replace(/[^\p{L}\p{N}_-]+$/u, '');
      const named = token.slice(0, hash);
      const from = named.indexOf('docs/en/');
      const name = named.replace(/^(?:\.{1,2}\/)+/, '');
      const targets =
        from >= 0
          ? [named.slice(from)]
          : docs.filter(page => page === name || page.endsWith(`/${name}`));
      const found = targets.map(anchorsOf).filter(anchors => anchors !== undefined);
      if (!found.length) problems.push(`${file}:${line}: ${token}: there is no such page`);
      else if (!found.some(anchors => anchors.has(anchor)))
        problems.push(`${file}:${line}: ${named}#${anchor}: the page has no such heading`);
    }
  return problems;
}
