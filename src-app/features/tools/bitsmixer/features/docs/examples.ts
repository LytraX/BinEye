/**
 * An example for every node of BitsMixer that isn't an op, where one says something: its graph, and
 * what each of its views shows. The values are worked out by hand, never copied from the app;
 * scripts/docs/check-examples.mjs opens each one and compares them with what the app gives. What an
 * example says in words is in src-app/i18n/languages/en/docs-bitsmixer.ts.
 *
 * Plain data: a node without an example here doesn't compile. File, Secret and Save to file have
 * none: they need a file of the reader's, or a value that no document holds. A Request has its reply
 * with it, so that nothing is sent.
 */
import type { DrawnValue } from '@shared/docs/drawing';
import type { EntryKind } from '@shared/tools/bitsmixer/node-entries';

/** A view of any kind, with the fields its document has besides its place and size */
export interface ExampleView {
  kind: Extract<EntryKind, `monitor.${string}`>;
  /** A result's name; the page's own node has none */
  name?: string;
  fields?: Readonly<Record<string, unknown>>;
  shows: DrawnValue;
}

export type ExampleNode =
  | ExampleView
  | { kind: 'op'; op: string; params?: Readonly<Record<string, string | number | boolean>> }
  | { kind: 'input'; name?: string; text?: string; hex?: string }
  | { kind: 'input.number'; name?: string; value: number }
  | { kind: 'input.list'; name?: string; type: 'number' | 'text'; items: readonly string[] }
  | { kind: 'request.http'; address: string; reply: ExampleReply }
  | { kind: 'reroute' }
  | { kind: 'tree'; fields: Readonly<Record<string, unknown>>; shows: DrawnValue }
  | { kind: 'chainInput' | 'chainOutput'; name: string; shows: DrawnValue };

/** A reply of JSON over HTTPS, as a server would have sent it */
export interface ExampleReply {
  /** The address that the values make */
  address: string;
  body: string;
}

export interface NodeExample {
  id: string;
  nodes: Readonly<Record<string, ExampleNode>>;
  /** From an output to an input, each `node.port` */
  wires: readonly (readonly [string, string])[];
  /** Ports that a node has or names because of what it holds, by node: a pin, a slot, a row */
  ports?: Readonly<Record<string, readonly ExamplePort[]>>;
}

export interface ExamplePort {
  id: string;
  side: 'in' | 'out';
  label: string;
  type: string;
}

const text = (value: string): DrawnValue => ({ form: 'text', text: value });
const hex = (value: string): DrawnValue => ({ form: 'hex', text: value });
const rows = (lines: readonly string[], looks?: DrawnValue['looks']): DrawnValue => ({
  form: 'rows',
  text: lines.join('\n'),
  ...(looks ? { looks } : {}),
});

/** A smile of 16 × 16 pixels, short enough to type */
export const SMILE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">' +
  '<circle cx="8" cy="8" r="7" fill="#fc3"/>' +
  '<path d="M5 6h1M10 6h1M5 10q3 3 6 0" stroke="#333" fill="none"/></svg>';

/** The two blocks' bars on a scale of 0 to 8 bits per byte: 4, and none */
const ENTROPY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="192" height="96" fill="#a78bfa">' +
  '<path d="M0 .5h192M0 48.5h192M0 95.5h192" stroke="#475569"/>' +
  '<path d="M0 48h96v48H0z"/></svg>';

/** The chain of the two port nodes' pages: bytes in, their hex out */
const CHAIN: Pick<NodeExample, 'nodes' | 'wires'> = {
  nodes: {
    in1: { kind: 'chainInput', name: 'Data', shows: text('BinEye') },
    hex: { kind: 'op', op: 'encode.hex.encode' },
    out1: { kind: 'chainOutput', name: 'Hex', shows: text('42696e457965') },
  },
  wires: [
    ['in1.out', 'hex.in'],
    ['hex.out', 'out1.in'],
  ],
};

