/**
 * The documents' integer schemas (int-schema.ts): IntSchema reads readInt's forms as a bigint,
 * SafeIntSchema the same forms as a number, to ±(2^53 − 1).
 */
import { INVALID_VALUE_ISSUE, IntSchema, SafeIntSchema } from './int-schema';

describe('IntSchema', () => {
  test.each([
    [0, 0n],
    [-5, -5n],
    ['18446744073709551615', 2n ** 64n - 1n],
    ['0xFFFFFFFFFFFFFFFF', 2n ** 64n - 1n],
    ['0b101', 5n],
    ['0o17', 15n],
    ['-9223372036854775808', -(2n ** 63n)],
  ])('%p reads as %p', (input, want) => {
    expect(IntSchema.parse(input)).toBe(want);
  });

  test.each([[1.5], [2 ** 53], ['0x'], ['12a'], [''], [true], [null]])('%p is refused', input => {
    const r = IntSchema.safeParse(input);
    expect(r.success).toBe(false);
  });

  test("a refusal carries the documents' marker (Words names the sheet and node with it)", () => {
    const r = IntSchema.safeParse('nope');
    if (r.success) throw new Error('read');
    const issue = r.error.issues[0] as { params?: Record<string, unknown> };
    expect(issue.params?.[INVALID_VALUE_ISSUE]).toBe(true);
  });
});

describe('SafeIntSchema', () => {
  test.each([
    [0, 0],
    [2147483648, 2147483648],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    [Number.MIN_SAFE_INTEGER, Number.MIN_SAFE_INTEGER],
    ['0x1FFFFFFFFFFFFF', Number.MAX_SAFE_INTEGER],
    ['-9007199254740991', Number.MIN_SAFE_INTEGER],
    ['0x400', 1024],
    ['0b11', 3],
    ['0o10', 8],
    ['42', 42],
  ])('%p reads as %p', (input, want) => {
    expect(SafeIntSchema.parse(input)).toBe(want);
  });

  test.each([
    [1.5],
    [2 ** 53],
    ['0x20000000000000'],
    ['-9007199254740992'],
    ['1e3'],
    [' 1'],
    [''],
    [false],
  ])('%p is refused', input => {
    expect(SafeIntSchema.safeParse(input).success).toBe(false);
  });
});
