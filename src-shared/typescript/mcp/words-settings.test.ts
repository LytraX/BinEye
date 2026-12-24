/**
 * @jest-environment node
 *
 * Every setting of a calculator's nodes through `edit_document`: set by the ids the description
 * gives, refused where the node's own control would, and given back to another document whole
 */
import { createHash } from 'node:crypto';
import {
  createEmptyDocument,
  createNumberSheet,
  serializeDocument,
  type CalculatorSheetV2,
  type NumberSheetV2,
} from '../format/words';
import { createCalculatorSheet, type DocumentData } from '../tools/words/edit/sheets';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import { isNameable } from '../tools/words/domain/node-names';
import { nodeSettings, type SettingTakes } from '@shared/tools/words/edit/node-settings';
import { newNodeOfType, NODE_TYPE_IDS } from '@shared/tools/words/node-types/type-ids';
import * as actions from '@shared/tools/words/edit/calculator-sheet';
import { callTool } from './test-calls';
import { applyWordsEdits } from './words-edits';

const NUMBERS = new Map(['n', 'k'].map(id => [id, createNumberSheet(id, `Sheet ${id}`)]));
const START = {
  sheets: { ...Object.fromEntries(NUMBERS), c: createCalculatorSheet('c', 'Calc') },
  sheetOrder: ['n', 'k', 'c'],
} as DocumentData;

const add = (type: string, rest: object = {}) => ({
  ...{ do: 'add_node', sheet: 'c', type, as: 'it', name: undefined },
  ...(type === 'number.link' ? { link: 'Sheet n' } : {}),
  ...rest,
});
const nodesIn = (data: DocumentData) =>
  (data.sheets.c as CalculatorSheetV2).nodes as CalculatorNode[];
const clean = (list: object[]) => JSON.parse(JSON.stringify(list)) as object[];
const edited = (list: object[], data = START) => applyWordsEdits(data, clean(list));

/** Another value of a setting than the one it has, and one it doesn't take */
function others(takes: SettingTakes, value: unknown): { good: unknown; bad: unknown } {
  switch (takes.kind) {
    case 'switch':
      return { good: !value, bad: 'yes' };
    case 'choice':
      return { good: takes.values.find(one => one !== value), bad: 7 };
    case 'range':
      return { good: value === takes.max ? takes.min : takes.max, bad: takes.max + 1 };
    case 'several':
    case 'formats':
      return { good: [...takes.values].slice(0, 2), bad: ['nope'] };
    case 'words':
      return {
        good: [
          { bits: 16, index: 1 },
          { bits: 8, index: 0 },
        ],
        bad: [{ bits: 12, index: 0 }],
      };
    case 'bitRanges':
      return {
        good: [
          { id: 'low', start: 0, length: 3 },
          { id: 'top', start: 1020, length: 4 },
        ],
        bad: [{ start: 1020, length: 5 }],
      };
    case 'directions':
      return { good: { in: 90, out: 270 }, bad: { in: 90, out: 91 } };
    case 'numberSheet':
      return { good: 'k', bad: 'No such sheet' };
  }
}

/** Each type's settings, with those it has only once Wrap is on */
const SETTINGS = NODE_TYPE_IDS.flatMap(type => {
  const node = newNodeOfType(type, { x: 0, y: 0 }, type === 'number.link' ? 'n' : null);
  const bare = nodeSettings(node, undefined, NUMBERS);
  const wrapped = nodeSettings({ ...node, wrap: true } as CalculatorNode, undefined, NUMBERS);
  return [...bare, ...wrapped.filter(({ id }) => !bare.some(one => one.id === id))].map(
    ({ id, takes, value }) => ({ type, param: id, ...others(takes, value) })
  );
});

