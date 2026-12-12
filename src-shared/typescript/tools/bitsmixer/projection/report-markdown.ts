import { Marked, type Token, type Tokens, type TokensList } from 'marked';
import { readTextSlots, slotMarks, type SlotSyntax } from './text-slots';

export const REPORT_HTML = 'html';

export function reportPortId(name: string): string {
  return 'slot:' + name;
}

export interface ReportSlotToken {
  type: 'reportSlot';
  raw: string;
  name: string;
  options?: string;
  bare?: true;
  occurrence?: number;
}

export interface ReportEscapeToken {
  type: 'reportEscape';
  raw: string;
  text: string;
}

export interface ReportMarkdown {
  tokens: TokensList;
  names: string[];
  occurrences: ReportSlotToken[];
  blockOccurrences: ReadonlyMap<Token, string>;
}

const lexers = new Map<string, Marked>();

function lexer(syntax: SlotSyntax, separator: string): Marked {
  const key = syntax + separator;
  const cached = lexers.get(key);
  if (cached) return cached;
  const mark = slotMarks(syntax).open[0];
  const marked = new Marked({
    gfm: true,
    extensions: [
      {
        name: 'reportSlot',
        level: 'inline',
        start: src => (syntax === 'brace' ? src.search(/[{}]/) : src.indexOf(mark)),
        tokenizer(src): ReportSlotToken | ReportEscapeToken | undefined {
          if (src[0] !== mark && !(syntax === 'brace' && src.startsWith('}}'))) return;
          const reading = readTextSlots(src, syntax, true, true, separator);
          if ('error' in reading) return;
          const token = reading.tokens[0];
          if (!token || token.kind === 'text') return;
          const raw = src.slice(0, token.end);
          if (token.kind === 'slot')
            return {
              type: 'reportSlot',
              raw,
              name: token.name,
              options: token.options,
              bare: token.bare,
            };
          return { type: 'reportEscape', raw, text: raw.slice(1) };
        },
      },
    ],
  });
  if (lexers.size < 20) lexers.set(key, marked);
  return marked;
}

const documents = new WeakMap<{ text: string; syntax: SlotSyntax }, ReportMarkdown>();

/** GFM tokenizes table columns before inline extensions can claim the pipes in a slot. */
function tableSlotPipes(text: string, syntax: SlotSyntax): { text: string; separator: string } {
  const mark = slotMarks(syntax).open[0];
  if (!text.includes(mark) || !/^[ \t]*\|?[ \t]*:?-{2,}[^\n]*\|/m.test(text))
    return { text, separator: '|' };
  let marker = 0xe000;
  while (marker < 0xf8ff && text.includes(String.fromCharCode(marker))) marker++;
  const separator = String.fromCharCode(marker);
  if (text.includes(separator)) return { text, separator: '|' };
  let at = 0;
  const pieces: string[] = [];
  for (let start = text.indexOf(mark); start !== -1; start = text.indexOf(mark, start + 1)) {
    const line = text.indexOf('\n', start);
    const reading = readTextSlots(text.slice(start, line < 0 ? undefined : line), syntax, true);
    const token = 'names' in reading ? reading.tokens[0] : undefined;
    if (!token || token.kind === 'text') continue;
    if (token.kind === 'slot' && token.options !== undefined) {
      pieces.push(
        text.slice(at, start),
        text
          .slice(start, start + token.end)
          .split('|')
          .join(separator)
      );
      at = start + token.end;
    }
    start += token.end - 1;
  }
  return pieces.length
    ? { text: pieces.join('') + text.slice(at), separator }
    : { text, separator: '|' };
}

/** The inline extension runs only where Markdown itself reads inline content. */
export function reportMarkdown(document: { text: string; syntax: SlotSyntax }): ReportMarkdown {
  const cached = documents.get(document);
  if (cached) return cached;
  const { text, separator } = tableSlotPipes(document.text, document.syntax);
  const marked = lexer(document.syntax, separator);
  const tokens = marked.lexer(text);
  const names = new Set<string>();
  const occurrences: ReportSlotToken[] = [];
  const counts = new Map<string, number>();
  const blockOccurrences = new Map<Token, string>();
  for (const root of tokens) {
    const block: number[] = [];
    void marked.walkTokens([root], (token: Token) => {
      if (separator !== '|') {
        for (const key of ['raw', 'text', 'options'] as const) {
          const fields = token as Record<string, unknown>;
          if (typeof fields[key] === 'string') fields[key] = fields[key].split(separator).join('|');
        }
        if (token.type === 'table') {
          const { header, rows } = token as Tokens.Table;
          for (const cell of [...header, ...rows.flat()])
            cell.text = cell.text.split(separator).join('|');
        }
      }
      if (token.type === 'reportSlot') {
        const slot = token as ReportSlotToken;
        slot.occurrence = counts.get(slot.name) ?? 0;
        counts.set(slot.name, slot.occurrence + 1);
        names.add(slot.name);
        occurrences.push(slot);
        if (slot.options?.includes('view')) block.push(slot.occurrence);
      }
    });
    if (block.length) blockOccurrences.set(root, block.join(','));
  }
  const result = { tokens, names: [...names], occurrences, blockOccurrences };
  documents.set(document, result);
  return result;
}
