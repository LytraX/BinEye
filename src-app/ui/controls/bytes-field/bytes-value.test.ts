import {
  groupHex,
  hexLength,
  hexToText,
  lengthOk,
  lengthsText,
  parseTextInput,
  textToHex,
} from './bytes-value';
import { parseHexInput } from '@shared/utils/hex';

describe('parseHexInput', () => {
  it('takes hex digits with spaces, colons and a 0x, as lower case', () => {
    expect(parseHexInput('2B7E 1516')).toBe('2b7e1516');
    expect(parseHexInput('0x00ff')).toBe('00ff');
    expect(parseHexInput('de:ad:be:ef')).toBe('deadbeef');
    expect(parseHexInput('')).toBe('');
  });

  it('refuses what is not whole bytes of hex', () => {
    expect(parseHexInput('abc')).toBeNull();
    expect(parseHexInput('zz')).toBeNull();
  });
});

describe('the text form', () => {
  it('is UTF-8 both ways', () => {
    expect(textToHex('Aé')).toBe('41c3a9');
    expect(hexToText('41c3a9')).toBe('Aé');
  });

  it('writes bytes that are not text as \\xNN, and reads them back', () => {
    const hex = '00ff41c30a5c';
    const text = hexToText(hex);
    expect(text).toBe('\\x00\\xffA\\xc3\\x0a\\\\');
    expect(parseTextInput(text)).toBe(hex);
  });

  it('reads a backslash that is not an escape as itself', () => {
    expect(parseTextInput('a\\b')).toBe(textToHex('a\\b'));
  });
});

describe('the view and the length chip', () => {
  it('groups 4 bytes', () => {
    expect(groupHex('2b7e151628aed2a6abf71588')).toBe('2b7e1516 28aed2a6 abf71588');
    expect(groupHex('2b7e15')).toBe('2b7e15');
    expect(hexLength('2b7e1516')).toBe(4);
  });

  it('checks a length against one length, a list or a range', () => {
    expect(lengthOk(16, [16, 24, 32])).toBe(true);
    expect(lengthOk(15, [16, 24, 32])).toBe(false);
    expect(lengthOk(16, 16)).toBe(true);
    expect(lengthOk(0, { min: 1 })).toBe(false);
    expect(lengthOk(5, { min: 1, max: 8 })).toBe(true);
    expect(lengthOk(9, undefined)).toBe(true);
  });

  it('says which lengths are allowed', () => {
    expect(lengthsText([16, 24, 32])).toBe('16, 24 or 32');
    expect(lengthsText(16)).toBe('16');
    expect(lengthsText({ min: 1, max: 64 })).toBe('1–64');
  });
});
