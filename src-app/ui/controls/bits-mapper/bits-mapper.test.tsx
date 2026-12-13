import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { BitsMapper, computeBitsMapperLayout, getBitsMapperCanvasSize } from './bits-mapper';

/** The container's width when it isn't laid out */
const CONTAINER = 360;

beforeEach(() => {
  window.matchMedia ??= (() => ({
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => jest.restoreAllMocks());

describe('the bit under the pointer', () => {
  it.each([
    [8, 1],
    [8, 0.68],
    [32, 0.68],
    [128, 1.7],
  ] as const)('%d bits at a zoom of %d', (bits, zoom) => {
    const onBitToggle = jest.fn();
    render(<BitsMapper bits={bits} intValue={0n} onBitToggle={onBitToggle} />);
    const canvas = screen.getByRole('application');
    const layout = computeBitsMapperLayout(bits, CONTAINER);
    const size = getBitsMapperCanvasSize(layout);
    const left = 100;
    const top = 50;
    jest
      .spyOn(canvas, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(left, top, size.width * zoom, size.height * zoom));

    const { padding, dotSize, spacing, rowHeight, rowSpacing, bitsPerRow } = layout;
    for (let i = 0; i < bits; i++) {
      const x = padding + (i % bitsPerRow) * (dotSize + spacing) + dotSize / 2;
      const y = padding + Math.floor(i / bitsPerRow) * (rowHeight + rowSpacing) + rowHeight / 2;
      fireEvent(
        canvas,
        new MouseEvent('pointerdown', {
          bubbles: true,
          clientX: left + x * zoom,
          clientY: top + y * zoom,
        })
      );
    }
    expect(onBitToggle.mock.calls.map(([bit]) => bit)).toEqual(
      Array.from({ length: bits }, (_, i) => bits - 1 - i)
    );
  });
});
