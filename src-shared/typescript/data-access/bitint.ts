import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { ColorRGBAByteIndexBE, RGB, RGBA, RGBAColor } from '@shared/domain/colors';

/**
 * Represents a fixed-bit resolution BigInt value
 */
export class BitInt {
  private value: bigint;
  private resolution: BitIntResolution;

  /**
   * Creates a new BitInt instance
   * @param value The value to store (defaults to 0)
   * @param resolution The bit resolution (8, 16, 32, 64, 128, 256, 512, or 1024)
   */
  constructor(value: BitInt | bigint | number | string = 0n, resolution?: BitIntResolution | null) {
    if (value instanceof BitInt) {
      this.value = value.getValue();
      this.resolution = value.getResolution();
      return;
    }

    const bigintValue = typeof value === 'bigint' ? value : BigInt(value);

    // Auto-select resolution if none provided
    if (resolution == null) {
      const bitLength = BitInt.getBitLength(bigintValue);
      this.resolution = BitInt.pickResolution(bitLength);
    } else {
      this.resolution = resolution;
    }

    // Mask to fit resolution
    const mask = (1n << BigInt(this.resolution)) - 1n;
    this.value = bigintValue & mask;
  }

  static fromBitInt(bitInt: BitInt): BitInt {
    return new BitInt(bitInt.getValue(), bitInt.getResolution());
  }

  static fromBigInt(value: bigint | number | string, resolution: BitIntResolution): BitInt {
    return new BitInt(value, resolution);
  }

  static fromRBGAColor(color: RGBA | RGBAColor): BitInt {
    const colorValue = new BitInt(0n, 32);
    colorValue.setColor32RGBA(0, color);
    return colorValue;
  }

  /** Get number of bits required to represent the value */
  private static getBitLength(value: bigint): number {
    if (value === 0n) return 1;
    let bits = 0;
    let v = value < 0n ? -value : value;
    while (v > 0n) {
      v >>= 1n;
      bits++;
    }
    return bits;
  }

  /** Pick smallest supported resolution that can hold bitLength bits */
  private static pickResolution(bits: number): BitIntResolution {
    if (bits <= 8) return 8;
    if (bits <= 16) return 16;
    if (bits <= 32) return 32;
    if (bits <= 64) return 64;
    if (bits <= 128) return 128;
    if (bits <= 256) return 256;
    if (bits <= 512) return 512;
    return 1024;
  }

  /**
   * Gets the current value
   */
  getValue(): bigint {
    return this.value;
  }

  setValue(
    value: bigint | number | string,
    options?: { adjustResolution?: 'expand' | 'collapse' | 'auto' }
  ): null | BitIntResolution {
    const bigintValue = typeof value === 'bigint' ? value : BigInt(value);
    let resolution = this.resolution;

    if (options?.adjustResolution != null) {
      const bitLength = BitInt.getBitLength(bigintValue);
      const newRes = BitInt.pickResolution(bitLength);

      if (
        (options?.adjustResolution === 'auto' && newRes !== resolution) ||
        (options?.adjustResolution === 'expand' && newRes > resolution) ||
        (options?.adjustResolution === 'collapse' && newRes < resolution)
      ) {
        resolution = newRes;
      }
    }

    const mask = (1n << BigInt(resolution)) - 1n;
    this.value = bigintValue & mask;

    if (resolution !== this.resolution) {
      this.resolution = resolution;
      return this.resolution;
    }

    return null;
  }

  /**
   * Gets the current bit resolution
   */
  getResolution(): BitIntResolution {
    return this.resolution;
  }

  /**
   * Gets the least significant byte (LSB) of the BitInt value.
   * @returns A Number representing the least significant byte (0-255).
   */
  getLSByte(): number {
    return Number(this.value & 0xffn);
  }

  /**
   * Gets the most significant byte (MSB) of the BitInt value based on its resolution.
   * If the resolution is less than 8 bits, the entire value is considered the MSB.
   * @returns A Number representing the most significant byte (0-255).
   */
  getMSByte(): number {
    const shift = BigInt(Math.max(0, this.resolution - 8));
    return Number((this.value >> shift) & 0xffn);
  }

