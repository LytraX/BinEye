/** How a value's lines stand in its drawn node */
import type { DrawnNode } from './drawing';
import { drawnSize, valueLines } from './drawing-size';
import { textColumns, wrapValue } from './text-format';

const result = (text: string): DrawnNode => ({
  id: 'result1',
  kind: 'result',
  title: 'As text',
  category: 'monitor',
  inputs: [],
  params: [],
  outputs: [],
  value: { form: 'text', text },
});

// As wide as a QR code of version 5 with its quiet zone
const art = Array.from({ length: 9 }, () => '█▀▄ '.repeat(11) + '█').join('\n');

it('text art keeps its lines, in a node as wide as they are and in plain text', () => {
  expect(valueLines({ form: 'text', text: art })).toEqual(art.split('\n'));
  expect(wrapValue(art, 30)).toEqual(art.split('\n'));
  // 45 columns at the 7.2 px a monospace character takes
  expect(drawnSize(result(art)).width).toBeGreaterThan(45 * 7.2);
});

it('other long text is cut to the node’s width', () => {
  const text = 'one line of words that goes on well past what a node is wide';
  const lines = valueLines({ form: 'text', text });
  expect(lines.length).toBeGreaterThan(1);
  expect(lines.join('')).toBe(text);
  expect(drawnSize(result(text)).width).toBeGreaterThan(
    Math.max(...lines.map(textColumns)) * 7.2
  );
  expect(drawnSize(result(text)).width).toBeLessThanOrEqual(304);
});
