/**
 * Passwords, of characters or of words (ENGINE.md, "Passwords", which says every step). The engine
 * has the same in C++ (bineye/password/), and both run src-shared/password/vectors.json. What is
 * made here never goes through it.
 */
import rules from '../../../password/rules.json' with { type: 'json' };

export const SYMBOL_SETS = ['everywhere', 'url', 'shell', 'file', 'all', 'own'] as const;
export type SymbolSet = (typeof SYMBOL_SETS)[number];
type Kind = 'lower' | 'upper' | 'digits' | 'symbols';

export interface PasswordOptions {
  of: 'characters' | 'words';
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  symbolSet: SymbolSet;
  ownSymbols: string;
  oneOfEach: boolean;
  noLookAlikes: boolean;
  leaveOut: string;
  letterFirst: boolean;
  groups: boolean;
  groupSize: number;
  groupSeparator: string;
  words: number;
  wordSeparator: string;
  capitals: boolean;
  addDigit: boolean;
}

export const PASSWORD_DEFAULTS = rules.defaults as Readonly<PasswordOptions>;
export const PASSWORD_LIMITS = rules.limits;
export const FAKE_PASSWORD_LENGTH = rules.fakeLength;

const { separator: _, ...amounts } = rules.limits;
const AMOUNTS: Readonly<Partial<Record<string, number>>> = amounts;
const CHOICES: Readonly<Partial<Record<string, readonly string[]>>> = {
  of: ['characters', 'words'],
  symbolSet: SYMBOL_SETS,
};

/** Options as they were stored, by any version or by hand: what there can't be is as in `usual` */
export function readPasswordOptions(
  stored: Readonly<Record<string, unknown>>,
  usual: Readonly<PasswordOptions>
): PasswordOptions {
  const isOne = (name: string, value: unknown) => {
    const most = AMOUNTS[name];
    if (most) return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= most;
    return CHOICES[name]?.some(choice => choice === value) ?? true;
  };
  const read = Object.entries(usual).map(([name, as]) => {
    const value = stored[name];
    return [name, typeof value === typeof as && isOne(name, value) ? value : as];
  });
  return Object.fromEntries(read) as PasswordOptions;
}

/** What each set has; none for one's own */
export const SYMBOLS_OF: Readonly<Partial<Record<SymbolSet, string>>> = rules.symbols;

/** Why there is no password of these options */
export type PasswordProblem =
  | { key: 'noCharacters' | 'ownEmpty' | 'noLetters' | 'separatorLetters' | 'separatorNeeded' }
  | { key: 'kindEmpty'; kind: Kind }
  | { key: 'ownInvalid'; character: string }
  | { key: 'separatorInvalid'; most: number }
  | { key: 'tooShort'; length: number; least: number };

/** 0 to n − 1, each as likely */
export type Choice = (n: number) => number;

export interface PasswordGenerator {
  /** log2 of how many there are, rounded down */
  strength: number;
  /** `words`: the list, for a password of words */
  make: (choice: Choice, words?: readonly string[]) => string;
}

const bitsOf = (n: number) => 32 - Math.clz32(n);
const log2 = (n: bigint) => n.toString(2).length - 1;

/** A choice from a source of bytes */
export function choiceFrom(next: () => number): Choice {
  return n => {
    if (n === 1) return 0;
    const bits = bitsOf(n - 1);
    for (;;) {
      const bytes = bits > 8 ? (next() << 8) | next() : next();
      const at = bytes & ((1 << bits) - 1);
      if (at < n) return at;
    }
  };
}

/** The page's own chance, and nothing of it is kept */
export const secureChoice: Choice = choiceFrom(() => crypto.getRandomValues(new Uint8Array(1))[0]);

interface Kinds {
  id: Kind;
  characters: string;
}

function kindsOf(options: PasswordOptions): Kinds[] | PasswordProblem {
  const { ownSymbols } = options;
  const isOwn = options.symbolSet === 'own';
  const from: Record<Kind, string> = {
    ...rules.characters,
    symbols: SYMBOLS_OF[options.symbolSet] ?? ownSymbols,
  };
  const out = new Set(options.leaveOut + (options.noLookAlikes ? rules.lookAlikes : ''));
  const kinds: Kinds[] = [];
  for (const id of ['lower', 'upper', 'digits', 'symbols'] as const) {
    if (!options[id]) continue;
    if (id === 'symbols' && isOwn) {
      if (!ownSymbols) return { key: 'ownEmpty' };
      const character = [...ownSymbols].find(c => !rules.symbols.all.includes(c));
      if (character) return { key: 'ownInvalid', character };
    }
    const characters = [...new Set(from[id])].filter(c => !out.has(c)).join('');
    if (!characters) return { key: 'kindEmpty', kind: id };
    kinds.push({ id, characters });
  }
  return kinds;
}

