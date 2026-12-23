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

describe('fitted to its container', () => {
  it.each([
    [280, 32, 8],
    [348, 32, 8],
    [349, 32, 16],
    [480, 32, 16],
    [684, 32, 16],
    [685, 32, 32],
    [900, 32, 32],
    [280, 1024, 8],
    [444, 1024, 8],
    [445, 1024, 16],
    [876, 1024, 16],
    [877, 1024, 32],
    [280, 8, 8],
    [900, 8, 8],
    [900, 16, 16],
  ] as const)('at %d px, %d bits are %d a row, and none is wider', (width, bits, aRow) => {
    const layout = computeBitsMapperLayout(bits, width, true);
    expect([layout.bitsPerRow, layout.rows]).toEqual([aRow, bits / aRow]);
    expect(getBitsMapperCanvasSize(layout).width).toBeLessThanOrEqual(width);
  });

  it('on a node there are 16 a row at most, whatever the width', () => {
    for (const width of [280, 480, 900])
      expect(computeBitsMapperLayout(1024, width).bitsPerRow).toBe(16);
  });
});
