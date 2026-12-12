/** @jest-environment node */
import { hashChain } from '../../format/bitsmixer/chains';
import type { ChainDoc } from '../../format/bitsmixer/schema';
import {
  chainRefusal,
  commitDefinition,
  copyChain,
  newChainId,
  nextPortId,
  keptVersions,
  commitRefusal,
  nextParamId,
  versionKey,
  withLastPorts,
  type ChainVersions,
} from './chain-edit';

const id = (n: number) => `ch-${n.toString(16).padStart(32, '0')}`;
const xy = { x: 0, y: 0 };
const wire = (from: string, to: string) => ({
  from: { node: from, port: 'out' },
  to: { node: to, port: 'in' },
});

function definition(n: number, inner: ChainDoc['sheet']['nodes'] = []): ChainDoc {
  const d: ChainDoc = {
    id: id(n),
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: `Chain ${n}` },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          id: 'c1',
          ...xy,
          type: 'chainInput',
          port: 'i1',
          name: 'In',
          order: 0,
          valueType: 'bytes',
        },
        { id: 'n1', ...xy, type: 'op', op: 'bytes.order.reverse', params: {} },
        ...inner,
        {
          id: 'c2',
          ...xy,
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'bytes',
        },
      ],
      edges: [wire('c1', 'n1'), wire('n1', 'c2')],
    },
    sources: [],
    view: { zoom: 1, pan: { x: 0, y: 0 } },
  };
  return { ...d, hash: hashChain(d) };
}

const instanceOf = (d: ChainDoc, node = 'n9') => ({
  id: node,
  ...xy,
  type: 'chain' as const,
  chain: d.id,
  hash: d.hash,
  params: {},
});

/** The definition with its op's parameter set: a change of what it computes */
const edited = (d: ChainDoc, k: number): ChainDoc => ({
  ...d,
  sheet: {
    ...d.sheet,
    nodes: d.sheet.nodes.map(n => (n.id === 'n1' ? { ...n, params: { step: k } } : n)),
  },
});

describe('commitDefinition', () => {
  it('records the base, not the steps: after 200 edits the base is still first', () => {
    const library = 'sha256:' + 'a'.repeat(64);
    const start = { ...definition(1), history: [library] };
    let state: ChainVersions = { versions: [start], bases: {} };
    let at: ChainDoc = start;
    const seen: string[] = [];
    for (let k = 1; k <= 200; k++) {
      const c = commitDefinition(state, at, edited(at, k));
      state = c.state;
      at = c.version;
      seen.push(at.hash);
    }
    expect(at.history).toEqual([start.hash, library]);
    // No version between two edits of the session enters a history
    expect(at.history.some(h => seen.includes(h))).toBe(false);
    expect(new Set(seen).size).toBe(200);
  });

  it('caps the history at 64, newest first', () => {
    const older = Array.from(
      { length: 64 },
      (_, k) => `sha256:${k.toString(16).padStart(64, '0')}`
    );
    const start = { ...definition(1), history: older };
    const c = commitDefinition({ versions: [start], bases: {} }, start, edited(start, 1));
    expect(c.version.history).toHaveLength(64);
    expect(c.version.history[0]).toBe(start.hash);
    expect(c.version.history[63]).toBe(older[62]);
  });

  it('a change of layout only makes no version', () => {
    const start = definition(1);
    const moved: ChainDoc = {
      ...start,
      view: { zoom: 2, pan: { x: 40, y: 10 } },
      sheet: {
        ...start.sheet,
        nodes: start.sheet.nodes.map(n =>
          n.id === 'c1' ? { ...n, x: 300, y: 120, name: 'Data' } : n
        ),
      },
    };
    const c = commitDefinition({ versions: [start], bases: {} }, start, moved);
    expect(c.version.hash).toBe(start.hash);
    expect(c.version.history).toEqual(start.history);
    expect(c.state.versions).toHaveLength(1);
    expect(c.state.versions[0].view.zoom).toBe(2);
    expect(c.state.bases).toEqual({});
  });

  it('an edit back to the base goes back to the base version', () => {
    const start = definition(1);
    const one = commitDefinition({ versions: [start], bases: {} }, start, edited(start, 1));
    const back = commitDefinition(one.state, one.version, start);
    expect(back.version.hash).toBe(start.hash);
    expect(back.version.history).toEqual(start.history);
  });

  it('a nested edit gives the outer definition a new version naming the new hash', () => {
    const inner = definition(2);
    const outer = {
      ...definition(1, [instanceOf(inner, 'n5')]),
      history: ['sha256:' + 'b'.repeat(64)],
    };
    const fixed = { ...outer, hash: hashChain(outer) };
    const state: ChainVersions = { versions: [inner, fixed], bases: {} };
    const c = commitDefinition(state, inner, edited(inner, 7));
    expect(c.moves.map(m => m.from)).toEqual([
      { id: inner.id, hash: inner.hash },
      { id: fixed.id, hash: fixed.hash },
    ]);
    const outerNow = c.moves[1].to;
    expect(outerNow.hash).not.toBe(fixed.hash);
    expect(outerNow.hash).toBe(hashChain(outerNow));
    const nested = outerNow.sheet.nodes.find(n => n.id === 'n5') as { hash: string };
    expect(nested.hash).toBe(c.version.hash);
    // Its history by the same rule: its base, then the base's history
    expect(outerNow.history).toEqual([fixed.hash, ...fixed.history]);
    // A second inner edit: the outer's base stays the one it had when the document opened
    const again = commitDefinition(c.state, c.version, edited(c.version, 8));
    expect(again.moves[1].to.history).toEqual([fixed.hash, ...fixed.history]);
  });

  it('leaves a version of the same id at another hash alone', () => {
    const v1 = definition(1);
    const v2 = { ...edited(v1, 3), hash: hashChain(edited(v1, 3)) };
    const holder1 = definition(2, [instanceOf(v1, 'a')]);
    const holder2 = definition(3, [instanceOf(v2, 'b')]);
    const h1 = { ...holder1, hash: hashChain(holder1) };
    const h2 = { ...holder2, hash: hashChain(holder2) };
    const c = commitDefinition({ versions: [v1, v2, h1, h2], bases: {} }, v1, edited(v1, 9));
    expect(c.moves.map(m => versionKey(m.from))).toEqual([versionKey(v1), versionKey(h1)]);
    expect(c.state.versions).toContainEqual(v2);
    expect(c.state.versions).toContainEqual(h2);
  });
});

