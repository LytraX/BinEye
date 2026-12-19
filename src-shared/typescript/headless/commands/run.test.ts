/**
 * @jest-environment node
 */
import type { StandIn } from '../test-host';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  calculator,
  dataSource,
  inputNode,
  number,
  opNode,
  runDocument,
  runProgram,
  utf8,
  viewNode,
  wire,
  wordsDocument,
  wordsEdge,
  wordsMonitor,
} from '../test-documents';

const DOC = 'doc.bineye';
const run = (given: StandIn, ...options: string[]) => runProgram(given, ['run', DOC, ...options]);

/** One input wired to a view */
const sheetWith = (node: object, source?: object): StandIn => ({
  manifest: bitsMixerDocument(
    [
      bitsMixerSheet(
        's',
        'Sheet',
        [{ ...node, id: 'in', name: 'In' }, viewNode('m', 'hex', 'Out')],
        [wire('in', 'm')]
      ),
    ],
    source ? [source] : []
  ),
  values: { 'in:out': utf8('x') },
});

interface Loaded {
  graph: { nodes: Record<string, { value?: unknown }> };
}

/** The engine's nodes, with the values the command gave them */
async function nodesGiven(given: StandIn, ...options: string[]) {
  const { log, exitCode, stderr } = await run(given, ...options);
  expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
  const { graph } = log.commands.filter(({ cmd }) => cmd === 'load').at(-1) as unknown as Loaded;
  return graph.nodes;
}

const refusal = async (given: StandIn, ...options: string[]) => {
  const { exitCode, stdout, stderr, log } = await run(given, ...options);
  expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: '' });
  expect(log.windows).toEqual([]);
  return stderr;
};

describe('an Input', () => {
  const hex = sheetWith(inputNode('in', 'src'), dataSource('src', 'ff', { form: 'hex' }));
  const text = (more: object = {}) =>
    sheetWith(inputNode('in', 'src'), dataSource('src', 'old', more));

  it.each([
    ['0011', '0011'],
    ['de ad BE ef', 'deadbeef'],
    ['0x01, 0x02', '0102'],
    ['', ''],
  ])('in hex reads “%s” as its field does', async (typed, bytes) => {
    expect((await nodesGiven(hex, '--in', `In=${typed}`)).in.value).toEqual({ hex: bytes });
  });

  it.each([
    ['UTF-8', {}, 'é', 'c3a9'],
    ['Latin-1', { encoding: 'iso-8859-1', kindVersion: 2 }, 'é', 'e9'],
    ['UTF-16LE', { encoding: 'utf-16le', kindVersion: 2 }, 'aé', '6100e900'],
    ['UTF-8, line breaks as they are', {}, 'a\r\nb\nc', '610d0a620a63'],
    ['UTF-8 with CRLF on its Enter', { enter: 'crlf' }, 'a\nb', '610d0a62'],
    ['UTF-8, digits too', {}, '0011', '30303131'],
  ])('in text reads %s', async (_, more, typed, bytes) => {
    expect((await nodesGiven(text(more), '--in', `In=${typed}`)).in.value).toEqual({ hex: bytes });
  });

  it('takes @ and - as they are from --in-text', async () => {
    expect((await nodesGiven(text(), '--in-text', 'In=@a')).in.value).toEqual({ hex: '4061' });
    expect((await nodesGiven(text(), '--in-text', 'In=-')).in.value).toEqual({ hex: '2d' });
  });

  it('takes text from --in-text, where it shows hex too', async () => {
    expect((await nodesGiven(hex, '--in-text', 'In=0011')).in.value).toEqual({ hex: '30303131' });
    expect((await nodesGiven(hex, '--in-text', 'In=é')).in.value).toEqual({ hex: 'c3a9' });
    expect((await nodesGiven(text(), '--in-text', 'In=0011')).in.value).toEqual({
      hex: '30303131',
    });
  });

  it('is set by its id with --in too', async () => {
    expect((await nodesGiven(hex, '--in', 's/in=0011')).in.value).toEqual({ hex: '0011' });
  });

  it('takes a file or what is piped in, which the script never reads', async () => {
    const given = { ...hex, files: { 'a=b.bin': 'abc' }, stdin: 'abc' };
    expect((await nodesGiven(given, '--in', 'In=@a=b.bin')).in.value).toEqual({ file: 'a=b.bin' });
    expect((await nodesGiven(given, '--in', 'In=-')).in.value).toEqual({ file: 'stdin' });
  });

  it.each([
    ['half a byte', 'In=0', '“In”: Whole bytes of hex digits: 0–9 and a–f, two per byte.'],
    ['a file that is not there', 'In=@none', 'There is no file at none.'],
    [
      'no file name',
      'In=@',
      'There is no file name after the @. Write In=@FILE, or use --in-text for a value that starts with @.',
    ],
  ])('refuses %s before anything runs', async (_, typed, said) => {
    expect(await refusal(hex, '--in', typed)).toBe(`bineye-cli: ${said}\n`);
  });

  it('refuses a character its encoding lacks', async () => {
    const latin1 = text({ encoding: 'iso-8859-1', kindVersion: 2 });
    expect(await refusal(latin1, '--in', 'In=1€')).toMatch(
      /^bineye-cli: “In”: .* can’t hold €\.\n$/
    );
  });

  it('leaves another input of the same source alone', async () => {
    const nodes = [inputNode('a', 'src', 'A'), inputNode('b', 'src', 'B')];
    const given: StandIn = {
      manifest: bitsMixerDocument(
        [bitsMixerSheet('s', 'Sheet', [...nodes, viewNode('m', 'hex', 'Out')], [wire('a', 'm')])],
        [dataSource('src', 'old')]
      ),
      values: { 'a:out': utf8('x') },
    };
    expect(await nodesGiven(given, '--in', 'A=new')).toMatchObject({
      a: { value: { hex: '6e6577' } },
      b: { value: { hex: '6f6c64' } },
    });
  });
});

