/** An op's page from its files: what it says of the errors, the limits, the ports and the values */
import docs from '../../../src-app/i18n/languages/en/docs';
import type { OpExample, OpParam, OpSpec, OpTexts } from '../tools/bitsmixer/op-spec';
import { plainText, type Block, type Field } from './body';
import { opPage, type DocOp } from './op-page';
import { renderText } from './text';

const spec = (id: string, params: OpParam[] = []): OpSpec => ({
  id,
  version: 1,
  paramsVersion: 1,
  category: 'bytes',
  since: '4.3.0',
  inputs: [{ id: 'in', type: 'bytes' }],
  outputs: [{ id: 'out', type: 'bytes' }],
  params,
  shape: 'whole',
  seekable: false,
  outputSize: { unknown: true },
  engines: { native: true, wasm: true },
  purity: 'pure',
  failsOnInput: true,
});

const PORT = { label: 'Bytes', tooltip: 'The bytes' };

function op(
  id: string,
  {
    params = [],
    paramTexts = {},
    errors = {},
    examples = [],
    maxInput,
  }: {
    params?: OpParam[];
    paramTexts?: OpTexts['params'];
    errors?: Record<string, string>;
    examples?: OpExample[];
    maxInput?: number;
  }
): DocOp {
  const own = Object.fromEntries(params.map(p => [p.id, { label: p.id, tooltip: 'A value' }]));
  return {
    spec: { ...spec(id, params), ...(maxInput ? { limits: { maxInput } } : {}) } as OpSpec,
    texts: {
      title: 'An op',
      description: 'Does something.',
      ports: { in: PORT, out: PORT },
      params: { ...own, ...paramTexts },
      errors,
      examples: Object.fromEntries(examples.map(({ id }) => [id, 'An example'])),
    },
    folder: 'bytes/an-op',
    examples,
  };
}

const page = (of: DocOp) =>
  opPage(of, {
    language: 'en',
    texts: docs.page,
    app: {
      categories: { bytes: 'Bytes' },
      categoryHints: {},
      types: { text: 'text', list: 'list', bytes: 'bytes' },
      listOf: 'list of {{items}}',
      plural: {},
      pixelFormats: {},
    },
    ops: new Map([[of.spec.id, of]]),
    engineErrors: {},
  });

const shown = (of: DocOp) => page(of).body;

/** The error lines, each value's name in ‹› */
function errorLines(of: DocOp): string[] {
  const list = shown(of).find(block => block.kind === 'list') as Extract<Block, { kind: 'list' }>;
  return list.items.map(([line]) =>
    line.kind === 'paragraph'
      ? line.children
          .map(part =>
            typeof part !== 'string' && part.kind === 'slot' ? `‹${part.name}›` : plainText([part])
          )
          .join('')
      : ''
  );
}

function fact(of: DocOp, param: string, name: string): string | undefined {
  const fields = shown(of).flatMap((block): Field[] =>
    block.kind === 'fields' ? block.items : []
  );
  const found = fields.find(({ id }) => id === `param-${param}`)?.facts.find(f => f.name === name);
  return found && plainText(found.text);
}

it('uses the full port and setting descriptions when present', () => {
  const tooltip = 'The short hover';
  const description = 'The full text for the reference page. '.repeat(5).trim();
  const of = op('bytes.op.test', {
    params: [{ id: 'value', type: 'int', control: 'number', default: 0 }],
    paramTexts: { value: { label: 'Value', tooltip, description } },
  });
  of.texts.ports.out = { ...PORT, tooltip, description };
  const lines = shown(of).flatMap(block =>
    block.kind === 'fields' ? block.items.map(({ id, text }) => [id, plainText(text)]) : []
  );
  expect(lines).toEqual(
    expect.arrayContaining([
      ['port-in', PORT.tooltip],
      ['port-out', description],
      ['param-value', description],
    ])
  );
});

