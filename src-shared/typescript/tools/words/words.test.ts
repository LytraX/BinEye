import {
  color32Of,
  getColor32,
  getWord,
  notWord,
  putColor32,
  putColor32Part,
  putWord,
  randomBits,
  rgbaOf,
  shiftWordLeft,
  shiftWordRightArithmetic,
  shiftWordRightLogical,
  wordMask,
} from './words';

const ALL_1024 = (1n << 1024n) - 1n;

describe('words', () => {
  it('wordMask works at 1024 bits', () => {
    expect(wordMask(8)).toBe(0xffn);
    expect(wordMask(1024)).toBe(ALL_1024);
  });

  it('getWord / putWord', () => {
    expect(getWord(0x12345678n, 8, 0)).toBe(0x78n);
    expect(getWord(0x12345678n, 8, 3)).toBe(0x12n);
    expect(getWord(0x12345678n, 16, 1)).toBe(0x1234n);
    expect(putWord(0x12345678n, 8, 1, 0xabn)).toBe(0x1234ab78n);
    // The word is masked; other bits are kept
    expect(putWord(0x12345678n, 8, 1, 0x1abn)).toBe(0x1234ab78n);
    expect(putWord(0n, 1024, 0, -1n)).toBe(ALL_1024);
    expect(putWord(ALL_1024, 512, 1, 0n)).toBe(wordMask(512));
  });

  it('shifts and not', () => {
    expect(shiftWordLeft(0x81n, 8)).toBe(0x02n);
    expect(shiftWordRightArithmetic(0x80n, 8)).toBe(0xc0n);
    expect(shiftWordRightArithmetic(0x40n, 8)).toBe(0x20n);
    expect(shiftWordRightLogical(0x80n)).toBe(0x40n);
    expect(notWord(0x0fn, 8)).toBe(0xf0n);
    expect(shiftWordRightArithmetic(1n << 1023n, 1024)).toBe(3n << 1022n);
    expect(notWord(0n, 1024)).toBe(ALL_1024);
  });

  it('randomBits stays within the width', () => {
    for (const bits of [8, 32, 33, 64, 1024]) {
      const value = randomBits(bits);
      expect(value >= 0n && value <= wordMask(bits)).toBe(true);
    }
  });

  it('colours: R in bits 0-7, A in 24-31', () => {
    const value = 0xaabbccdd_11223344n;
    expect(getColor32(value, 0)).toBe(0x11223344);
    expect(getColor32(value, 1)).toBe(0xaabbccdd);
    expect(rgbaOf(0xaabbccdd)).toEqual({ r: 0xdd, g: 0xcc, b: 0xbb, a: 0xaa, alpha: 0xaa / 255 });
    expect(color32Of({ r: 0xdd, g: 0xcc, b: 0xbb, a: 0xaa })).toBe(0xaabbccdd);
    expect(putColor32Part(value, 1, 0, 0x01)).toBe(0xaabbcc01_11223344n);
    expect(putColor32Part(value, 0, 3, 0xff)).toBe(0xaabbccdd_ff223344n);
    expect(putColor32(value, 1, { r: 1, g: 2, b: 3, a: 4 }, true)).toBe(0x04030201_11223344n);
    // Without alpha the colour's own alpha byte stays
    expect(putColor32(value, 1, { r: 1, g: 2, b: 3, a: 4 }, false)).toBe(0xaa030201_11223344n);
  });
});