describe('a Number', () => {
  const at = { type: 'numberInput', x: 0, y: 0 };
  const auto = sheetWith({ ...at, text: '7', bits: 8, signed: false });
  const int8 = sheetWith({ ...at, text: '7', bits: 8, signed: true, widthChosen: true });
  const float = sheetWith({ ...at, text: '1.5', bits: 8, signed: false });

  // The engine's number: its kind, flags (1 signed, 2 width chosen), width, then the value, all
  // little-endian (ENGINE.md, "The number value")
  it.each([
    ['300', auto, '000010002c01'],
    ['-5', auto, '00010800fb'],
    ['0xFF', auto, '00000800ff'],
    ['0b101', auto, '0000080005'],
    ['0o17', auto, '000008000f'],
    ['1_000', auto, '00001000e803'],
    ['5', int8, '0003080005'],
    ['-128', int8, '0003080080'],
    // Its sign changes for a number only the other one holds, as in the app's field
    ['200', int8, '00020800c8'],
    ['2.5', float, '010140000000000000000440'],
    ['2', float, '010140000000000000000040'],
  ])('reads %s', async (typed, given, hex) => {
    expect((await nodesGiven(given, '--in', `In=${typed}`)).in.value).toEqual({
      hex,
      valueType: 'number',
    });
  });

  it('reads a small file', async () => {
    const given = { ...auto, files: { n: '300\r\n' } };
    expect((await nodesGiven(given, '--in', 'In=@n')).in.value).toMatchObject({
      hex: '000010002c01',
    });
  });

  const whole = 'This takes a whole number: 1234, 0x4D2, 0b1010 or 0o17.';
  it.each([
    ['abc', auto, whole],
    ['1.5', auto, whole],
    ['', auto, whole],
    ['0x1G', auto, '0x1G isn’t a base-16 number: G isn’t one of its digits.'],
    ['0b', auto, '0b has no digits after its prefix.'],
    ['256', int8, 'This takes a number from -128 to 255.'],
    [String(2n ** 1024n), auto, 'This number needs more than 1,024 bits.'],
    ['x', float, 'This takes a number, such as 1.5 or 2e-3.'],
  ])('refuses “%s”', async (typed, given, text) => {
    expect(await refusal(given, '--in', `In=${typed}`)).toBe(`bineye-cli: “In”: ${text}\n`);
  });
});

