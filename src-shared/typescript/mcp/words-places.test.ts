/**
 * @jest-environment node
 *
 * Where a calculator's nodes and wires go: placed by what they're wired to, sided by their places,
 * and arranged
 */
import { createHash } from 'node:crypto';
import { rectOf } from '../domain/arrange';
import { rectsOverlap, type Rect } from '../domain/placement';
import { createNumberSheet, serializeDocument, type CalculatorSheetV2 } from '../format/words';
import { createCalculatorSheet, toDocument, type DocumentData } from '../tools/words/edit/sheets';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import { wordsDrawing } from '@/words/features/calculator/node-types/node-drawing';
import { callTool } from './test-calls';
import { applyWordsEdits, arrangeWords } from './words-edits';
import { wordsErrors } from './words-errors';

const START = {
  sheets: { c: createCalculatorSheet('c', 'Calc'), n: createNumberSheet('n', 'Number') },
  sheetOrder: ['c', 'n'],
} as DocumentData;

const add = (as: string, type: string, rest: object = {}) => ({
  ...{ do: 'add_node', sheet: 'c', type, as },
  ...rest,
});
const wire = (from: string, to: string, rest: object = {}) => ({
  ...{ do: 'connect', sheet: 'c', from, to },
  ...rest,
});
const calculatorIn = (data: DocumentData) =>
  data.sheets.c as CalculatorSheetV2 & { nodes: CalculatorNode[] };
const edited = (edits: object[], data = START) => applyWordsEdits(data, edits);

/** A row of full adders, every node at the same place or at none */
const adders = (count: number, at?: { x: number; y: number }) =>
  Array.from({ length: count }, (_, i) => {
    const place = at ? { at } : {};
    const [a, b, half, sum, both, carried, out, led] = ['a', 'b', 'h', 's', 'g', 'p', 'c', 'l'].map(
      name => `${name}${i}`
    );
    return [
      ...[a, b].map(as => add(as, 'switch', place)),
      ...[half, sum].map(as => add(as, 'operation.bitwise-xor', place)),
      ...[both, carried].map(as => add(as, 'operation.bitwise-and', place)),
      add(out, 'operation.bitwise-or', place),
      add(led, 'monitor.led', place),
      wire(`${a}.output`, `${half}.input-a`),
      wire(`${b}.output`, `${half}.input-b`),
      wire(`${a}.output`, `${both}.input-a`),
      wire(`${b}.output`, `${both}.input-b`),
      wire(`${half}.output`, `${sum}.input-a`),
      wire(`${half}.output`, `${carried}.input-a`),
      wire(`${both}.output`, `${out}.input-a`),
      wire(`${carried}.output`, `${out}.input-b`),
      wire(`${sum}.output`, `${led}.input`),
      ...(i
        ? [
            wire(`c${i - 1}.output`, `${sum}.input-b`),
            wire(`c${i - 1}.output`, `${carried}.input-b`),
          ]
        : []),
    ];
  }).flat();

/** The pairs of nodes that lie over each other, at the sizes the reply gives */
const overlaps = (rects: Rect[]) =>
  rects.flatMap((one, i) => rects.slice(i + 1).filter(other => rectsOverlap(one, other)));

const rectsIn = (data: DocumentData): Rect[] => {
  const { nodes, edges } = calculatorIn(data);
  const drawing = wordsDrawing(nodes, edges, new Map());
  return nodes.map(node => rectOf(node, drawing));
};

