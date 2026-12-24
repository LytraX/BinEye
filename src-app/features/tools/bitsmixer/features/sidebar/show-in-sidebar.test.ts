/**
 * *Show in sidebar*: the view a value's type opens in and the others offered, the monitor reused
 * (the first of that view on that exact output) or added and wired as one undoable edit, from the
 * port's side socket or its twin, and nothing left when the sheet refuses the wire.
 */
import '@i18n';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';
import { outputViews, showOutput, sidebarViews, wiredMonitor } from './show-in-sidebar';

const shown: string[] = [];
jest.mock('./sidebar', () => ({
  showInSidebar: (id: string) => shown.push(id),
}));

const QR = 'generate.qr.make';
const FIND = 'bytes.find.find';
const PARSE = 'parse.json.parse';
const viewport = { x: 0, y: 0, zoom: 1 };
const sheet = useSheetStore.getState;

beforeEach(() => {
  shown.length = 0;
  useChainsStore.getState().reset();
  useSourceStore.getState().reset();
  useSheetsStore.getState().loadAll(
    [
      {
        id: 'a',
        displayName: 'First',
        nodes: [],
        edges: [],
        viewport,
        hideSpeedNotes: false,
        frames: [],
      },
    ],
    'a'
  );
  resetHistory();
});

describe('the view a value opens in', () => {
  it('is Text for text and scalars, Tree for records and lists, Hex for bytes', () => {
    expect(sidebarViews('text').view).toBe('monitor.text');
    expect(sidebarViews('number').view).toBe('monitor.text');
    expect(sidebarViews('bool').view).toBe('monitor.text');
    expect(sidebarViews('record').view).toBe('monitor.tree');
    expect(sidebarViews('list<bytes>').view).toBe('monitor.tree');
    expect(sidebarViews('bytes').view).toBe('monitor.hex');
  });

  it('offers Image among the other views for bytes, and never Save to file or Check', () => {
    const { others } = sidebarViews('bytes');
    expect(others).toContain('monitor.image');
    expect(others).not.toContain('monitor.hex');
    for (const type of ['bytes', 'text', 'record', 'number']) {
      const all = [sidebarViews(type).view, ...sidebarViews(type).others];
      expect(all).not.toContain('monitor.save');
      expect(all).not.toContain('monitor.check');
    }
  });

  it('is the exact output’s: a secondary output has its own type', () => {
    const qr = sheet().addNode({ kind: 'op', op: QR }, { x: 0, y: 0 });
    const find = sheet().addNode({ kind: 'op', op: FIND }, { x: 0, y: 200 });
    expect(outputViews(sheet(), { node: qr, port: 'image' }).view).toBe('monitor.hex');
    expect(outputViews(sheet(), { node: qr, port: 'text' }).view).toBe('monitor.text');
    expect(outputViews(sheet(), { node: find, port: 'offsets' }).view).toBe('monitor.tree');
    expect(outputViews(sheet(), { node: find, port: 'count' }).view).toBe('monitor.text');
  });

  it('is none for an input port', () => {
    const find = sheet().addNode({ kind: 'op', op: FIND }, { x: 0, y: 0 });
    expect(outputViews(sheet(), { node: find, port: 'in' }).view).toBeNull();
  });
});

describe('showing an output', () => {
  it('adds a monitor wired to the exact secondary output, undone in one step', () => {
    const qr = sheet().addNode({ kind: 'op', op: QR }, { x: 0, y: 0 });
    flushHistory();
    const before = { nodes: sheet().nodes.length, edges: sheet().edges.length };
    const id = showOutput(null, { node: qr, port: 'text' }, 'monitor.text');
    expect(id).not.toBeNull();
    expect(shown).toEqual([id]);
    const added = sheet().nodes.find(n => n.id === id);
    expect(added?.kind).toBe('monitor.text');
    const wire = sheet().edges.find(e => e.to.node === id);
    expect(wire?.from).toEqual({ node: qr, port: 'text' });
    expect(wire?.to.port).toBe(MONITOR_IN);
    expect(wire && 'fromTwin' in wire).toBe(false);
    flushHistory();
    expect(applyHistory('undo')).toBe(true);
    expect({ nodes: sheet().nodes.length, edges: sheet().edges.length }).toEqual(before);
    expect(sheet().nodes.some(n => n.id === id)).toBe(false);
  });

  it('wires from the twin socket when asked there', () => {
    const qr = sheet().addNode({ kind: 'op', op: QR }, { x: 0, y: 0 });
    const id = showOutput(null, { node: qr, port: 'image' }, 'monitor.image', true);
    const wire = sheet().edges.find(e => e.to.node === id);
    expect(wire?.from).toEqual({ node: qr, port: 'image' });
    expect(wire?.fromTwin).toBe(true);
  });

  it('reuses the first monitor of that view on that output, adding nothing', () => {
    const qr = sheet().addNode({ kind: 'op', op: QR }, { x: 0, y: 0 });
    const onImage = sheet().addNode({ kind: 'monitor.text' }, { x: 300, y: 0 });
    const first = sheet().addNode({ kind: 'monitor.text' }, { x: 300, y: 200 });
    const second = sheet().addNode({ kind: 'monitor.text' }, { x: 300, y: 400 });
    const hex = sheet().addNode({ kind: 'monitor.hex' }, { x: 300, y: 600 });
    expect(sheet().connect({ node: qr, port: 'image' }, { node: onImage, port: MONITOR_IN })).toBe(
      true
    );
    expect(sheet().connect({ node: qr, port: 'text' }, { node: hex, port: MONITOR_IN })).toBe(true);
    expect(sheet().connect({ node: qr, port: 'text' }, { node: first, port: MONITOR_IN })).toBe(
      true
    );
    expect(sheet().connect({ node: qr, port: 'text' }, { node: second, port: MONITOR_IN })).toBe(
      true
    );
    const nodes = sheet().nodes.length;
    // A Text monitor on another output, or a Hex one on this output, isn't it
    expect(wiredMonitor(sheet(), { node: qr, port: 'text' }, 'monitor.text')).toBe(first);
    expect(showOutput(null, { node: qr, port: 'text' }, 'monitor.text')).toBe(first);
    expect(sheet().nodes.length).toBe(nodes);
    expect(shown).toEqual([first]);
  });

  it('leaves no node behind when the sheet refuses the wire', () => {
    const parse = sheet().addNode({ kind: 'op', op: PARSE }, { x: 0, y: 0 });
    const nodes = sheet().nodes.map(n => n.id);
    expect(showOutput(null, { node: parse, port: 'no-such-port' }, 'monitor.tree')).toBeNull();
    expect(sheet().nodes.map(n => n.id)).toEqual(nodes);
    expect(shown).toEqual([]);
  });
});