describe('a List', () => {
  const list = sheetWith(
    { type: 'listInput', x: 0, y: 0, source: 'src', itemType: 'number' },
    dataSource('src', '1')
  );
  // Its text is a hidden input beside it, which the engine reads a line at a time
  const textOf = (nodes: Loaded['graph']['nodes']) =>
    Object.entries(nodes).find(([id]) => id.startsWith('in~'))?.[1].value;

  it('takes an item a line', async () => {
    expect(textOf(await nodesGiven(list, '--in', 'In=1\n2'))).toEqual({
      hex: '310a32',
      valueType: 'text',
    });
  });

  it('takes items from JSON, an empty one too', async () => {
    const given = { ...list, files: { 'in.json': '{"In": ["a", "", 3, true]}' } };
    expect(textOf(await nodesGiven(given, '--inputs', 'in.json'))).toEqual({
      hex: '610a0a330a747275650a',
      valueType: 'text',
    });
  });

  it('tells a line that is no item before anything else runs, as the engine does', async () => {
    const error = { key: 'list.make.lines.errors.notNumber', values: { line: '2' }, node: 'in' };
    const { exitCode, stderr, log } = await run(
      { ...list, values: { 'in:out': error } },
      ...['--in', 'In=1\nx']
    );
    expect(exitCode).toBe(2);
    expect(stderr).toMatch(/^bineye-cli: “In”: \S/);
    expect(log.windows).toHaveLength(1);
  });
});

describe('a File', () => {
  const link = {
    ...{ id: 'src', kind: 'file', kindVersion: 1, mode: 'linked', name: 'big.bin' },
    ...{ fingerprint: { size: 1 }, path: { relative: 'big.bin', platform: 'posix' } },
  };
  const file = sheetWith({ type: 'source', x: 0, y: 0, source: 'src' }, link);

  it('takes another file, and never looks for its own', async () => {
    const { log } = await run({ ...file, files: { mine: 'abc' } }, '--in', 'In=@mine');
    expect(log.opened).toEqual(['/work/doc.bineye', 'mine']);
  });

  it('takes nothing typed', async () => {
    expect(await refusal(file, '--in', 'In=abc')).toBe(
      'bineye-cli: This input takes a file: In=@FILE, or In=- for what is piped in.\n'
    );
  });
});

describe('Words', () => {
  const words = (...sheets: object[]): StandIn => ({
    files: { '/work/doc.bineye': wordsDocument(...sheets) },
  });
  const signedSheet = (id: string, displayName: string, bits: number) => ({
    ...{ id, displayName, type: 'number', int: '0x0', intResolution: bits, numberDefinitions: [] },
    signMap: { [`0:${bits}`]: true },
  });
  const link = { id: 'l', type: 'number', x: 0, y: 0, refId: 'n' };

  it.each([8, 16, 32, 64, 128, 256, 512, 1024])(
    'a signed number sheet of %d bits reads back what it was given, in any base',
    async bits => {
      const given = words(
        signedSheet('n', 'Word', bits),
        calculator('c', 'Calc', [link, wordsMonitor('m', 'Out', true)], [wordsEdge('l', 'm')])
      );
      // -2 is every bit but the lowest
      const pattern = (1n << BigInt(bits)) - 2n;
      const most = (1n << BigInt(bits - 1)) - 1n;
      const least = -most - 1n;
      for (const [typed, value] of [
        ['-2', '-2'],
        [`0x${pattern.toString(16)}`, '-2'],
        [`0b${pattern.toString(2)}`, '-2'],
        [`0o${pattern.toString(8)}`, '-2'],
        [String(most), String(most)],
        [String(least), String(least)],
      ])
        expect(await run(given, '--in', `Word=${typed}`)).toMatchObject({
          ...{ stdout: value, stderr: '', exitCode: 0 },
        });
      expect(await refusal(given, '--in', `Word=${most + 1n}`)).toBe(
        `bineye-cli: “Word”: This takes a number from ${least} to ${most}.\n`
      );
    }
  );

  it.each([
    ['5', { number: 5, bits: 8, signed: false }],
    ['300', { number: 300, bits: 16, signed: false }],
    ['-1', { number: -1, bits: 8, signed: true }],
    ['0x1_0000', { number: 65536, bits: 32, signed: false }],
  ])('a Number takes the width of %s', async (typed, value) => {
    const monitor = wordsMonitor('m', 'Out', value.signed);
    const nodes = [{ ...number('n', '0x0', 8), name: 'N' }, monitor];
    const given = words(calculator('c', 'Calc', nodes, [wordsEdge('n', 'm')]));
    const { result } = await runDocument(given, DOC, '--in', `N=${typed}`);
    expect(result.outputs[0]).toMatchObject(value);
    expect(result.inputs).toEqual({
      set: [{ sheet: 'Calc', sheetId: 'c', name: 'N', id: 'n' }],
      saved: [],
    });
  });

  it('a Number monitor reads the bits by its own sign, as it shows them', async () => {
    const nodes = [
      { ...number('n', '0xceef', 16), name: 'N' },
      wordsMonitor('s', 'Signed', true),
      wordsMonitor('u', 'Unsigned'),
    ];
    const wires = [wordsEdge('n', 's'), wordsEdge('n', 'u')];
    const { result } = await runDocument(words(calculator('c', 'Calc', nodes, wires)), DOC);
    expect(result.outputs).toMatchObject([
      { number: -12561, signed: true, hex: 'ceef' },
      { number: 52975, signed: false, hex: 'ceef' },
    ]);
  });

  it('a Switch is on or off', async () => {
    const toggle = { id: 's', type: 'switch', x: 0, y: 0, on: false, name: 'S' };
    const given = words(
      calculator('c', 'Calc', [toggle, wordsMonitor('m', 'Out')], [wordsEdge('s', 'm')])
    );
    for (const on of ['on', 'TRUE', '1'])
      expect((await run(given, '--in', `S=${on}`)).stdout).toBe('1');
    for (const off of ['off', 'false', '0'])
      expect((await run(given, '--in', `S=${off}`)).stdout).toBe('0');
    expect(await refusal(given, '--in', 'S=2')).toBe('bineye-cli: “S”: A switch is on or off.\n');
  });

  it('gives an output of a node by its id, which has no bytes', async () => {
    const not = { id: 'not', type: 'operation', x: 0, y: 0, operation: 'bitwise-not' };
    const edge = { from: { node: 'n', port: 'output' }, to: { node: 'not', port: 'input-a' } };
    const given = words(calculator('c', 'Calc', [number('n', '0x0f', 8), not], [edge]));
    // NOT 0x0f in 8 bits is 0xf0
    expect((await run(given, '--out-id', 'c/not')).stdout).toBe('240');
    expect(await run(given, '--out-id', 'c/not', '--format', 'raw')).toMatchObject({
      exitCode: 1,
      stdout: '',
      stderr:
        '“c/not.output” has the type number, which has no bytes of its own. Ask for it as text or json.\n',
    });
  });
});

