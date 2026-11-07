import {
  clearCharWidthRatios,
  compactNumberDisplayBits,
  determineOptimalSignAndResolution,
  getFontSize,
  getWidthFromBits,
  measureCharWidthRatio,
} from './utils';

describe('compactNumberDisplayBits', () => {
  it('without a display width: the auto width', () => {
    expect(compactNumberDisplayBits(8)).toBe(8);
    expect(compactNumberDisplayBits(64)).toBe(64);
  });

  it('a wider display width wins (a Number holding 0x56 at 16 bits shows 16)', () => {
    const auto = determineOptimalSignAndResolution(0x56n).resolution;
    expect(auto).toBe(8);
    expect(compactNumberDisplayBits(auto, 16)).toBe(16);
    // Top bits toggled off: 0 at 16 bits
    expect(compactNumberDisplayBits(determineOptimalSignAndResolution(0n).resolution, 16)).toBe(16);
    expect(compactNumberDisplayBits(8, 1024)).toBe(1024);
  });

  it('the same width: unchanged', () => {
    expect(compactNumberDisplayBits(32, 32)).toBe(32);
  });

  it('never narrower than the value needs', () => {
    expect(compactNumberDisplayBits(32, 16)).toBe(32);
  });
});

describe('getFontSize', () => {
  // A 32-bit Number's binary row and float row, and a 16-bit Number's binary row (task 89)
  const bin32 = '11000000010010010000111111011011';
  const float32 = '-3.14159274101257324218';
  const bin16 = '1100001001001000';
  const w32 = getWidthFromBits(32);
  const w16 = getWidthFromBits(16);
  /** The width the text takes at `rem` with glyphs of `ratio` em, in px (root 16px) */
  const textWidth = (str: string, rem: number, ratio: number) => str.length * rem * 16 * ratio;
  /** The row's content box: its width less padding (16) and border (2) */
  const content = (width: number) => width - 18;

  beforeAll(() => {
    document.documentElement.style.fontSize = '16px';
  });
  afterAll(() => {
    document.documentElement.style.fontSize = '';
  });

  it('without a measurement: the 4.1.0 size (glyphs of 0.6 em)', () => {
    expect(getFontSize(bin32, w32, undefined)).toBeCloseTo(304 / (32 * 16 * 0.6), 10);
    expect(getFontSize(float32, w32, undefined)).toBeCloseTo(304 / (23 * 16 * 0.6), 10);
    expect(getFontSize(bin16, w16, undefined)).toBeCloseTo(144 / (16 * 16 * 0.6), 10);
  });

  it('jsdom has no layout: the default measurement falls back to the 4.1.0 size', () => {
    expect(measureCharWidthRatio()).toBeUndefined();
    expect(getFontSize(bin32, w32)).toBe(getFontSize(bin32, w32, undefined));
  });

  it('a wider font (DejaVu Sans Mono, 0.602 em) gets a smaller size that fits the row', () => {
    const dejavu = 1233 / 2048;
    for (const [str, width] of [
      [bin32, w32],
      [float32, w32],
      [bin16, w16],
    ] as const) {
      const size = getFontSize(str, width, dejavu);
      expect(size).toBeLessThan(getFontSize(str, width, undefined));
      expect(textWidth(str, size, dejavu)).toBeLessThanOrEqual(content(width));
      // The 4.1.0 size overflowed: the row wrapped before its last digit
      expect(textWidth(str, getFontSize(str, width, undefined), dejavu)).toBeGreaterThan(
        content(width)
      );
    }
  });

  it('a narrower font (Consolas, 0.55 em) keeps the 4.1.0 size', () => {
    const consolas = 1126 / 2048;
    for (const [str, width] of [
      [bin32, w32],
      [float32, w32],
      [bin16, w16],
    ] as const) {
      expect(getFontSize(str, width, consolas)).toBe(getFontSize(str, width, undefined));
    }
  });

  it('the clamp holds: 0.9 rem for text that does not fit, 1.5 rem for short text', () => {
    expect(getFontSize('1'.repeat(64), w32, 0.7)).toBe(0.9);
    expect(getFontSize('1'.repeat(64), w32, undefined)).toBe(0.9);
    expect(getFontSize('FF', w16, 0.7)).toBe(1.5);
    expect(getFontSize('FF', w16, undefined)).toBe(1.5);
    expect(getFontSize('', w16, 0.7)).toBe(1.5);
  });
});

describe('measureCharWidthRatio', () => {
  const offsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  let measured: number;

  beforeEach(() => {
    clearCharWidthRatios();
    measured = 0;
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        // The hidden span: its text at 100px with glyphs of 0.602 em
        measured++;
        return (this.textContent?.length ?? 0) * 60.2;
      },
    });
  });
  afterEach(() => {
    if (offsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidth);
    clearCharWidthRatios();
  });

  it('measures the glyph width in em, once per font, and leaves nothing in the document', () => {
    const children = document.body.childElementCount;
    expect(measureCharWidthRatio()).toBeCloseTo(0.602, 10);
    expect(measureCharWidthRatio()).toBeCloseTo(0.602, 10);
    expect(measured).toBe(1);
    measureCharWidthRatio('monospace', 'normal');
    expect(measured).toBe(2);
    expect(document.body.childElementCount).toBe(children);
  });
});
