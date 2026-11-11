/**
 * A Number's sign and width after an edit of one of its rows (task 84): the sign chip, a decimal,
 * a format row's pattern, a word at the current width.
 */
import { Resolution } from '@shared/format/document';
import { integerSignAdjust } from '@utils/integer/convert';
import { numberMonitorRows } from '@/words/ui/monitors/number-monitor/number-monitor-rows';
import { numberNodeEntry, NumberNodeEntryState } from './number/entry';

const WIDTHS: Resolution[] = [8, 16, 64, 1024];

const state = (int: bigint, intResolution: Resolution, signed: boolean): NumberNodeEntryState => ({
  int,
  intResolution,
  signed,
});

/** The value a state reads: its bits, read signed or not */
const read = ({ int, intResolution, signed }: NumberNodeEntryState) =>
  integerSignAdjust({ value: int, bits: intResolution, signed });

const top = (bits: number) => 1n << BigInt(bits - 1);
const maxUnsigned = (bits: number) => (1n << BigInt(bits)) - 1n;
const maxSigned = (bits: number) => top(bits) - 1n;

describe('numberNodeEntry: the sign chip', () => {
  it('changes only the flag: same bits, same width', () => {
    expect(numberNodeEntry(state(0x80n, 8, false), { kind: 'sign', signed: true })).toEqual(
      state(0x80n, 8, true)
    );
    expect(read(state(0x80n, 8, true))).toBe(-128n);
    expect(read(state(0x80n, 8, false))).toBe(128n);

    for (const bits of WIDTHS) {
      for (const int of [0n, top(bits), maxUnsigned(bits), maxSigned(bits)]) {
        for (const signed of [false, true]) {
          const toggled = numberNodeEntry(state(int, bits, signed), {
            kind: 'sign',
            signed: !signed,
          });
          expect(toggled).toEqual(state(int, bits, !signed));
          // Toggled back: where it started
          expect(numberNodeEntry(toggled, { kind: 'sign', signed })).toEqual(
            state(int, bits, signed)
          );
        }
      }
    }
  });

  it('reads the top bit set as the most negative value when signed, as 2^(n-1) when not', () => {
    for (const bits of WIDTHS) {
      const signed = numberNodeEntry(state(top(bits), bits, false), { kind: 'sign', signed: true });
      expect(read(signed)).toBe(-top(bits));
      const unsigned = numberNodeEntry(signed, { kind: 'sign', signed: false });
      expect(read(unsigned)).toBe(top(bits));
    }
  });
});

describe('numberNodeEntry: a decimal', () => {
  it('a negative value makes the Number signed, in the smallest width that holds it', () => {
    expect(numberNodeEntry(state(0n, 8, false), { kind: 'decimal', value: -5n })).toEqual(
      state(0xfbn, 8, true)
    );
    expect(numberNodeEntry(state(0n, 64, false), { kind: 'decimal', value: -1n })).toEqual(
      state(0xffn, 8, true)
    );
    for (const bits of WIDTHS) {
      // The most negative value of a width fits it; one below needs the next width
      const min = numberNodeEntry(state(0n, 8, false), { kind: 'decimal', value: -top(bits) });
      expect(min).toEqual(state(top(bits), bits, true));
      expect(read(min)).toBe(-top(bits));
      if (bits < 1024) {
        const below = numberNodeEntry(state(0n, 8, false), {
          kind: 'decimal',
          value: -top(bits) - 1n,
        });
        expect(below.intResolution).toBe(bits * 2);
        expect(below.signed).toBe(true);
        expect(read(below)).toBe(-top(bits) - 1n);
      }
    }
  });

  it('a non-negative value keeps the flag: signed 200 needs 16 bits, unsigned 200 fits 8', () => {
    expect(numberNodeEntry(state(0xfbn, 8, true), { kind: 'decimal', value: 200n })).toEqual(
      state(200n, 16, true)
    );
    expect(numberNodeEntry(state(0n, 8, false), { kind: 'decimal', value: 200n })).toEqual(
      state(200n, 8, false)
    );
  });

  it('the largest value of each width, read the stored way, keeps that width; one more grows it', () => {
    for (const bits of WIDTHS) {
      for (const signed of [false, true]) {
        const max = signed ? maxSigned(bits) : maxUnsigned(bits);
        // Typed into a wider Number, so the width shrinks to the one that holds it
        const typed = numberNodeEntry(state(0n, 1024, signed), { kind: 'decimal', value: max });
        expect(typed).toEqual(state(max, bits, signed));
        expect(read(typed)).toBe(max);
        if (bits < 1024) {
          const over = numberNodeEntry(state(0n, 8, signed), { kind: 'decimal', value: max + 1n });
          expect(over).toEqual(state(max + 1n, (bits * 2) as Resolution, signed));
        }
      }
    }
  });

  it('0 keeps the flag, at 8 bits whatever the width was', () => {
    for (const bits of WIDTHS) {
      for (const signed of [false, true]) {
        expect(
          numberNodeEntry(state(top(bits), bits, signed), { kind: 'decimal', value: 0n })
        ).toEqual(state(0n, 8, signed));
      }
    }
  });

  it('a value no signed width holds is stored unsigned at 1024 bits', () => {
    expect(numberNodeEntry(state(0n, 8, true), { kind: 'decimal', value: top(1024) })).toEqual(
      state(top(1024), 1024, false)
    );
    expect(
      numberNodeEntry(state(0n, 8, true), { kind: 'decimal', value: maxUnsigned(1024) })
    ).toEqual(state(maxUnsigned(1024), 1024, false));
  });
});

