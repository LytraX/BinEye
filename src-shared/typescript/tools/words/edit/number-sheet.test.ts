import { BitInt } from '@shared/tools/words/bitint';
import { ColorRGBAByteIndexBE } from '@shared/domain/colors';
import { NumberSheetV2, Resolution, normalizeNumberDefinitions } from '@shared/format/words';
import { BitIntResolution } from '@shared/domain/blocks';
import { createNumberSheet } from './sheets';
import {
  applyWordOperation,
  colorOf,
  isSigned,
  mergeLowBits,
  numberSheetHasContent,
  setColor,
  setColorPart,
  setNumberDefinitions,
  setNumberDefinitionVisible,
  setNumberFormats,
  setNumberResolution,
  setNumberSigns,
  setNumberValue,
  setWord,
  toggleBit,
  toggleSign,
  WordOperation,
  wordOf,
} from './number-sheet';

const sheet = () => ({ ...createNumberSheet('a', 'Number A'), int: 0x1122334455667788n });

it('recognizes number values and custom settings as sheet content', () => {
  const empty = createNumberSheet('a', 'Number A');
  expect(numberSheetHasContent(empty)).toBe(false);
  expect(numberSheetHasContent(sheet())).toBe(true);
  expect(numberSheetHasContent({ ...empty, extra: { frames: [] } })).toBe(true);
  expect(numberSheetHasContent(setNumberResolution(empty, 32))).toBe(true);
  expect(numberSheetHasContent(setNumberSigns(empty, { '0:64': true }))).toBe(true);
  expect(numberSheetHasContent(setNumberFormats(empty, []))).toBe(true);
  expect(numberSheetHasContent(setNumberDefinitionVisible(empty, 'integer', 8, false))).toBe(true);
});

/** A sheet at `resolution` with a value that has every kind of byte (top bits set too) */
function sheetAt(resolution: Resolution, signMap: Record<string, boolean> = {}): NumberSheetV2 {
  let int = 0n;
  for (let i = 0; i < resolution / 8; i++) {
    int |= BigInt((i * 0x9d + 0xa5) & 0xff) << BigInt(i * 8);
  }
  return {
    ...createNumberSheet('r', `N${resolution}`),
    int,
    intResolution: resolution,
    signMap,
    numberDefinitions: normalizeNumberDefinitions(resolution, []),
  };
}

/** Every word size of a resolution, and some indexes of each (all of them up to 8 words) */
function wordsOf(resolution: number): [BitIntResolution, number][] {
  const words: [BitIntResolution, number][] = [];
  for (let bits = resolution; bits >= 8; bits /= 2) {
    const count = resolution / bits;
    const indexes = count <= 8 ? [...Array(count).keys()] : [0, 1, count >> 1, count - 1];
    words.push(
      ...indexes.map(index => [bits as BitIntResolution, index] as [BitIntResolution, number])
    );
  }
  return words;
}

/** What `BitInt` gives today for `change` on the sheet's value */
function withBitInt(s: NumberSheetV2, change: (int: BitInt) => void): bigint {
  const int = new BitInt(s.int, s.intResolution);
  change(int);
  return int.getValue();
}

const RESOLUTIONS: Resolution[] = [8, 64, 1024];