describe('a new chain and promoted parameters', () => {
  it('commits a new chain as its first version: its history empty, its own base', () => {
    const existing = definition(1);
    const body = { ...definition(2), hash: '', history: ['sha256:' + 'c'.repeat(64)] };
    const c = commitDefinition({ versions: [existing], bases: {} }, null, body);
    expect(c.version.hash).toBe(hashChain(body));
    expect(c.version.history).toEqual([]);
    expect(c.state.versions.map(v => v.id)).toEqual([existing.id, body.id]);
    expect(c.state.bases).toEqual({});
    expect(c.moves).toEqual([]);
    // An id the document has already is never a new chain
    expect(() => commitDefinition(c.state, null, body)).toThrow();
  });

  it('drops a holder’s instance values for the promoted parameters a new version removed', () => {
    const shown = {
      ...definition(2),
      params: [{ id: 'p1', name: 'Unit', targets: [{ node: 'n1', param: 'unit' }] }],
    };
    const inner = { ...shown, hash: hashChain(shown) };
    const outer0 = definition(1, [{ ...instanceOf(inner, 'n5'), params: { p1: 4 } }]);
    const outer = { ...outer0, hash: hashChain(outer0) };
    const c = commitDefinition({ versions: [inner, outer], bases: {} }, inner, {
      ...inner,
      params: [],
    });
    const nested = c.moves[1].to.sheet.nodes.find(n => n.id === 'n5') as { params: object };
    expect(nested.params).toEqual({});
  });

  it('never reuses a promoted parameter id, its counter kept as layout', () => {
    const d = {
      ...definition(1),
      params: [{ id: 'p2', name: 'Unit', targets: [{ node: 'n1', param: 'unit' }] }],
    };
    expect(nextParamId(d)).toBe('p3');
    const counted = withLastPorts({ ...d, params: [] }, d);
    expect((counted as { lastPorts?: unknown }).lastPorts).toEqual({ i: 1, o: 1, p: 2 });
    expect(nextParamId(counted)).toBe('p3');
    expect(hashChain(counted)).toBe(hashChain({ ...d, params: [] }));
  });
});