describe('the sides of a wire', () => {
  const both = (below: object, rest: object = {}) =>
    calculatorIn(
      edited([
        add('a', 'number', { at: { x: 0, y: 0 } }),
        add('b', 'operation.bitwise-not', { at: below }),
        wire('a.output', 'b.input-a', rest),
      ]).data
    ).edges[0];

  it('are the bottom and the top where the node it goes to is below', () => {
    expect(both({ x: 0, y: 700 })).toMatchObject({ fromTwin: true, toTwin: true });
  });

  it('are the usual ones where it is at the right', () => {
    const edge = both({ x: 900, y: 0 });
    expect([edge.fromTwin ?? false, edge.toTwin ?? false]).toEqual([false, false]);
  });

  it('are those chosen', () => {
    const edge = both({ x: 0, y: 700 }, { fromSide: 'right', toSide: 'left' });
    expect([edge.fromTwin ?? false, edge.toTwin ?? false]).toEqual([false, false]);
  });

  it('follow a node that is moved, and no others', () => {
    const { data, reply } = edited([
      add('a', 'number', { at: { x: 0, y: 0 } }),
      add('b', 'operation.bitwise-not', { at: { x: 900, y: 0 } }),
      add('d', 'number', { at: { x: 5000, y: 0 } }),
      add('e', 'operation.bitwise-not', { at: { x: 5000, y: 700 } }),
      wire('a.output', 'b.input-a'),
      wire('d.output', 'e.input-a', { fromSide: 'right', toSide: 'left' }),
    ]);
    const moved = edited([{ do: 'move_node', node: reply.nodes?.b, x: 0, y: 700 }], data).data;
    expect(calculatorIn(moved).edges.map(edge => edge.toTwin ?? false)).toEqual([true, false]);
  });

  it('leave a reroute, which has no other sockets, as it is', () => {
    const { data } = edited([
      add('a', 'number', { at: { x: 0, y: 0 } }),
      add('r', 'reroute', { at: { x: 100, y: 700 } }),
      add('b', 'operation.bitwise-not', { at: { x: 0, y: 1200 } }),
      wire('a.output', 'r.in'),
      wire('r.out', 'b.input-a'),
    ]);
    const [into, outOf] = calculatorIn(data).edges;
    expect([into.toTwin ?? false, outOf.fromTwin ?? false]).toEqual([false, false]);
  });
});

describe('the reply of edits', () => {
  it('says which wire passes behind which node', () => {
    const { reply } = edited([
      add('a', 'number', { at: { x: 0, y: 0 } }),
      add('mid', 'number', { at: { x: 700, y: 0 } }),
      add('b', 'operation.bitwise-not', { at: { x: 1400, y: 0 } }),
      wire('a.output', 'b.input-a'),
    ]);
    const { a, b, mid } = reply.nodes as Record<string, string>;
    expect(reply.behind).toEqual([{ from: `${a}.output`, to: `${b}.input-a`, nodes: [mid] }]);
  });

  it('gives the place and the size of each node added', () => {
    const { reply, data } = edited([
      add('a', 'switch', { at: { x: 40, y: 60 } }),
      add('b', 'number'),
    ]);
    expect(Object.keys(reply.places ?? {})).toEqual(['a', 'b']);
    expect(reply.places?.a).toMatchObject({ x: 40, y: 60 });
    const [, b] = calculatorIn(data).nodes;
    expect(reply.places?.b).toMatchObject({ x: b.x, y: b.y });
    for (const { width, height } of Object.values(reply.places ?? {}))
      expect(Math.min(width, height)).toBeGreaterThan(20);
  });
});

it('nodes added with no place lie over nothing, and their wires behind nothing', () => {
  const { reply } = edited(adders(1));
  expect(reply.over).toBeUndefined();
  expect(reply.behind).toBeUndefined();
  expect(overlaps(Object.values(reply.places ?? {}))).toEqual([]);
});

