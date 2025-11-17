import { BitInt } from './bitint';

describe('BitInt', () => {
  it('constructs and masks value', () => {
    const b = new BitInt(0xffff, 8);
    expect(b.getValue()).toBe(BigInt(0xff));
    expect(b.getResolution()).toBe(8);
  });

  it('sets and gets resolution', () => {
    const b = new BitInt(0xff, 8);
    b.setResolution(16);
    expect(b.getResolution()).toBe(16);
    expect(b.getValue()).toBe(BigInt(0xff));
  });

  it('get/set word of', () => {
    const b = new BitInt(0x12345678, 32);
    expect(b.getWordOf(0, 8)).toBe(BigInt(0x78));
    expect(b.getWordOf(1, 8)).toBe(BigInt(0x56));
    expect(b.getWordOf(2, 8)).toBe(BigInt(0x34));
    expect(b.getWordOf(3, 8)).toBe(BigInt(0x12));
    b.setWordOf(0, 8, 0xab);
    expect(b.getWordOf(0, 8)).toBe(BigInt(0xab));
  });

  it('throws on out-of-bounds word access', () => {
    const b = new BitInt(0x12345678, 32);
    expect(() => b.getWordOf(4, 8)).toThrow();
    expect(() => b.setWordOf(4, 8, 0xff)).toThrow();
  });

  it('bit operations in word', () => {
    const b = new BitInt(0x0, 8);
    b.setBitInWord(0, 8, 3, true);
    expect(b.getBitInWord(0, 8, 3)).toBe(true);
    b.setBitInWord(0, 8, 3, false);
    expect(b.getBitInWord(0, 8, 3)).toBe(false);
    b.toggleBitInWord(0, 8, 2);
    expect(b.getBitInWord(0, 8, 2)).toBe(true);
    b.toggleBitInWord(0, 8, 2);
    expect(b.getBitInWord(0, 8, 2)).toBe(false);
  });

  it('getMaxWordCount and blocksCount', () => {
    const b = new BitInt(0, 32);
    expect(b.getMaxWordCount(8)).toBe(4);
    expect(b.blocksCount(8)).toBe(4);
  });

  it('arithmetic operations', () => {
    const b = new BitInt(10, 8);
    expect(b.add(5).getValue()).toBe(BigInt(15));
    expect(b.subtract(3).getValue()).toBe(BigInt(7));
    expect(b.multiply(2).getValue()).toBe(BigInt(20));
    expect(b.divide(2).getValue()).toBe(BigInt(5));
    expect(() => b.divide(0)).toThrow();
  });

  it('bitwise operations', () => {
    const b = new BitInt(0b1010, 8);
    expect(b.and(0b1100).getValue()).toBe(BigInt(0b1000));
    expect(b.or(0b1100).getValue()).toBe(BigInt(0b1110));
    expect(b.xor(0b1100).getValue()).toBe(BigInt(0b0110));
  });

  it('shift operations', () => {
    const b = new BitInt(0b1, 8);
    expect(b.leftShift(2).getValue()).toBe(BigInt(0b100));
    expect(b.rightShift(2).getValue()).toBe(BigInt(0b0));
  });

  it('string and JSON conversions', () => {
    const b = new BitInt(255, 8);
    expect(b.toString()).toBe('255');
    expect(b.toHex()).toBe('0xff');
    expect(b.toBinary()).toBe('0b11111111');
    const json = b.toJSON();
    const b2 = BitInt.fromJSON(json);
    expect(b2.getValue()).toBe(BigInt(255));
    expect(b2.getResolution()).toBe(8);
  });

  it('handles RGBA values correctly', () => {
    //                     AABBGGRR
    const b = new BitInt(0x44112233, 32);
    expect(b.getRed(0)).toBe(0x33);
    expect(b.getGreen(0)).toBe(0x22);
    expect(b.getBlue(0)).toBe(0x11);
    expect(b.getAlpha(0)).toBe(0x44);

    b.setRed(0, 0xffn);
    expect(b.getRed(0)).toBe(0xff);
    b.setGreen(0, 0xeen);
    expect(b.getGreen(0)).toBe(0xee);
    b.setBlue(0, 0xddn);
    expect(b.getBlue(0)).toBe(0xdd);
    b.setAlpha(0, 0xccn);
    expect(b.getAlpha(0)).toBe(0xcc);

    expect(b.getValue()).toBe(BigInt(0xccddeeff));
  });

  it('should get Most Significant Byte and Least Significant Byte', () => {
    const b = new BitInt(0x12345678, 32);
    expect(b.getMSByte()).toBe(0x12);
    expect(b.getLSByte()).toBe(0x78);

    const b2 = new BitInt(0xff, 8);
    expect(b2.getMSByte()).toBe(0xff);
    expect(b2.getLSByte()).toBe(0xff);

    const b3 = new BitInt(0x1234, 16);
    expect(b3.getMSByte()).toBe(0x12);
    expect(b3.getLSByte()).toBe(0x34);

    const b4 = new BitInt(0x1234567890abcdefn, 64);
    expect(b4.getMSByte()).toBe(0x12);
    expect(b4.getLSByte()).toBe(0xef);
  });
});