  /**
   * Sets a new bit resolution and masks the current value accordingly
   * @param resolution The new bit resolution
   */
  setResolution(resolution: BitIntResolution): void {
    this.resolution = resolution;

    // Apply new bit mask to ensure value fits within new resolution
    const mask = (1n << BigInt(this.resolution)) - 1n;
    this.value = this.value & mask;
  }

  /**
   * Extracts a word of specified bit width from the BitInt at the given index
   * @param index The word index (0-based)
   * @param wordBits The bit width of each word (8, 16, 32, etc.)
   * @returns A BigInt containing the extracted word
   * @throws Error if the extraction would exceed the bit resolution
   */
  getWordOf(index: number, wordBits: number): bigint {
    if (index < 0) {
      throw new Error('Index cannot be negative');
    }

    const startBit = index * wordBits;
    const endBit = startBit + wordBits;

    if (endBit > this.resolution) {
      throw new Error(
        `Word extraction would exceed bit resolution. Requested bits ${startBit}-${endBit - 1}, but resolution is ${this.resolution} bits`
      );
    }

    // Create a mask for the word
    const wordMask = (1n << BigInt(wordBits)) - 1n;

    // Shift the value right to align the desired word to the least significant bits
    // Then apply the mask to extract only the word bits
    return (this.value >> BigInt(startBit)) & wordMask;
  }

  /**
   * Sets a word of specified bit width in the BitInt at the given index
   * @param index The word index (0-based)
   * @param wordBits The bit width of each word (8, 16, 32, etc.)
   * @param value The value to set (will be masked to fit within wordBits)
   * @throws Error if the operation would exceed the bit resolution
   */
  setWordOf(index: number, wordBits: number, value: bigint | number | string): void {
    if (index < 0) {
      throw new Error('Index cannot be negative');
    }

    const startBit = index * wordBits;
    const endBit = startBit + wordBits;

    if (endBit > this.resolution) {
      throw new Error(
        `Word setting would exceed bit resolution. Requested bits ${startBit}-${endBit - 1}, but resolution is ${this.resolution} bits`
      );
    }

    const bigintValue = typeof value === 'bigint' ? value : BigInt(value);

    // Create a mask for the word and ensure the value fits within the word size
    const wordMask = (1n << BigInt(wordBits)) - 1n;
    const maskedValue = bigintValue & wordMask;

    // Create a mask to clear the target bits in the current value
    const clearMask = ~(wordMask << BigInt(startBit));

    // Clear the target bits and set the new value
    this.value = (this.value & clearMask) | (maskedValue << BigInt(startBit));

    // Ensure we still respect the overall bit resolution
    const overallMask = (1n << BigInt(this.resolution)) - 1n;
    this.value = this.value & overallMask;
  }

  /**
   * Sets a random word of specified bit width in the BitInt at the given index
   * @param index The word index (0-based)
   * @param wordBits The bit width of each word (8, 16, 32, etc.)
   */
  setRandomWordOf(index: number, wordBits: number): void {
    const randomValue = BitInt.generateRandomBigInt(wordBits);
    this.setWordOf(index, wordBits, randomValue);
  }

  /**
   * Sets or unsets a specific bit within a word
   * @param index The word index
   * @param wordBits The word size in bits
   * @param bitIndex The bit index within the word (0 = first bit of the word)
   * @param value true to set bit, false to unset bit
   */
  setBitInWord(index: number, wordBits: number, bitIndex: number, value: boolean): void {
    if (bitIndex < 0 || bitIndex >= wordBits) {
      throw new Error(`Bit index ${bitIndex} is out of range for ${wordBits}-bit word`);
    }

    const currentWordValue = this.getWordOf(index, wordBits);
    const bitMask = 1n << BigInt(bitIndex);

    let newWordValue: bigint;
    if (value) {
      // Set the bit
      newWordValue = currentWordValue | bitMask;
    } else {
      // Unset the bit
      newWordValue = currentWordValue & ~bitMask;
    }

    this.setWordOf(index, wordBits, newWordValue);
  }

