const commands = {
  bold: ['**', '**', ''],
  italic: ['_', '_', ''],
  strike: ['~~', '~~', ''],
  heading: ['## ', '', 'Heading'],
  link: ['[', '](https://)', 'Link'],
  quote: ['> ', '', 'Quote'],
  code: ['`', '`', ''],
  image: ['![', '](https://)', 'Image'],
  table: ['', '', '| Column | Column |\n| --- | --- |\n| Cell | Cell |'],
  bullet: ['- ', '', 'Item'],
  numbered: ['1. ', '', 'Item'],
  task: ['- [ ] ', '', 'Task'],
} as const;

export type ReportCommand = keyof typeof commands;

export function reportCommand(command: ReportCommand, text: string, start: number, end: number) {
  const [mark, closer, placeholder] = commands[command];
  const selected = text.slice(start, end);
  const fenced = command === 'code' && selected.includes('\n');
  const block =
    fenced || ['heading', 'quote', 'table', 'bullet', 'numbered', 'task'].includes(command);
  let fence = 3;
  if (fenced)
    for (const run of selected.matchAll(/`+/g)) fence = Math.max(fence, run[0].length + 1);
  const before = fenced ? '`'.repeat(fence) + '\n' : mark;
  const after = fenced ? '\n' + '`'.repeat(fence) : closer;
  const line = block && start > 0 && text[start - 1] !== '\n' ? '\n' : '';
  const tail = block && end < text.length && text[end] !== '\n' ? '\n' : '';
  let body = command === 'table' ? placeholder : selected || placeholder;
  if (['quote', 'bullet', 'numbered', 'task'].includes(command)) {
    const [first, ...rest] = body.split('\n');
    body = [
      first,
      ...rest.map((line, i) =>
        line ? (command === 'numbered' ? `${i + 2}. ` : mark) + line : line
      ),
    ].join('\n');
  }
  const prefix = line + before;
  return {
    text: text.slice(0, start) + prefix + body + after + tail + text.slice(end),
    start: start + prefix.length,
    end: start + prefix.length + body.length,
  };
}
