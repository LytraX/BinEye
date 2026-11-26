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