describe('what a node lacks', () => {
  const said = (edits: object[], data = START) => {
    const made = edited(edits, data);
    const { nodes = {} } = made.reply;
    const called = new Map(Object.entries(nodes).map(([as, ref]) => [ref, as]));
    return Object.fromEntries(
      wordsErrors(data, made.data).map(({ node, text }) => [called.get(node) ?? node, text])
    );
  };

  it('is told in the app’s words, of the first node only, not of those that wait for it', () => {
    const edits = [
      add('cut', 'operation.truncate'),
      add('led', 'monitor.led'),
      wire('cut.output', 'led.input'),
    ];
    expect(said(edits)).toEqual({ cut: 'Calc/TRUNC: No input value' });
  });

  it.each([
    [
      'the carry a full adder has to have',
      [
        add('it', 'operation.full-adder'),
        ...['a', 'b'].map(port => wire('n.output', `it.input-${port}`)),
      ],
      'No input value: ',
    ],
    [
      'a missing input by its name',
      [add('it', 'operation.add'), wire('n.output', 'it.A')],
      'Calc/ADD: No input value: B',
    ],
    [
      'a rule of the operation',
      [add('it', 'operation.div'), wire('n.output', 'it.input-a'), wire('n.output', 'it.input-b')],
      ': Division by zero',
    ],
    [
      'a range past its input',
      [
        add('it', 'selector.bit-range', {
          params: { ranges: [{ id: 'r', start: 40, length: 4 }] },
        }),
        wire('n.output', 'it.input'),
      ],
      'Ends past the 8-bit input',
    ],
    [
      'a colour that is too narrow',
      [add('it', 'monitor.color'), wire('n.output', 'it.input')],
      'No color data',
    ],
  ])('is %s', (_name, edits, text) => {
    const { it: told, ...others } = said([add('n', 'number'), ...edits]);
    expect(told).toContain(text);
    expect(others).toEqual({});
  });

  it('is nothing for an input the node does without', () => {
    const edits = [
      add('n', 'number'),
      add('shift', 'operation.shift-left'),
      add('mux', 'operation.mux'),
      add('zero', 'switch'),
      wire('n.output', 'shift.input-a'),
      wire('zero.output', 'mux.select'),
      wire('n.output', 'mux.input-a'),
    ];
    expect(said(edits)).toEqual({});
  });

  it('is told of a calculator whose number sheet alone was edited', () => {
    const { data } = edited([
      { do: 'set_width', sheet: 'n', bits: 32 },
      add('link', 'number.link', { link: 'Number' }),
      add('colour', 'monitor.color'),
      wire('link.output', 'colour.input'),
    ]);
    expect(said([], data)).toEqual({});
    const told = Object.values(said([{ do: 'set_width', sheet: 'n', bits: 8 }], data));
    expect(told).toEqual([expect.stringContaining('No color data')]);
  });
});

describe('arrange_sheet on a calculator', () => {
  const piled = edited(adders(4, { x: 0, y: 0 })).data;
  const bytes = (data: DocumentData) =>
    new Uint8Array(Buffer.from(serializeDocument(toDocument(data))));
  const ask = async (data: DocumentData, rest: object) => {
    const file = bytes(data);
    const { reply, log } = await callTool<{ moved: number; behind?: object[] }>(
      'arrange_sheet',
      {
        ...{ document: '/out/words.bineye', ...rest },
        revision: createHash('sha256').update(file).digest('hex'),
      },
      { files: { '/out/words.bineye': file } }
    );
    return { reply, log };
  };

  it('leaves no node over another, and moves nothing the second time', () => {
    const once = arrangeWords(piled, { sheet: undefined, nodes: undefined });
    expect(once.moved).toBeGreaterThan(calculatorIn(piled).nodes.length / 2);
    expect(overlaps(rectsIn(piled))).not.toEqual([]);
    expect(overlaps(rectsIn(once.data))).toEqual([]);
    const again = arrangeWords(once.data, { sheet: 'Calc', nodes: undefined });
    expect(again.moved).toBe(0);
    expect(again.data).toBe(once.data);
    expect(again.behind).toEqual(once.behind);
  });

  it('moves nothing the second time where a wire passes over the highest node', () => {
    const { data } = edited([
      ...['x0', 'x1'].map(as => add(as, 'number')),
      ...['bitwise-xor', 'add', 'bitwise-and'].map((op, i) => add(`x${i + 2}`, `operation.${op}`)),
      ...[wire('x1', 'x2.input-a'), wire('x1', 'x2.input-b')],
      ...[wire('x0', 'x3.input-a'), wire('x2', 'x3.input-b')],
      ...[wire('x1', 'x4.input-a'), wire('x3', 'x4.input-b')],
    ]);
    const once = arrangeWords(data, { sheet: undefined, nodes: undefined }).data;
    expect(arrangeWords(once, { sheet: undefined, nodes: undefined }).moved).toBe(0);
  });

  it('moves the nodes given only, and those twice by nothing', () => {
    const apart = arrangeWords(piled, { sheet: 'c', nodes: undefined }).data;
    const some = calculatorIn(apart).nodes.slice(0, 5);
    const pile = edited(
      some.map(({ id }) => ({ do: 'move_node', node: `c/${id}`, x: -3000, y: 0 })),
      apart
    ).data;
    const nodes = some.map(({ id }) => `c/${id}`);
    const { data, moved } = arrangeWords(pile, { sheet: undefined, nodes });
    expect(moved).toBeGreaterThan(0);
    const rest = (from: DocumentData) =>
      calculatorIn(from).nodes.filter(({ id }) => !some.some(node => node.id === id));
    expect(rest(data)).toEqual(rest(pile));
    expect(arrangeWords(data, { sheet: undefined, nodes }).moved).toBe(0);
  });

  it('works through the tool, and the description gives each node its size', async () => {
    const { reply, log } = await ask(piled, {});
    expect(reply.moved).toBeGreaterThan(0);
    const file = log.written['/out/words.bineye'];
    const { reply: described } = await callTool<{
      sheets: { nodes?: Rect[] }[];
    }>(
      'describe_document',
      { document: '/out/words.bineye', full: true },
      { files: { '/out/words.bineye': file } }
    );
    const rects = described.sheets[0].nodes ?? [];
    expect(rects).toHaveLength(32);
    expect(rects.every(({ width, height }) => width > 0 && height > 0)).toBe(true);
    expect(overlaps(rects)).toEqual([]);
  });

  it('refuses a number sheet, and says why', async () => {
    const { reply } = await ask(piled, { sheet: 'Number' });
    expect(reply.error?.key).toBe('mcp.edits.words.arrangeNumber');
    expect(reply.error?.text).toContain('Number');
  });

  it('refuses a node the sheet has not', async () => {
    const { reply } = await ask(piled, { nodes: ['c/nope'] });
    expect(reply.error?.key).toContain('mcp.edits');
  });
});

