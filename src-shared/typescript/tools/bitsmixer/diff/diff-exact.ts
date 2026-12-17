/**
 * Whether a patch of the Diff's own hunks gives B byte for byte: it does when every pair of lines
 * the diff kept equal has the same bytes on both sides, as a patch writes A's line of a pair as
 * context. A Diff that ignores something can keep lines equal that differ; what they differ in is
 * told as the option that ignores it.
 */
import type { Hunk } from './diff-answer';

/** What a Diff can ignore */
export type Ignored = 'lineEndings' | 'whitespace' | 'case';

const decoder = new TextDecoder();
const ENDING = /\r?\n$/;
// The line diff's white space is Unicode's White_Space
const WHITE_SPACE = /\p{White_Space}/gu;

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * What two lines kept equal differ in: none when their bytes are the same; null when it's none of
 * what a Diff ignores alone (case folded otherwise than by `toLowerCase`, say)
 */
export function differenceOf(a: Uint8Array, b: Uint8Array): Ignored[] | null {
  if (sameBytes(a, b)) return [];
  const [x, y] = [decoder.decode(a), decoder.decode(b)];
  const ending = (s: string) => ENDING.exec(s)?.[0] ?? '';
  const found: Ignored[] = ending(x) !== ending(y) ? ['lineEndings'] : [];
  const [bx, by] = [x.replace(ENDING, ''), y.replace(ENDING, '')];
  if (bx === by) return found;
  const bare = (s: string) => s.replace(WHITE_SPACE, '');
  if (bare(bx) === bare(by)) return [...found, 'whitespace'];
  if (bx.toLowerCase() === by.toLowerCase()) return [...found, 'case'];
  if (bare(bx).toLowerCase() === bare(by).toLowerCase()) return [...found, 'whitespace', 'case'];
  return null;
}

/** Each pair of lines the diff kept equal, A's line and B's, in order */
export function* equalPairs(
  hunks: readonly Hunk[],
  lines: { a: number; b: number }
): Generator<[number, number]> {
  let a = 0;
  let b = 0;
  for (const h of [...hunks, { a: lines.a, an: 0, b: lines.b, bn: 0 }]) {
    for (; a < h.a && b < h.b; a++, b++) yield [a, b];
    a = h.a + h.an;
    b = h.b + h.bn;
  }
}

/**
 * What the pairs kept equal differ in, read a line of each at a time: none, the patch gives B byte
 * for byte; null, something that isn't what a Diff ignores. It stops once each of `ignored` is
 * found, as nothing more can be learnt
 */
export async function pairsDifference(
  hunks: readonly Hunk[],
  lines: { a: number; b: number },
  line: (side: 'a' | 'b', n: number) => Promise<Uint8Array>,
  ignored: readonly Ignored[]
): Promise<Ignored[] | null> {
  const found = new Set<Ignored>();
  for (const [a, b] of equalPairs(hunks, lines)) {
    const differ = differenceOf(await line('a', a), await line('b', b));
    if (differ === null) return null;
    for (const kind of differ) found.add(kind);
    if (ignored.every(kind => found.has(kind))) break;
  }
  return [...found];
}
