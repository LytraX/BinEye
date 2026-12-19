/**
 * Which ports have a wire (`wiredPortsKey`): the one rule every node's ports are drawn
 * by, full strength when wired and faded when free (UI.md "Ports").
 */
import { useSheetStore } from './sheet-store';
import { useEngineStore } from './engine-store';
import { useSourceStore } from './source-store';
import { useBmSettings } from './bm-settings';
import { wiredPortsKey, wiredPortsOf } from '@features/node-canvas/graph/wired-ports';
import { converterOf } from '@shared/tools/bitsmixer/edit/wires';

beforeEach(() => {
  useBmSettings.getState().setSheetSetting('insertConverters', true);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

const add = (node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) =>
  useSheetStore.getState().addNode(node, { x: 0, y: 0 });
const wire = (from: string, fromPort: string, to: string, toPort: string) =>
  expect(
    useSheetStore.getState().connect({ node: from, port: fromPort }, { node: to, port: toPort })
  ).toBe(true);
const wiredOf = (node: string) =>
  wiredPortsOf(wiredPortsKey(useSheetStore.getState().edges, node)).ports;

describe('the wired ports', () => {
  it('an edge in, an edge out, a parameter’s edge; nothing else', () => {
    const a = add({ kind: 'input' });
    const key = add({ kind: 'input' });
    const xor = add({ kind: 'op', op: 'bits.logic.xor' });
    const hex = add({ kind: 'monitor.hex' });
    expect([...wiredOf(xor)]).toEqual([]);
    wire(a, 'out', xor, 'in');
    expect([...wiredOf(xor)]).toEqual(['in']);
    expect([...wiredOf(a)]).toEqual(['out']);
    wire(key, 'out', xor, 'key');
    wire(xor, 'out', hex, 'in');
    expect([...wiredOf(xor)].sort()).toEqual(['in', 'key', 'out']);
    expect([...wiredOf(hex)]).toEqual(['in']);
    // An output with two wires out is wired once; with none it's free
    wire(xor, 'out', add({ kind: 'monitor.text' }), 'in');
    expect([...wiredOf(xor)].sort()).toEqual(['in', 'key', 'out']);
    useSheetStore.getState().disconnect({ node: xor, port: 'key' });
    expect(wiredOf(xor).has('key')).toBe(false);
  });

  it('a Check letter kept for its rows is free', () => {
    const a = add({ kind: 'input' });
    const check = add({ kind: 'monitor.check' });
    wire(a, 'out', check, 'a');
    useSheetStore.getState().addCheckRow(check, {
      what: { input: 'a', prop: 'size' },
      test: 'gt',
      against: { kind: 'typed', text: '0' },
    });
    expect(wiredOf(check).has('a')).toBe(true);
    useSheetStore.getState().disconnect({ node: check, port: 'a' });
    const node = useSheetStore.getState().nodes.find(n => n.id === check);
    // Kept (a row uses it), and not wired
    expect(node?.kind === 'monitor.check' && node.inputs).toEqual(['a']);
    expect(wiredOf(check).has('a')).toBe(false);
  });

  it('a wire with a converter on it is a wire at both ends', () => {
    const a = add({ kind: 'input' });
    const kase = add({ kind: 'op', op: 'text.case.change' });
    wire(a, 'out', kase, 'in');
    const s = useSheetStore.getState();
    expect(converterOf(s, s.edges[0])?.op).toBe('text.encoding.decode');
    expect(wiredOf(a).has('out')).toBe(true);
    expect(wiredOf(kase).has('in')).toBe(true);
  });

  it('is a stable key: the same wires, the same string', () => {
    const a = add({ kind: 'input' });
    const xor = add({ kind: 'op', op: 'bits.logic.xor' });
    wire(a, 'out', xor, 'key');
    wire(a, 'out', xor, 'in');
    const edges = useSheetStore.getState().edges;
    const key = wiredPortsKey(edges, xor);
    expect(key).toBe(wiredPortsKey([...edges].reverse(), xor));
    expect(wiredPortsOf(key).inputs).toEqual(
      new Map([
        ['in', a],
        ['key', a],
      ])
    );
    expect(wiredPortsOf('')).toEqual({ inputs: new Map(), outputs: new Set(), ports: new Set() });
  });
});

describe('each socket its own wires', () => {
  it('counts a wire on a twin socket for the twin, not for the side socket', () => {
    const s = useSheetStore.getState();
    const f = s.addNode({ kind: 'file' }, { x: 0, y: 0 });
    const op = s.addNode({ kind: 'op', op: 'encode.base64.decode' }, { x: 0, y: 0 });
    const hex = s.addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
    s.connect({ node: f, port: 'out' }, { node: op, port: 'in' }, { fromTwin: true, toTwin: true });
    const edges = () => useSheetStore.getState().edges;
    expect(wiredPortsKey(edges(), f)).toBe('');
    expect(wiredPortsKey(edges(), op)).toBe('');
    expect([...wiredPortsOf(wiredPortsKey(edges(), f, 'twin')).ports]).toEqual(['out']);
    expect([...wiredPortsOf(wiredPortsKey(edges(), op, 'twin')).ports]).toEqual(['in']);
    // the same output feeding a side wire too: both its sockets have one
    useSheetStore.getState().connect({ node: f, port: 'out' }, { node: hex, port: 'in' });
    expect([...wiredPortsOf(wiredPortsKey(edges(), f)).outputs]).toEqual(['out']);
    expect([...wiredPortsOf(wiredPortsKey(edges(), f, 'twin')).ports]).toEqual(['out']);
  });
});
