/** The plain-text form's parts */
import { textColumns, textTable, wrapValue, wrapWords } from './text-format';

it('words wrap at the width, and a word longer than it stays whole', () => {
  expect(wrapWords('one two three', 7)).toEqual(['one two', 'three']);
  expect(wrapWords('see https://example.org/a/long/one now', 10)).toEqual([
    'see',
    'https://example.org/a/long/one',
    'now',
  ]);
});

it('a value keeps every character, cut after a space near the line’s end or anywhere', () => {
  const text = 'We hold these truths to be self-evident\n\n' + '0123456789'.repeat(3);
  const lines = wrapValue(text, 12);
  expect(lines.every(line => textColumns(line) <= 12)).toBe(true);
  expect(lines[0]).toBe('We hold ');
  expect(lines.join('')).toBe(text.replace(/\n/g, ''));
});

it('a wide character takes two columns, and a tab four', () => {
  expect(textColumns('\ta')).toBe(5);
  expect(textColumns('漢字')).toBe(4);
  expect(wrapValue('漢字漢字', 4)).toEqual(['漢字', '漢字']);
});

it('a table’s columns stand under each other', () => {
  const lines = textTable(
    [
      ['Type', 'Download'],
      ['x64', 'the x64 files'],
    ],
    80
  );
  const [head, row] = [lines[0], lines.find(line => line.startsWith('x64')) ?? ''];
  expect(row.indexOf('the x64')).toBe(head.indexOf('Download'));
});