describe('numberNodeEntry: a format row pattern', () => {
  it('0x80 is 8 bits and keeps the flag: unsigned 128, signed -128', () => {
    const unsigned = numberNodeEntry(state(0n, 64, false), { kind: 'pattern', value: 0x80n });
    expect(unsigned).toEqual(state(0x80n, 8, false));
    expect(read(unsigned)).toBe(128n);
    const signed = numberNodeEntry(state(0n, 64, true), { kind: 'pattern', value: 0x80n });
    expect(signed).toEqual(state(0x80n, 8, true));
    expect(read(signed)).toBe(-128n);
  });

  it('takes the smallest width that holds the bits: the top bit of a width, its largest pattern', () => {
    for (const bits of WIDTHS) {
      for (const signed of [false, true]) {
        for (const value of [top(bits), maxUnsigned(bits)]) {
          // From a narrower and from a wider Number
          for (const from of [8, 1024] as Resolution[]) {
            const entered = numberNodeEntry(state(0n, from, signed), { kind: 'pattern', value });
            expect(entered).toEqual(state(value, bits, signed));
          }
        }
        expect(
          read(numberNodeEntry(state(0n, 8, signed), { kind: 'pattern', value: top(bits) }))
        ).toBe(signed ? -top(bits) : top(bits));
      }
    }
  });

  it('0 is 8 bits and keeps the flag', () => {
    for (const bits of WIDTHS) {
      for (const signed of [false, true]) {
        expect(
          numberNodeEntry(state(top(bits), bits, signed), { kind: 'pattern', value: 0n })
        ).toEqual(state(0n, 8, signed));
      }
    }
  });
});

describe('numberNodeEntry: a word at the current width', () => {
  it('keeps the flag and the width (the FLOAT row, the bit strip)', () => {
    for (const bits of WIDTHS) {
      for (const signed of [false, true]) {
        for (const value of [0n, 1n, top(bits), maxUnsigned(bits)]) {
          expect(numberNodeEntry(state(top(bits), bits, signed), { kind: 'word', value })).toEqual(
            state(value, bits, signed)
          );
        }
      }
    }
    // 1.5 as a 32-bit float
    expect(numberNodeEntry(state(0n, 32, true), { kind: 'word', value: 0x3fc00000n })).toEqual(
      state(0x3fc00000n, 32, true)
    );
  });

  it('keeps only the bits of the width', () => {
    expect(numberNodeEntry(state(0n, 8, false), { kind: 'word', value: 0x1ffn })).toEqual(
      state(0xffn, 8, false)
    );
  });
});

describe("a Number's rows", () => {
  it('the decimal row, then each format it can show, in the stored order; unknown ones skipped', () => {
    const rows = numberMonitorRows(['A16', 'B99', 'FLOAT', 'ascii65', 'BF16', 'E5M2', 'A2'], true);
    expect(rows.map(row => row.key)).toEqual(['decimal', 'A16', 'FLOAT', 'A2']);
    expect(rows[0]).toMatchObject({ decimal: true, signed: true, showSign: true });
    expect(rows.slice(1).every(row => !row.showSign && row.showBase && !row.showBits)).toBe(true);
    // No formats: the decimal row only
    expect(numberMonitorRows([], false).map(row => row.key)).toEqual(['decimal']);
  });
});