describe('copyChain', () => {
  it('gives a copy its own id, name and empty history', () => {
    const v = { ...definition(1), history: ['sha256:' + 'c'.repeat(64)] };
    const copyId = newChainId(b => b.fill(0xab));
    expect(copyId).toBe('ch-' + 'ab'.repeat(16));
    const copy = copyChain(v, copyId);
    expect(copy.id).toBe(copyId);
    expect(copy.card.name).toBe('Chain 1 copy');
    expect(copy.history).toEqual([]);
    expect(copyChain(v, copyId, new Set(['Chain 1 copy', 'Chain 1 copy 2'])).card.name).toBe(
      'Chain 1 copy 3'
    );
    expect(copy.hash).toBe(v.hash);
    // A long name keeps within 64 characters
    const long = copyChain({ ...v, card: { name: 'x'.repeat(64) } }, copyId);
    expect([...long.card.name]).toHaveLength(64);
    expect(long.card.name.endsWith(' copy')).toBe(true);
  });

  it('numbers copies in the same family and checks occupied names without case', () => {
    const v = { ...definition(1), card: { name: 'X copy' } };
    expect(copyChain(v, newChainId()).card.name).toBe('X copy 2');
    expect(copyChain(v, newChainId(), new Set(['x COPY 2'])).card.name).toBe('X copy 3');
    const trimmed = { ...v, card: { name: 'a'.repeat(58) + ' tail' } };
    expect(copyChain(trimmed, newChainId()).card.name).toBe('a'.repeat(58) + ' copy');
    expect(
      copyChain({ ...v, card: { name: 'X' } }, newChainId(), new Set(['x COPY'])).card.name
    ).toBe('X copy 2');
  });

  it('gives a built-in copy its own id and empty history', () => {
    const builtIn = {
      ...definition(1),
      id: 'encode.fixture.reverse',
      card: { name: 'Reverse', category: 'encode' as const, colour: null },
    };
    const copy = copyChain(builtIn, newChainId());
    expect(copy.id).toMatch(/^ch-[0-9a-f]{32}$/);
    expect(copy.history).toEqual([]);
  });
});

describe('ports', () => {
  it('never reuses a port id', () => {
    const d = definition(1);
    expect(nextPortId(d, 'i')).toBe('i2');
    expect(nextPortId(d, 'o')).toBe('o2');
    const marked = withLastPorts({ ...d, lastPorts: { i: 5, o: 1 } } as ChainDoc);
    expect(nextPortId(marked, 'i')).toBe('i6');
    // The input i1 removed: the highest given stays
    const without = withLastPorts(
      {
        ...d,
        inputs: [],
        sheet: { ...d.sheet, nodes: d.sheet.nodes.filter(n => n.id !== 'c1') },
      },
      d
    );
    expect(nextPortId(without, 'i')).toBe('i2');
    // The mark is layout: the hash doesn't change
    expect(hashChain(marked)).toBe(d.hash);
  });
});

