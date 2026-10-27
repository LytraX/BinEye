import { createNumberSheet } from './sheets';
import {
  mergeLowBits,
  setNumberDefinitions,
  setNumberDefinitionVisible,
  setNumberFormats,
  setNumberResolution,
  setNumberSigns,
  setNumberValue,
} from './number-sheet';

const sheet = () => ({ ...createNumberSheet('a', 'Number A'), int: 0x1122334455667788n });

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
