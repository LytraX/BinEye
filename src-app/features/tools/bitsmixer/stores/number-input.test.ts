import {
  floatPattern,
  floatText,
  integerPattern,
  integerText,
  isFloatText,
  numberInputHex,
} from '@shared/tools/bitsmixer/projection/number-input';

// The Number input's value, as the engine reads it (ENGINE.md, "The number value")

describe("the Number input's value", () => {
  it('an integer at its width and reading; a signed value may be positive', () => {
    expect(numberInputHex({ text: '5', bits: 16, signed: true })).toBe('000110000500');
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

  it('keeps an integer in text by its reading, and a whole float a float', () => {
    expect(integerText(0xffn, 8, true)).toBe('-1');
    expect(integerText(0xffn, 8, false)).toBe('255');
    expect(integerPattern({ text: '-1', bits: 16 })).toBe(0xffffn);
    expect(floatText(floatPattern('2'))).toBe('2.0');
    expect(floatText(floatPattern('0.1'))).toBe('0.1');
    expect(isFloatText(floatText(floatPattern('1e300')))).toBe(true);
  });
});