describe('a wire named again', () => {
  const START_WIRED = edited([
    add('a', 'number', { name: 'a', at: { x: 0, y: 0 } }),
    add('b', 'monitor.number', { name: 'b', at: { x: 600, y: 0 } }),
    wire('a', 'b'),
  ]).data;
  const again = { do: 'connect', sheet: 'c', from: 'a', to: 'b' };
  const under = { do: 'move_node', sheet: 'c', node: 'b', x: 0, y: 600 };
  const sides = (edits: object[], data = START_WIRED) => {
    const [{ fromTwin = false, toTwin = false }] = calculatorIn(edited(edits, data).data).edges;
    return { fromTwin, toTwin };
  };

  it('follows its nodes where the call moves one, before or after', () => {
    const down = { fromTwin: true, toTwin: true };
    expect(sides([under])).toEqual(down);
    expect(sides([under, again])).toEqual(down);
    expect(sides([again, under])).toEqual(down);
    expect(sides([again, again, under])).toEqual(down);
  });

  it('keeps the sides it has where none is moved', () => {
    const { data } = edited([{ ...again, fromSide: 'bottom' }], START_WIRED);
    expect(sides([again], data)).toEqual({ fromTwin: true, toTwin: false });
    expect(sides([again, again], data)).toEqual({ fromTwin: true, toTwin: false });
  });
});

describe('the errors of a Reroute', () => {
  const errors = (edits: object[]) =>
    wordsErrors(
      START,
      edited([
        add('r', 'reroute'),
        add('m', 'monitor.number', { name: 'm' }),
        wire('r', 'm'),
        ...edits,
      ]).data
    ).map(({ text }) => text);

  it('are none while a value goes through it', () => {
    expect(errors([add('a', 'number'), wire('a', 'r')])).toEqual([]);
  });

  it('name it where nothing is wired to it, and not where its source has no value', () => {
    expect(errors([]).join()).toContain('Reroute');
    const unfed = errors([add('not', 'operation.bitwise-not'), wire('not', 'r')]);
    expect(unfed.join()).not.toContain('Reroute');
    expect(unfed).not.toEqual([]);
  });
});
