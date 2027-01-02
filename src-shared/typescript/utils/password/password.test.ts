/**
 * The passwords' draw: the vectors that the engine runs too, each choice as likely as the others,
 * and every character at every place as often as it should be
 */
import fs from 'fs';
import path from 'path';
import {
  choiceFrom,
  PASSWORD_DEFAULTS,
  passwordGenerator,
  readPasswordOptions,
  secureChoice,
  type Choice,
  type PasswordOptions,
} from './password';

const SHARED = path.join(__dirname, '../../../password');
const words = fs.readFileSync(path.join(SHARED, 'words.txt'), 'utf8').trimEnd().split('\n');

interface Case {
  name: string;
  options: Partial<PasswordOptions>;
  /** Each as what it's between and what it gives */
  choices?: string;
  strength?: number;
  password?: string;
  error?: Record<string, string>;
}
const vectors = JSON.parse(fs.readFileSync(path.join(SHARED, 'vectors.json'), 'utf8')) as {
  cases: Case[];
};

const generatorOf = (options: Partial<PasswordOptions>) => {
  const made = passwordGenerator({ ...PASSWORD_DEFAULTS, ...options });
  if ('key' in made) throw new Error(made.key);
  return made;
};

it.each(vectors.cases.map(one => [one.name, one] as const))('%s', (_name, one) => {
  const made = passwordGenerator({ ...PASSWORD_DEFAULTS, ...one.options });
  if (one.error) {
    const said = Object.entries(made).map(([key, value]) => [key, String(value)]);
    expect(Object.fromEntries(said)).toEqual(one.error);
    return;
  }
  if ('key' in made) throw new Error(made.key);
  expect(made.strength).toBe(one.strength);
  const gives = (one.choices ?? '').split(' ').map(text => Number(text.split(':')[1]));
  const asked: string[] = [];
  const choice: Choice = n => {
    const value = gives[asked.length] ?? 0;
    asked.push(`${n}:${value}`);
    return value;
  };
  expect(made.make(choice, words)).toBe(one.password);
  expect(asked.join(' ')).toBe(one.choices);
});

describe('a choice from bytes', () => {
  const from = (...bytes: number[]) => {
    const left = [...bytes];
    return { choice: choiceFrom(() => left.shift() ?? NaN), left };
  };

  it('takes none for one of one, and the low bits of one byte or two', () => {
    const { choice, left } = from(0xff, 0x0f, 0xfe);
    expect(choice(1)).toBe(0);
    expect(left).toHaveLength(3);
    expect(choice(128)).toBe(127);
    expect(choice(2048)).toBe(0x7fe);
    expect(left).toEqual([]);
  });

  it('takes the next byte where a remainder would favour the first ones', () => {
    expect(from(0x3f, 60, 59).choice(60)).toBe(59);
  });

  it('asks the page for it', () => {
    const own = jest.spyOn(crypto, 'getRandomValues');
    expect(secureChoice(1)).toBe(0);
    expect(own).not.toHaveBeenCalled();
    expect(secureChoice(10)).toBeLessThan(10);
    expect(own).toHaveBeenCalled();
    own.mockRestore();
  });
});

describe('every character at every place', () => {
  const DRAWS = 40_000;
  const few: Partial<PasswordOptions> = {
    length: 4,
    leaveOut: 'efghijkmnpqrstuvwxyzEFGHJKLMNPQRSTUVWXYZ56789',
  };

  /** Numbers that only look like chance, the same in every run */
  function seeded(): Choice {
    let state = 376;
    return choiceFrom(() => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) >>> 24) & 0xff;
    });
  }

  /** How far the worst character is from as often as it should be, in standard deviations */
  function worst(made: readonly string[], all: readonly string[]): number {
    let far = 0;
    for (let place = 0; place < 4; place++) {
      const chance = new Map<string, number>();
      for (const one of all) chance.set(one[place], (chance.get(one[place]) ?? 0) + 1 / all.length);
      for (const [character, p] of chance) {
        const seen = made.filter(one => one[place] === character).length;
        const spread = Math.sqrt(made.length * p * (1 - p));
        far = Math.max(far, Math.abs(seen - made.length * p) / spread);
      }
    }
    return far;
  }

  /** Every password that there is, by running through all choices */
  function everyOne(options: Partial<PasswordOptions>): string[] {
    const { make } = generatorOf({ ...options, oneOfEach: false });
    const found: string[] = [];
    const sizes: number[] = [];
    make(n => (sizes.push(n), 0));
    const total = sizes.reduce((a, b) => a * b, 1);
    for (let at = 0; at < total; at++) {
      let rest = at;
      found.push(
        make(n => {
          const gives = rest % n;
          rest = Math.floor(rest / n);
          return gives;
        })
      );
    }
    return found;
  }
  const hasEach = (text: string) => /[a-z]/.test(text) && /[A-Z]/.test(text) && /\d/.test(text);

  it.each([true, false])('as often as it should be, with one of each: %s', oneOfEach => {
    const options = { ...few, symbols: false, oneOfEach };
    const all = everyOne(options).filter(text => !oneOfEach || hasEach(text));
    const choice = seeded();
    const { make, strength } = generatorOf(options);
    expect(Math.floor(Math.log2(all.length))).toBe(strength);
    const made = Array.from({ length: DRAWS }, () => make(choice));
    expect(worst(made, all)).toBeLessThan(4.5);
  });

  it('finds one of each put into the first places, in place of another draw', () => {
    const options = { ...few, symbols: false };
    const all = everyOne(options).filter(hasEach);
    const choice = seeded();
    const { make } = generatorOf({ ...options, oneOfEach: false });
    const made = Array.from({ length: DRAWS }, () => {
      const text = [...make(choice)];
      for (const [place, from] of ['abcd', 'ABCD', '234'].entries())
        text[place] = from[choice(from.length)];
      return text.join('');
    });
    expect(worst(made, all)).toBeGreaterThan(8);
  });

  it('finds a remainder in place of another byte', () => {
    const options = { ...few, symbols: false, oneOfEach: false };
    const byte = seeded();
    const { make } = generatorOf(options);
    const made = Array.from({ length: DRAWS }, () => make(n => (byte(256) % (n + 5)) % n));
    expect(worst(made, everyOne(options))).toBeGreaterThan(8);
  });
});

it('reads stored options, and takes the usual one for what there can’t be', () => {
  const usual = { ...PASSWORD_DEFAULTS, length: 16 };
  const good = { of: 'words', length: 256, symbolSet: 'own', ownSymbols: '', capitals: true };
  expect(readPasswordOptions(good, usual)).toEqual({ ...usual, ...good });
  const bad = { of: 'letters', length: 1e9, words: 0, groupSize: 2.5, symbolSet: 'x', lower: 1 };
  expect(readPasswordOptions({ ...bad, leaveOut: 5, more: 1 }, usual)).toEqual(usual);
});
