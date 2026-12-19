import { createNumberSheet, type CalculatorSheetV2 } from '../format/words';
import { rectsOverlap } from '../domain/placement';
import { createCalculatorSheet, type DocumentData } from '../tools/words/edit/sheets';
import { estimatedSizes, type SizedNode } from '@/words/features/calculator/node-types/node-sizes';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import type { DrawnSizes } from '../tools/bitsmixer/edit/document-edits';
import { applyWordsEdits } from './words-edits';

const NUMBER = createNumberSheet('n', 'Num');
const START: DocumentData = {
  sheets: { n: NUMBER, c: createCalculatorSheet('c', 'Calc') },
  sheetOrder: ['n', 'c'],
} as DocumentData;

const add = (as: string, type: string, rest: object = {}) => ({
  ...{ do: 'add_node', sheet: 'Calc', type, as },
  ...rest,
});
const wire = (from: string, to: string) => ({ do: 'connect', sheet: 'Calc', from, to });

/** The calculator after the edits, each node's box by what the edits call it */
function edited(list: object[], data = START, drawn?: DrawnSizes) {
  const made = applyWordsEdits(data, list, drawn);
  const sheet = made.data.sheets.c as CalculatorSheetV2;
  const nodes = sheet.nodes as CalculatorNode[];
  const sizes = estimatedSizes(nodes, sheet.edges, new Map([['n', NUMBER]]));
  const ids = made.reply.nodes ?? {};
  const box = (called: string) => {
    const node = nodes.find(n => n.id === (ids[called]?.split('/')[1] ?? called)) as CalculatorNode;
    const { width, height } = sizes.get(node.id) as SizedNode;
    return { x: node.x, y: node.y, width, height };
  };
  return { ...made, ids, box, boxes: nodes.map(n => box(n.id)) };
}

const clear = (boxes: ReturnType<typeof edited>['boxes']) =>
  boxes.every((one, i) => boxes.every((other, k) => k <= i || !rectsOverlap(one, other)));

describe('a calculator’s node with no place', () => {
  it('goes beside the one that feeds it, over none', () => {
    const { box, boxes, reply } = edited([
      add('a', 'number', { at: { x: 500, y: 300 } }),
      add('m', 'monitor.number'),
      add('k', 'monitor.bits'),
      add('led', 'monitor.led'),
      { do: 'set_value', sheet: 'Calc', node: 'a', value: `0x${'9c'.repeat(32)}` },
      ...['m', 'k', 'led'].map(to => wire('a', to)),
    ]);
    expect(box('m')).toMatchObject({ x: 500 + box('a').width + 80, y: 300 });
    expect(clear(boxes)).toBe(true);
    expect(reply).not.toHaveProperty('over');
  });

  it('goes left of the one it feeds, and free where nothing is wired to it', () => {
    const { data, ids } = edited([add('m', 'monitor.number', { at: { x: 900, y: 40 } })]);
    const monitor = ids.m.split('/')[1];
    const { box, boxes } = edited(
      [add('a', 'number'), wire('a', monitor), add('b', 'switch'), add('c', 'reroute')],
      data
    );
    expect(box('a').x + box('a').width).toBeLessThan(900);
    expect(box('a').y).toBe(40);
    expect(box(monitor)).toMatchObject({ x: 900, y: 40 });
    expect(clear(boxes)).toBe(true);
  });

  it('stays where a later edit of the call moves it', () => {
    const { box } = edited([
      add('a', 'number', { at: { x: 0, y: 0 } }),
      add('m', 'monitor.number'),
      wire('a', 'm'),
      { do: 'move_node', sheet: 'Calc', node: 'm', x: 10, y: 900 },
    ]);
    expect(box('m')).toMatchObject({ x: 10, y: 900 });
  });

  it('keeps clear of what the window draws larger than its type usually is', () => {
    const first = edited([
      add('a', 'number', { at: { x: 0, y: 0 } }),
      add('m', 'monitor.number', { at: { x: 0, y: 600 } }),
    ]);
    const [a, m] = [first.ids.a, first.ids.m].map(id => id.split('/')[1]);
    const beside = (drawn?: DrawnSizes) =>
      edited([add('k', 'monitor.number'), wire(a, 'k')], first.data, drawn).box('k');
    expect(beside().x).toBe(first.box('a').width + 80);
    expect(beside({ c: { [a]: [700, 200], [m]: [202, 108] } }).x).toBe(780);
    // It isn't drawn so any more once its value is wider
    const grown = edited(
      [
        { do: 'set_value', sheet: 'Calc', node: a, value: '0x123456789a' },
        add('k', 'monitor.number'),
        wire(a, 'k'),
      ],
      first.data,
      { c: { [a]: [700, 200] } }
    );
    expect(grown.box('k').x).toBe(grown.box(a).width + 80);
  });
});

describe('a calculator’s node put over another', () => {
  it('is named in the reply with what it lies over, and no other is', () => {
    const { reply, ids } = edited([
      add('a', 'number', { at: { x: 0, y: 0 } }),
      add('m', 'monitor.number', { at: { x: 100, y: 50 } }),
      add('far', 'monitor.number', { at: { x: 2000, y: 0 } }),
    ]);
    expect(reply.over).toEqual([
      { node: 'a', nodes: [ids.m] },
      { node: 'm', nodes: [ids.a] },
    ]);
  });
});

describe('set_sign', () => {
  const sign = (node: string, signed: unknown) => ({
    ...{ do: 'set_sign', sheet: 'Calc', node },
    signed,
  });
  const nodeOf = (made: ReturnType<typeof edited>, called: string) =>
    (made.data.sheets.c as CalculatorSheetV2).nodes.find(n => made.ids[called] === `c/${n.id}`);

  it('does what the sign chip does on a Number and on a monitor: the same bits, read another way', () => {
    const list = [
      add('a', 'number'),
      { do: 'set_value', sheet: 'Calc', node: 'a', value: 52975 },
      add('m', 'monitor.number'),
      wire('a', 'm'),
    ];
    const made = edited([...list, sign('m', false), sign('a', true)]);
    expect(nodeOf(made, 'm')).toMatchObject({ signed: false });
    expect(nodeOf(made, 'a')).toMatchObject({
      ...{ int: 52975n, intResolution: 16 },
      signMap: { '0:16': true },
    });
    const back = edited([...list, sign('m', false), sign('m', true)]);
    expect(nodeOf(back, 'm')).toMatchObject({ signed: true });
  });

  it('sets the sheet’s sign from a Number linked to it, and keeps its other signs', () => {
    const signMap = { '1:8': true };
    const data = { ...START, sheets: { ...START.sheets, n: { ...NUMBER, signMap } } };
    const made = edited([add('l', 'number', { link: 'Num' }), sign('l', true)], data);
    expect(made.data.sheets.n).toMatchObject({
      signMap: { ...signMap, [`0:${NUMBER.intResolution}`]: true },
    });
  });

  it('is refused on a node without the chip, and for anything but true or false', () => {
    expect(() => edited([add('s', 'switch'), sign('s', true)])).toThrow('has no sign to set');
    expect(() => edited([add('k', 'monitor.bits'), sign('k', true)])).toThrow('no sign to set');
    expect(() => edited([add('a', 'number'), sign('a', 'yes')])).toThrow('true or false');
  });
});