describe('number sheet', () => {
  it('setNumberValue masks to the resolution; the same value changes nothing', () => {
    const s = sheet();
    expect(setNumberValue(s, -1n).int).toBe(0xffffffffffffffffn);
    expect(setNumberValue(s, 1n << 64n).int).toBe(0n);
    expect(setNumberValue(s, 0x1122334455667788n)).toBe(s);
  });

  it('setNumberResolution masks the value and rebuilds the definition rows', () => {
    const s = setNumberDefinitionVisible(sheet(), 'integer', 16, false);
    const next = setNumberResolution(s, 32);
    expect(next.int).toBe(0x55667788n);
    expect(next.intResolution).toBe(32);
    expect(next.numberDefinitions).toEqual([
      { type: 'integer', bits: 32, visible: true },
      { type: 'integer', bits: 16, visible: false },
      { type: 'integer', bits: 8, visible: true },
      { type: 'color32', bits: 32, visible: true },
    ]);
    expect(setNumberResolution(next, 32)).toBe(next);
    // Going up adds visible rows and keeps the value
    expect(setNumberResolution(next, 128)).toMatchObject({
      int: 0x55667788n,
      numberDefinitions: [
        { type: 'integer', bits: 128, visible: true },
        { type: 'integer', bits: 64, visible: true },
        { type: 'integer', bits: 32, visible: true },
        { type: 'integer', bits: 16, visible: false },
        { type: 'integer', bits: 8, visible: true },
        { type: 'color32', bits: 32, visible: true },
      ],
    });
  });

  // Moved from use-node-values.test.ts (the BitInt helper it replaces)
  it('mergeLowBits replaces only the low bits, or the whole value at the resolution', () => {
    expect(mergeLowBits(0xff0000ffn, 32, 0n, 8)).toBe(0xff000000n);
    expect(mergeLowBits(0xaabbccddn, 32, 0x1234n, 8)).toBe(0xaabbcc34n);
    expect(mergeLowBits(0xff0000ffn, 32, 0x11223344n, 32)).toBe(0x11223344n);
    expect(mergeLowBits(0xff0000ffn, 32, 0x1_11223344n, 64)).toBe(0x11223344n);
    expect(mergeLowBits(0xffn, 8, 0x1234n, 32)).toBe(0x34n);
    expect(mergeLowBits(0x1122334455667788n, 64, 0n, 64)).toBe(0n);
  });

  it('setNumberSigns replaces the sign map; equal contents change nothing', () => {
    const s = setNumberSigns(sheet(), { '0:64': true });
    expect(s.signMap).toEqual({ '0:64': true });
    expect(setNumberSigns(s, { '0:64': true })).toBe(s);
    expect(setNumberSigns(s, {}).signMap).toEqual({});
  });

  it('setNumberDefinitions normalizes the rows; setNumberDefinitionVisible keeps the base row', () => {
    const s = sheet();
    expect(
      setNumberDefinitions(s, [{ type: 'float', bits: 32, visible: true }]).numberDefinitions
    ).toEqual(s.numberDefinitions);
    expect(
      setNumberDefinitions(
        s,
        s.numberDefinitions.map(d => ({ ...d }))
      )
    ).toBe(s);
    expect(setNumberDefinitionVisible(s, 'integer', 64, false)).toBe(s);
    expect(setNumberDefinitionVisible(s, 'color32', 32, false).numberDefinitions[4]).toEqual({
      type: 'color32',
      bits: 32,
      visible: false,
    });
  });

  describe('words, the same as BitInt', () => {
    it.each(RESOLUTIONS)('wordOf and setWord at %i bits', resolution => {
      const s = sheetAt(resolution);
      for (const [bits, index] of wordsOf(resolution)) {
        expect(wordOf(s.int, bits, index)).toBe(
          new BitInt(s.int, resolution).getWordOf(index, bits)
        );
        for (const word of [0n, 1n, (1n << BigInt(bits)) - 1n, 1n << BigInt(bits)]) {
          expect(setWord(s, bits, index, word).int).toBe(
            withBitInt(s, int => int.setWordOf(index, bits, word))
          );
        }
      }
    });

    it.each(RESOLUTIONS)('toggleBit at %i bits', resolution => {
      const s = sheetAt(resolution);
      for (const [bits, index] of wordsOf(resolution)) {
        for (const bit of [0, bits >> 1, bits - 1]) {
          expect(toggleBit(s, bits, index, bit).int).toBe(
            withBitInt(s, int => int.toggleBitInWord(index, bits, bit))
          );
        }
      }
    });

    const BIT_INT_OPS: Record<
      Exclude<WordOperation, 'random'>,
      (int: BitInt, i: number, bits: number) => void
    > = {
      none: (int, i, bits) => int.setWordOf(i, bits, 0n),
      // What the "all" button writes (no floating point, so it works at 1024 bits)
      all: (int, i, bits) => int.setWordOf(i, bits, (1n << BigInt(bits)) - 1n),
      'bitwise-not': (int, i, bits) => int.bitwiseNotWord(i, bits),
      'shift-left': (int, i, bits) => int.shiftWordLeft(i, bits, 1),
      // Signed words only (below): the store passes the sign, BitInt fills with the top bit
      'shift-right': (int, i, bits) => int.shiftWordRight(i, bits, true, 1),
      'shift-right-unsigned': (int, i, bits) => int.shiftWordRightUnsigned(i, bits, 1),
    };

    it.each(RESOLUTIONS)('applyWordOperation at %i bits (signed words for >>)', resolution => {
      for (const [bits, index] of wordsOf(resolution)) {
        const signed = sheetAt(resolution, { [`${index}:${bits}`]: true });
        for (const [op, apply] of Object.entries(BIT_INT_OPS)) {
          expect([op, applyWordOperation(signed, bits, index, op as WordOperation).int]).toEqual([
            op,
            withBitInt(signed, int => apply(int, index, bits)),
          ]);
        }
        // Random: the given bits, written like setWordOf
        const random = (n: number) => (1n << BigInt(n - 1)) | 5n;
        expect(applyWordOperation(signed, bits, index, 'random', random).int).toBe(
          withBitInt(signed, int => int.setWordOf(index, bits, random(bits)))
        );
      }
    });

    it.each(RESOLUTIONS)('>> on an unsigned word is logical (Q3) at %i bits', resolution => {
      const s = sheetAt(resolution, { '0:8': false });
      for (const [bits, index] of wordsOf(resolution)) {
        expect(applyWordOperation(s, bits, index, 'shift-right').int).toBe(
          withBitInt(s, int => int.shiftWordRightUnsigned(index, bits, 1))
        );
      }
      // A word with its top bit set: BitInt's >> filled with 1s, now it fills with 0
      const top = setWord(s, 8, 0, 0x80n);
      expect(wordOf(applyWordOperation(top, 8, 0, 'shift-right').int, 8, 0)).toBe(0x40n);
      expect(withBitInt(top, int => int.shiftWordRight(0, 8, false, 1)) & 0xffn).toBe(0xc0n);
      expect(wordOf(applyWordOperation(toggleSign(top, 8, 0), 8, 0, 'shift-right').int, 8, 0)).toBe(
        0xc0n
      );
    });

    it('"all" fills the 1024-bit word', () => {
      const s = sheetAt(1024);
      expect(applyWordOperation(s, 1024, 0, 'all').int).toBe((1n << 1024n) - 1n);
    });

    it('a word outside the resolution changes nothing', () => {
      const s = sheetAt(64);
      expect(setWord(s, 8, 8, 1n)).toBe(s);
      expect(setWord(s, 128, 0, 1n)).toBe(s);
      expect(toggleBit(s, 8, 0, 8)).toBe(s);
      expect(applyWordOperation(s, 32, 2, 'all')).toBe(s);
      expect(toggleSign(s, 16, 4)).toBe(s);
      expect(setColorPart(s, 2, 0, 1)).toBe(s);
      // Writing the same word keeps the sheet
      expect(setWord(s, 8, 0, wordOf(s.int, 8, 0))).toBe(s);
    });
  });

  describe('colours, the same as BitInt', () => {
    it.each([64, 1024] as Resolution[])(
      'colorOf, setColorPart, setColor at %i bits',
      resolution => {
        const s = sheetAt(resolution);
        const count = resolution / 32;
        for (const index of [0, 1, count - 1]) {
          const rgba = new BitInt(s.int, resolution).getColor32RGBA(index);
          const color = colorOf(s.int, index);
          expect([color & 0xff, (color >>> 8) & 0xff, (color >>> 16) & 0xff, color >>> 24]).toEqual(
            [rgba.r, rgba.g, rgba.b, rgba.a]
          );
          for (const part of [0, 1, 2, 3] as ColorRGBAByteIndexBE[]) {
            expect(setColorPart(s, index, part, 0x3c).int).toBe(
              withBitInt(s, int => int.setColor32PartValue(index, part, 0x3c))
            );
          }
          const next = { r: 1, g: 0x80, b: 0xff, a: 7 };
          expect(setColor(s, index, next, true).int).toBe(
            withBitInt(s, int => int.setColor32RGBA(index, next))
          );
          expect(setColor(s, index, next, false).int).toBe(
            withBitInt(s, int => int.setColor32RGB(index, next))
          );
        }
      }
    );
  });

  it('toggleSign flips one word and keeps the entry; other words keep theirs', () => {
    const s = sheetAt(64);
    const signed = toggleSign(s, 64, 0);
    expect(signed.signMap).toEqual({ '0:64': true });
    expect([isSigned(signed, 64, 0), isSigned(signed, 32, 1)]).toEqual([true, false]);
    expect(toggleSign(signed, 64, 0).signMap).toEqual({ '0:64': false });
    expect(toggleSign(toggleSign(signed, 32, 1), 64, 0).signMap).toEqual({
      '0:64': false,
      '1:32': true,
    });
  });

  it('setNumberResolution drops the signs of words that no longer exist (Q2)', () => {
    const s = setNumberSigns(sheetAt(64), {
      '0:64': true,
      '1:32': false,
      '0:32': true,
      '7:8': true,
      '3:8': true,
      bogus: true,
    });
    const down = setNumberResolution(s, 32);
    expect(down.signMap).toEqual({ '0:32': true, '3:8': true });
    // Growing again doesn't bring them back, and keeps those that exist
    expect(setNumberResolution(down, 1024).signMap).toEqual({ '0:32': true, '3:8': true });
    // Growing keeps the same object when every sign still exists
    expect(setNumberResolution(down, 64).signMap).toBe(down.signMap);
  });

  it('setNumberFormats sets or removes converters', () => {
    const s = setNumberFormats(sheet(), ['A2', 'A16']);
    expect(s.converters).toEqual(['A2', 'A16']);
    expect(setNumberFormats(s, ['A2', 'A16'])).toBe(s);
    const removed = setNumberFormats(s, undefined);
    expect(removed).not.toHaveProperty('converters');
    expect(setNumberFormats(removed, undefined)).toBe(removed);
    expect(setNumberFormats(removed, []).converters).toEqual([]);
  });
});