function separatorProblem(separator: string): PasswordProblem | null {
  const most = PASSWORD_LIMITS.separator;
  return separator.length > most || /[^ -~]/.test(separator)
    ? { key: 'separatorInvalid', most }
    : null;
}

/** A generator for the options, whose numbers are in their ranges, or why they give no password */
export function passwordGenerator(options: PasswordOptions): PasswordGenerator | PasswordProblem {
  return options.of === 'words' ? ofWords(options) : ofCharacters(options);
}

function ofWords({
  words: count,
  wordSeparator,
  capitals,
  addDigit,
}: PasswordOptions): PasswordGenerator | PasswordProblem {
  const problem = separatorProblem(wordSeparator);
  if (problem) return problem;
  if (/[a-z]/i.test(wordSeparator)) return { key: 'separatorLetters' };
  if (!wordSeparator && !capitals) return { key: 'separatorNeeded' };
  return {
    strength: log2(2048n ** BigInt(count) * (addDigit ? 10n : 1n)),
    make(choice, words) {
      if (words?.length !== 2048) throw new Error('A password of words needs the list');
      const taken = Array.from({ length: count }, () => words[choice(2048)]);
      const written = capitals ? taken.map(word => word[0].toUpperCase() + word.slice(1)) : taken;
      return written.join(wordSeparator) + (addDigit ? String(choice(10)) : '');
    },
  };
}

function ofCharacters(options: PasswordOptions): PasswordGenerator | PasswordProblem {
  const { length, letterFirst, oneOfEach, groups, groupSize, groupSeparator } = options;
  const kinds = kindsOf(options);
  if ('key' in kinds) return kinds;
  if (!kinds.length) return { key: 'noCharacters' };
  const letters = kinds.filter(({ id }) => id === 'lower' || id === 'upper');
  if (letterFirst && !letters.length) return { key: 'noLetters' };
  const problem = groups ? separatorProblem(groupSeparator) : null;
  if (problem) return problem;
  const isSafe = options.symbols && rules.safe.includes(options.symbolSet);
  const bare = isSafe && kinds.length > 1 ? kinds.filter(({ id }) => id !== 'symbols') : kinds;
  const placesOf = (length: number) =>
    Array.from({ length }, (_, place) => {
      if (place === 0 && letterFirst) return letters;
      return place === 0 || place === length - 1 ? bare : kinds;
    });

  /** How many passwords there are: with one of each, those without some kinds are taken off */
  const count = (length: number): bigint => {
    const places = placesOf(length);
    let sum = 0n;
    for (let without = 0; without < (oneOfEach ? 1 << kinds.length : 1); without++) {
      let product = 1n;
      for (const place of places) {
        const taken = place.filter(kind => !((without >> kinds.indexOf(kind)) & 1));
        product *= BigInt(taken.reduce((size, { characters }) => size + characters.length, 0));
      }
      const isOdd = kinds.reduce((odd, _, k) => odd !== !!((without >> k) & 1), false);
      sum += isOdd ? -product : product;
    }
    return sum;
  };
  const all = count(length);
  if (!all) {
    let least = length + 1;
    while (!count(least)) least++;
    return { key: 'tooShort', length, least };
  }
  const places = placesOf(length).map(taken => taken.map(({ characters }) => characters).join(''));
  const hasEach = (drawn: readonly string[]) =>
    kinds.every(({ characters }) => drawn.some(c => characters.includes(c)));
  return {
    strength: log2(all),
    make(choice) {
      let drawn: string[];
      do drawn = places.map(from => from[choice(from.length)]);
      while (oneOfEach && !hasEach(drawn));
      if (!groups) return drawn.join('');
      const parts = Array.from({ length: Math.ceil(length / groupSize) }, (_, at) =>
        drawn.slice(at * groupSize, (at + 1) * groupSize).join('')
      );
      return parts.join(groupSeparator);
    },
  };
}
