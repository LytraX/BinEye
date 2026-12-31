/**
 * `dotenv.vectors.json` has files with the values worked out by hand from the format's rules, and
 * what two other readers make of the same files. Where one differs, `differs` says why we do
 */
import vectors from './dotenv.vectors.json';
import { DOTENV_MAX, DotenvError, parseDotenv, type Dotenv } from './dotenv';

const read = (text: string): Dotenv => parseDotenv(new TextEncoder().encode(text));
const sorted = (entries: Iterable<readonly unknown[]>) =>
  [...entries].map(entry => JSON.stringify(entry)).sort();

describe.each(vectors.files)('$name', ({ file, values, refused, differs, node, python }) => {
  it('gives the values and names the lines it refuses', () => {
    const found = read(file);
    expect(sorted(found.values)).toEqual(sorted(values));
    expect(found.refused).toEqual(refused);
  });

  it.each([
    ['node', node],
    ['python', python],
  ] as const)('is what %s reads, or says why not', (who, theirs) => {
    const why = (differs as Partial<Record<'node' | 'python', string>> | undefined)?.[who];
    if (why) expect(sorted(theirs)).not.toEqual(sorted(values));
    else expect(sorted(theirs)).toEqual(sorted(values));
  });
});

function thrown(bytes: Uint8Array): unknown {
  try {
    return parseDotenv(bytes);
  } catch (error) {
    return error;
  }
}

it('a file over the limit, or that is not UTF-8, is refused with its reason', () => {
  expect(thrown(new Uint8Array(DOTENV_MAX + 1))).toEqual(new DotenvError('tooLarge'));
  expect(thrown(new Uint8Array(DOTENV_MAX + 1))).toMatchObject({ reason: 'tooLarge' });
  const bytes = Uint8Array.from([...new TextEncoder().encode('A=1\nB='), 0xff]);
  expect(thrown(bytes)).toBeInstanceOf(DotenvError);
  expect(thrown(bytes)).toMatchObject({ reason: 'notUtf8' });
  // UTF-16, as an old editor saves it
  expect(thrown(Uint8Array.from([0xff, 0xfe, 0x41, 0, 0x3d, 0, 0x31, 0]))).toMatchObject({
    reason: 'notUtf8',
  });
});

it('a file of the largest size is read, whatever its lines are', () => {
  const full = (line: string) => line.repeat(Math.floor(DOTENV_MAX / line.length));
  expect(read(`A="${' '.repeat(DOTENV_MAX - 5)}"`).values.get('A')).toHaveLength(DOTENV_MAX - 5);
  expect(read(`A=x${' '.repeat(DOTENV_MAX - 4)}y`).values.get('A')).toHaveLength(DOTENV_MAX - 2);
  expect(read(`A="${full('\\n').slice(0, -8)}"`).values.get('A')).toMatch(/^\n+$/);
  expect(read(full(`A="x\nB='y\n`)).values.size).toBeLessThanOrEqual(2);
  expect(read(full('A')).refused).toEqual([{ line: 1, why: 'notRead' }]);
});

/** The same numbers for the same seed */
function randomFrom(seed: number): (below: number) => number {
  let state = seed;
  return below => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

const PIECES = [
  ...['a', 'Z', '0', '=', '#', ' #', ' ', '\t', '\n', '\r', '\r\n', '"', "'", '\\', '\\n', '`'],
  ...['$', '{', '(', 'ü', 'κ', '🔑', '\u2028', '-----BEGIN KEY-----\n', 'B=2\n', 'export '],
];

/** Every way a value can be written, each as a line of the name; null where a way can't have it */
function waysToWrite(name: string, value: string): string[] {
  const fillsIn = /\$[{(]/.test(value);
  const escaped = value
    .replace(/[\\"]/g, '\\$&')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  const isPlain =
    value === value.trim() && !/[\r\n]|[ \t]#/.test(value) && !/^["'#]/.test(value) && !fillsIn;
  return [
    ...(isPlain ? [`${name}=${value}`, `export ${name} = ${value} # a comment`] : []),
    ...(/['\r]/.test(value) ? [] : [`${name}='${value}'`, `  ${name}= '${value}' # "it's"`]),
    ...(fillsIn ? [] : [`${name}="${escaped}"`, `export ${name}\t=\t"${escaped}"#`]),
  ];
}

it('names and values written in every way come back as they were', () => {
  let written = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const random = randomFrom(seed);
    const pick = <T>(from: readonly T[]): T => from[random(from.length)];
    const values = new Map<string, string>();
    const lines: string[] = [];
    for (let count = random(6); count >= 0; count--) {
      const name = pick(['A', 'B', '_', 'API_KEY', 'export', 'x9']);
      const value = Array.from({ length: random(9) }, () => pick(PIECES)).join('');
      const ways = waysToWrite(name, value);
      if (random(3) === 0) lines.push(pick(['', '# A=1', '  # "', 'my-key="A=1"']));
      if (!ways.length) continue;
      lines.push(pick(ways));
      values.set(name, value);
      written++;
    }
    const end = pick(['\n', '\r\n', '\r']);
    const file = lines.join('\n').replace(/\n/g, end) + pick(['', end]);
    const found = read(pick(['', '\uFEFF']) + file);
    expect({ seed, values: sorted(found.values), refused: found.refused }).toEqual({
      seed,
      values: sorted(values),
      refused: [],
    });
  }
  expect(written).toBeGreaterThan(5000);
});
