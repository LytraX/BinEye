import { useRef } from 'react';
import { fireEvent, render } from '@testing-library/react';
import { BlocksMinimap } from './blocks-minimap';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe = jest.fn();
    unobserve = jest.fn();
    disconnect = jest.fn();
  };
});

function Sheet() {
  const contentRef = useRef<HTMLDivElement>(null);
  const attach = (el: HTMLDivElement | null) => {
    contentRef.current = el;
    if (!el) return;
    Object.defineProperty(el, 'scrollHeight', { value: 1000 });
    Object.defineProperty(el, 'clientHeight', { value: 100 });
  };
  return (
    <>
      <div ref={attach} />
      <BlocksMinimap
        contentRef={contentRef}
        orientation="vertical"
        size={20}
        boxes={[]}
        hasScroll
        setHasScroll={() => undefined}
      />
    </>
  );
}

const thumbOf = (container: HTMLElement) =>
  container.lastElementChild?.lastElementChild as HTMLElement;
const cover = () => document.querySelector<HTMLElement>('[data-drag-cover]');

it('keeps the closed hand from the press to the release', () => {
  const { container } = render(<Sheet />);
  const thumb = thumbOf(container);
  fireEvent.mouseDown(thumb, { button: 2 });
  expect(cover()).toBeNull();
  fireEvent.mouseDown(thumb, { button: 0 });
  expect(cover()?.style.cursor).toBe('grabbing');
  fireEvent.mouseMove(document, { buttons: 1, clientY: 5 });
  expect(cover()).not.toBeNull();
  fireEvent.mouseUp(document);
  expect(cover()).toBeNull();
});

it('ends the drag at the next move when the release was missed', () => {
  const { container } = render(<Sheet />);
  fireEvent.mouseDown(thumbOf(container), { button: 0 });
  fireEvent.mouseMove(document, { buttons: 0, clientY: 5 });
  expect(cover()).toBeNull();
});

it('goes on from a press on the track beside the thumb', () => {
  const height = jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
  const { container } = render(<Sheet />);
  const content = container.firstElementChild as HTMLElement;
  fireEvent.mouseDown(container.lastElementChild as HTMLElement, { button: 0, clientY: 50 });
  expect(content.scrollTop).toBe(450);
  fireEvent.mouseMove(document, { buttons: 1, clientY: 60 });
  expect(content.scrollTop).toBeGreaterThan(500);
  fireEvent.mouseUp(document);
  height.mockRestore();
});