it('shows the op’s table after its parameters', () => {
  const of = op('bytes.op.test', {});
  expect(shown(of).some(block => block.kind === 'heading' && block.id === 'table')).toBe(false);
  of.texts.table = { title: 'The codes', head: ['Name', 'Code'], rows: [['AND', '`0x88`']] };
  const at = shown(of).findIndex(block => block.kind === 'heading' && block.id === 'table');
  expect(shown(of)[at + 1]).toEqual({
    kind: 'table',
    head: [['Name'], ['Code']],
    rows: [[['AND'], [{ kind: 'code', children: ['0x88'] }]]],
  });
});

const size = (id: string, limits: Partial<OpParam>): OpParam =>
  ({ id, type: 'int', control: 'number', unit: 'bytes', default: 0, ...limits }) as OpParam;

describe('the errors', () => {
  it('name a value as the op means it, where one name stands for two things', () => {
    const errors = { e: 'A has {{a}} and B has {{b}}' };
    expect(errorLines(op('analyse.bytes.distance', { errors }))).toEqual([
      'A has ‹size of A› and B has ‹size of B›',
    ]);
    expect(errorLines(op('record.tree.merge', { errors }))).toEqual([
      'A has ‹kind of A› and B has ‹kind of B›',
    ]);
  });

  it('show a line once, whatever number of causes say it', () => {
    const errors = { one: 'No {{name}}', two: 'No {{name}}', two_one: 'No name', three: 'None' };
    expect(errorLines(op('bytes.an.op', { errors }))).toEqual(['No ‹name›', 'None']);
  });
});

describe('a size', () => {
  it('is in a unit only when that says it exactly', () => {
    const params = [
      size('odd', { min: 1, max: 16320, default: 32 }),
      size('even', { min: 1024, max: 2 ** 30, default: 1536 }),
    ];
    const of = op('bytes.an.op', { params, maxInput: 65537 });
    expect(fact(of, 'odd', 'Values')).toBe('1 B to 16320 B');
    expect(fact(of, 'even', 'Values')).toBe('1 KiB to 1 GiB');
    expect(fact(of, 'even', 'Default')).toBe('1536 B');
    expect(renderText(page(of))).toContain('Largest input  65537 B');
  });

  it('says no limit that only means there is none', () => {
    const most = Number.MAX_SAFE_INTEGER;
    const of = op('bytes.an.op', {
      params: [size('free', { min: -most, max: most }), size('from', { min: 0, max: most })],
    });
    expect(fact(of, 'free', 'Values')).toBeUndefined();
    expect(fact(of, 'from', 'Values')).toBe('at least 0 B');
  });
});

it('a parameter’s port says everything it takes', () => {
  const label = { id: 'label', type: 'text', control: 'text', default: 'X' };
  const params = [{ ...label, port: { type: 'text', accepts: ['list'] } }] as OpParam[];
  expect(fact(op('bytes.an.op', { params }), 'label', 'Can be wired')).toBe('text or list');
});