  /**
   * Gets the value of a specific bit within a word
   * @param index The word index
   * @param wordBits The word size in bits
   * @param bitIndex The bit index within the word (0 = first bit of the word)
   * @returns true if bit is set, false if unset
   */
  getBitInWord(index: number, wordBits: number, bitIndex: number): boolean {
    if (bitIndex < 0 || bitIndex >= wordBits) {
      throw new Error(`Bit index ${bitIndex} is out of range for ${wordBits}-bit word`);
    }

    const wordValue = this.getWordOf(index, wordBits);
    return ((wordValue >> BigInt(bitIndex)) & 1n) === 1n;
  }

  /**
   * Toggles a specific bit within a word
   * @param index The word index
   * @param wordBits The word size in bits
   * @param bitIndex The bit index within the word (0 = first bit of the word)
   */
  toggleBitInWord(index: number, wordBits: number, bitIndex: number): void {
    const currentValue = this.getBitInWord(index, wordBits, bitIndex);
    this.setBitInWord(index, wordBits, bitIndex, !currentValue);
  }

  /**
   * Generates a random BigInt with the specified number of bits
   * All bits have equal probability of being 0 or 1
   * @param bits Number of bits for the random value
   * @returns Random BigInt value in range [0, 2^bits - 1]
   */
  static generateRandomBigInt(bits: number): bigint {
    if (bits <= 0) return 0n;

    // For small bit counts, use a single random generation
    if (bits <= 32) {
      // Generate random integer in range [0, 2^bits - 1]
      const maxValue = Math.pow(2, bits);
      const randomInt = Math.floor(Math.random() * maxValue);
      return BigInt(randomInt);
    }

    // For larger bit counts, generate in chunks of 32 bits
    let result = 0n;
    const fullChunks = Math.floor(bits / 32);
    const remainingBits = bits % 32;

    // Generate full 32-bit chunks
    for (let i = 0; i < fullChunks; i++) {
      const randomChunk = BigInt(Math.floor(Math.random() * 0x100000000)); // 2^32
      result = (result << 32n) | randomChunk;
    }

    // Generate remaining bits
    if (remainingBits > 0) {
      const maxValue = Math.pow(2, remainingBits);
      const randomChunk = BigInt(Math.floor(Math.random() * maxValue));
      result = (result << BigInt(remainingBits)) | randomChunk;
    }

    return result;
  }

  /**
   * Alternative implementation using BigInt's natural sign extension
   * This works because BigInt naturally handles sign extension
   */
  static signPropagatingRightShiftSimple(
    value: bigint,
    shiftBits: number,
    wordBits: number
  ): bigint {
    if (shiftBits === 0) return value;

    // First, sign-extend the value to a larger width
    const signExtended = this.signExtend(value, wordBits);

    // Perform the shift (BigInt >> naturally preserves sign)
    const shifted = signExtended >> BigInt(shiftBits);

    // Mask back to the original word width
    const wordMask = (1n << BigInt(wordBits)) - 1n;
    return shifted & wordMask;
  }

  /**
   * Sign extends a value from a smaller bit width to BigInt's natural width
   */
  static signExtend(value: bigint, fromBits: number): bigint {
    const wordMask = (1n << BigInt(fromBits)) - 1n;
    const maskedValue = value & wordMask;

    const signBit = 1n << BigInt(fromBits - 1);
    if (maskedValue & signBit) {
      // Negative: extend with 1s
      const extensionMask = ~wordMask;
      return maskedValue | extensionMask;
    } else {
      // Positive: no extension needed
      return maskedValue;
    }
  }

  /**
   * Shifts a word to the left by a certain number of bits
   * @param index The word index
   * @param wordBits The word size in bits
   * @param shiftBits The number of bits to shift
   */
  shiftWordLeft(index: number, wordBits: number, shiftBits: number): void {
    const currentValue = this.getWordOf(index, wordBits);
    const newValue = currentValue << BigInt(shiftBits);
    this.setWordOf(index, wordBits, newValue);
  }

