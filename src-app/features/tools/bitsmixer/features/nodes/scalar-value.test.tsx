import '@i18n';
import { render } from '@testing-library/react';
import i18n from 'i18next';
import { FALLBACK_CHAR_WIDTH_RATIO as RATIO } from '@ui/controls/compact-number/shared/utils';
import {
  ScalarCopy,
  ScalarInView,
  SCALAR_LINE,
  SCALAR_MAX_PX,
  SCALAR_MIN_PX,
  SCALAR_PAD,
  scalarCopyText,
  scalarLayout,
} from './scalar-value';

// Task 133 fix 1: a number or a bool in a Hex or Text view is shown large, as large as fits the
// view, within [14, 48] px; a long value at the floor wraps by characters, and past the view's
// lines it is cut with an ellipsis and its full text on hover. Nothing overflows.
const float = (x: number) => {
  const b = new Uint8Array(12);
  b.set([1, 1, 64, 0]);
  new DataView(b.buffer).setFloat64(4, x, true);
  return b;
};
/** -2^1023: the smallest 1024-bit signed integer (309 characters) */
const wide = () => {
  const b = new Uint8Array(4 + 128);
  b.set([0, 1, 0, 4]);
  b[4 + 127] = 0x80;
  return b;
};
const fits = (chars: number, w: number, h: number) => {
  const l = scalarLayout(chars, w, h, RATIO);
  const perLine = Math.floor((w - 2 * SCALAR_PAD) / (l.fontSize * RATIO));
  expect(Math.min(chars, perLine) * l.fontSize * RATIO).toBeLessThanOrEqual(w - 2 * SCALAR_PAD);
  expect(l.lines * l.fontSize * SCALAR_LINE).toBeLessThanOrEqual(h);
  return l;
};

describe('a single value in a Hex or Text view', () => {
  it('is large when it is short, within the range', () => {
    const l = fits(5, 700, 380);
    expect(l).toEqual({ fontSize: SCALAR_MAX_PX, lines: 1, maxLines: l.maxLines, cut: false });
    // A narrower view: smaller, still one line
    const n = fits(5, 160, 380);
    expect(n.fontSize).toBeLessThan(SCALAR_MAX_PX);
    expect(n.fontSize).toBeGreaterThanOrEqual(SCALAR_MIN_PX);
    expect(n.lines).toBe(1);
    // A low view: as high as fits
    expect(fits(5, 700, 60).fontSize).toBeLessThan(SCALAR_MAX_PX);
  });

  it('puts a 1024-bit integer at the floor, wrapped by characters, inside the view', () => {
    const l = fits(309, 700, 380);
    expect(l.fontSize).toBe(SCALAR_MIN_PX);
    expect(l.lines).toBeGreaterThan(1);
    expect(l.cut).toBe(false);
  });

  it('cuts a value past the view’s lines, never overflowing it', () => {
    const l = fits(309, 300, 90);
    expect(l.fontSize).toBe(SCALAR_MIN_PX);
    expect(l.cut).toBe(true);
    expect(l.lines).toBe(l.maxLines);
  });

  it('draws the value and its kind, and copies the value as shown', () => {
    const t = i18n.t.bind(i18n);
    const { container } = render(
      <>
        <ScalarInView type="number" bytes={float(49.95)} width={700} height={380} loading="…" />
        <ScalarInView
          type="bool"
          bytes={new Uint8Array([1])}
          width={700}
          height={380}
          loading="…"
        />
        <ScalarInView type="number" bytes={wide()} width={700} height={380} loading="…" />
        <ScalarCopy type="number" bytes={float(49.95)} />
      </>
    );
    const views = [...container.querySelectorAll('[data-bm-scalar-view]')];
    const value = (i: number) => views[i].querySelector('[data-bm-scalar-line]')?.textContent;
    const kind = (i: number) => views[i].querySelector('[data-bm-scalar-kind]')?.textContent;
    expect(value(0)).toBe('49.95');
    expect(kind(0)).toBe('binary64');
    expect(views[0].getAttribute('data-bm-scalar-size')).toBe(String(SCALAR_MAX_PX));
    expect(value(1)).toBe('true');
    expect(kind(1)).toBe('bool');
    expect(value(2)).toBe((-(2n ** 1023n)).toString());
    expect(views[2].getAttribute('data-bm-scalar-size')).toBe(String(SCALAR_MIN_PX));
    expect(scalarCopyText(t, 'number', float(49.95))).toBe('49.95');
    expect(scalarCopyText(t, 'bool', new Uint8Array([0]))).toBe('false');
    const copy = container.querySelector('[data-bm-scalar-copy]') as HTMLButtonElement;
    expect(copy.disabled).toBe(false);
  });
});