describe('in plain text', () => {
  const measure = {
    params: [
      { id: 'measure', type: 'enum', control: 'select', default: 'a', values: ['a', 'b', 'c'] },
      {
        id: 'unit',
        type: 'int',
        control: 'number',
        default: 0,
        visibleWhen: { param: 'measure', in: ['a', 'b'] },
      },
    ] as OpParam[],
    paramTexts: {
      measure: {
        label: 'Measure',
        tooltip: 'What is counted',
        values: { a: 'Hamming, bits', b: 'Hamming, bytes', c: 'Levenshtein' },
      },
    },
  };

  it('a value with a comma stays one value', () => {
    const of = op('bytes.an.op', measure);
    expect(renderText(page(of))).toContain('Hamming, bits; Hamming, bytes; Levenshtein');
    expect(fact(of, 'unit', 'Only when')).toBe('Measure is Hamming, bits or Hamming, bytes');
  });

  it('a value in hex says so: an input’s, a parameter’s and a result’s', () => {
    const params = [
      { id: 'key', type: 'bytes', control: 'bytes', default: { hex: '00ff' } },
    ] as OpParam[];
    const example = {
      id: 'one',
      source: 'by hand',
      graph: {
        nodes: {
          data: { type: 'input', value: { hex: '3132' } },
          run: { type: 'op', op: 'bytes.an.op', params: { key: { hex: '1234' } } },
          words: { type: 'input', value: { text: '3132' } },
          again: { type: 'op', op: 'bytes.an.op', params: {} },
        },
        wires: [
          { from: 'data.out', to: 'run.in' },
          { from: 'words.out', to: 'again.in' },
        ],
      },
      steps: [
        {
          name: 'Out',
          request: { node: 'run' },
          expect: { outcome: 'ok', out: { hex: '5678' } },
        },
      ],
    } as unknown as OpExample;
    const text = renderText(page(op('bytes.an.op', { params, examples: [example] })));
    expect(text).toContain('Default: 00 ff (hex)');
    expect(text).toContain('  Bytes (hex): 3132\n');
    expect(text).toContain('    key (hex): 12 34\n');
    expect(text).toContain('  Out (hex): 5678\n');
    expect(text).toContain('  Bytes: 3132\n');
  });

  it('a number or a true or false is in words, in a list too', () => {
    const of = op('bytes.an.op', {});
    const outputs = [
      { id: 'size', type: 'number' },
      { id: 'same', type: 'bool' },
      { id: 'offsets', type: 'list', items: ['number'] },
    ];
    const value = (hex: string) => ({ outcome: 'value', out: { hex } });
    const steps = [
      { name: 'Size', request: { node: 'run' }, expect: value('00001000e803') },
      { name: 'Same', request: { node: 'run', port: 'same' }, expect: value('01') },
      { name: 'Other', request: { node: 'run', port: 'same' }, expect: value('00') },
      {
        name: 'Offsets',
        request: { node: 'run', port: 'offsets' },
        expect: {
          outcome: 'value',
          list: { type: 'number', items: [{ hex: '0000080000' }, { hex: '0000080006' }] },
        },
      },
    ];
    const example = {
      id: 'one',
      source: 'by hand',
      graph: {
        nodes: {
          data: { type: 'input', value: { hex: '00ff' } },
          run: { type: 'op', op: 'bytes.an.op', opVersion: 1 },
        },
        wires: [{ from: 'data.out', to: 'run.in' }],
      },
      steps,
    } as unknown as OpExample;
    const ports = Object.fromEntries(outputs.map(({ id }) => [id, PORT]));
    const text = renderText(
      page({
        ...of,
        spec: { ...of.spec, outputs } as OpSpec,
        texts: {
          ...of.texts,
          ports: { in: PORT, ...ports },
          examples: { one: 'An example' },
        },
        examples: [example],
      })
    );
    expect(text).toContain('  Size: 1000\n');
    expect(text).toContain('  Same: true\n');
    expect(text).toContain('  Other: false\n');
    expect(text).toMatch(/ {2}Offsets:\s+0\n\s+6\n/);
  });

  it('a number of a chosen width says which', () => {
    const value = (hex: string) => ({ outcome: 'value', out: { hex } });
    const example = {
      id: 'one',
      source: 'by hand',
      graph: {
        nodes: {
          data: { type: 'input', value: { hex: '000308009c', valueType: 'number' } },
          run: { type: 'op', op: 'bytes.an.op', opVersion: 1 },
        },
        wires: [{ from: 'data.out', to: 'run.in' }],
      },
      steps: [
        { name: 'Size', request: { node: 'run', port: 'size' }, expect: value('00021000e803') },
      ],
    } as unknown as OpExample;
    const of = op('bytes.an.op', { examples: [example] });
    const spec = { ...of.spec, outputs: [{ id: 'size', type: 'number' }] } as OpSpec;
    const texts = { ...of.texts, ports: { in: PORT, size: PORT } };
    const text = renderText(page({ ...of, spec, texts }));
    expect(text).toContain(': -100 (8 bits, signed)\n');
    expect(text).toContain('  Size: 1000 (16 bits, unsigned)\n');
  });

  it('an example shows what an op does at its default too, a list’s width and an empty list', () => {
    const params = [
      { id: 'operation', type: 'enum', values: ['add', 'sub'], default: 'add' },
      { id: 'mark', type: 'bytes', default: { hex: '0a' } },
    ] as unknown as OpParam[];
    const list = (items: string[]) => ({
      list: { type: 'number', items: items.map(hex => ({ hex })) },
    });
    const example = {
      id: 'one',
      source: 'by hand',
      graph: {
        nodes: {
          data: { type: 'input', value: list(['0002080007', '0002080009']) },
          run: { type: 'op', op: 'bytes.an.op', opVersion: 1, params: { mark: { hex: '2f' } } },
        },
        wires: [{ from: 'data.out', to: 'run.in' }],
      },
      steps: [
        { name: 'Left', request: { node: 'run' }, expect: { outcome: 'value', ...list([]) } },
      ],
    } as unknown as OpExample;
    const paramTexts = { operation: { label: 'Operation', tooltip: '', values: { add: 'ADD' } } };
    const text = renderText(page(op('bytes.an.op', { params, paramTexts, examples: [example] })));
    expect(text).toMatch(/7\n\s+9\n\s+\(8 bits, unsigned\)/);
    expect(text).toContain('Operation: ADD\n');
    expect(text).toContain('mark (hex): 2f "/"\n');
    expect(text).toMatch(/Left:\s+\(empty list\)/);
  });

  it('an output that follows an input has the type that reaches it', () => {
    const of = op('bytes.an.op', {});
    const follows = {
      ...of.spec,
      inputs: [{ id: 'in', type: 'list' }],
      outputs: [
        { id: 'out', type: 'bytes', typeOf: 'in' },
        { id: 'rest', type: 'list', typeOf: 'in' },
      ],
    } as OpSpec;
    const step = (node: string, port: string, expect: object) => ({
      name: `${node} ${port}`,
      request: { node, port },
      expect: { outcome: 'value', ...expect },
    });
    const example = {
      id: 'one',
      source: 'by hand',
      graph: {
        nodes: {
          sizes: {
            type: 'input',
            value: { list: { type: 'number', items: [{ hex: '0000080007' }] } },
          },
          flags: { type: 'input', value: { list: { type: 'bool', items: [{ hex: '01' }] } } },
          first: { type: 'op', op: 'bytes.an.op', opVersion: 1 },
          second: { type: 'op', op: 'bytes.an.op', opVersion: 1 },
          third: { type: 'op', op: 'bytes.an.op', opVersion: 1 },
        },
        wires: [
          { from: 'sizes.out', to: 'first.in' },
          { from: 'first.rest', to: 'second.in' },
          { from: 'flags.out', to: 'third.in' },
        ],
      },
      steps: [
        step('second', 'out', { out: { hex: '00001000e803' } }),
        step('third', 'out', { out: { hex: '01' } }),
      ],
    } as unknown as OpExample;
    const shownPage = page({
      ...of,
      spec: follows,
      texts: { ...of.texts, ports: { in: PORT, out: PORT, rest: PORT }, examples: { one: 'One' } },
      examples: [example],
    });
    const text = renderText(shownPage);
    expect(text).toContain('  second out: 1000\n');
    expect(text).toContain('  third out: true\n');
    const drawn = shownPage.body.flatMap(block =>
      block.kind === 'component' && block.name === 'Example' ? block.data.drawing.nodes : []
    );
    const types = (id: string) =>
      drawn.find(node => node.id === id)?.outputs.map(port => [port.id, port.type]);
    expect(types('second')).toEqual([
      ['out', 'number'],
      ['rest', 'list<number>'],
    ]);
  });
});
