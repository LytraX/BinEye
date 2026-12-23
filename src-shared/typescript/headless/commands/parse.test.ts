/**
 * @jest-environment node
 */
import { COMMANDS } from './index';
import { parseCommandLine, usageLine, type Parsed } from './parse';
import { UsageError } from './usage-error';

const words = (line: string) => (line ? line.split(' ') : []);

function parsed(line: string): Parsed {
  return parseCommandLine(COMMANDS, words(line));
}

describe('command lines that are understood', () => {
  it.each([
    ['run doc', 'doc', {}],
    ['run doc --out A --out B', 'doc', { out: ['A', 'B'] }],
    ['run --out A doc', 'doc', { out: ['A'] }],
    ['--out A run doc', 'doc', { out: ['A'] }],
    ['run doc --out=A=B', 'doc', { out: ['A=B'] }],
    ['run doc --in K=-', 'doc', { in: ['K=-'] }],
    ['run doc --in=K=', 'doc', { in: ['K='] }],
    ['run doc --out=', 'doc', { out: [''] }],
    ['run doc --in-text K=--out', 'doc', { 'in-text': ['K=--out'] }],
    // A value that starts with a dash and is no option
    ['run doc --in -x=1', 'doc', { in: ['-x=1'] }],
    ['run doc --in=--out', 'doc', { in: ['--out'] }],
    ['run -- --out', '--out', {}],
    ['run --out A -- doc', 'doc', { out: ['A'] }],
    ['-- run doc', 'doc', {}],
    ['run doc --format json', 'doc', { format: ['json'] }],
    ['run -', '-', {}],
  ])('%s', (line, document, options: Record<string, string[]>) => {
    const { kind, command, given } = parsed(line) as Extract<Parsed, { kind: 'run' }>;
    expect(kind).toBe('run');
    expect(command.name).toBe('run');
    expect(given.arguments).toEqual({ document });
    for (const { name } of command.options)
      expect([name, given.values(name)]).toEqual([name, options[name] ?? []]);
  });

  it.each([
    ['', { kind: 'help' }],
    ['--', { kind: 'help' }],
    ['--version', { kind: 'version' }],
    ['run --version', { kind: 'version' }],
    ['--help', { kind: 'help' }],
    ['-h', { kind: 'help' }],
    ['run -h', { kind: 'help', command: { name: 'run' } }],
    ['--help run', { kind: 'help', command: { name: 'run' } }],
    ['run --help', { kind: 'help', command: { name: 'run' } }],
    ['describe doc --help', { kind: 'help', command: { name: 'describe' } }],
    ['describe doc --values', { kind: 'run', command: { name: 'describe' } }],
  ])('“%s”', (line, found) => {
    expect(parsed(line)).toMatchObject(found);
  });
});

describe('an argument that may be left out, and that takes any number', () => {
  it.each([
    ['ops', []],
    ['ops sha', ['sha']],
    ['ops from base64 --format json', ['from', 'base64']],
    ['ops -- --id', ['--id']],
  ])('%s', (line, words) => {
    const { kind, given } = parsed(line) as Extract<Parsed, { kind: 'run' }>;
    expect(kind).toBe('run');
    expect(given.list('words')).toEqual(words);
    expect(given.arguments).toEqual(words.length ? { words: words[0] } : {});
  });

  it('a usage line writes it so', () => {
    expect(usageLine(COMMANDS.find(({ name }) => name === 'ops'))).toBe('bineye-cli ops [WORDS…]');
  });

  it('one that is needed is no list', () => {
    const { given } = parsed('run doc') as Extract<Parsed, { kind: 'run' }>;
    expect(given.list('document')).toEqual([]);
  });
});

describe('command lines that are not', () => {
  it.each([
    ['rum doc', '“rum” isn’t a command. Did you mean run?', 'bineye-cli'],
    ['packet.bineye', '“packet.bineye” isn’t a command.', 'bineye-cli'],
    ['zzz', '“zzz” isn’t a command.', 'bineye-cli'],
    ['--bogus', 'There is no option --bogus.', 'bineye-cli'],
    ['-help', 'There is no option -help. Did you mean --help?', 'bineye-cli'],
    ['run', 'run needs a document: bineye-cli run <document>', 'bineye-cli run'],
    [
      'run a b',
      '“b” is one too many. Put a path or a value with spaces in quotes.',
      'bineye-cli run',
    ],
    ['run doc --ot A', 'run has no option --ot. Did you mean --out?', 'bineye-cli run'],
    [
      'run doc --fromat=json',
      'run has no option --fromat. Did you mean --format?',
      'bineye-cli run',
    ],
    ['run doc --max 3', 'run has no option --max. Did you mean --max-time?', 'bineye-cli run'],
    [
      'run doc --allow-wrtes',
      'run has no option --allow-wrtes. Did you mean --allow-writes?',
      'bineye-cli run',
    ],
    ['run doc --out', '--out needs a value: --out NAME[=FILE]', 'bineye-cli run'],
    ['run doc --out --in a=1', '--out needs a value: --out NAME[=FILE]', 'bineye-cli run'],
    ['run doc --out -- x', '--out needs a value: --out NAME[=FILE]', 'bineye-cli run'],
    [
      'run doc --format jsn',
      '--format can’t be “jsn”: it’s one of text, json, raw. Did you mean json?',
      'bineye-cli run',
    ],
    ['run doc --format json --format json', '--format can be given only once.', 'bineye-cli run'],
    ['describe doc --values=1', '--values takes no value.', 'bineye-cli describe'],
    [
      'describe doc --format raw',
      '--format can’t be “raw”: it’s one of text, json.',
      'bineye-cli describe',
    ],
  ])('%s', (line, text, helpOf) => {
    let thrown: unknown;
    try {
      parsed(line);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(UsageError);
    const { message, lines } = thrown as UsageError;
    expect(message).toBe(text);
    expect(lines.at(-1)).toBe(`For help: ${helpOf} --help`);
  });

  it('a document where the command goes: how to run it', () => {
    expect(() => parsed('my/packet.bineye')).toThrow(
      expect.objectContaining({
        lines: [
          'To run a document: bineye-cli run my/packet.bineye',
          'For help: bineye-cli --help',
        ],
      })
    );
  });
});