describe('the outputs', () => {
  const two = (values: StandIn['values']): StandIn => ({
    manifest: bitsMixerDocument(
      [
        bitsMixerSheet(
          's',
          'Sheet',
          [
            inputNode('in', 'src', 'In'),
            opNode('a', 'hash.sha1.digest'),
            opNode('b', 'text.case.change'),
            viewNode('ma', 'hex', 'First one'),
            viewNode('mb', 'hex', 'Second'),
          ],
          [wire('in', 'a'), wire('in', 'b'), wire('a', 'ma'), wire('b', 'mb')]
        ),
      ],
      [dataSource('src', 'x')]
    ),
    values,
  });
  const values = { 'a:out': Uint8Array.from([1, 0xff]), 'b:out': utf8('one\ntwo\n') };

  it('one is its value alone, with the line break it has or has not', async () => {
    expect((await run(two(values), '--out', 'Second')).stdout).toBe('one\ntwo\n');
    expect((await run(two(values), '--out', 'First one')).stdout).toBe('01ff');
  });

  it('a terminal gets a line break where there is none', async () => {
    const given = { ...two(values), terminal: true };
    expect((await run(given, '--out', 'Second')).stdout).toBe('one\ntwo\n');
    expect((await run(given, '--out', 'First one')).stdout).toBe('01ff\n');
  });

  it('several have their names, and a value of several lines is under its own', async () => {
    expect((await run(two(values))).stdout).toBe('First one: 01ff\nSecond:\n  one\n  two\n');
  });

  it('come in the order they are asked for, each once, and nothing else is worked out', async () => {
    const asked = ['--out', 'Second', '--out', 'Second', '--out-id', 's/a.out'];
    const { stdout } = await run(two(values), ...asked);
    expect(stdout).toBe('Second:\n  one\n  two\ns/a.out: 01ff\n');
    const { log } = await run(two(values), '--out', 'Second');
    expect(log.windows.map(({ port }) => port)).toEqual(['b:out']);
  });

  it('--out takes an id too', async () => {
    expect((await run(two(values), '--out', 's/a.out')).stdout).toBe('01ff');
  });

  it('--all gives every one, in the order of the document', async () => {
    const { stdout, log } = await run(two(values), '--all');
    expect(stdout).toBe(
      's/a.out: 01ff\ns/b.out:\n  one\n  two\nFirst one: 01ff\nSecond:\n  one\n  two\n'
    );
    expect(log.windows.map(({ port }) => port)).toEqual(['a:out', 'b:out', 'a:out', 'b:out']);
  });

  it('an error goes to stderr with the node it happened on, and the others are printed', async () => {
    const error = { key: 'engine.errors.cancelled', node: 'a' };
    const { exitCode, stdout, stderr } = await run(two({ ...values, 'a:out': error }));
    expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: 'Second:\n  one\n  two\n' });
    expect(stderr).toMatch(/^“First one” has no value: SHA-1: \S.*\n$/);
  });

  it('a limit that stopped one is told', async () => {
    const given = { ...two(values), limits: { a: { limit: 'passes', value: '64' } } };
    const { exitCode, stdout, stderr } = await run(given, '--out', 'First one');
    expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: '01ff' });
    expect(stderr).toBe(
      '“First one” isn’t complete: SHA-1: Stopped at 64 passes, this node’s limit: it gives the last of them\n'
    );
  });

  it('a long one is cut, with how to get all of it', async () => {
    const given = two({ ...values, 'a:out': new Uint8Array(100 * 1024) });
    const { exitCode, stdout, stderr } = await run(given, '--out', 'First one');
    expect(exitCode).toBe(0);
    expect(stdout).toHaveLength(128 * 1024);
    expect(stderr).toBe(
      '“First one”: only the first 64 KB of 100 KiB are shown. For all of it: --out "First one" --format raw\n'
    );
  });

  it('a name that none has: the nearest, and those there are', async () => {
    expect(await refusal(two(values), '--out', 'Secnd')).toBe(
      [
        'bineye-cli: The document has no output called “Secnd”. Did you mean “Second”? It has these:',
        '  --out "First one"',
        '  --out Second',
        '  --out-id s/a.out  (SHA-1, Sheet)',
        '  --out-id s/b.out  (Change case, Sheet)',
        '',
      ].join('\n')
    );
  });

  it('raw gives the bytes of one, which the script never has', async () => {
    const { log, stdout, exitCode } = await run(two(values), '--out', 'Second', '--format', 'raw');
    expect({ raw: log.raw, stdout, exitCode }).toEqual({ raw: 'b:out', stdout: '', exitCode: 0 });
    expect(await refusal(two(values), '--format', 'raw')).toContain(
      '--format raw gives one result, and this would be 2. Choose one with --out.'
    );
  });

  it('raw that fails while it is written says why', async () => {
    const outcome = { ok: true, outcome: 'error', error: { key: 'engine.errors.cancelled' } };
    const given = { ...two(values), writes: outcome };
    const { exitCode, stderr } = await run(given, '--out', 'Second', '--format', 'raw');
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(/^“Second” isn’t complete: (?!engine\.)\S.*\n$/);
  });

  it('raw writes nothing for an error', async () => {
    const error = { key: 'engine.errors.cancelled', node: 'a' };
    const given = two({ ...values, 'a:out': error });
    const { log, exitCode } = await run(given, '--out', 'First one', '--format', 'raw');
    expect({ raw: log.raw, exitCode }).toEqual({ raw: undefined, exitCode: 1 });
  });

  it('the time is told to the program', async () => {
    expect((await run(two(values), '--max-time', '1.5')).log.deadline).toBe(1.5);
    for (const wrong of ['0', '-1', '1e3', 'x', ''])
      expect(await refusal(two(values), `--max-time=${wrong}`)).toBe(
        `bineye-cli: --max-time takes a number of seconds above 0, not “${wrong}”.\n`
      );
  });
});

