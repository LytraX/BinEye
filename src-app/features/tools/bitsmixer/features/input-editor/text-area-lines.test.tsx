/** A text of many lines is read-only until it's used: a page of them is slow to show otherwise */
import '@i18n';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { EditorTextArea } from './text-area';

afterEach(cleanup);

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n');

function area(text: string, readOnly = false) {
  const { container } = render(
    <EditorTextArea text={text} ariaLabel="text" readOnly={readOnly} onChange={() => undefined} />
  );
  const found = container.querySelector('textarea');
  if (!found) throw new Error('no text area');
  return found;
}

it('is writable from its first focus, and stays so', () => {
  const found = area(lines(2000));
  expect(found.readOnly).toBe(true);
  expect(found.value).toBe(lines(2000));
  fireEvent.focus(found);
  expect(found.readOnly).toBe(false);
  fireEvent.blur(found);
  expect(found.readOnly).toBe(false);
});

it('is writable for a text dragged over it', () => {
  const found = area(lines(2000));
  fireEvent.dragEnter(found);
  expect(found.readOnly).toBe(false);
});

it('is writable at once with few lines, however long', () => {
  expect(area(lines(20)).readOnly).toBe(false);
  expect(area('a'.repeat(200_000)).readOnly).toBe(false);
});

it('stays read-only where nothing can be typed', () => {
  const found = area(lines(2000), true);
  fireEvent.focus(found);
  expect(found.readOnly).toBe(true);
});