describe('chainRefusal', () => {
  const effects = { isEffectOp: (op: string) => op === 'bridge.words.send' };
  const add = (d: ChainDoc, node: ChainDoc['sheet']['nodes'][number]): ChainDoc => ({
    ...d,
    sheet: { ...d.sheet, nodes: [...d.sheet.nodes, node] },
  });

  it('takes an ordinary edit', () => {
    expect(chainRefusal(edited(definition(1), 1), [definition(1)], effects)).toBeNull();
  });

  it('refuses a File node', () => {
    const r = chainRefusal(add(definition(1), { id: 'f1', ...xy, type: 'source' }), []);
    expect(r?.key).toBe('tools.bitsmixer.chainEdit.refused.file');
  });

  it('refuses an effect', () => {
    const r = chainRefusal(
      add(definition(1), { id: 'e1', ...xy, type: 'op', op: 'bridge.words.send', params: {} }),
      [],
      effects
    );
    expect(r).toEqual({
      key: 'tools.bitsmixer.chainEdit.refused.effect',
      values: { name: 'Chain 1', op: 'bridge.words.send' },
    });
  });

  it('refuses a chain inside itself, directly and on a longer path', () => {
    const a = definition(1);
    expect(chainRefusal(add(a, instanceOf(a, 'self')), [a])?.key).toBe(
      'tools.bitsmixer.chainEdit.refused.cycle'
    );
    // B holds A; A edited to hold B
    const b0 = definition(2, [instanceOf(a, 'x')]);
    const b = { ...b0, hash: hashChain(b0) };
    expect(chainRefusal(add(a, instanceOf(b, 'y')), [a, b])?.key).toBe(
      'tools.bitsmixer.chainEdit.refused.cycle'
    );
  });

  it('refuses nesting past 16', () => {
    const chain: ChainDoc[] = [definition(100)];
    for (let k = 1; k < 16; k++) {
      const d = definition(100 + k, [instanceOf(chain[k - 1], 'x')]);
      chain.push({ ...d, hash: hashChain(d) });
    }
    // 16 deep is allowed; one more on top is refused
    expect(chainRefusal(chain[15], chain)).toBeNull();
    const top = definition(200, [instanceOf(chain[15], 'x')]);
    expect(chainRefusal(top, chain)?.key).toBe('tools.bitsmixer.chainEdit.refused.depth');
  });

  it('refuses a constant past 64 KiB and constants past 1 MiB', () => {
    const big = (k: number, bytes: number) => ({
      id: `src-${k}`,
      kind: 'data',
      kindVersion: 1,
      mode: 'inline',
      form: 'hex',
      value: '00'.repeat(bytes),
    });
    const withSources = (sources: ReturnType<typeof big>[]): ChainDoc => {
      let d = definition(1);
      for (const s of sources) d = add(d, { id: `in-${s.id}`, ...xy, type: 'input', source: s.id });
      return { ...d, sources: sources as ChainDoc['sources'] };
    };
    expect(chainRefusal(withSources([big(1, 65536)]), [])).toBeNull();
    expect(chainRefusal(withSources([big(1, 65537)]), [])).toEqual({
      key: 'tools.bitsmixer.chainEdit.refused.constant',
      values: { name: 'Chain 1', label: 'src-1', bytes: 65537 },
    });
    const many = Array.from({ length: 17 }, (_, k) => big(k + 1, 65536));
    expect(chainRefusal(withSources(many), [])?.key).toBe(
      'tools.bitsmixer.chainEdit.refused.constants'
    );
  });

  it('refuses a constant that is not inline (a loaded file)', () => {
    const d = add(definition(1), { id: 'in1', ...xy, type: 'input', source: 'src-1' });
    const r = chainRefusal(
      {
        ...d,
        sources: [
          { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'embedded' },
        ] as unknown as ChainDoc['sources'],
      },
      []
    );
    expect(r?.key).toBe('tools.bitsmixer.chainEdit.refused.inline');
  });
});

describe('keptVersions', () => {
  it('keeps what a sheet or a named version uses, each chain’s latest, and what is shown', () => {
    const inner = definition(2);
    const outer0 = definition(1, [instanceOf(inner, 'x')]);
    const outer = { ...outer0, hash: hashChain(outer0) };
    const loose = definition(3);
    const alone = definition(4);
    // An older version of `loose`: the latest names it in its history
    const older = { ...edited(loose, 5), hash: hashChain(edited(loose, 5)) };
    const latest = { ...loose, history: [older.hash] };
    const kept = keptVersions([inner, outer, older, latest, alone], [], [outer], []);
    expect(kept.map(v => versionKey(v)).sort()).toEqual(
      [inner, outer, latest, alone].map(v => versionKey(v)).sort()
    );
  });

  it('keeps two versions of one chain that diverged', () => {
    const a = definition(1);
    const b = { ...edited(a, 1), hash: hashChain(edited(a, 1)), history: [a.hash] };
    const c = { ...edited(a, 2), hash: hashChain(edited(a, 2)), history: [a.hash] };
    expect(keptVersions([a, b, c], [], []).map(versionKey).sort()).toEqual(
      [b, c].map(versionKey).sort()
    );
  });

  it('keeps a version an unreadable entry names, though no sheet does', () => {
    const inner = definition(2);
    const old = { ...edited(inner, 1), hash: hashChain(edited(inner, 1)) };
    const latest = { ...inner, history: [old.hash] };
    const broken = {
      id: id(9),
      defVersion: 99,
      hash: 'x',
      sheet: { nodes: [instanceOf(old, 'n')] },
    };
    expect(keptVersions([old, latest], [broken], []).map(versionKey).sort()).toEqual(
      [old, latest].map(versionKey).sort()
    );
  });
});

