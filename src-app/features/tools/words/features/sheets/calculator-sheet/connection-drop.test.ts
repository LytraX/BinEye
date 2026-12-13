import '@i18n';
import { BitOperations } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ConnectionState } from '@features/node-canvas/canvas/connection-state';
import {
  portKey,
  type Edge,
  type EdgeSockets,
  type PortRef,
} from '@features/node-canvas/graph/edges';
import { getNodeConnectionDefinitions } from '@/words/features/calculator/helpers/connection-helpers';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { createCalculatorSheet } from '@/words/stores/document/sheets';
import { handleConnectionDrop, hoveredPortOf, withHoveredPort } from './connection-drop';

const node = (id: string, fields: object) => ({ id, x: 0, y: 0, ...fields }) as CalculatorNode;
const NODES = [
  node('n', { type: 'number', refId: null, int: 1n, intResolution: 8, signMap: {} }),
  node('s', { type: 'switch', on: false }),
  node('add', { type: 'operation', operation: BitOperations.Add }),
  node('bits', { type: 'mapper', mapType: 'bits' }),
  node('color', { type: 'mapper', mapType: 'color32' }),
  node('r', { type: 'reroute', angleIn: 180, angleOut: 0 }),
];
const port = (id: string, name: string): PortRef => ({ node: id, port: name });
const OUT = port('n', 'output');
const A = port('add', 'input-a');
const B = port('add', 'input-b');
const MAPPER = port('n', 'mapper-a');
const BITS = port('bits', 'input-mapper');
const C32 = port('color', 'input-color32');
const IN = port('r', 'in');
const THROUGH = port('r', 'out');
const wire = (from: PortRef, to: PortRef, sockets: EdgeSockets = {}): Edge => ({
  from,
  to,
  ...sockets,
});

/** The sheet's edges after a drop on a sheet that had `edges` */
function dropped(edges: Edge[], drop: Parameters<typeof handleConnectionDrop>[0]) {
  useDocumentStore.getState().reset();
  useDocumentStore
    .getState()
    .addSheet({ ...createCalculatorSheet('calc', 'Calculator A'), nodes: NODES, edges });
  useCalculatorStore.getState().reset();
  useCalculatorStore.getState().setSheet('calc');
  handleConnectionDrop(drop);
  return selectCalculatorSheet(useDocumentStore.getState(), 'calc')?.edges;
}

describe('a wire dropped on the calculator', () => {
  const twins: EdgeSockets = { fromTwin: true, toTwin: true };

  it('a new wire takes the sockets it was drawn between', () => {
    expect(dropped([], { from: OUT, to: A, pickedUp: null, sockets: twins })).toEqual([
      wire(OUT, A, twins),
    ]);
  });

  it('the wire an input has moves to the other socket', () => {
    const before = [wire(OUT, A)];
    expect(dropped(before, { from: OUT, to: A, pickedUp: A, sockets: { toTwin: true } })).toEqual([
      wire(OUT, A, { toTwin: true }),
    ]);
    expect(dropped(before, { from: OUT, to: A, pickedUp: null, sockets: twins })).toEqual([
      wire(OUT, A, twins),
    ]);
  });

  it('picked up and dropped on an input the same output feeds already: one wire is left', () => {
    expect(
      dropped([wire(OUT, A), wire(OUT, B)], { from: OUT, to: B, pickedUp: A, sockets: twins })
    ).toEqual([wire(OUT, B, twins)]);
  });

  it('picked up and dropped on another input, it takes the place of the wire there', () => {
    expect(
      dropped([wire(OUT, A), wire(port('s', 'output'), B)], {
        from: OUT,
        to: B,
        pickedUp: A,
        sockets: {},
      })
    ).toEqual([wire(OUT, B)]);
  });

  it('a Number’s value dropped on a mapper connects by the Number’s Mapper port', () => {
    for (const to of [BITS, C32]) {
      expect(dropped([], { from: OUT, to, pickedUp: null, sockets: twins })).toEqual([
        wire(MAPPER, to, twins),
      ]);
    }
    // The wire it has already moves to the sockets of the new one
    expect(
      dropped([wire(MAPPER, BITS)], { from: OUT, to: BITS, pickedUp: null, sockets: twins })
    ).toEqual([wire(MAPPER, BITS, twins)]);
    // Picked up off an operation's input, it leaves that input
    expect(dropped([wire(OUT, A)], { from: OUT, to: BITS, pickedUp: A, sockets: {} })).toEqual([
      wire(MAPPER, BITS),
    ]);
  });

  it('on a Reroute it goes by the port for what the Reroute feeds', () => {
    const on = (edges: Edge[], from = OUT) =>
      dropped(edges, { from, to: IN, pickedUp: null, sockets: {} });
    expect(on([])).toEqual([wire(OUT, IN)]);
    expect(on([wire(THROUGH, BITS)])).toEqual([wire(THROUGH, BITS), wire(MAPPER, IN)]);
    expect(on([wire(THROUGH, A)])).toEqual([wire(THROUGH, A), wire(OUT, IN)]);
    // The wire it has is replaced, so a Reroute that feeds nothing takes the value
    expect(on([wire(MAPPER, IN)])).toEqual([wire(OUT, IN)]);
    // Only a Number has a Mapper port
    const fromAdd = on([wire(THROUGH, BITS)], port('add', 'output'));
    expect(fromAdd).toEqual([wire(THROUGH, BITS)]);
  });

  it('another node’s output is still refused by a mapper', () => {
    for (const from of [port('add', 'output'), port('s', 'output')]) {
      expect(dropped([], { from, to: BITS, pickedUp: null, sockets: {} })).toEqual([]);
    }
  });

  it('picked up and dropped on nothing it is disconnected; a new one leaves the rest alone', () => {
    const before = [wire(OUT, A)];
    expect(dropped(before, { from: OUT, to: null, pickedUp: A, sockets: {} })).toEqual([]);
    expect(dropped(before, { from: OUT, to: null, pickedUp: null, sockets: {} })).toEqual(before);
  });
});

