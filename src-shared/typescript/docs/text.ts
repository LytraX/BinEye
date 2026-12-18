/** A page as plain text: 80 columns, no markup, tables in aligned columns */
import type { Block, Inline } from './body';
import { componentText, type TextTools } from './components';
import type { DocPage } from './page';
import { TEXT_LIST_MARK, textHeading, textLink, textTable, wrapWords } from './text-format';

export const TEXT_WIDTH = 80;

export function runText(children: readonly Inline[]): string {
  return children
    .map(child => {
      if (typeof child === 'string') return child;
      switch (child.kind) {
        case 'slot':
          return `‹${child.name}›`;
        case 'break':
          return '\n';
        case 'link': {
          const text = runText(child.children);
          // A page of the documentation is known by its title; an address says itself
          return child.href === text || /^[/#]/.test(child.href)
            ? text
            : textLink(text, child.href);
        }
        case 'component':
          return componentText(
            child.name,
            child.data,
            { width: Infinity, run: runText },
            child.children ? [runText(child.children)] : []
          ).join(' ');
        default:
          return runText(child.children);
      }
    })
    .join('');
}

function hang(lines: readonly string[], mark: string): string[] {
  return lines.map((line, i) => (i ? (line ? ' '.repeat(mark.length) + line : '') : mark + line));
}

const withSymbol = (title: string, symbol?: string) => (symbol ? `${title} (${symbol})` : title);

/** Blocks with an empty line between them */
export function blocksText(blocks: readonly Block[], width: number): string[] {
  return blocks.flatMap((block, i) => {
    const lines = blockText(block, width);
    return i && lines.length ? ['', ...lines] : lines;
  });
}

function blockText(block: Block, width: number): string[] {
  const tools: TextTools = { width, run: runText };
  switch (block.kind) {
    case 'heading':
      return textHeading(block.level, runText(block.children));
    case 'paragraph':
      return wrapWords(runText(block.children), width);
    case 'list': {
      const { start } = block;
      return block.items.flatMap((item, i) => {
        const mark = start === undefined ? TEXT_LIST_MARK : `${start + i}. `;
        return hang(blocksText(item, width - mark.length), mark);
      });
    }
    // A command stays on its line, whatever its length
    case 'code':
      return block.text.split('\n').map(line => (line ? `    ${line}` : ''));
    case 'quote':
      return hang(blocksText(block.children, width - 2), '  ');
    case 'table':
      return textTable(
        (block.head.length ? [block.head, ...block.rows] : block.rows).map(row =>
          row.map(cell => runText(cell))
        ),
        width
      );
    case 'rule':
      return [];
    case 'fields':
      return textTable(
        block.items.map(({ name, type, text, facts, values }) => [
          name,
          type,
          [
            runText(text),
            // A value can have a comma of its own
            ...(values ? [values.join('; ')] : []),
            ...facts.map(fact => `${[fact.name, runText(fact.text)].filter(Boolean).join(': ')}`),
          ].join('\n'),
        ]),
        width
      );
    case 'index':
      return textTable(
        block.items.map(({ title, symbol, line }) => [withSymbol(title, symbol), line]),
        width
      );
    case 'component':
      return componentText(
        block.name,
        block.data,
        tools,
        blocksText(block.children ?? [], width - 4)
      );
  }
}

/** The whole page: its title, what it's about, and its body */
export function renderText(page: DocPage, width = TEXT_WIDTH): string {
  const lines = [
    ...textHeading(1, withSymbol(page.title, page.symbol)),
    '',
    ...(page.description.length ? [...wrapWords(runText(page.description), width), ''] : []),
    ...blocksText(page.body, width),
  ];
  return (
    lines
      .map(line => line.trimEnd())
      .join('\n')
      .trimEnd() + '\n'
  );
}
