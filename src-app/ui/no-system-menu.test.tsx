import { fireEvent, render, screen } from '@testing-library/react';
import { noSystemMenu } from './no-system-menu';

/** Whether a right click there brings the system's menu */
const brings = (at: Element, clientX = 5, clientY = 5) =>
  fireEvent.contextMenu(at, { clientX, clientY });

let stop: () => void;
beforeEach(() => (stop = noSystemMenu()));
afterEach(() => {
  stop();
  window.getSelection()?.removeAllRanges();
});

it('comes in a field that takes text, and nowhere else', () => {
  render(
    <main>
      <p>Words</p>
      <input aria-label="Text" />
      <textarea aria-label="Lines" />
      <input type="checkbox" aria-label="Choice" />
    </main>
  );
  expect(brings(screen.getByText('Words'))).toBe(false);
  expect(brings(screen.getByLabelText('Choice'))).toBe(false);
  expect(brings(screen.getByLabelText('Text'))).toBe(true);
  expect(brings(screen.getByLabelText('Lines'))).toBe(true);
});

it('comes on selected text, not beside it', () => {
  render(<p>Words</p>);
  const words = screen.getByText('Words');
  const range = document.createRange();
  range.selectNodeContents(words);
  // jsdom lays nothing out
  const rects = [new DOMRect(0, 0, 40, 10)];
  range.getClientRects = () => Object.assign(rects, { item: (i: number) => rects[i] });
  window.getSelection()?.addRange(range);
  expect(brings(words, 20, 5)).toBe(true);
  expect(brings(words, 60, 5)).toBe(false);
});
