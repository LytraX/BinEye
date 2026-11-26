import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { sameResult, useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import type { BmSheet, BmUiNode } from '@/bitsmixer/stores/types';
import { projectGraph as project } from './graph-glue';
import { valueKeys } from './value-keys';

// Task 125 fix 2: adding or deleting a node changed what every other node showed for a moment.
// A node's value key changes only when its value can: an edit elsewhere keeps every other key, and
// the store keeps an unchanged key's entry and a strip's unchanged result as they were

const VALUES: Record<string, BmInputValue> = { s1: { file: 'f1' }, s2: { file: 'f2' } };
const projectGraph = (s: BmSheet) => project(s, id => (id ? (VALUES[id] ?? null) : null));
// The sheet's own nodes: a record's hidden JSON (task 135 fix 1) follows its record, tested below
const keysOf = (s: BmSheet) =>
  Object.fromEntries(
    Object.entries(valueKeys(projectGraph(s))).filter(([id]) => !id.includes('~json~'))
  );

const QUERY = 'parse.record.query';
const query = (id: string, expression: string): BmUiNode => ({
  id,
  x: 0,
  y: 0,
  kind: 'op',
  op: QUERY,
  params: { expression },
});
const tree = (id: string): BmUiNode => ({
  id,
  x: 0,
  y: 0,
  kind: 'monitor.tree',
  width: 1,
  height: 1,
  pins: [],
});

/** The user's sheet: a file, Parse XML, a Query on it with a Tree view, a Tree view on the parser,
 * a second Query not wired */
function userSheet(): BmSheet {
  return {
    nodes: [
      { id: 'file', x: 0, y: 0, kind: 'file', source: 's1' },
      { id: 'xml', x: 0, y: 0, kind: 'op', op: 'parse.xml.parse', params: {} },
      query('q1', '/catalog/book'),
      tree('t1'),
      tree('t2'),
      query('q2', ''),
    ],
    edges: [
      { from: { node: 'file', port: 'out' }, to: { node: 'xml', port: 'in' } },
      { from: { node: 'xml', port: 'out' }, to: { node: 'q1', port: 'in' } },
      { from: { node: 'xml', port: 'out' }, to: { node: 't1', port: 'in' } },
      { from: { node: 'q1', port: 'out' }, to: { node: 't2', port: 'in' } },
    ],
  };
}

const without = (keys: Record<string, string>, id: string) => {
  const out = { ...keys };
  delete out[id];
  return out;
};

describe('value keys', () => {
  it('gives every engine node one, and the same graph the same keys', () => {
    const keys = keysOf(userSheet());
    expect(Object.keys(keys).sort()).toEqual(['file', 'q1', 'q2', 'xml']);
    expect(keysOf(userSheet())).toEqual(keys);
  });

  it('keeps every other key when a node is added, and again when it is deleted', () => {
    const before = keysOf(userSheet());
    const added = userSheet();
    added.nodes.push(query('q3', ''));
    const withQ3 = keysOf(added);
    expect(without(withQ3, 'q3')).toEqual(before);
    // Wired to the parser too: still nothing else changes
    added.edges.push({ from: { node: 'xml', port: 'out' }, to: { node: 'q3', port: 'in' } });
    expect(without(keysOf(added), 'q3')).toEqual(before);
    // A node of another kind, on another branch
    const other = userSheet();
    other.nodes.push({ id: 'b64', x: 0, y: 0, kind: 'op', op: 'encode.base64.decode', params: {} });
    other.edges.push({ from: { node: 'file', port: 'out' }, to: { node: 'b64', port: 'in' } });
    expect(without(keysOf(other), 'b64')).toEqual(before);
    // Deleted: the keys are the ones before it came
    expect(keysOf(userSheet())).toEqual(before);
  });

  it("changes a node's key and those downstream when its parameter changes, and no other", () => {
    const sheet = userSheet();
    sheet.nodes.push(query('q4', '/book'));
    sheet.edges.push({ from: { node: 'q1', port: 'out' }, to: { node: 'q4', port: 'in' } });
    const before = keysOf(sheet);
    (sheet.nodes[2] as { params: Record<string, unknown> }).params.expression = '/catalog/book[1]';
    const after = keysOf(sheet);
    expect(after.q1).not.toBe(before.q1);
    expect(after.q4).not.toBe(before.q4);
    expect(after.xml).toBe(before.xml);
    expect(after.file).toBe(before.file);
    expect(after.q2).toBe(before.q2);
  });

  it('changes the keys downstream of a new input value, and of a rewire', () => {
    const before = keysOf(userSheet());
    const other = userSheet();
    (other.nodes[0] as { source: string }).source = 's2';
    const changed = keysOf(other);
    for (const id of ['file', 'xml', 'q1']) expect(changed[id]).not.toBe(before[id]);
    expect(changed.q2).toBe(before.q2);

    const wired = userSheet();
    wired.edges.push({ from: { node: 'xml', port: 'out' }, to: { node: 'q2', port: 'in' } });
    const rewired = keysOf(wired);
    expect(rewired.q2).not.toBe(before.q2);
    expect(without(rewired, 'q2')).toEqual(without(before, 'q2'));
  });

  it("gives a record's hidden JSON a key that follows its record's (task 135 fix 1)", () => {
    const all = (sh: BmSheet) => valueKeys(projectGraph(sh));
    const before = all(userSheet());
    expect(
      Object.keys(before)
        .filter(id => id.includes('~json~'))
        .sort()
    ).toEqual(['q1~json~out', 'q2~json~out', 'xml~json~out']);
    const sheet = userSheet();
    (sheet.nodes[2] as { params: Record<string, unknown> }).params.expression = '/catalog/book[1]';
    const after = all(sheet);
    expect(after['q1~json~out']).not.toBe(before['q1~json~out']);
    expect(after['xml~json~out']).toBe(before['xml~json~out']);
  });

  it('tells apart the port a wire comes from and the one it goes to', () => {
    const a = keysOf({
      nodes: [
        { id: 'file', x: 0, y: 0, kind: 'file', source: 's1' },
        query('q', ''),
        query('r', ''),
      ],
      edges: [
        { from: { node: 'file', port: 'out' }, to: { node: 'q', port: 'in' } },
        { from: { node: 'q', port: 'out' }, to: { node: 'r', port: 'in' } },
      ],
    });
    const b = keysOf({
      nodes: [
        { id: 'file', x: 0, y: 0, kind: 'file', source: 's1' },
        query('q', ''),
        query('r', ''),
      ],
      edges: [
        { from: { node: 'file', port: 'out' }, to: { node: 'q', port: 'in' } },
        { from: { node: 'q', port: 'count' }, to: { node: 'r', port: 'in' } },
      ],
    });
    expect(a.q).toBe(b.q);
    expect(a.r).not.toBe(b.r);
  });
});

describe('the engine store across a sync that changed nothing of a node', () => {
  const strip = (over: Partial<StripResult> = {}): StripResult => ({
    head: new Uint8Array([0x3c, 0x3f, 0x78]),
    size: 4400,
    known: 4400,
    state: 'done',
    key: 'k1',
    ...over,
  });

  beforeEach(() => useEngineStore.getState().reset());

  it('keeps the keys map when no key changed', () => {
    const store = useEngineStore.getState();
    store.setKeys({ a: 'k1', b: 'k2' });
    const keys = useEngineStore.getState().keys;
    store.setKeys({ a: 'k1', b: 'k2' });
    expect(useEngineStore.getState().keys).toBe(keys);
    store.setKeys({ a: 'k1', b: 'k3' });
    expect(useEngineStore.getState().keys).not.toBe(keys);
    expect(useEngineStore.getState().keys).toEqual({ a: 'k1', b: 'k3' });
    store.setKeys({ a: 'k1' });
    expect(useEngineStore.getState().keys).toEqual({ a: 'k1' });
  });

  it("keeps a strip's result when the reply has its key and its content", () => {
    const store = useEngineStore.getState();
    const first = strip();
    store.setResult('n', first);
    const results = useEngineStore.getState().results;
    store.setResult('n', strip());
    expect(useEngineStore.getState().results).toBe(results);
    expect(useEngineStore.getState().results.n).toBe(first);
  });

  it('takes a new result for a new key, or new content under the same key', () => {
    expect(sameResult(strip(), strip())).toBe(true);
    // A new value with the same bytes (a Query's other match): its facts are read again
    expect(sameResult(strip(), strip({ key: 'k2' }))).toBe(false);
    // Its size found, more of it known, another state, other bytes
    expect(sameResult(strip({ size: null }), strip())).toBe(false);
    expect(sameResult(strip({ known: 10 }), strip())).toBe(false);
    expect(sameResult(strip({ state: 'partial' }), strip())).toBe(false);
    expect(sameResult(strip({ head: new Uint8Array([1]) }), strip())).toBe(false);
    expect(sameResult(strip({ cut: { limit: 'a', value: '1' } }), strip())).toBe(false);
    // A result set without a key (a cancel) is never kept for a reply
    expect(sameResult(strip({ key: undefined }), strip({ key: undefined }))).toBe(false);
  });
});
