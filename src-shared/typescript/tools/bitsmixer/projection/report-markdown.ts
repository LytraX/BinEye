import { Marked, type Token, type TokensList } from 'marked';
import { readTextSlots, slotMarks, type SlotSyntax } from './text-slots';

export const REPORT_HTML = 'html';

export function reportPortId(name: string): string {
  return 'slot:' + name;
}

export interface ReportSlotToken {
  type: 'reportSlot';
  raw: string;
  name: string;
}

export interface ReportEscapeToken {
  type: 'reportEscape';
  raw: string;
  text: string;
}

export interface ReportMarkdown {
  tokens: TokensList;
  names: string[];
}

const lexers = new Map<SlotSyntax, Marked>();

function lexer(syntax: SlotSyntax): Marked {
  const cached = lexers.get(syntax);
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
          const reading = readTextSlots(src, syntax, true);
          if ('error' in reading) return;
          const token = reading.tokens[0];
          if (!token || token.kind === 'text') return;
          const raw = src.slice(0, token.end);
          if (token.kind === 'slot') return { type: 'reportSlot', raw, name: token.name };
          return { type: 'reportEscape', raw, text: raw.slice(1) };
        },
      },
    ],
  });
  lexers.set(syntax, marked);
  return marked;
}

const documents = new WeakMap<{ text: string; syntax: SlotSyntax }, ReportMarkdown>();

/** The inline extension runs only where Markdown itself reads inline content. */
export function reportMarkdown(document: { text: string; syntax: SlotSyntax }): ReportMarkdown {
  const cached = documents.get(document);
  if (cached) return cached;
  const marked = lexer(document.syntax);
  const tokens = marked.lexer(document.text);
  const names = new Set<string>();
  void marked.walkTokens(tokens, (token: Token) => {
    if (token.type === 'reportSlot') names.add((token as ReportSlotToken).name);
  });
  const result = { tokens, names: [...names] };
  documents.set(document, result);
  return result;
}
