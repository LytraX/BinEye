import {
  adaptedInteger,
  floatPattern,
  floatText,
  integerPattern,
  integerText,
  isFloatText,
  numberInputHex,
  toFloatText,
  toIntegerText,
  type InputBits,
} from '@shared/tools/bitsmixer/projection/number-input';

// The Number input's value, as the engine reads it (ENGINE.md, "The number value")

describe("the Number input's value", () => {
  it('an integer at its width and reading; a signed value may be positive', () => {
    expect(numberInputHex({ text: '5', bits: 16, signed: true, widthChosen: true })).toBe(
      '000310000500'
    );
    expect(numberInputHex({ text: '5', bits: 16, signed: true })).toBe('0000080005');
    expect(numberInputHex({ text: '1000', bits: 8, signed: false })).toBe('00001000e803');
    expect(numberInputHex({ text: '5', bits: 8, signed: false })).toBe('0000080005');
    expect(numberInputHex({ text: '-1', bits: 8, signed: true })).toBe('00010800ff');
    expect(numberInputHex({ text: '255', bits: 8, signed: false })).toBe('00000800ff');
  });

  it('a float as binary64', () => {
    expect(isFloatText('0.5')).toBe(true);
    expect(isFloatText('-12')).toBe(false);
    expect(numberInputHex({ text: '1.5', bits: 64, signed: false })).toBe(
      '01014000000000000000f83f'
    );
  });

  it('writes the width flag only after an explicit width choice', () => {
    expect(adaptedInteger(256n)).toEqual({ bits: 16, signed: false });
    expect(adaptedInteger(-128n)).toEqual({ bits: 8, signed: true });
    expect(adaptedInteger(-129n)).toEqual({ bits: 16, signed: true });
    const reading = { text: '-129', ...adaptedInteger(-129n) };
    expect(numberInputHex(reading)).toBe('000110007fff');
    expect(numberInputHex({ ...reading, widthChosen: true })).toBe('000310007fff');
  });

  it('keeps an integer in text by its reading, and a whole float a float', () => {
    expect(integerText(0xffn, 8, true)).toBe('-1');
    expect(integerText(0xffn, 8, false)).toBe('255');
    expect(integerPattern({ text: '-1', bits: 16 })).toBe(0xffffn);
    expect(floatText(floatPattern('2'))).toBe('2.0');
    expect(floatText(floatPattern('0.1'))).toBe('0.1');
    expect(isFloatText(floatText(floatPattern('1e300')))).toBe(true);
  });

  it('reads every integer form a number constant takes as an integer, its sign apart', () => {
    /** The engine's integer value: kind 0, the reading, the width, the pattern little-endian */
    const integer = (value: bigint, bits: number, signed: boolean) => {
      let p = BigInt.asUintN(bits, value);
      const bytes = [0, signed ? 1 : 0, bits & 0xff, bits >> 8];
      for (let i = 0; i < bits / 8; i++, p >>= 8n) bytes.push(Number(p & 0xffn));
      return bytes.map(b => b.toString(16).padStart(2, '0')).join('');
    };
    const max1024 = (1n << 1024n) - 1n;
    const cases: [string, InputBits, boolean, bigint][] = [
      ['0x1F', 8, false, 31n],
      ['-0x1F', 8, true, -31n],
      ['+5', 8, false, 5n],
      ['0b101', 8, false, 5n],
      ['-0o7', 8, true, -7n],
      [(1n << 64n).toString(), 128, false, 1n << 64n],
      ['0x' + max1024.toString(16), 1024, false, max1024],
    ];
    for (const [text, bits, signed, value] of cases) {
      expect([text, isFloatText(text)]).toEqual([text, false]);
      expect([text, integerPattern({ text, bits })]).toEqual([text, BigInt.asUintN(bits, value)]);
      expect([text, integerText(integerPattern({ text, bits }), bits, signed)]).toEqual([
        text,
        value.toString(),
      ]);
      expect([text, numberInputHex({ text, bits, signed })]).toEqual([
        text,
        integer(value, bits, signed),
      ]);
    }
    // A real float stays a float
    expect(isFloatText('1.5e3')).toBe(true);
    expect(isFloatText('-0.0')).toBe(true);
  });

  it('switches a stored integer in any form to a float of the same value, and back', () => {
    const max1024 = (1n << 1024n) - 1n;
    const cases: [string, InputBits, boolean, number][] = [
      ['0x1F', 8, false, 31],
      ['-0x1F', 8, true, -31],
      ['0b101', 8, false, 5],
      ['-0o7', 8, true, -7],
      ['0x' + max1024.toString(16), 1024, false, Number(max1024)],
    ];
    for (const [text, bits, signed, value] of cases) {
      const float = toFloatText({ text, bits, signed });
      expect([text, isFloatText(float), Number(float)]).toEqual([text, true, value]);
      // Only a finite conversion can return to Integer.
      const back = toIntegerText({ text: float, bits, signed });
      expect([text, back]).toEqual([
        text,
        Number.isFinite(value) ? BigInt(value).toString() : null,
      ]);
    }
    // A decimal integer's float is the same as before: its value and `.0`
    expect(toFloatText({ text: '5', bits: 8, signed: false })).toBe('5.0');
    // The integer as the node reads it: 255 at int8 is -1
    expect(toFloatText({ text: '255', bits: 8, signed: true, widthChosen: true })).toBe('-1.0');
    expect(toFloatText({ text: '255', bits: 8, signed: true })).toBe('255.0');
    expect(toIntegerText({ text: '1000.5', bits: 8, signed: false })).toBe('1000');
    expect(toIntegerText({ text: '-2.5', bits: 8, signed: false })).toBe('-2');
    expect(toIntegerText({ text: '1000.5', bits: 8, signed: false, widthChosen: true })).toBe(
      '255'
    );
    expect(toIntegerText({ text: '-2.5', bits: 8, signed: false, widthChosen: true })).toBe('0');
  });

  it.each(['NaN', 'Infinity', '-Infinity'])('refuses to convert %s back to Integer', text => {
    expect(toIntegerText({ text, bits: 8, signed: false })).toBeNull();
    expect(toIntegerText({ text, bits: 8, signed: true, widthChosen: true })).toBeNull();
  });

  it('keeps the largest representable float integers exact in Auto', () => {
    const reading = { bits: 8, signed: false } as const;
    for (const value of [-(2 ** 1023), Number.MAX_VALUE]) {
      expect(toIntegerText({ ...reading, text: String(value) })).toBe(BigInt(value).toString());
    }
    expect(toIntegerText({ ...reading, text: String(-Number.MAX_VALUE) })).toBeNull();
    expect(toIntegerText({ ...reading, text: String(-Number.MAX_VALUE), widthChosen: true })).toBe(
      '0'
    );
  });

  it('keeps a decimal integer wider than 1024 bits an integer, wrapped as the node wraps it', () => {
    const wide = (1n << 1100n) + 0x1234n;
    const text = wide.toString();
    expect(isFloatText(text)).toBe(false);
    expect(integerPattern({ text, bits: 1024 })).toBe(BigInt.asUintN(1024, wide));
    expect(integerPattern({ text, bits: 8 })).toBe(0x34n);
    expect(integerText(integerPattern({ text, bits: 8 }), 8, true)).toBe('52');
    expect(numberInputHex({ text, bits: 8, signed: true, widthChosen: true })).toBe('0003080034');
    expect(numberInputHex({ text: '-' + text, bits: 8, signed: true, widthChosen: true })).toBe(
      '00030800cc'
    );
    expect(numberInputHex({ text, bits: 8, signed: true })).toBe('000010003412');
  });
});
