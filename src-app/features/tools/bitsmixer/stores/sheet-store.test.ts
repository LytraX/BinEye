import { useSheetStore } from './sheet-store';
import { useEngineStore } from './engine-store';
import { dropRefusal, missingInput } from './ports';
import { converterOf, outputTypeOf, wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import { useBmSettings } from './bm-settings';
import { insertParseJson } from '@/bitsmixer/features/sheets/bitsmixer-sheet/insert-parse';
import { useSourceStore } from './source-store';

/** A source with a picked file's value, set on a file node */
function setFile(node: string, file: string, size: number) {
  const sources = useSourceStore.getState();
  const id = sources.newId();
  sources.put(id, {
    ref: { id, kind: 'file', kindVersion: 1, mode: 'linked', name: file, fingerprint: { size } },
    state: 'ready',
    value: { file },
    size,
  });
  useSheetStore.getState().setSource(node, id);
  return id;
}

const B64 = 'encode.base64.decode';
const AES = 'cipher.aes.decrypt';

beforeEach(() => {
  useBmSettings.getState().setSheetSetting('insertConverters', true);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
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
    expect(s.nodes.find(n => n.id === f)).toMatchObject({ kind: 'file', source: null });
    expect(s.nodes.find(n => n.id === m)).toMatchObject({ width: 600, height: 320 });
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

  it('a text output goes into a bytes input or parameter as UTF-8; bytes into text is refused with the setting off', () => {
    useBmSettings.getState().setSheetSetting('insertConverters', false);
    const f = add({ kind: 'file' });
    const dec = add({ kind: 'op', op: 'text.encoding.decode' });
    const b = add({ kind: 'op', op: B64 });
    const a = add({ kind: 'op', op: AES });
    const enc = add({ kind: 'op', op: 'text.encoding.encode' });
    const s = useSheetStore.getState();
    expect(s.connect({ node: f, port: 'out' }, { node: dec, port: 'in' })).toBe(true);
    expect(s.connect({ node: dec, port: 'out' }, { node: b, port: 'in' })).toBe(true);
    expect(s.connect({ node: dec, port: 'out' }, { node: a, port: 'key' })).toBe(true);
    // Decoding needs a choice: Decode text, not a wire
    expect(s.connect({ node: b, port: 'out' }, { node: enc, port: 'in' })).toBe(false);
    const sheet = useSheetStore.getState();
    const chip = (from: string, to: string, port = 'in') => {
      const e = sheet.edges.find(
        x => x.from.node === from && x.to.node === to && x.to.port === port
      );
      return e ? (converterOf(sheet, e)?.op ?? null) : undefined;
    };
    // The UTF-8 chip is an Encode text chip
    expect(chip(dec, b)).toBe('text.encoding.encode');
    expect(chip(dec, a, 'key')).toBe('text.encoding.encode');
    expect(chip(f, dec)).toBeNull();
  });

  it('a refused drop says why: Parse JSON for a Tree view, Decode text, the types, a loop', () => {
    useBmSettings.getState().setSheetSetting('insertConverters', false);
    const f = add({ kind: 'file' });
    const dec = add({ kind: 'op', op: 'text.encoding.decode' });
    const b = add({ kind: 'op', op: B64 });
    const tree = add({ kind: 'monitor.tree' });
    const pj = add({ kind: 'op', op: 'parse.json.parse' });
    const enc = add({ kind: 'op', op: 'text.encoding.encode' });
    const s = useSheetStore.getState();
    s.connect({ node: f, port: 'out' }, { node: b, port: 'in' });
    const sheet = () => useSheetStore.getState();
    const why = (from: string, to: string, port = 'in') =>
      dropRefusal(sheet(), { node: from, port: 'out' }, { node: to, port });
    expect(why(f, tree)).toEqual({ kind: 'parseJson' });
    expect(why(dec, tree)).toEqual({ kind: 'parseJson' });
    expect(why(b, enc)).toEqual({ kind: 'decode' });
    expect(why(pj, b)).toEqual({ kind: 'formatJson' });
    expect(why(b, b)).toEqual({ kind: 'loop' });
    expect(why(f, dec)).toBeNull();
    // A loop through another node
    s.connect({ node: b, port: 'out' }, { node: dec, port: 'in' });
    expect(why(dec, b)).toEqual({ kind: 'loop' });
  });

  it("one bool into Filter's Keep says it needs one per item", () => {
    const test = add({ kind: 'op', op: 'text.test.contains' });
    const filter = add({ kind: 'op', op: 'list.choose.filter' });
    const why = dropRefusal(
      useSheetStore.getState(),
      { node: test, port: 'out' },
      { node: filter, port: 'keep' }
    );
    expect(why).toEqual({ kind: 'perItem', bools: true });
  });

  it('the Number and List inputs give a number and a list of their item type', () => {
    const num = add({ kind: 'input.number' });
    const list = add({ kind: 'input.list' });
    const arith = add({ kind: 'op', op: 'math.arithmetic.two' });
    const sort = add({ kind: 'op', op: 'list.choose.sort' });
    const s = useSheetStore.getState();
    expect(s.connect({ node: num, port: 'out' }, { node: arith, port: 'a' })).toBe(true);
    expect(s.connect({ node: list, port: 'out' }, { node: sort, port: 'in' })).toBe(true);
    useSheetStore.getState().setInputFields(list, { itemType: 'number' });
    expect(outputTypeOf(useSheetStore.getState(), { node: list, port: 'out' })).toBe(
      'list<number>'
    );
  });

  it('a bytes wire dropped on a Tree view gets Parse JSON between them, clear of the others', () => {
    const f = add({ kind: 'file' });
    const tree = useSheetStore.getState().addNode({ kind: 'monitor.tree' }, { x: 600, y: 100 });
    // A node where Parse JSON would go first (left of the Tree view, at its top)
    const other = useSheetStore.getState().addNode({ kind: 'op', op: B64 }, { x: 240, y: 100 });
    const id = insertParseJson(
      {
        getNodeRect: () => null,
        getContainerRect: () => null,
        getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
      },
      { node: f, port: 'out' },
      tree
    );
    expect(id).not.toBeNull();
    const s = useSheetStore.getState();
    expect(s.edges).toEqual(
      expect.arrayContaining([
        { from: { node: f, port: 'out' }, to: { node: id, port: 'in' } },
        { from: { node: id, port: 'out' }, to: { node: tree, port: 'in' } },
      ])
    );
    const pj = s.nodes.find(n => n.id === id) ?? { x: NaN, y: NaN };
    const b = s.nodes.find(n => n.id === other) ?? { x: NaN, y: NaN };
    // Clear of Base64 decode (300 x 170 each, 20 apart at least)
    const clear =
      pj.x >= b.x + 300 + 20 ||
      pj.x + 300 + 20 <= b.x ||
      pj.y >= b.y + 170 + 20 ||
      pj.y + 170 + 20 <= b.y;
    expect(clear).toBe(true);
  });

  it('a wire’s source result: a pin’s hidden op, a plain node’s own; with the type it carries', () => {
    const f = add({ kind: 'file' });
    const tree = add({ kind: 'monitor.tree' });
    const b = add({ kind: 'op', op: B64 });
    const x = add({ kind: 'op', op: 'bits.logic.xor' });
    const s = useSheetStore.getState();
    const pin = s.addPin(tree, { name: 'key', path: '$.key', type: 'text' });
    useSheetStore.getState().connect({ node: tree, port: pin }, { node: x, port: 'key' });
    useSheetStore.getState().connect({ node: f, port: 'out' }, { node: b, port: 'in' });
    const sheet = useSheetStore.getState();
    // With the output's port in the engine, and whether it's the node's first
    expect(wiredSource(sheet, { node: x, port: 'key' })).toEqual({
      resultId: `${tree}~pin~${pin}`,
      port: 'out',
      first: true,
      type: 'text',
      pin: { tree, pin },
    });
    expect(wiredSource(sheet, { node: b, port: 'in' })).toEqual({
      resultId: f,
      port: 'out',
      first: true,
      type: 'bytes',
      pin: null,
    });
    expect(wiredSource(sheet, { node: x, port: 'in' })).toBeNull();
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
    const src = setFile(f, 'f1', 10);
    s.resizeNode(m, 100, 50);
    const after = useSheetStore.getState();
    expect(after.nodes.find(n => n.id === a)).toMatchObject({
      params: { padding: 'none' },
      forms: { key: 'text' },
      advanced: true,
    });
    expect(after.nodes.find(n => n.id === f)).toMatchObject({ source: src });
    // Never under the monitor's smallest size
    expect(after.nodes.find(n => n.id === m)).toMatchObject({ width: 358, height: 160 });
  });

  it('a List input resizes to its own least: the Input’s width, three lines of its field', () => {
    const l = add({ kind: 'input.list' });
    const s = useSheetStore.getState();
    s.resizeNode(l, 100, 10);
    expect(useSheetStore.getState().nodes.find(n => n.id === l)).toMatchObject({
      width: 360,
      height: 3 * 18 + 12,
    });
    s.resizeNode(l, 520.4, 191.6);
    expect(useSheetStore.getState().nodes.find(n => n.id === l)).toMatchObject({
      width: 520,
      height: 192,
    });
  });
});

describe('sources of file and input nodes', () => {
  it('an input node gets an empty inline data source; removing the node removes it', () => {
    const i = add({ kind: 'input' });
    const node = useSheetStore.getState().nodes.find(n => n.id === i);
    expect(node).toMatchObject({ kind: 'input' });
    const id = node && node.kind === 'input' ? node.source : '';
    expect(useSourceStore.getState().sources[id]).toMatchObject({
      ref: { kind: 'data', mode: 'inline', value: '' },
      value: { hex: '' },
    });
    useSheetStore.getState().removeNode(i);
    expect(useSourceStore.getState().sources[id]).toBeUndefined();
  });

  it('a source another node still reads stays', () => {
    const f = add({ kind: 'file' });
    const g = add({ kind: 'file' });
    const id = setFile(f, 'f1', 1);
    useSheetStore.getState().setSource(g, id);
    useSheetStore.getState().removeNode(f);
    expect(useSourceStore.getState().sources[id]).toBeDefined();
    useSheetStore.getState().setSource(g, null);
    expect(useSourceStore.getState().sources[id]).toBeUndefined();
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
    setFile(f, 'f1', 1);
    expect(missingInput(useSheetStore.getState(), b)).toBeNull();
    expect(missingInput(useSheetStore.getState(), m)).toBeNull();
  });

  it("a wired parameter isn't an input: AES needs only its ciphertext", () => {
    const f = add({ kind: 'file' });
    const a = add({ kind: 'op', op: AES });
    const s = useSheetStore.getState();
    setFile(f, 'f1', 1);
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