describe('set_param', () => {
  it.each(SETTINGS)(
    'sets $param of $type, and refuses what it doesn’t take',
    ({ type, param, good, bad }) => {
      const waits = param === 'flags' && SETTINGS.some(s => s.type === type && s.param === 'wrap');
      const before = edited([add(type, waits ? { params: { wrap: true } } : {})]).data;
      const [{ id }] = nodesIn(before);
      const set = (value: unknown) =>
        applyWordsEdits(before, [{ do: 'set_param', sheet: 'c', node: id, param, value }]).data;
      const after = set(good);
      expect(after).not.toEqual(before);
      const now = nodeSettings(
        nodesIn(after)[0],
        undefined,
        new Map(
          Object.entries(after.sheets).filter(([, s]) => s.type === 'number')
        ) as typeof NUMBERS
      ).find(one => one.id === param);
      // The flags are kept in the order of their rows
      expect(now?.value).toEqual(
        param === 'flags' ? expect.arrayContaining(good as unknown[]) : good
      );
      expect(() => set(bad)).toThrow(param === 'link' ? 'No such sheet' : param);
    }
  );

  it('says a setting the node hasn’t, with those it has', () => {
    const data = edited([add('operation.truncate')]).data;
    const of = (param: string) => () =>
      edited([{ do: 'set_param', sheet: 'c', node: nodesIn(data)[0].id, param, value: 1 }], data);
    expect(of('width')).toThrow(
      'operation.truncate has no setting width now. Its settings: targetBits.'
    );
    expect(() => edited([add('monitor.bits', { params: { signed: true } })])).toThrow(
      'monitor.bits has no settings'
    );
  });

  it('leaves an amount that a wire gives, and takes the same one back', () => {
    const { data, reply } = edited([
      add('number', { as: 'a' }),
      add('number', { as: 'b' }),
      add('operation.shift-left', { as: 's', params: { amount: 3 } }),
      { do: 'connect', sheet: 'c', from: 'a', to: 's.input-a' },
      { do: 'connect', sheet: 'c', from: 'b', to: 's.input-b' },
    ]);
    const amount = (value: number) =>
      edited([{ do: 'set_param', sheet: 'c', node: reply.nodes?.s, param: 'amount', value }], data);
    expect(() => amount(4)).toThrow('The wire into input-b gives the amount');
    expect(amount(3).data).toEqual(data);
  });

  it('names the wires that go with the ports it takes away', () => {
    const { data, reply } = edited([
      add('number', { as: 'a' }),
      add('operation.add', { as: 'sum', params: { flags: ['carry'], wrap: true } }),
      add('monitor.led', { as: 'led' }),
      { do: 'connect', sheet: 'c', from: 'a', to: 'sum' },
      { do: 'connect', sheet: 'c', from: 'sum.carry', to: 'led' },
    ]);
    const { sum, led } = reply.nodes as Record<string, string>;
    const off = edited(
      [{ do: 'set_param', sheet: 'c', node: sum, param: 'wrap', value: false }],
      data
    );
    expect(off.reply.unwired).toEqual([{ edit: 0, from: `${sum}.carry`, to: `${led}.input` }]);
    expect((off.data.sheets.c as CalculatorSheetV2).edges).toHaveLength(1);
  });

  it('wires a range by the bits its port shows', () => {
    const { data } = edited([
      add('selector.bit-range', { as: 'r', params: { ranges: [{ start: 8, length: 8 }] } }),
      add('monitor.number', { as: 'm' }),
      { do: 'connect', sheet: 'c', from: 'r.8-15', to: 'm' },
    ]);
    expect((data.sheets.c as CalculatorSheetV2).edges).toHaveLength(1);
  });
});

