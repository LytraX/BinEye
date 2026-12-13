import '@i18n';
import { BitOperations } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { Edge, EdgeSockets, PortRef } from '@features/node-canvas/graph/edges';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { createCalculatorSheet } from '@/words/stores/document/sheets';
import { handleConnectionDrop } from './connection-drop';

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

  it('on a Reroute it goes by the port for what the Reroute carries', () => {
    const on = (edges: Edge[], from = OUT) =>
      dropped(edges, { from, to: IN, pickedUp: null, sockets: {} });
    expect(on([])).toEqual([wire(OUT, IN)]);
    expect(on([wire(THROUGH, BITS)])).toEqual([wire(THROUGH, BITS), wire(MAPPER, IN)]);
    expect(on([wire(THROUGH, A)])).toEqual([wire(THROUGH, A), wire(OUT, IN)]);
    expect(on([wire(MAPPER, IN)])).toEqual([wire(MAPPER, IN)]);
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