  /**
   * Shifts a word to the right by a certain number of bits
   * @param index The word index
   * @param wordBits The word size in bits
   * @param shiftBits The number of bits to shift
   */
  shiftWordRight(index: number, wordBits: number, signed: boolean, shiftBits: number): void {
    const currentValue = this.getWordOf(index, wordBits);

    if (shiftBits === 0) {
      return;
    }

    if (shiftBits >= wordBits) {
      return;
    }

    const wordMask = (1n << BigInt(wordBits)) - 1n;
    const maskedValue = currentValue & wordMask;
    const signBit = 1n << BigInt(wordBits - 1);
    const isNegative = (maskedValue & signBit) !== 0n;

    if (!isNegative) {
      // Positive number: normal right shift (fills with 0s)
      const newValue = maskedValue >> BigInt(shiftBits);
      this.setWordOf(index, wordBits, newValue);
    } else {
      // Negative number: need to fill with 1s (sign propagation)
      const shifted = maskedValue >> BigInt(shiftBits);

      // Create a mask of 1s for the positions that were shifted in
      const fillBits = BigInt(shiftBits);
      const fillMask = ((1n << fillBits) - 1n) << BigInt(wordBits - shiftBits);

      // Combine the shifted value with the fill mask
      const newValue = shifted | fillMask;
      this.setWordOf(index, wordBits, newValue);
    }
  }

  /**
   * Shifts a word to the right by a certain number of bits
   * @param index The word index
   * @param wordBits The word size in bits
   * @param shiftBits The number of bits to shift
   */
  shiftWordRightUnsigned(index: number, wordBits: number, shiftBits: number): void {
    const currentValue = this.getWordOf(index, wordBits);
    const mask = (1n << BigInt(wordBits)) - 1n;
    const unsignedValue = currentValue & mask;
    const newValue = unsignedValue >> BigInt(shiftBits);
    this.setWordOf(index, wordBits, newValue);
  }

  bitwiseNotWord(index: number, wordBits: number): void {
    const currentValue = this.getWordOf(index, wordBits);
    const wordMask = (1n << BigInt(wordBits)) - 1n;
    const maskedValue = currentValue & wordMask;
    const newValue = maskedValue ^ wordMask;
    this.setWordOf(index, wordBits, newValue);
  }

  /**
   * Gets the maximum number of words of a given bit width that fit in this BitInt
   * @param wordBits The bit width of each word
   * @returns The number of complete words that fit
   */
  getMaxWordCount(wordBits: number): number {
    return Math.floor(this.resolution / wordBits);
  }

  blocksCount(resolution: BitIntResolution): number {
    return Math.floor(this.resolution / resolution);
  }

  color32BlocksCount(): number {
    return Math.floor(this.resolution / 32);
  }

  isOfResolution(resolution: BitIntResolution): boolean {
    return this.resolution === resolution;
  }

  getColor32PartValue(index: number, part: ColorRGBAByteIndexBE) {
    return Number((this.value >> BigInt(index * 32 + part * 8)) & 0xffn);
  }

  setColor32PartValue(index: number, part: ColorRGBAByteIndexBE, partValue: number) {
    const shift = BigInt((index << 5) + (part << 3)); // index * 32 + part * 8
    this.value = (this.value & ~(0xffn << shift)) | (BigInt(partValue) << shift);
  }

  setColor32RGBA(index: number, color: RGBA | RGBAColor) {
    const baseShift = index << 5;
    const colorValue =
      (BigInt(color.a) << 24n) |
      (BigInt(color.b) << 16n) |
      (BigInt(color.g) << 8n) |
      BigInt(color.r);
    const clearMask = ~(0xffffffffn << BigInt(baseShift));
    this.value = (this.value & clearMask) | (colorValue << BigInt(baseShift));
  }

  setColor32RGB(index: number, color: RGB | RGBA | RGBAColor) {
    const baseShift = index << 5;
    const colorValue = (BigInt(color.b) << 16n) | (BigInt(color.g) << 8n) | BigInt(color.r);
    const clearMask = ~(0x00ffffffn << BigInt(baseShift));
    this.value = (this.value & clearMask) | (colorValue << BigInt(baseShift));
  }

