/**
 * The list field: given a height (the List input's) it is that tall, scrolls under the app's
 * scrollbar, which measures again when the text changes, and the refused line's mark scrolls with
 * the text; without one (a Chain input's value) it grows with its lines, its own way.
 */
import { act, fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { ListLinesField } from './list-lines-field';

void i18n;

const LINE = 18;
const PAD = 12;

// jsdom lays nothing out: a textarea's scroll height is its lines', its client height its style's
let restore: (() => void) | null = null;
beforeAll(() => {
  const proto = HTMLTextAreaElement.prototype;
  const scroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
  const client = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight');
  Object.defineProperty(proto, 'scrollHeight', {
    configurable: true,
    get(this: HTMLTextAreaElement) {
      return this.value.split('\n').length * LINE + PAD;
    },
  });
  Object.defineProperty(proto, 'clientHeight', {
    configurable: true,
    get(this: HTMLTextAreaElement) {
      return parseFloat(this.parentElement?.style.height ?? '') || 0;
    },
  });
  restore = () => {
    delete (proto as unknown as Record<string, unknown>).scrollHeight;
    delete (proto as unknown as Record<string, unknown>).clientHeight;
    if (scroll) Object.defineProperty(Element.prototype, 'scrollHeight', scroll);
    if (client) Object.defineProperty(Element.prototype, 'clientHeight', client);
  };
});
afterAll(() => restore?.());

/** The bar's observers answer after the render: their updates land inside act */
const settle = () => act(() => Promise.resolve());

const lines = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1)).join('\n');

function field(value: string, height?: number, badLine: number | null = null) {
  return (
    <ListLinesField
      value={value}
      badLine={badLine}
      label="Items"
      height={height}
      onChange={() => undefined}
    />
  );
}

describe('the List input’s field (a height given)', () => {
  it('is the height given, with no rows of its own, under the app’s scrollbar', async () => {
    const { container } = render(field(lines(5), 66));
    await settle();
    const area = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(area.parentElement?.style.height).toBe('66px');
    expect(area.getAttribute('rows')).toBeNull();
    const bar = container.querySelector('[data-flexy-scrollbar="vertical"]');
    expect(bar).not.toBeNull();
    expect(bar?.parentElement).toBe(area.parentElement);
    // Five lines (102 px) in 66: the bar has something to scroll
    expect(bar?.getAttribute('data-overflow')).toBe('true');
  });

  it('the bar measures again when the text changes, though nothing resized', async () => {
    const { container, rerender } = render(field(lines(2), 66));
    await settle();
    const bar = () => container.querySelector('[data-flexy-scrollbar="vertical"]');
    expect(bar()?.getAttribute('data-overflow')).toBeNull();
    rerender(field(lines(9), 66));
    await settle();
    expect(bar()?.getAttribute('data-overflow')).toBe('true');
    rerender(field(lines(3), 66));
    await settle();
    expect(bar()?.getAttribute('data-overflow')).toBeNull();
  });

  it('the refused line’s mark scrolls with the text', async () => {
    const { container } = render(field(lines(20), 66, 12));
    await settle();
    const area = container.querySelector('textarea') as HTMLTextAreaElement;
    const marks = container.querySelector('[data-bm-list-bad-line]')?.parentElement as HTMLElement;
    expect(marks.querySelector('[data-bm-list-bad-line="12"]')).not.toBeNull();
    area.scrollTop = 120;
    fireEvent.scroll(area);
    expect(marks.scrollTop).toBe(120);
  });
});

describe('a field without a height (a Chain input’s value)', () => {
  it('grows with its lines, 3 to the most rows, and keeps the native scroll', () => {
    const { container, rerender } = render(field(lines(1)));
    const area = () => container.querySelector('textarea') as HTMLTextAreaElement;
    expect(area().getAttribute('rows')).toBe('3');
    rerender(field(lines(7)));
    expect(area().getAttribute('rows')).toBe('7');
    rerender(field(lines(30)));
    expect(area().getAttribute('rows')).toBe('12');
    expect(container.querySelector('[data-flexy-scrollbar]')).toBeNull();
    expect(area().parentElement?.style.height).toBe('');
  });
});
