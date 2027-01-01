/**
 * The calculator's popover on empty canvas: what it offers for a wire from each kind of port, by
 * every entry of the sidebar, and what choosing one does to the sheet.
 */
import { i18n } from '@i18n';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { DropOnEmpty } from '@features/node-canvas/canvas/node-canvas';
import { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { twinPortId, type PortType } from '@shared/domain/ports';
import type { Edge } from '@shared/domain/edges';
import { searchSidebarEntries } from '@shared/utils/sidebar-search';
import { getNodeConnectionDefinitions } from '@shared/tools/words/edit/connection-helpers';
import type { PaletteEntry } from '@/words/features/calculator/node-types/palette';
import { wireWords } from '@/words/features/calculator/nodes/port-hover';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import { createCalculatorSheet, createNumberSheet } from '@shared/tools/words/edit/sheets';
import { applyHistory, resetHistory, useHistoryStore } from '@/words/stores/history';
import { useViewStateStore } from '@/words/stores/view-state-store';
import { dropCandidates, everyCandidate, wiresTo } from './drop-add';
import { calculatorEntries } from './sidebar-entries';
import { addAt } from './use-drop-add';

jest.mock('./calculator-sheet.module.scss', () => ({ __esModule: true, default: {} }));

const node = (id: string, fields: object) => ({ id, x: 0, y: 0, ...fields }) as CalculatorNode;
const NODES = [
  node('n', { type: 'number', refId: null, int: 1n, intResolution: 32, signMap: {} }),
  node('not', { type: 'operation', operation: 'bitwise-not' }),
  node('m', { type: 'monitor', monitorType: 'number' }),
  node('bits', { type: 'mapper', mapType: 'bits' }),
  node('r', { type: 'reroute', angleIn: 180, angleOut: 0 }),
];
const entries = calculatorEntries(key => i18n.t(key));

function dropFrom(of: string, port: string, more: Partial<DropOnEmpty> = {}, twin = false) {
  const def = getNodeConnectionDefinitions(NODES.find(n => n.id === of) as CalculatorNode).find(
    d => d.id === port
  );
  if (!def) throw new Error(`${of} has no port ${port}`);
  const at = { x: 500, y: 400 };
  const from: DropOnEmpty['port'] = {
    node: of,
    port,
    type: def.type,
    ...(twin ? { twin: true } : {}),
  };
  return { port: from, origin: null, world: at, client: at, ...more };
}
const offers = (of: string, port: string, edges: Edge[] = []) =>
  dropCandidates(entries, NODES, edges, dropFrom(of, port), (key, values) => i18n.t(key, values));
const keys = (of: string, port: string, edges?: Edge[]) =>
  offers(of, port, edges).map(offer => offer.entry.key);

const operations = (list: string) => list.split(' ').map(id => `operation.${id}`);

/** The entries a number goes into, by the word that says the port it lands on ('' for the only one) */
const INTO: Record<string, string[]> = {
  '': [
    'selector.integer-words',
    'selector.color-rgba',
    'selector.bit-range',
    'converter.endianness',
    'monitor.number',
    'monitor.color',
    'monitor.bits',
    'monitor.led',
    ...operations(
      'bitwise-not negate absolute popcount leading-zeros trailing-zeros highest-bit parity ' +
        'sign-extend zero-extend truncate resize as-signed as-unsigned float-sqrt float-negate ' +
        'float-absolute int-to-float float-to-int float-convert'
    ),
  ],
  'into 0–31': ['composer.integer-words'],
  'into R': ['composer.color-rgba'],
  'into A': operations(
    'bitwise-and bitwise-or bitwise-xor bitwise-nand bitwise-nor bitwise-xnor half-adder ' +
      'full-adder add mul min max equals not-equals less-than less-or-equal float-add float-mul ' +
      'float-fma float-min float-max float-equals float-less-than float-less-or-equal ' +
      'float-unordered'
  ),
  'into VALUE': operations(
    'sub shift-left shift-right shift-right-unsigned rotate-left rotate-right bit-test float-sub'
  ),
  'into DIVIDEND': operations('div mod float-div'),
  'into 0': operations('mux'),
};
/** The entries that give no number: nothing goes from them into an input */
const GIVES_NONE = [
  'mapper.bits',
  'mapper.color32',
  // Its outputs are the words picked, none on a new one
  'selector.integer-words',
  'monitor.number',
  'monitor.color',
  'monitor.bits',
  'monitor.led',
];
const TAKES_NONE = ['number', 'number.link', 'switch'];
const MAPPERS = ['mapper.bits', 'mapper.color32'];
const inOrder = (wanted: (key: string) => boolean) =>
  entries.map(e => e.key).filter(key => key !== 'reroute' && wanted(key));

describe('what a wire let go on empty canvas is offered', () => {
  it('from an output: every entry that takes a number, on its first such input', () => {
    const found = offers('not', 'output').slice(1);
    const said = Object.fromEntries(found.map(({ entry }) => [entry.key, entry.detail ?? '']));
    const expected = Object.entries(INTO).flatMap(([word, list]) => list.map(key => [key, word]));
    expect(said).toEqual(Object.fromEntries(expected));
    // A kind in no list here is a new one, whose offer nobody has decided
    expect([...Object.values(INTO).flat(), ...TAKES_NONE, ...MAPPERS, 'reroute'].sort()).toEqual(
      entries.map(e => e.key).sort()
    );
    for (const { palette } of found) {
      const made = palette.create({ x: 0, y: 0 }, null);
      const [first] = getNodeConnectionDefinitions(made).filter(p => p.type === 'receiver');
      expect(wiresTo(NODES, [], dropFrom('not', 'output'), made)[0].landing.port).toBe(first.id);
    }
  });

  it('the Reroute leads, pinned, and the rest are in the sidebar’s order', () => {
    const [first, ...rest] = offers('not', 'output');
    expect(first.entry).toMatchObject({ key: 'reroute', title: 'Reroute', pinned: true });
    expect(rest.some(({ entry }) => entry.pinned)).toBe(false);
    expect(rest.map(({ entry }) => entry.key)).toEqual(
      inOrder(key => ![...TAKES_NONE, ...MAPPERS].includes(key))
    );
  });

  it('from a Number’s round port the mappers too, after the rest; from its Mapper port only them', () => {
    expect(keys('n', 'output')).toEqual([...keys('not', 'output'), ...MAPPERS]);
    expect(keys('n', 'mapper-a')).toEqual(['reroute', ...MAPPERS]);
    expect(offers('n', 'mapper-a').map(o => o.entry.detail)).toEqual([
      undefined,
      undefined,
      'into C32',
    ]);
  });

  it('from a free input: every entry that gives a number', () => {
    expect(keys('m', 'input')).toEqual(['reroute', ...inOrder(key => !GIVES_NONE.includes(key))]);
    const said = offers('m', 'input').filter(o => o.entry.detail);
    expect(said.map(o => [o.entry.key, o.entry.detail])).toEqual([
      ['selector.color-rgba', 'from R'],
    ]);
  });

  it('from a mapper’s input: Number and Number Link', () => {
    expect(keys('bits', 'input-mapper')).toEqual(['reroute', 'number', 'number.link']);
  });

  it('from a Reroute: by what it carries', () => {
    const into = (from: [string, string]): Edge[] => [
      { from: { node: from[0], port: from[1] }, to: { node: 'r', port: 'in' } },
    ];
    expect(keys('r', 'out', into(['n', 'mapper-a']))).toEqual(['reroute', ...MAPPERS]);
    expect(keys('r', 'out', into(['not', 'output']))).toEqual(keys('not', 'output'));
    expect(keys('r', 'out')).toEqual(['reroute', ...inOrder(key => !TAKES_NONE.includes(key))]);
    const feeds: Edge[] = [
      { from: { node: 'r', port: 'out' }, to: { node: 'bits', port: 'input-mapper' } },
    ];
    expect(keys('r', 'in', feeds)).toEqual(['reroute', 'number', 'number.link']);
  });

  it('a right-click offers everything, in the sidebar’s order', () => {
    const all = everyCandidate(entries);
    expect(all.map(({ entry }) => entry.key)).toEqual(entries.map(e => e.key));
    expect(all.some(({ entry }) => entry.pinned || entry.detail)).toBe(false);
  });

  it('is searched as the sidebar is: by a name, a mnemonic, a sign', () => {
    const rows = everyCandidate(entries).map(({ entry }) => entry);
    const first = (query: string) => searchSidebarEntries(rows, query)[0].key;
    expect(first('<<')).toBe('operation.shift-left');
    expect(first('popcnt')).toBe('operation.popcount');
    expect(first('reroute')).toBe('reroute');
    expect(first('color rgba composer')).toBe('composer.color-rgba');
  });
});

describe('choosing one', () => {
  let engine: NodeCanvasEngine;

  beforeEach(() => {
    const { reset, addSheet } = useDocumentStore.getState();
    reset();
    addSheet({ ...createNumberSheet('num', 'Number A'), int: 5n });
    addSheet({ ...createCalculatorSheet('calc', 'Calculator A'), nodes: NODES });
    useCalculatorStore.getState().reset();
    useCalculatorStore.getState().setSheet('calc');
    engine = new NodeCanvasEngine();
  });
  afterEach(() => engine.destroy());

  const sheet = () => {
    const shown = useDocumentStore.getState().sheets.calc;
    if (shown.type !== 'calculator') throw new Error('not a calculator');
    return shown;
  };
  const paletteOf = (key: string) => {
    const entry = entries.find(e => e.key === key);
    if (!entry) throw new Error(`no entry ${key}`);
    return entry.palette;
  };
  const addTo = (drop: DropOnEmpty, palette: PaletteEntry, sheetId: string | null) =>
    addAt(engine, drop.world, drop, palette, sheetId);
  /** The document's changes while `act` runs */
  function changes(act: () => void): number {
    let count = 0;
    const off = useDocumentStore.subscribe((state, before) => {
      if (state.sheets !== before.sheets) count++;
    });
    act();
    off();
    return count;
  }
  /** Gives the engine the node's size, as its first measurement does */
  function measure(id: string, port: string, type: PortType, twins: boolean) {
    const element = document.createElement('div');
    Object.defineProperties(element, { offsetWidth: { value: 120 }, offsetHeight: { value: 80 } });
    jest.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 80));
    const x = type === 'receiver' ? 0 : 1;
    engine.attachNodeBody(id, element, [{ id: port, type, x, y: 0.5 }], undefined, { twins });
    engine.attachNode(id, element);
  }

  it.each([
    ['right', { x: 300, y: 390 }, false],
    ['down', { x: 490, y: 200 }, true],
  ])(
    'the node and its wire are one change; its socket is put on the point, %s',
    (_, origin, top) => {
      const drop = dropFrom('n', 'output', { origin }, true);
      expect(changes(() => addTo(drop, paletteOf('operation.div'), null))).toBe(1);
      const { nodes, edges } = sheet();
      const { id } = nodes[NODES.length];
      expect(edges).toEqual([
        {
          from: { node: 'n', port: 'output' },
          to: { node: id, port: 'input-a' },
          fromTwin: true,
          ...(top ? { toTwin: true } : {}),
        },
      ]);
      // The exact place needs the node's size: the second change
      expect(changes(() => measure(id, 'input-a', 'receiver', true))).toBe(1);
      expect(engine.getPortWorld(id, top ? twinPortId('input-a') : 'input-a')).toMatchObject(
        drop.world
      );
      const { x, y } = sheet().nodes[NODES.length];
      expect(engine.getNodePosition(id)).toEqual({ x, y });
    }
  );

  it.each([
    ['above the visible sheet: the sheet pans until it shows', -450, -344],
    ['in the visible sheet: nothing moves', -300, -300],
  ])('its header is %s', (_, from, to) => {
    engine.setViewport({ x: 7, y: from, zoom: 1 });
    addTo(dropFrom('n', 'output'), paletteOf('operation.div'), null);
    const { id } = sheet().nodes[NODES.length];
    measure(id, 'input-a', 'receiver', true);
    // Dropped at 400 with the socket in the middle of 80
    expect(engine.getNodePosition(id)?.y).toBe(360);
    expect(engine.getViewport()).toEqual({ x: 7, y: to, zoom: 1 });
  });

  it.each([
    ['at its first frame', 16],
    ['long after its step closed', 3000],
  ])('is one step with the node’s final place, measured %s', (_, wait) => {
    jest.useFakeTimers();
    useViewStateStore.getState().setActiveSheet('calc');
    resetHistory({ unsaved: false });
    const before = sheet();
    addTo(dropFrom('n', 'output'), paletteOf('operation.div'), null);
    jest.advanceTimersByTime(wait);
    measure(sheet().nodes[NODES.length].id, 'input-a', 'receiver', true);
    jest.advanceTimersByTime(0);
    const after = sheet();
    expect(after.nodes[NODES.length]).not.toMatchObject({ x: 500, y: 400 });

    applyHistory('undo');
    expect(sheet()).toEqual(before);
    expect(useHistoryStore.getState().undo).toBeUndefined();
    applyHistory('redo');
    expect(sheet()).toEqual(after);
    expect(useHistoryStore.getState().redo).toBeUndefined();
    jest.useRealTimers();
  });

  it('backwards from an input, on the new node’s output', () => {
    const drop = dropFrom('m', 'input', { origin: { x: 510, y: 900 } });
    addTo(drop, paletteOf('switch'), null);
    expect(sheet().edges).toEqual([
      {
        from: { node: sheet().nodes[NODES.length].id, port: 'output' },
        to: { node: 'm', port: 'input' },
        fromTwin: true,
      },
    ]);
  });

  it.each([
    ['output', 'operation.div', { x: 300, y: 130 }, false],
    ['output', 'operation.div', { x: 420, y: 130 }, true],
    ['input', 'switch', { x: 700, y: 670 }, false],
    ['input', 'switch', { x: 580, y: 670 }, true],
  ] as const)('from a side, %s: steep is on the other edge (%#)', (from, entry, origin, other) => {
    addTo(dropFrom(from === 'output' ? 'n' : 'm', from, { origin }), paletteOf(entry), null);
    const [edge] = sheet().edges;
    expect(from === 'output' ? edge.toTwin : edge.fromTwin).toBe(other ? true : undefined);
  });

  it('a Reroute has no twin to land on', () => {
    const drop = dropFrom('n', 'output', { origin: { x: 500, y: 100 } });
    addTo(drop, paletteOf('reroute'), null);
    const [edge] = sheet().edges;
    expect(edge.to.port).toBe('in');
    expect(edge).not.toHaveProperty('toTwin');
  });

  it('a Number’s round port goes to a mapper by its Mapper port', () => {
    addTo(dropFrom('n', 'output'), paletteOf('mapper.color32'), null);
    expect(sheet().edges).toMatchObject([
      { from: { node: 'n', port: 'mapper-a' }, to: { port: 'input-color32' } },
    ]);
  });

  it('a Number Link reads the number sheet chosen', () => {
    addTo(dropFrom('bits', 'input-mapper'), paletteOf('number.link'), 'num');
    expect(sheet().nodes[NODES.length]).toMatchObject({ type: 'number', refId: 'num' });
    expect(sheet().edges).toMatchObject([{ from: { port: 'mapper-a' }, to: { node: 'bits' } }]);
  });

  it('without a wire it goes where a dropped entry goes: its corner on the point', () => {
    const at = { x: 12, y: 34 };
    expect(changes(() => addAt(engine, at, null, paletteOf('switch'), null))).toBe(1);
    expect(sheet().nodes[NODES.length]).toMatchObject({ type: 'switch', x: 12, y: 34 });
    expect(sheet().edges).toEqual([]);
  });

  it('a wire whose port went away meanwhile adds nothing', () => {
    const drop = dropFrom('not', 'output');
    useCalculatorStore.getState().removeNode('not');
    expect(changes(() => addTo(drop, paletteOf('switch'), null))).toBe(0);
    expect(changes(() => addTo(drop, paletteOf('operation.add'), null))).toBe(0);
  });

  it('what the wire carries, in the words of the ports’ hover', () => {
    const words = (of: string, port: string) => wireWords(dropFrom(of, port).port);
    expect(words('n', 'output')).toBe('The wire carries a number');
    expect(words('n', 'mapper-a')).toBe('The wire carries a mapper link');
    expect(words('r', 'out')).toBe('The wire carries a number or a mapper link');
    expect(words('bits', 'input-mapper')).toBe('The port wants a mapper link');
  });
});