describe('diamond nesting', () => {
  // X inside A and inside B, and A inside B
  const X = definition(1);
  const A0 = definition(2, [instanceOf(X, 'a1')]);
  const A = { ...A0, hash: hashChain(A0) };
  const B0 = definition(3, [instanceOf(X, 'b1'), instanceOf(A, 'b2')]);
  const B = { ...B0, hash: hashChain(B0) };

  it.each([
    ['X, A, B', [X, A, B]],
    ['X, B, A', [X, B, A]],
  ])('ends every holder on the final versions (%s)', (_order, versions) => {
    const c = commitDefinition({ versions, bases: {} }, X, edited(X, 1));
    const moved = new Map(c.moves.map(m => [versionKey(m.from), m.to]));
    const Anow = moved.get(versionKey(A)) as ChainDoc;
    const Bnow = moved.get(versionKey(B)) as ChainDoc;
    expect(c.moves).toHaveLength(3);
    expect(Anow.sheet.nodes.find(n => n.id === 'a1')).toMatchObject({ hash: c.version.hash });
    expect(Bnow.sheet.nodes.find(n => n.id === 'b1')).toMatchObject({ hash: c.version.hash });
    expect(Bnow.sheet.nodes.find(n => n.id === 'b2')).toMatchObject({ hash: Anow.hash });
    // Only the final versions are new: no version made in between stays
    expect(c.state.versions.map(versionKey).sort()).toEqual(
      [X, A, B, c.version, Anow, Bnow].map(versionKey).sort()
    );
    expect(Bnow.history).toEqual([B.hash]);
    expect(Bnow.hash).toBe(hashChain(Bnow));
  });

  it('ends a three-deep diamond on the final versions', () => {
    // X in A, B and C; A in B and C; B in C
    const B1 = definition(3, [instanceOf(X, 'b1'), instanceOf(A, 'b2')]);
    const Bd = { ...B1, hash: hashChain(B1) };
    const C1 = definition(4, [instanceOf(X, 'k1'), instanceOf(A, 'k2'), instanceOf(Bd, 'k3')]);
    const C = { ...C1, hash: hashChain(C1) };
    for (const versions of [
      [C, Bd, A, X],
      [X, A, Bd, C],
      [Bd, X, C, A],
    ]) {
      const c = commitDefinition({ versions, bases: {} }, X, edited(X, 2));
      const moved = new Map(c.moves.map(m => [versionKey(m.from), m.to]));
      const [An, Bn, Cn] = [A, Bd, C].map(v => moved.get(versionKey(v)) as ChainDoc);
      expect(c.moves).toHaveLength(4);
      expect(Cn.sheet.nodes.find(n => n.id === 'k1')).toMatchObject({ hash: c.version.hash });
      expect(Cn.sheet.nodes.find(n => n.id === 'k2')).toMatchObject({ hash: An.hash });
      expect(Cn.sheet.nodes.find(n => n.id === 'k3')).toMatchObject({ hash: Bn.hash });
      expect(Bn.sheet.nodes.find(n => n.id === 'b2')).toMatchObject({ hash: An.hash });
      expect(c.state.versions).toHaveLength(8);
    }
  });
});

describe('commitRefusal', () => {
  it('refuses a holder pushed past 16 deep by an inner edit', () => {
    // A chain of 16: the innermost gains a nested chain, which makes the outermost 17 deep
    const chain: ChainDoc[] = [definition(100)];
    for (let k = 1; k < 16; k++) {
      const d = definition(100 + k, [instanceOf(chain[k - 1], 'x')]);
      chain.push({ ...d, hash: hashChain(d) });
    }
    const leaf = definition(300);
    const inner = chain[0];
    const body = {
      ...inner,
      sheet: { ...inner.sheet, nodes: [...inner.sheet.nodes, instanceOf(leaf, 'deep')] },
    };
    // The edited chain alone is fine
    expect(chainRefusal(body, [...chain, leaf])).toBeNull();
    const c = commitDefinition({ versions: [...chain, leaf], bases: {} }, inner, body);
    expect(commitRefusal(c)?.key).toBe('tools.bitsmixer.chainEdit.refused.depth');
  });

  it('refuses any change to a built-in chain’s version, whatever the caller', () => {
    const d = definition(1);
    const builtIn = {
      ...d,
      id: 'encode.fixture.reverse',
      card: { name: 'R', category: 'encode' as const, colour: null },
    };
    const b = { ...builtIn, hash: hashChain(builtIn) };
    const c = commitDefinition({ versions: [b], bases: {} }, b, edited(b, 1));
    expect(commitRefusal(c)?.key).toBe('tools.bitsmixer.chainEdit.refused.builtIn');
    const taken = commitDefinition({ versions: [b], bases: {} }, b, c.version, {
      take: { uses: [] },
    });
    expect(commitRefusal(taken)?.key).toBe('tools.bitsmixer.chainEdit.refused.builtIn');
    expect(commitRefusal(taken, [], {}, new Map([[b.id, b]]))?.key).toBe(
      'tools.bitsmixer.chainEdit.refused.builtIn'
    );
    expect(commitRefusal(taken, [], {}, new Map([[b.id, c.version]]))).toBeNull();
    // Layout only is no change
    const moved = commitDefinition({ versions: [b], bases: {} }, b, {
      ...b,
      view: { zoom: 2, pan: { x: 0, y: 0 } },
    });
    expect(commitRefusal(moved)).toBeNull();
  });
});

