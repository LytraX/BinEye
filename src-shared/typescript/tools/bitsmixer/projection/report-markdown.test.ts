import { reportMarkdown } from './report-markdown';
import { readTextSlots, slotWord, type SlotSyntax } from './text-slots';

it.each<SlotSyntax>(['dollar', 'shell', 'brace', 'mustache', 'percent'])(
  'reads %s with Template’s slot rules wherever Markdown reads inline text',
  syntax => {
    const word = slotWord('name', syntax);
    const sample = 'Hello **' + word + '** and ' + word;
    expect(readTextSlots(sample, syntax)).toMatchObject({ names: ['name'] });
    expect(reportMarkdown({ text: sample, syntax }).names).toEqual(['name']);
  }
);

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
