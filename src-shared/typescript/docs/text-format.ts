/**
 * The plain-text forms of Markdown's parts. The documentation's text form (`text.ts`) and the
 * composed documents (scripts/compose-docs.mjs) write them alike.
 */

/** A heading: the first level in capitals, the second underlined with `=`, the others with `-` */
export function textHeading(depth: number, text: string): string[] {
  if (depth === 1) return [text.toUpperCase()];
  const line = depth === 2 ? text.toUpperCase() : text;
  return [line, (depth === 2 ? '=' : '-').repeat(line.length)];
}

export const TEXT_LIST_MARK = '• ';

export const textStrong = (text: string) => text.toUpperCase();

export const textLink = (text: string, href: string) => `${text} (${href})`;

/** The most columns a tab takes: the documentation's `tab-size` (src-app/features/docs/drawing.module.scss) */
const TAB = 4;

/** How many columns of a monospace font a text takes: East Asian wide characters and emoji, two */
export function textColumns(text: string): number {
  let columns = 0;
  for (const char of text) columns += charColumns(char);
  return columns;
}

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]|\p{Extended_Pictographic}/u;

function charColumns(char: string): number {
  if (char === '\t') return TAB;
  if (char < 'ᄀ') return 1;
  return WIDE.test(char) ? 2 : 1;
}

/** A text in lines of at most `width` columns, cut between words; a longer word keeps its line */
export function wrapWords(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const part of text.split('\n')) {
    let line = '';
    for (const word of part.split(/ +/)) {
      if (line && textColumns(line) + 1 + textColumns(word) > width) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Text drawn with block characters, such as a QR code: it means nothing with its lines cut */
export const isTextArt = (text: string) => /[\u2580-\u259f]/.test(text);

/**
 * A value in lines of at most `width` columns: cut after a space when one is near the line's end,
 * else anywhere. Any line end ends a line: a browser draws nothing for a lone carriage return.
 * Nothing else of it is added or lost, and text art keeps its lines
 */
export function wrapValue(text: string, width: number): string[] {
  if (isTextArt(text)) return text.split('\n');
  return text.split(/\r\n?|\n/).flatMap(part => {
    const lines: string[] = [];
    let line = '';
    let columns = 0;
    for (const char of part) {
      const wide = charColumns(char);
      if (columns + wide > width) {
        const space = line.lastIndexOf(' ') + 1;
        const cut = space > line.length / 2 ? space : line.length;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
        columns = textColumns(line);
      }
      line += char;
      columns += wide;
    }
    return [...lines, line];
  });
}

/** Columns side by side, each as wide as it needs while they all fit `width` */
export function textTable(rows: readonly string[][], width: number, gap = 2): string[] {
  const count = Math.max(0, ...rows.map(row => row.length));
  const widest = Array.from({ length: count }, (_, i) =>
    Math.max(0, ...rows.map(row => textColumns(row[i] ?? '')))
  );
  const widths = fitColumns(widest, width - gap * (count - 1));
  return rows.flatMap(row => {
    const cells = widths.map((w, i) => wrapWords(row[i] ?? '', w));
    const height = Math.max(...cells.map(cell => cell.length));
    return Array.from({ length: height }, (_, k) =>
      cells
        .map((cell, i) => padColumns(cell[k] ?? '', widths[i]))
        .join(' '.repeat(gap))
        .trimEnd()
    );
  });
}

const padColumns = (text: string, width: number) =>
  text + ' '.repeat(Math.max(0, width - textColumns(text)));

/** The widest columns give way until all fit, none under a fair share */
function fitColumns(widest: readonly number[], width: number): number[] {
  const widths = [...widest];
  let over = widths.reduce((sum, w) => sum + w, 0) - width;
  while (over > 0) {
    const most = Math.max(...widths);
    if (most <= 8) break;
    widths[widths.indexOf(most)]--;
    over--;
  }
  return widths;
}