describe('a Text view', () => {
  const shown = (bytes: Uint8Array, encoding = 'auto'): StandIn => ({
    manifest: bitsMixerDocument(
      [
        bitsMixerSheet(
          's',
          'Sheet',
          [inputNode('in', 'src'), { ...viewNode('m', 'text', 'Out'), encoding }],
          [wire('in', 'm')]
        ),
      ],
      [dataSource('src', 'x')]
    ),
    values: { 'in:out': bytes },
  });

  it.each([
    ['UTF-8', [0xc3, 0xa9, 0x0a], 'auto', 'é\n'],
    ['its own encoding', [0xe9], 'iso-8859-1', 'é'],
    ['no text, so hex', [0xe9], 'auto', 'e9'],
    ['control characters, so hex', [0x1b, 0x5b], 'auto', '1b5b'],
    ['nothing', [], 'auto', ''],
  ])('prints bytes as the text it shows: %s', async (_, bytes, encoding, stdout) => {
    expect((await run(shown(Uint8Array.from(bytes), encoding))).stdout).toBe(stdout);
  });

  it('keeps the bytes beside the text in JSON', async () => {
    const { result } = await runDocument(shown(utf8('é')), DOC);
    expect(result.outputs[0]).toMatchObject({ type: 'bytes', hex: 'c3a9', text: 'é' });
  });

  it('leaves out a character that the cut went through', async () => {
    const { stdout } = await run(shown(utf8(`a${'é'.repeat(40 * 1024)}`)));
    expect(stdout).toBe(`a${'é'.repeat(32 * 1024 - 1)}`);
  });
});