describe('the port a dragged wire is over', () => {
  const PORTS = NODES.flatMap(n =>
    getNodeConnectionDefinitions(n).map(({ id, type }) => ({ ref: port(n.id, id), type }))
  );
  const marks: EdgeSockets = { fromTwin: true, toTwin: true };
  const takes = (edges: Edge[], drag: ConnectionState, over: PortRef) =>
    hoveredPortOf(NODES, edges, drag, portKey(over))?.takes ?? null;
  const dragOf = ({ ref, type }: (typeof PORTS)[number]): ConnectionState => ({
    nodeId: ref.node,
    pointId: ref.port,
    type,
  });

  it.each<[string, Edge[]]>([
    ['nothing wired', []],
    ['an Add fed by a Number', [wire(OUT, A)]],
    ['a Reroute fed by a Number', [wire(OUT, IN), wire(THROUGH, A)]],
    ['a Reroute fed by an Add', [wire(port('add', 'output'), IN)]],
    ['a Reroute that carries a mapper', [wire(MAPPER, IN), wire(THROUGH, BITS)]],
    ['a Reroute a mapper waits on', [wire(THROUGH, C32)]],
  ])('is refused exactly when the drop is: %s', (_, edges) => {
    const answers = { taken: 0, refused: 0 };
    const check = (drag: ConnectionState, over: PortRef, from: PortRef, to: PortRef) => {
      const { originalReceiverNodeId: id, originalReceiverPointId: name } = drag;
      const pickedUp = id && name ? port(id, name) : null;
      const after = dropped(edges, { from, to, pickedUp, sockets: marks });
      const wired = after?.some(e => e.fromTwin && portKey(e.to) === portKey(to)) ?? false;
      expect([portKey(from), portKey(to), takes(edges, drag, over)]).toEqual([
        portKey(from),
        portKey(to),
        wired,
      ]);
      answers[wired ? 'taken' : 'refused']++;
    };
    for (const from of PORTS.filter(p => p.type === 'transmitter')) {
      for (const to of PORTS.filter(p => p.type === 'receiver')) {
        check(dragOf(from), to.ref, from.ref, to.ref);
        // The same wire drawn backwards, from an input that is free
        if (!edges.some(e => portKey(e.to) === portKey(to.ref))) {
          check(dragOf(to), from.ref, from.ref, to.ref);
        }
      }
    }
    for (const { from, to } of edges) {
      const drag: ConnectionState = {
        ...dragOf({ ref: from, type: 'transmitter' }),
        originalReceiverNodeId: to.node,
        originalReceiverPointId: to.port,
      };
      for (const { ref, type } of PORTS) if (type === 'receiver') check(drag, ref, from, ref);
    }
    expect(Math.min(answers.taken, answers.refused)).toBeGreaterThan(0);
  });

  it('a Number’s round port over a mapper isn’t refused, another node’s output is', () => {
    const from = (ref: PortRef) => dragOf({ ref, type: 'transmitter' });
    expect(takes([], from(OUT), BITS)).toBe(true);
    expect(takes([], from(port('add', 'output')), BITS)).toBe(false);
    expect(takes([], from(MAPPER), A)).toBe(false);
  });

  it('says nothing without a wire, over no port, and over the dragged one’s own side', () => {
    const drag = dragOf({ ref: OUT, type: 'transmitter' });
    expect(hoveredPortOf(NODES, [], null, portKey(A))).toBeNull();
    expect(hoveredPortOf(NODES, [], drag, null)).toBeNull();
    expect(takes([], drag, port('add', 'output'))).toBeNull();
  });

  it('is drawn by the answer alone, whatever its wire is', () => {
    const [a, b] = [portKey(A), portKey(B)];
    const red = new Set([a, b]);
    expect([...withHoveredPort(red, { nodeId: 'add', key: a, takes: true })]).toEqual([b]);
    expect(withHoveredPort(red, { nodeId: 'add', key: a, takes: false })).toBe(red);
    expect([...withHoveredPort(new Set(), { nodeId: 'add', key: a, takes: false })]).toEqual([a]);
  });
});