  getColor32RGBA(index: number): RGBAColor {
    const baseShift = index << 5;
    const colorValue = Number((this.value >> BigInt(baseShift)) & 0xffffffffn);
    const a = (colorValue >>> 24) & 0xff; // Bits 31-24

    return {
      r: colorValue & 0xff, // Bits 7-0
      g: (colorValue >>> 8) & 0xff, // Bits 15-8
      b: (colorValue >>> 16) & 0xff, // Bits 23-16
      a, // Bits 31-24
      alpha: a / 255,
    };
  }

  /**
   * Gets the red component of a color block
   * @param index The color block index (0 = first 32 bits)
   * @returns The red component value (0-255)
   */
  getRed(index: number) {
    if ((index + 1) * 32 > this.resolution) {
      throw new Error(
        `Color block index ${index} exceeds BitInt resolution of ${this.resolution} bits`
      );
    }

    return Number((this.value >> BigInt(index * 32)) & 0xffn);
  }

  getGreen(index: number) {
    if ((index + 1) * 32 > this.resolution) {
      throw new Error(
        `Color block index ${index} exceeds BitInt resolution of ${this.resolution} bits`
      );
    }

    return Number((this.value >> BigInt(index * 32 + 8)) & 0xffn);
  }

  getBlue(index: number) {
    if ((index + 1) * 32 > this.resolution) {
      throw new Error(
        `Color block index ${index} exceeds BitInt resolution of ${this.resolution} bits`
      );
    }

    return Number((this.value >> BigInt(index * 32 + 16)) & 0xffn);
  }

  getAlpha(index: number) {
    if ((index + 1) * 32 > this.resolution) {
      throw new Error(
        `Color block index ${index} exceeds BitInt resolution of ${this.resolution} bits`
      );
    }

    return Number((this.value >> BigInt(index * 32 + 24)) & 0xffn);
  }

  setRed(index: number, red: bigint): void {
    if ((index + 1) * 32 > this.resolution) {
      throw new Error(
        `Color block index ${index} exceeds BitInt resolution of ${this.resolution} bits`
      );
    }

    if (red < 0n || red > 255n) {
      throw new Error(`Red value ${red} is out of range (0-255)`);
    }

    const clearMask = ~(0xffn << BigInt(index * 32));
    this.value = (this.value & clearMask) | (BigInt(red) << BigInt(index * 32));
  }

  setGreen(index: number, green: bigint): void {
    if ((index + 1) * 32 > this.resolution) {
      throw new Error(
        `Color block index ${index} exceeds BitInt resolution of ${this.resolution} bits`
      );
    }

    if (green < 0n || green > 255n) {
      throw new Error(`Green value ${green} is out of range (0-255)`);
    }

    const clearMask = ~(0xffn << BigInt(index * 32 + 8));
    this.value = (this.value & clearMask) | (BigInt(green) << BigInt(index * 32 + 8));
  }

  setBlue(index: number, blue: bigint): void {
    if ((index + 1) * 32 > this.resolution) {
      throw new Error(
        `Color block index ${index} exceeds BitInt resolution of ${this.resolution} bits`
      );
    }

    if (blue < 0n || blue > 255n) {
      throw new Error(`Blue value ${blue} is out of range (0-255)`);
    }

    const clearMask = ~(0xffn << BigInt(index * 32 + 16));
    this.value = (this.value & clearMask) | (BigInt(blue) << BigInt(index * 32 + 16));
  }

  setAlpha(index: number, alpha: bigint): void {
    if ((index + 1) * 32 > this.resolution) {
      throw new Error(
        `Color block index ${index} exceeds BitInt resolution of ${this.resolution} bits`
      );
    }
    if (alpha < 0n || alpha > 255n) {
      throw new Error(`Alpha value ${alpha} is out of range (0-255)`);
    }

    const clearMask = ~(0xffn << BigInt(index * 32 + 24));
    this.value = (this.value & clearMask) | (BigInt(alpha) << BigInt(index * 32 + 24));
  }

