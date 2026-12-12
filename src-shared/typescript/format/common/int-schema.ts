/**
 * Integers in documents as zod/mini schemas: every document format reads its integers with
 * `readInt` (int-value.ts), so a value reads the same in each.
 */
import { NEVER, number, pipe, string, transform, union } from 'zod/mini';
import { readInt } from './int-value';

/** Marks the issue of an integer that can't be read (Words' parse.ts names the sheet and node) */
export const INVALID_VALUE_ISSUE = 'bineye.invalidValue';

/** An integer as found in a document, read as a bigint (not masked yet) */
export const IntSchema = pipe(
  union([string(), number()]),
  transform((value, ctx) => {
    const result = readInt(value);
    if (result === null) {
      ctx.issues.push({
        code: 'custom',
        message: 'Not an integer',
        input: value,
        params: { [INVALID_VALUE_ISSUE]: true },
      });
      return NEVER;
    }
    return result;
  })
);

/**
 * An integer as found in a document, for a field the app keeps as a JS number: a count, a size,
 * an offset, a version. The same forms as `IntSchema` (a safe JSON integer, or a decimal, 0x, 0b
 * or 0o string), read as a number; a string past ±(2^53 − 1) is refused, as a JSON number past it
 * is. The values such a field holds (bytes of a file in memory, an op's version) are far below it.
 */
export const SafeIntSchema = pipe(
  union([string(), number()]),
  transform((value, ctx) => {
    const result = readInt(value);
    if (
      result === null ||
      result > BigInt(Number.MAX_SAFE_INTEGER) ||
      result < BigInt(Number.MIN_SAFE_INTEGER)
    ) {
      ctx.issues.push({
        code: 'custom',
        message: 'Not an integer',
        input: value,
        params: { [INVALID_VALUE_ISSUE]: true },
      });
      return NEVER;
    }
    return Number(result);
  })
);