export const EXAMPLES = {
  file: [],
  input: [
    {
      id: 'text',
      nodes: {
        node: { kind: 'input', text: 'BinEye' },
        view: { kind: 'monitor.hex', name: 'Its bytes', shows: hex('42696e457965') },
      },
      wires: [['node.out', 'view.in']],
    },
  ],
  'input.number': [
    {
      id: 'add',
      nodes: {
        node: { kind: 'input.number', value: 255 },
        one: { kind: 'input.number', value: 1 },
        add: { kind: 'op', op: 'math.arithmetic.two', params: { operation: 'add' } },
        view: { kind: 'monitor.text', name: 'Sum', shows: text('256') },
      },
      wires: [
        ['node.out', 'add.a'],
        ['one.out', 'add.b'],
        ['add.out', 'view.in'],
      ],
    },
  ],
  'input.list': [
    {
      id: 'sum',
      nodes: {
        node: { kind: 'input.list', type: 'number', items: ['12', '30', '-2'] },
        sum: { kind: 'op', op: 'list.reduce.numbers', params: { by: 'sum' } },
        view: { kind: 'monitor.text', name: 'Sum', shows: text('40') },
      },
      wires: [
        ['node.out', 'sum.in'],
        ['sum.out', 'view.in'],
      ],
    },
  ],
  secret: [],
  variables: [],
  'request.http': [
    {
      id: 'item',
      nodes: {
        id: { kind: 'input.number', name: 'Item', value: 7 },
        node: {
          kind: 'request.http',
          address: 'https://api.example.com/items/{{id}}',
          reply: { address: 'https://api.example.com/items/7', body: '{"id":7,"name":"Kettle"}' },
        },
        status: { kind: 'monitor.text', name: 'Status', shows: text('200') },
        parse: { kind: 'op', op: 'parse.json.parse' },
        view: {
          kind: 'monitor.tree',
          name: 'The item',
          shows: rows(['{ 2 members }', 'id: 7', 'name: "Kettle"']),
        },
      },
      wires: [
        ['id.out', 'node.slot:id'],
        ['node.status', 'status.in'],
        ['node.out', 'parse.in'],
        ['parse.out', 'view.in'],
      ],
      ports: { node: [{ id: 'slot:id', side: 'in', label: '{{id}}', type: 'text' }] },
    },
  ],
  reroute: [
    {
      id: 'split',
      nodes: {
        input: { kind: 'input', text: 'Hi' },
        node: { kind: 'reroute' },
        bytes: { kind: 'monitor.hex', name: 'As hex', shows: hex('4869') },
        text: { kind: 'monitor.text', name: 'As text', shows: text('Hi') },
      },
      wires: [
        ['input.out', 'node.in'],
        ['node.out', 'bytes.in'],
        ['node.out', 'text.in'],
      ],
    },
  ],
  'monitor.hex': [
    {
      id: 'utf-8',
      nodes: {
        input: { kind: 'input', text: 'Price: 25 €' },
        node: {
          kind: 'monitor.hex',
          // As narrow as holds 8 bytes a row
          fields: { width: 400 },
          shows: rows([
            '00000000  50 72 69 63 65 3a 20 32  Price: 2',
            '00000008  35 20 e2 82 ac           5 ...',
          ]),
        },
      },
      wires: [['input.out', 'node.in']],
    },
  ],
  'monitor.text': [
    {
      id: 'encoding',
      nodes: {
        input: { kind: 'input', hex: '636166e9' },
        node: {
          kind: 'monitor.text',
          fields: { encoding: 'iso-8859-1' },
          shows: rows(['1  café']),
        },
      },
      wires: [['input.out', 'node.in']],
    },
  ],
  'monitor.tree': [
    {
      id: 'pin',
      nodes: {
        input: { kind: 'input', text: '{"name": "Ada", "born": 1815}' },
        parse: { kind: 'op', op: 'parse.json.parse' },
        node: {
          kind: 'monitor.tree',
          fields: {
            pins: [{ id: 'pin1', name: 'name', path: '$.name', type: 'text' }],
          },
          shows: rows(['▾ $ { 2 members }', '    name: "Ada"', '    born: 1815'], { 0: 'quiet' }),
        },
        view: { kind: 'monitor.text', name: 'The pinned value', shows: text('Ada') },
      },
      wires: [
        ['input.out', 'parse.in'],
        ['parse.out', 'node.in'],
        ['node.pin1', 'view.in'],
      ],
      ports: { node: [{ id: 'pin1', side: 'out', label: 'name', type: 'text' }] },
    },
  ],
  'monitor.entropy': [
    {
      id: 'blocks',
      nodes: {
        // 16 different bytes, then one byte 16 times
        input: {
          kind: 'input',
          hex: '000102030405060708090a0b0c0d0e0f' + '00'.repeat(16),
        },
        node: {
          kind: 'monitor.entropy',
          fields: { blockSize: 16 },
          shows: {
            form: 'picture',
            text: '2.83 bits per byte',
            src: `data:image/svg+xml,${encodeURIComponent(ENTROPY_SVG)}`,
          },
        },
      },
      wires: [['input.out', 'node.in']],
    },
  ],
  'monitor.image': [
    {
      id: 'svg',
      nodes: {
        input: { kind: 'input', text: SMILE_SVG },
        node: {
          kind: 'monitor.image',
          shows: {
            form: 'picture',
            text: 'SVG · 16 × 16',
            src: `data:image/svg+xml,${encodeURIComponent(SMILE_SVG)}`,
          },
        },
      },
      wires: [['input.out', 'node.in']],
    },
  ],
  'monitor.check': [
    {
      id: 'verdict',
      nodes: {
        input: { kind: 'input', text: 'hello world' },
        node: {
          kind: 'monitor.check',
          fields: {
            checkVersion: 1,
            inputs: ['a'],
            rows: [
              {
                id: 'r1',
                what: { input: 'a', prop: 'size' },
                test: 'eq',
                against: { kind: 'typed', text: '11' },
              },
              {
                id: 'r2',
                what: { input: 'a', prop: 'value' },
                test: 'starts',
                against: { kind: 'typed', text: 'Hello', form: 'text' },
              },
            ],
          },
          shows: rows(['✓ a size = 11', '✗ a starts with “Hello”', '1 of 2 passed'], {
            0: 'good',
            1: 'bad',
            2: 'quiet',
          }),
        },
        passed: { kind: 'monitor.text', name: 'passed', shows: text('false') },
        failures: { kind: 'monitor.text', name: 'failures', shows: text('1') },
      },
      wires: [
        ['input.out', 'node.a'],
        ['node.passed', 'passed.in'],
        ['node.failures', 'failures.in'],
      ],
      ports: { node: [{ id: 'a', side: 'in', label: 'a', type: 'any' }] },
    },
  ],
  'monitor.diff': [
    {
      id: 'lines',
      nodes: {
        a: { kind: 'input', name: 'A', text: 'one\ntwo\nthree' },
        b: { kind: 'input', name: 'B', text: 'one\n2\nthree' },
        node: {
          kind: 'monitor.diff',
          fields: { mode: 'lines' },
          shows: rows(['1 1   one', '2   − two', '  2 + 2', '3 3   three', '1 change'], {
            1: 'bad',
            2: 'good',
            4: 'quiet',
          }),
        },
      },
      wires: [
        ['a.out', 'node.a'],
        ['b.out', 'node.b'],
      ],
    },
  ],
  'monitor.report': [
    {
      id: 'slot',
      nodes: {
        list: { kind: 'input.list', type: 'number', items: ['12', '30', '-2'] },
        sum: { kind: 'op', op: 'list.reduce.numbers', params: { by: 'sum' } },
        node: {
          kind: 'monitor.report',
          fields: {
            text: 'The numbers add up to ${total}.',
            syntax: 'dollar',
            mode: 'split',
            slots: [{ name: 'total' }],
            images: [],
          },
          shows: rows(['The numbers add up to 40.']),
        },
      },
      wires: [
        ['list.out', 'sum.in'],
        ['sum.out', 'node.slot:total'],
      ],
      ports: { node: [{ id: 'slot:total', side: 'in', label: 'total', type: 'any' }] },
    },
  ],
  'monitor.save': [],
  chainInput: [{ id: 'chain', ...CHAIN }],
  chainOutput: [{ id: 'chain', ...CHAIN }],
  tree: [
    {
      id: 'record',
      nodes: {
        born: { kind: 'input.number', name: 'Born', value: 1815 },
        node: {
          kind: 'tree',
          fields: {
            treeVersion: 1,
            outline: [
              { id: 'root', parent: null, kind: 'object' },
              { id: 'r1', parent: 'root', kind: 'text', name: 'name', value: 'Ada' },
              {
                id: 'r2',
                parent: 'root',
                kind: 'number',
                name: 'born',
                value: '0',
                wiredValue: true,
              },
            ],
          },
          shows: rows(['name: Ada', 'born: ← Born']),
        },
        format: { kind: 'op', op: 'format.json.format', params: { style: 'minified' } },
        view: { kind: 'monitor.text', name: 'JSON', shows: text('{"name":"Ada","born":1815}') },
      },
      wires: [
        ['born.out', 'node.r2:value'],
        ['node.out', 'format.in'],
        ['format.out', 'view.in'],
      ],
      ports: { node: [{ id: 'r2:value', side: 'in', label: 'value of born', type: 'number' }] },
    },
  ],
} as const satisfies Record<EntryKind, readonly NodeExample[]>;

/** The ids of a node's examples, which its texts have a caption for */
export type ExampleId<Kind extends EntryKind> = (typeof EXAMPLES)[Kind][number]['id'];