describe('set_value', () => {
  it.each([
    [true, true],
    ['1', true],
    [1, true],
    ['off', false],
    [0, false],
  ])('puts a Switch at %s', (value, on) => {
    const { data } = edited([
      add('switch', { params: { on: !on } }),
      { do: 'set_value', sheet: 'c', node: 'it', value },
    ]);
    expect(nodesIn(data)[0]).toMatchObject({ on });
  });

  it('keeps a Number’s width where it is given, and cuts no value for it', () => {
    const set = (value: string, bits: number, signed = false) =>
      nodesIn(
        edited([
          add('number', { params: { signed } }),
          { do: 'set_value', sheet: 'c', node: 'it', value, bits },
        ]).data
      )[0];
    expect(set('5', 64)).toMatchObject({ int: 5n, intResolution: 64 });
    expect(set('-1', 16)).toMatchObject({ int: 0xffffn, signMap: { '0:16': true } });
    expect(() => set('200', 8, true)).toThrow('needs 16 bits');
    expect(set('0xC8', 8, true)).toMatchObject({ int: 200n, signMap: { '0:8': true } });
  });
});

/** What an edit calls each thing that can change a calculator sheet in the app */
const EDITS: Record<keyof typeof actions, string | null> = {
  addNode: 'add_node',
  addWiredNode: 'add_node',
  addBitRange: 'ranges',
  changeFrames: 'set_frame',
  connect: 'connect',
  disconnectPort: 'disconnect',
  disconnectReceiver: 'disconnect',
  linkNumberNode: 'link',
  moveNode: 'move_node',
  moveNodes: 'move_node',
  removeBitRange: 'ranges',
  removeNode: 'remove_node',
  removeNodes: 'remove_node',
  setBitRange: 'ranges',
  setBitRanges: 'ranges',
  setComposerWords: 'wordBits',
  setInputCount: 'inputs',
  setLedMonitorColor: 'color',
  setMonitorFormats: 'formats',
  setMonitorSigned: 'signed',
  setNodeName: 'name_node',
  setNumberNodeFormats: 'formats',
  setNumberNodeValue: 'set_value',
  setOperationAmount: 'amount',
  setOperationFlags: 'flags',
  setOperationFormat: 'format',
  setOperationRounding: 'rounding',
  setOperationTargetBits: 'targetBits',
  setOperationTargetFormat: 'targetFormat',
  setOperationUnsigned: 'unsigned',
  setOperationWrap: 'wrap',
  setRerouteDirections: 'directions',
  setSwitchNodeOn: 'on',
  toggleSelection: 'words',
  turnReroute: 'directions',
  turnReroutes: 'directions',
  unlinkNumberNode: 'link',
  // A bend is a Reroute and two wires; where the window looks is the user's own
  splitEdge: null,
  setViewport: null,
  nodesById: null,
};

it('has an edit for all that a node’s controls and its menu change', () => {
  expect(Object.keys(EDITS).sort()).toEqual(Object.keys(actions).sort());
  const params = new Set(SETTINGS.map(({ param }) => param));
  const edits = Object.values(EDITS).filter(name => name !== null);
  const unknown = edits.filter(
    name => !params.has(name) && !/^(add|move|remove|name|set)_|connect$/.test(name)
  );
  expect(unknown).toEqual([]);
});

