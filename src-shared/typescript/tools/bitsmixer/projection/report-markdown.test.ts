import { reportMarkdown } from './report-markdown';
import { readTextSlots, slotMarks, slotWord, type SlotSyntax } from './text-slots';
import { templateNames } from './template';

it.each<SlotSyntax>(['dollar', 'shell', 'brace', 'mustache', 'percent'])(
  'reads %s with Template’s slot rules wherever Markdown reads inline text',
  syntax => {
    const word = slotWord('name', syntax);
    const sample = 'Hello **' + word + '** and ' + word;
    expect(readTextSlots(sample, syntax)).toMatchObject({ names: ['name'] });
    expect(reportMarkdown({ text: sample, syntax }).names).toEqual(['name']);
  }
);

it.each<SlotSyntax>(['dollar', 'shell', 'brace', 'mustache', 'percent'])(
  'keeps one %s port while options are typed, with percentages and incomplete values',
  syntax => {
    const close = slotMarks(syntax).close;
    const start = slotWord('photo', syntax).slice(0, -close.length);
    for (const options of ['', 'width=', 'wi', 'width=50%, align=center', 'as=???', 'lang=foo']) {
      const sample = start + ' | ' + options + close;
      expect(reportMarkdown({ text: sample, syntax }).names).toEqual(['photo']);
      expect(templateNames(sample, syntax)).toEqual(['photo']);
      expect(readTextSlots(sample, syntax)).toMatchObject({
        tokens: [{ kind: 'slot', name: 'photo', options: ' ' + options }],
      });
    }
  }
);

it('reads the bare shell occurrence without consuming an option next to it', () => {
  expect(readTextSlots('$photo | width=240', 'shell', true)).toMatchObject({
    tokens: [{ kind: 'slot', name: 'photo', bare: true, end: 6 }],
  });
});

it('keeps an option separator inside a GFM table cell', () => {
  const markdown = reportMarkdown({
    text: '| Left | Right |\n| --- | --- |\n| ${value | as=text} | `${code | as=hex}` |',
    syntax: 'dollar',
  });
  expect(markdown.names).toEqual(['value']);
  expect(markdown.tokens[0]).toMatchObject({
    type: 'table',
    rows: [
      [
        {
          text: '${value | as=text}',
          tokens: [{ type: 'reportSlot', name: 'value', options: ' as=text' }],
        },
        { tokens: [{ type: 'codespan', text: '${code | as=hex}' }] },
      ],
    ],
  });
});

it('keeps fenced and inline code literal through lists and quotes', () => {
  const text = [
    '` ${span} `',
    '',
    '```json',
    '${backticks}',
    '```',
    '',
    '> ~~~~md',
    '> ${tilde}',
    '> ~~~~',
    '> ${quoted}',
    '',
    '- ${list}',
    '- `${listCode}`',
    '',
    '| one | two |',
    '| --- | --- |',
    '| ${table} | `${cellCode}` |',
    '',
    '$${escaped} ${incomplete',
  ].join('\n');
  expect(reportMarkdown({ text, syntax: 'dollar' }).names).toEqual(['quoted', 'list', 'table']);
});