  /**
   * Adds a value to the current value, respecting bit resolution
   */
  add(other: BitInt | bigint | number | string): BitInt {
    const otherValue = other instanceof BitInt ? other.getValue() : BigInt(other);
    const mask = (1n << BigInt(this.resolution)) - 1n;
    const result = (this.value + otherValue) & mask;
    return new BitInt(result, this.resolution);
  }

  /**
   * Subtracts a value from the current value, respecting bit resolution
   */
  subtract(other: BitInt | bigint | number | string): BitInt {
    const otherValue = other instanceof BitInt ? other.getValue() : BigInt(other);
    const mask = (1n << BigInt(this.resolution)) - 1n;
    const result = (this.value - otherValue) & mask;
    return new BitInt(result, this.resolution);
  }

  /**
   * Multiplies the current value by another value, respecting bit resolution
   */
  multiply(other: BitInt | bigint | number | string): BitInt {
    const otherValue = other instanceof BitInt ? other.getValue() : BigInt(other);
    const mask = (1n << BigInt(this.resolution)) - 1n;
    const result = (this.value * otherValue) & mask;
    return new BitInt(result, this.resolution);
  }

  /**
   * Divides the current value by another value
   */
  divide(other: BitInt | bigint | number | string): BitInt {
    const otherValue = other instanceof BitInt ? other.getValue() : BigInt(other);
    if (otherValue === 0n) {
      throw new Error('Division by zero');
    }
    const result = this.value / otherValue;
    return new BitInt(result, this.resolution);
  }

  /**
   * Performs a bitwise AND operation
   */
  and(other: BitInt | bigint | number | string): BitInt {
    const otherValue = other instanceof BitInt ? other.getValue() : BigInt(other);
    const result = this.value & otherValue;
    return new BitInt(result, this.resolution);
  }

  /**
   * Performs a bitwise OR operation
   */
  or(other: BitInt | bigint | number | string): BitInt {
    const otherValue = other instanceof BitInt ? other.getValue() : BigInt(other);
    const result = this.value | otherValue;
    return new BitInt(result, this.resolution);
  }

  /**
   * Performs a bitwise XOR operation
   */
  xor(other: BitInt | bigint | number | string): BitInt {
    const otherValue = other instanceof BitInt ? other.getValue() : BigInt(other);
    const result = this.value ^ otherValue;
    return new BitInt(result, this.resolution);
  }

  /**
   * Performs a left shift operation
   */
  leftShift(bits: number): BitInt {
    const mask = (1n << BigInt(this.resolution)) - 1n;
    const result = (this.value << BigInt(bits)) & mask;
    return new BitInt(result, this.resolution);
  }

  /**
   * Performs a right shift operation
   */
  rightShift(bits: number): BitInt {
    const result = this.value >> BigInt(bits);
    return new BitInt(result, this.resolution);
  }

  /**
   * Performs a right unsigned shift operation
   */
  rightUnsignedShift(bits: number): BitInt {
    // Emulate unsigned right shift for BigInt
    const mask = (1n << BigInt(this.resolution)) - 1n;
    const result = (this.value >> BigInt(bits)) & mask;
    return new BitInt(result, this.resolution);
  }

  /**
   * Converts to a string representation
   */
  toString(radix?: number): string {
    return this.value.toString(radix);
  }

  /**
   * Converts to a hexadecimal string
   */
  toHex(): string {
    return '0x' + this.value.toString(16);
  }

  /**
   * Converts to a binary string
   */
  toBinary(): string {
    return '0b' + this.value.toString(2).padStart(this.resolution, '0');
  }

  /**
   * Converts to a JSON representation
   */
  toJSON(): string {
    return JSON.stringify({
      value: this.value.toString(),
      resolution: this.resolution,
    });
  }

  /**
   * Creates a BitInt from a JSON representation
   * @param json The JSON string to parse
   * @returns A new BitInt instance
   */
  static fromJSON(json: string): BitInt {
    const data = JSON.parse(json) as {
      value: string;
      resolution: BitIntResolution;
    };
    if (typeof data.value !== 'string' || typeof data.resolution !== 'number') {
      throw new Error('Invalid JSON format for BitInt');
    }
    return new BitInt(data.value, data.resolution);
  }
}