interface Described {
  inputs: { id: string; type: string; value: { text: string; bits: number } }[];
  sheets: {
    id: string;
    name: string;
    nodes: { id: string; kind: string; name?: string; x: number; y: number; params?: object }[];
    wires: { from: { node: string; port: string }; to: { node: string; port: string } }[];
  }[];
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const FILE = '/out/a.bineye';

async function described(bytes: Uint8Array): Promise<Described['sheets'][number] & Described> {
  const parts: Described[] = [];
  for (let from = 0; from !== -1; ) {
    const { reply } = await callTool<Described & { left?: { from?: number } }>(
      'describe_document',
      { document: FILE, sheets: ['Calc'], full: true, values: true, from },
      { files: { [FILE]: bytes } }
    );
    expect(reply.error).toBeUndefined();
    parts.push(reply);
    from = reply.left?.from ?? -1;
  }
  const sheets = parts.flatMap(part => part.sheets);
  return {
    ...sheets[0],
    sheets,
    inputs: parts.flatMap(part => part.inputs),
    nodes: sheets.flatMap(({ nodes }) => nodes),
    wires: sheets.flatMap(({ wires }) => wires),
  };
}

async function made(edits: object[]): Promise<Uint8Array> {
  const bytes = new Uint8Array(Buffer.from(serializeDocument(createEmptyDocument('n1'))));
  const { reply, log } = await callTool(
    'edit_document',
    { document: FILE, revision: sha256(bytes), edits: clean(edits) },
    { files: { [FILE]: bytes } }
  );
  expect(reply.error).toBeUndefined();
  return log.written[FILE];
}

it('refuses a name where a node has none, and says which have one', () => {
  for (const type of NODE_TYPE_IDS) {
    const node = newNodeOfType(type, { x: 0, y: 0 }, type === 'number.link' ? 'n' : null);
    const naming = () => edited([add(type, { name: 'Mine' })]);
    if (isNameable(node)) expect(naming).not.toThrow();
    else expect(naming).toThrow(`A node ${type} has no name of its own: a number, a switch and`);
  }
});

it('gives every node with every setting in a form that makes it again', async () => {
  const calc = { do: 'add_sheet', type: 'calculator', name: 'Calc', as: 'c' };
  const settings = new Map<string, Record<string, unknown>>();
  for (const { type, param, good } of SETTINGS) {
    const value = param === 'link' ? 'Number A' : good;
    settings.set(type, { ...settings.get(type), [param]: value });
  }
  const nodes = NODE_TYPE_IDS.map((type, i) => ({
    ...{ do: 'add_node', sheet: 'c', type, as: `at${i}`, at: { x: i * 700, y: 0 } },
    ...(isNameable(newNodeOfType(type, { x: 0, y: 0 }, type === 'number.link' ? 'n' : null))
      ? { name: `Node ${i}` }
      : {}),
    ...(type === 'number' ? { params: { formats: ['A16', 'FLOAT'], signed: true } } : {}),
    ...(type !== 'number' && settings.has(type) ? { params: settings.get(type) } : {}),
  }));
  const number = `at${NODE_TYPE_IDS.indexOf('number')}`;
  const first = await described(
    await made([
      calc,
      ...nodes,
      { do: 'set_value', sheet: 'c', node: number, value: -5, bits: 32 },
      {
        do: 'connect',
        sheet: 'c',
        from: number,
        to: `at${NODE_TYPE_IDS.indexOf('operation.truncate')}`,
      },
      {
        do: 'connect',
        sheet: 'c',
        from: number,
        to: 'at' + NODE_TYPE_IDS.indexOf('selector.bit-range'),
        toSide: 'top',
      },
      {
        do: 'connect',
        sheet: 'c',
        from: `at${NODE_TYPE_IDS.indexOf('selector.bit-range')}.top`,
        to: 'at' + NODE_TYPE_IDS.indexOf('monitor.led'),
      },
    ])
  );
  expect(first.nodes).toHaveLength(NODE_TYPE_IDS.length);

  const again = await described(
    await made([
      calc,
      ...first.nodes.map(({ id, kind, name, x, y, params }) => ({
        ...{ do: 'add_node', sheet: 'c', type: kind, as: id, name, at: { x, y }, params },
      })),
      ...first.inputs.flatMap(({ id, type, value }) =>
        type === 'number' && first.nodes.some(n => n.id === id)
          ? [{ do: 'set_value', sheet: 'c', node: id, value: value.text, bits: value.bits }]
          : []
      ),
      ...first.wires.map(({ from, to, ...sides }) => ({
        ...{ do: 'connect', sheet: 'c', from: `${from.node}.${from.port}` },
        ...{ to: `${to.node}.${to.port}`, ...sides },
      })),
    ])
  );
  const ids = new Map(first.nodes.map(({ id }, i) => [again.nodes[i].id, id]));
  const renamed = JSON.parse(
    JSON.stringify({ nodes: again.nodes, wires: again.wires, inputs: again.inputs }),
    (_, value: unknown) => {
      if (typeof value !== 'string') return value;
      return [...ids].reduce((text, [now, was]) => text.split(now).join(was), value);
    }
  ) as Described;
  const sheetless = (list: object[]) =>
    list.map(one => ({ ...one, sheetId: undefined, ref: undefined, use: undefined }));
  expect(renamed).toMatchObject({ nodes: first.nodes, wires: first.wires });
  expect(sheetless(renamed.inputs)).toEqual(sheetless(first.inputs));
});

describe('what an edit gives is taken as given, or refused', () => {
  const refusal = (list: object[], data?: DocumentData) => {
    try {
      edited(list, data);
      return 'made';
    } catch (error) {
      return (error as Error).message;
    }
  };
  const { n, c } = START.sheets;
  const ONE = { ...START, sheets: { n, c }, sheetOrder: ['n', 'c'] } as DocumentData;
  const first = (data: DocumentData) => nodesIn(data)[0] as unknown as Record<string, unknown>;
  const set = (param: string, value: unknown) => ({
    ...{ do: 'set_param', sheet: 'c', node: 'it', param, value },
  });

  it('a link of null is none, and one that names no sheet is refused', () => {
    expect(first(edited([add('number', { link: null })], ONE).data).refId).toBeNull();
    for (const link of [5, '']) {
      expect(refusal([add('number', { link })], ONE)).not.toBe('made');
      expect(refusal([add('number'), set('link', link)], ONE)).not.toBe('made');
    }
  });

  it('a sign given with a link is the linked sheet’s, in either order', () => {
    for (const params of [
      { signed: true, link: 'Sheet n' },
      { link: 'Sheet n', signed: true },
    ]) {
      const { sheets } = edited([add('number', { params })]).data;
      const { intResolution, signMap } = sheets.n as NumberSheetV2;
      expect(signMap[`0:${intResolution}`]).toBe(true);
    }
  });

  it('a number that JSON has cut is refused, and the same as text is whole', () => {
    const valued = (value: unknown) => [
      add('number'),
      { do: 'set_value', sheet: 'c', node: 'it', value },
    ];
    expect(refusal(valued(2 ** 64))).toContain('as text');
    expect(first(edited(valued('18446744073709551615')).data).int).toBe(2n ** 64n - 1n);
  });

  it('a field that would do nothing is refused', () => {
    expect(refusal([add('switch', { link: 'Sheet n' })])).toContain('“link”');
    expect(refusal([add('operation.truncate', { operation: 'add' })])).toContain('“operation”');
    const value = { do: 'set_value', sheet: 'c', node: 'it', value: 1, bits: 64 };
    expect(refusal([add('switch'), value])).toContain('“bits”');
  });

  it('a selector keeps a word too wide for the input wired since, beside a new one', () => {
    const wide = { bits: 16, index: 0 };
    const list = [
      add('selector.integer-words'),
      set('words', [wide]),
      add('number', { as: 'n1' }),
      { do: 'connect', sheet: 'c', from: 'n1', to: 'it' },
    ];
    const both = [wide, { bits: 8, index: 0 }];
    expect(first(edited([...list, set('words', both)]).data).selections).toEqual(both);
    expect(refusal([...list, set('words', [wide, { bits: 32, index: 0 }])])).not.toBe('made');
  });

  it('green takes the place of a colour of a later version', () => {
    const { data } = edited([add('monitor.led')]);
    const led = { ...first(data), ledColor: 'teal' };
    const later = { ...data, sheets: { ...data.sheets, c: { ...data.sheets.c, nodes: [led] } } };
    const green = { ...set('color', 'green'), node: (led as { id?: string }).id };
    const after = first(edited([green], later as unknown as DocumentData).data);
    expect(after.ledColor ?? 'green').toBe('green');
  });
});
