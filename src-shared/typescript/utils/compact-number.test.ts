import { compactNumberDisplayBits, determineOptimalSignAndResolution } from './compact-number';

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