describe('the names of inputs', () => {
  const sheet = (id: string, name: string) =>
    bitsMixerSheet(
      id,
      name,
      [inputNode('in', 'src', 'Key'), viewNode('m', 'hex', 'Out')],
      [wire('in', 'm')]
    );
  const both: StandIn = {
    manifest: bitsMixerDocument([sheet('s1', 'A'), sheet('s2', 'B')], [dataSource('src', 'x')]),
    values: { 'in:out': utf8('x') },
  };

  it('two sheets with one: each is told with its own', async () => {
    expect(await refusal(both, '--in', 'Key=1', '--out', 'A/Out')).toBe(
      [
        'bineye-cli: “Key=1” can mean more than one of these. Use one as it’s written here:',
        '  --in A/Key',
        '  --in B/Key',
        '',
      ].join('\n')
    );
    expect((await run(both, '--in', 'B/Key=1')).stdout).toBe('A/Out: 78\nB/Out: 78\n');
  });

  it('--sheet gives the outputs of a sheet, by its name or its id', async () => {
    expect((await run(both, '--sheet', 'B')).stdout).toBe('78');
    expect((await run(both, '--sheet', 's1', '--sheet', 'B')).stdout).toBe(
      'A/Out: 78\nB/Out: 78\n'
    );
    expect(await refusal(both, '--sheet', 'C')).toBe(
      'bineye-cli: The document has no sheet called “C”. It has these:\n  --sheet A\n  --sheet B\n'
    );
  });

  it('each input once, and what is piped in once', async () => {
    expect(await refusal(both, '--in', 'A/Key=1', '--in-id', 's1/in=2')).toBe(
      'bineye-cli: “A/Key” is set twice. Give it one value.\n'
    );
    expect(await refusal(both, '--in', 'A/Key=-', '--in', 'B/Key=-')).toBe(
      'bineye-cli: What is piped in can go to one input only.\n'
    );
  });

  const json = (entries: unknown): StandIn => ({
    ...both,
    files: { 'in.json': JSON.stringify(entries), 'key.bin': 'k' },
  });

  it('JSON says which sheet, which id, and which file', async () => {
    const given = json([
      { sheet: 'B', name: 'Key', value: '7' },
      { id: 's1/in', file: 'key.bin' },
    ]);
    const { result } = await runDocument(given, DOC, '--inputs', 'in.json');
    expect(result.inputs.set.map(({ sheetId }) => sheetId)).toEqual(['s2', 's1']);
  });

  it.each([
    [
      'no value',
      json([{ name: 'A/Key' }]),
      'Entry 1 of in.json needs a “name” or an “id”, and a “value” or a “file”.',
    ],
    [
      'a number JSON rounds',
      json({ 'A/Key': 2 ** 53 }),
      '“A/Key” in in.json: JSON would round this number. Write it in quotes to keep all its digits.',
    ],
    [
      'a list for one value',
      json({ 'A/Key': ['1'] }),
      '“A/Key” in in.json: only a List takes a list of values.',
    ],
    [
      'a name twice, which JSON.parse would keep once',
      { ...both, files: { 'in.json': '{"A/Key": "1", "B/Key": {"A/Key": 0}, "A/Key": "2"}' } },
      '“A/Key” is set twice. Give it one value.',
    ],
    [
      'no JSON',
      { ...both, files: { 'in.json': '{' } },
      'in.json isn’t JSON that can be read: {"NAME": "VALUE"}.',
    ],
  ])('JSON with %s', async (_, given, said) => {
    expect(await refusal(given, '--inputs', 'in.json')).toBe(`bineye-cli: ${said}\n`);
  });
});
