/**
 * A custom alphabet's check (task 118), as the engine's (src-shared/cpp/engine/core/alphabet.h):
 * a text parameter whose spec has `alphabet: { size, exclude }` must be `size` characters, each
 * printable ASCII (! to ~), none twice, none of `exclude` (the padding character). The control
 * shows a failing value red with the op's own error text and doesn't send it; the op checks again.
 */

export interface AlphabetRule {
  size: number;
  exclude?: string;
}

/** An op's error for a failing alphabet: its name in the op's `errors`, and its values */
export interface AlphabetProblem {
  error: 'alphabetLength' | 'alphabetRepeat' | 'alphabetPad' | 'alphabetAscii';
  values: Record<string, string>;
}

export function alphabetProblem(text: string, rule: AlphabetRule): AlphabetProblem | null {
  const chars = Array.from(text);
  for (const ch of chars) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x21 && cp <= 0x7e) continue;
    const shown = cp >= 0x80 ? ch : `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
    return { error: 'alphabetAscii', values: { char: shown } };
  }
  if (chars.length !== rule.size) {
    return {
      error: 'alphabetLength',
      values: { length: String(chars.length), size: String(rule.size) },
    };
  }
  const seen = new Set<string>();
  for (const ch of chars) {
    if (seen.has(ch)) return { error: 'alphabetRepeat', values: { char: ch } };
    seen.add(ch);
  }
  for (const ch of rule.exclude ?? '') {
    if (seen.has(ch)) return { error: 'alphabetPad', values: { char: ch } };
  }
  return null;
}
