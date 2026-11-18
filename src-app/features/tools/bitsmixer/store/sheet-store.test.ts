import { useSheetStore } from './sheet-store';
import { useEngineStore } from './engine-store';
import { missingInput } from './ports';

const B64 = 'encode.base64.decode';
const AES = 'cipher.aes.cbc-decrypt';

beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
});

function add(node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) {
  return useSheetStore.getState().addNode(node, { x: 0, y: 0 });
}

describe('the sheet store', () => {
  it('adds an op with its defaults, a file and a monitor, front to back', () => {
    const a = add({ kind: 'op', op: AES });
    const f = add({ kind: 'file' });
    const m = add({ kind: 'monitor.hex' });
    const s = useSheetStore.getState();
    const aes = s.nodes.find(n => n.id === a);
    expect(aes).toMatchObject({
      kind: 'op',
      params: {
        key: { hex: '' },
        iv: { hex: '00000000000000000000000000000000' },
        padding: 'pkcs7',
      },
    });
    expect(s.nodes.find(n => n.id === f)).toMatchObject({ kind: 'file', file: null });
    expect(s.nodes.find(n => n.id === m)).toMatchObject({ width: 560, height: 320 });
    expect(s.zStack).toEqual([a, f, m]);
    s.bringToFront(a);
    expect(useSheetStore.getState().zStack).toEqual([f, m, a]);
  });

  it('connects matching types, refuses loops and an output into an output', () => {
    const f = add({ kind: 'file' });
    const b = add({ kind: 'op', op: B64 });
    const a = add({ kind: 'op', op: AES });
    const s = useSheetStore.getState();
    expect(s.connect({ node: f, port: 'out' }, { node: b, port: 'in' })).toBe(true);
    expect(s.connect({ node: b, port: 'out' }, { node: a, port: 'in' })).toBe(true);
    // A loop: AES's output back into Base64
    expect(s.connect({ node: a, port: 'out' }, { node: b, port: 'in' })).toBe(false);
    // Into a node itself
    expect(s.connect({ node: a, port: 'out' }, { node: a, port: 'key' })).toBe(false);
    // From an input
    expect(s.connect({ node: a, port: 'in' }, { node: b, port: 'in' })).toBe(false);
    expect(useSheetStore.getState().edges).toHaveLength(2);
  });

  it('a wired parameter: a bytes output into the key port; a new wire replaces the old', () => {
    const f = add({ kind: 'file' });
    const k = add({ kind: 'file' });
    const a = add({ kind: 'op', op: AES });
    const s = useSheetStore.getState();
    expect(s.connect({ node: f, port: 'out' }, { node: a, port: 'key' })).toBe(true);
    expect(s.connect({ node: k, port: 'out' }, { node: a, port: 'key' })).toBe(true);
    expect(useSheetStore.getState().edges).toEqual([
      { from: { node: k, port: 'out' }, to: { node: a, port: 'key' } },
    ]);
    s.disconnect({ node: a, port: 'key' });
    expect(useSheetStore.getState().edges).toEqual([]);
  });

  it('a monitor takes any value; removing a node removes its wires', () => {
    const b = add({ kind: 'op', op: B64 });
    const m = add({ kind: 'monitor.hex' });
    const s = useSheetStore.getState();
    expect(s.connect({ node: b, port: 'out' }, { node: m, port: 'in' })).toBe(true);
    s.removeNode(b);
    const after = useSheetStore.getState();
    expect(after.edges).toEqual([]);
    expect(after.nodes.map(n => n.id)).toEqual([m]);
    expect(after.zStack).toEqual([m]);
  });

  it('parameters, forms, the advanced fold, the file and the monitor size', () => {
    const a = add({ kind: 'op', op: AES });
    const f = add({ kind: 'file' });
    const m = add({ kind: 'monitor.hex' });
    const s = useSheetStore.getState();
    s.setParam(a, 'padding', 'none');
    s.setBytesForm(a, 'key', 'text');
    s.setAdvanced(a, true);
    s.setFile(f, { ref: 'f1', name: 'x.bin', size: 10 });
    s.resizeNode(m, 100, 50);
    const after = useSheetStore.getState();
    expect(after.nodes.find(n => n.id === a)).toMatchObject({
      params: { padding: 'none' },
      forms: { key: 'text' },
      advanced: true,
    });
    expect(after.nodes.find(n => n.id === f)).toMatchObject({ file: { ref: 'f1', size: 10 } });
    // Never under the monitor's smallest size
    expect(after.nodes.find(n => n.id === m)).toMatchObject({ width: 420, height: 160 });
  });
});

describe('missingInput: no input is told by the sheet', () => {
  it('an unwired input, a file without its file, and what follows them', () => {
    const f = add({ kind: 'file' });
    const b = add({ kind: 'op', op: B64 });
    const m = add({ kind: 'monitor.hex' });
    const s = useSheetStore.getState();
    expect(missingInput(useSheetStore.getState(), b)).toBe('in');
    expect(missingInput(useSheetStore.getState(), m)).toBe('in');
    s.connect({ node: f, port: 'out' }, { node: b, port: 'in' });
    s.connect({ node: b, port: 'out' }, { node: m, port: 'in' });
    // The file node has no file yet: nothing after it has a value
    expect(missingInput(useSheetStore.getState(), b)).toBe('in');
    expect(missingInput(useSheetStore.getState(), m)).toBe('in');
    s.setFile(f, { ref: 'f1', name: 'a', size: 1 });
    expect(missingInput(useSheetStore.getState(), b)).toBeNull();
    expect(missingInput(useSheetStore.getState(), m)).toBeNull();
  });

  it("a wired parameter isn't an input: AES needs only its ciphertext", () => {
    const f = add({ kind: 'file' });
    const a = add({ kind: 'op', op: AES });
    const s = useSheetStore.getState();
    s.setFile(f, { ref: 'f1', name: 'a', size: 1 });
    s.connect({ node: f, port: 'out' }, { node: a, port: 'in' });
    expect(missingInput(useSheetStore.getState(), a)).toBeNull();
  });
});

describe('the engine store', () => {
  it('keeps unchanged statuses as they were, so their nodes do not re-render', () => {
    const e = useEngineStore.getState();
    e.mergeStatus({ n1: { state: 'running', done: 1, total: 10 }, n2: { state: 'done' } }, 1);
    const first = useEngineStore.getState().status;
    expect(useEngineStore.getState().runningSince.n1).toBeDefined();
    e.mergeStatus({ n1: { state: 'running', done: 5, total: 10 }, n2: { state: 'done' } }, 1);
    const second = useEngineStore.getState().status;
    expect(second.n2).toBe(first.n2);
    expect(second.n1).not.toBe(first.n1);
    e.mergeStatus({ n1: { state: 'done' } }, 2);
    expect(useEngineStore.getState().runningSince.n1).toBeUndefined();
  });

  it('forgets the nodes the sheet no longer has', () => {
    const e = useEngineStore.getState();
    e.mergeStatus({ n1: { state: 'done' }, n2: { state: 'done' } }, 1);
    e.setCancelled(['n1', 'n2'], true);
    e.prune(new Set(['n2']));
    const after = useEngineStore.getState();
    expect(Object.keys(after.status)).toEqual(['n2']);
    expect(Object.keys(after.cancelled)).toEqual(['n2']);
  });
});
