/**
 * A custom alphabet's check (task 118), as the engine's (src-shared/cpp/bineye/core/alphabet.h):
 * a text parameter whose spec has `alphabet: { size, exclude }` must be `size` characters, each
 * printable ASCII (! to ~), none twice, none of `exclude` (the padding character). The control
 * shows a failing value red with the op's own error text and doesn't send it; the op checks again.
 */

export interface AlphabetRule {
  size: number;
  exclude?: string;
}

/**
 * The encoders' standard alphabets by size and by their value in the ops' `alphabet` choice: the
 * engine's (core/alphabet.h; alphabet.test.ts reads that file and checks they're equal). Picking
 * Custom starts from the one that was chosen (task 118 fix 1).
 */
export const NAMED_ALPHABETS: Readonly<Record<number, Readonly<Record<string, string>>>> = {
  64: {
    standard: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
    url: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
    imap: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,',
    crypt: './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  },
  32: {
    standard: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
    hex: '0123456789ABCDEFGHIJKLMNOPQRSTUV',
    crockford: '0123456789ABCDEFGHJKMNPQRSTVWXYZ',
    zbase32: 'ybndrfg8ejkmcpqxot1uwisza345h769',
    geohash: '0123456789bcdefghjkmnpqrstuvwxyz',
  },
  58: {
    bitcoin: '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz',
    ripple: 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz',
    flickr: '123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ',
  },
};

/** A standard alphabet's letters, by its size and its value in the choice */
export function namedAlphabet(size: number, name: string): string | undefined {
  return NAMED_ALPHABETS[size]?.[name];
}

/** The name of the standard alphabet a text is, if it is one */
export function alphabetName(size: number, letters: string): string | undefined {
  const named = NAMED_ALPHABETS[size] ?? {};
  return Object.keys(named).find(name => named[name] === letters);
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
