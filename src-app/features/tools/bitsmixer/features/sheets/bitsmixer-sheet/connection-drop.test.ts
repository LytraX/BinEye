import '@i18n';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import {
  chainWith,
  instanceOf,
  openInStores,
  sheetWith,
  wire,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { dropConnection } from './connection-drop';

// Only a parser or a converter node put in the wire asks the canvas where it goes
const engine = {} as NodeCanvasEngine;
const out = (node: string) => ({ node, port: 'out' });
const into = (node: string, port = 'in') => ({ node, port });
const edges = () => useSheetStore.getState().edges;

describe('a wire dragged off its input', () => {
  const latin = { op: 'text.encoding.decode', params: { encoding: 'windows-1252' } };
  const chosen = { ...wire('in', 'text'), later: 'kept' };
  const text = { id: 'text', type: 'op', x: 0, y: 0, op: 'text.case.change', params: {} };

  it('is the wire it was when what it is dropped on refuses it', () => {
    openInStores(sheetWith([text], [chosen]));
    useSheetStore.setState({
      edges: edges().map(e => (e.to.node === 'text' ? { ...e, converter: latin } : e)),
    });
    const before = edges();
    const own = before.find(e => e.to.node === 'text');
    expect(own).toMatchObject({ converter: latin, extra: { later: 'kept' } });
    // Into the Input itself: it has no input
    dropConnection(engine, {
      from: out('in'),
      to: into('in'),
      pickedUp: into('text'),
      sockets: {},
    });
    expect(edges()).toBe(before);
  });

  it('goes back to a newer node too, and leaves the port’s other wires', () => {
    const chain = chainWith();
    const newer = instanceOf(chain, { id: 'new', kindVersion: 2 });
    const wires = [wire('in', 'new', 'i1'), wire('hex', 'new', 'i1')];
    openInStores(sheetWith([newer], wires, [chain]));
    const before = edges();
    const drag = { from: out('in'), pickedUp: into('new', 'i1'), sockets: {} };
    dropConnection(engine, { ...drag, to: into('in') });
    expect(edges()).toBe(before);
    dropConnection(engine, { ...drag, to: null });
    expect(edges()).toEqual(before.filter(e => e.to.node !== 'new' || e.from.node === 'hex'));
  });

  it('moves to the input that takes it', () => {
    openInStores(sheetWith([text], [chosen]));
    dropConnection(engine, {
      from: out('in'),
      to: into('view'),
      pickedUp: into('text'),
      sockets: {},
    });
    expect(edges().map(e => `${e.from.node}-${e.to.node}`)).toEqual(['in-hex', 'in-view']);
  });
});
