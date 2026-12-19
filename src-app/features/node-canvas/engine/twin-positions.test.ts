import { spreadAroundTitle } from '@shared/domain/twin-places';

const HIT = 18;
const GLYPH = 12;
const BUTTON = 24;

/** The sockets' glyphs, [left, right] each */
const glyphs = (positions: number[] | null) =>
  (positions ?? []).map(x => [x - GLYPH / 2, x + GLYPH / 2]);

describe('the top twins beside the title', () => {
  it('stand between the header’s buttons and the title when they fit there', () => {
    // A narrow node with a long title: one input, 17 px free between the button and the title
    const [[left, right]] = glyphs(spreadAroundTitle(1, 202, 41, 120, HIT, BUTTON));
    expect(left).toBeGreaterThanOrEqual(BUTTON);
    expect(right).toBeLessThanOrEqual(41);

    // Six inputs on both sides of a short title
    const six = glyphs(spreadAroundTitle(6, 360, 165, 30, HIT, BUTTON));
    expect(six).toHaveLength(6);
    for (const [l, r] of six) {
      expect(l).toBeGreaterThanOrEqual(BUTTON);
      expect(r).toBeLessThanOrEqual(360 - BUTTON);
      expect(r <= 165 || l >= 195).toBe(true);
    }
  });

  it('take the whole edge beside the title when the buttons leave too little', () => {
    const four = spreadAroundTitle(4, 210, 35, 140, HIT, BUTTON);
    expect(four).toEqual(spreadAroundTitle(4, 210, 35, 140, HIT));
    for (const [l, r] of glyphs(four)) expect(r <= 35 || l >= 175).toBe(true);
  });

  it('are null when the title leaves no room', () => {
    expect(spreadAroundTitle(1, 100, 5, 90, HIT, BUTTON)).toBeNull();
  });
});
