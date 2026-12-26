import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { noStrayDrops } from './no-stray-drops';

/** Whether the browser may do its own with a drop, which opens what is dropped */
function opens(at: Element, ...types: string[]): boolean {
  const dataTransfer = { types, dropEffect: 'copy' };
  const events = [createEvent.dragEnter, createEvent.dragOver, createEvent.drop].map(create => {
    const event = create(at, { dataTransfer });
    fireEvent(at, event);
    return event.defaultPrevented;
  });
  expect(new Set(events).size).toBe(1);
  return !events[0];
}

let stop: () => void;
beforeEach(() => (stop = noStrayDrops()));
afterEach(() => stop());

it('opens no file and no address, and leaves a field the text dragged into it', () => {
  render(
    <main>
      <p>Words</p>
      <input aria-label="Text" />
    </main>
  );
  const [words, field] = [screen.getByText('Words'), screen.getByLabelText('Text')];
  expect(opens(words, 'Files')).toBe(false);
  expect(opens(words, 'text/uri-list', 'text/html')).toBe(false);
  expect(opens(field, 'Files')).toBe(false);
  expect(opens(field, 'text/uri-list', 'text/plain')).toBe(true);
  expect(opens(words, 'text/plain')).toBe(true);
});

it('leaves the answer to where a drag came in to what takes a drop', () => {
  render(<p>Words</p>);
  const dataTransfer = { types: ['Files'], dropEffect: 'copy' };
  fireEvent.dragEnter(screen.getByText('Words'), { dataTransfer });
  expect(dataTransfer.dropEffect).toBe('copy');
  fireEvent.dragOver(screen.getByText('Words'), { dataTransfer });
  expect(dataTransfer.dropEffect).toBe('none');
});

it('leaves a drop that something takes as it is', () => {
  const effects: string[] = [];
  const take = (e: React.DragEvent) => {
    e.preventDefault();
    effects.push(e.dataTransfer.dropEffect);
  };
  render(
    <p onDragOver={take} onDrop={take}>
      Takes it
    </p>
  );
  const dataTransfer = { types: ['Files'], dropEffect: 'copy' };
  fireEvent.dragOver(screen.getByText('Takes it'), { dataTransfer });
  fireEvent.drop(screen.getByText('Takes it'), { dataTransfer });
  expect(effects).toEqual(['copy', 'copy']);
  expect(dataTransfer.dropEffect).toBe('copy');
});