describe('a version taken whole from a source', () => {
  it('keeps its hash, history and layout, becomes its own base, brings its uses', () => {
    const inner = definition(7);
    const start = definition(1);
    const edit = commitDefinition({ versions: [start], bases: {} }, start, edited(start, 1));
    // The library's version: another edit of the start, with an inner chain, laid out its way
    const body = {
      ...start,
      card: { name: 'From the library' },
      view: { zoom: 3, pan: { x: 9, y: 9 } },
      sheet: { ...start.sheet, nodes: [...start.sheet.nodes, instanceOf(inner, 'in7')] },
    };
    const source = { ...body, hash: hashChain(body), history: [start.hash] };
    const c = commitDefinition(edit.state, edit.version, source, { take: { uses: [inner] } });
    expect(c.taken).toBe(true);
    expect(c.version).toEqual(source);
    expect(c.moves).toEqual([
      { from: { id: edit.version.id, hash: edit.version.hash }, to: source },
    ]);
    expect(new Set(c.state.versions.map(versionKey))).toEqual(
      new Set([start, edit.version, source, inner].map(versionKey))
    );
    expect(c.state.bases[versionKey(source)]).toBeUndefined();
    // Its later edit records it as the base
    const next = commitDefinition(c.state, source, edited(source, 2));
    expect(next.version.history).toEqual([source.hash, start.hash]);
    // Nothing holding the replaced version changed: the caller moves what it names
    expect(c.dropped).toEqual([]);
  });

  it('refuses a body that isn’t its hash', () => {
    const start = definition(1);
    expect(() =>
      commitDefinition({ versions: [start], bases: {} }, start, edited(start, 1), {
        take: { uses: [] },
      })
    ).toThrow();
  });

  it('a built-in chain may take BinEye’s version', () => {
    const d = definition(1);
    const card = { name: 'R', category: 'encode' as const, colour: null };
    const old = { ...d, id: 'encode.fixture.reverse', card };
    const b = { ...old, hash: hashChain(old) };
    const newer = { ...edited(b, 1), history: [b.hash] };
    const shipped = { ...newer, hash: hashChain(newer) };
    const c = commitDefinition({ versions: [b], bases: {} }, b, shipped, { take: { uses: [] } });
    expect(commitRefusal(c, [], {}, new Map([[shipped.id, shipped]]))).toBeNull();
  });
});

describe('Keep it here on a version', () => {
  it('is kept by a change of presentation, and never by a new version', () => {
    const start = definition(1);
    const kept = commitDefinition({ versions: [start], bases: {} }, start, {
      ...start,
      keptHere: true,
    } as ChainDoc);
    expect(kept.version.hash).toBe(start.hash);
    expect((kept.version as { keptHere?: boolean }).keptHere).toBe(true);
    const renamed = commitDefinition(kept.state, kept.version, {
      ...kept.version,
      card: { name: 'Renamed' },
    });
    expect((renamed.version as { keptHere?: boolean }).keptHere).toBe(true);
    const next = commitDefinition(renamed.state, renamed.version, edited(renamed.version, 1));
    expect(next.version.hash).not.toBe(start.hash);
    expect('keptHere' in next.version).toBe(false);
  });
});
