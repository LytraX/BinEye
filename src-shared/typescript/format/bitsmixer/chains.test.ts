/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import { childEnv } from '../../../../scripts/jest/child-node';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import {
  canonicalChain,
  chainHistory,
  chainLineage,
  chainsOf,
  hashChain,
  readChains,
  type ChainReadOptions,
} from './chains';
import { chainsDocument, createManifest } from './new-document';
import { parseManifest } from './parse';
import {
  ChainInputNodeSchema,
  ChainNodeSchema,
  ChainOutputNodeSchema,
  ChainSchema,
  isBuiltInChainId,
  constantFits,
  type ChainDoc,
  type ChainNodeDoc,
  type ManifestDoc,
} from './schema';
import { badListLine } from './chain-constants';
import { serializeManifest } from './serialize';
import { sha256 } from './sha256';
import { lineageOf } from '../../tools/bitsmixer/chain-lineage';

const hash = (n: number) => `sha256:${n.toString(16).padStart(64, '0')}`;
const id = (n: number) => `ch-${n.toString(16).padStart(32, '0')}`;
const xy = { x: 0, y: 0 };
const wire = (from: string, to: string, out = 'out', input = 'in') => ({
  from: { node: from, port: out },
  to: { node: to, port: input },
});
const instance = (chain: Pick<ChainDoc, 'id' | 'hash'>, node = 'instance'): ChainNodeDoc => ({
  id: node,
  ...xy,
  type: 'chain',
  chain: chain.id,
  hash: chain.hash,
  params: {},
});
const withHash = (definition: ChainDoc): ChainDoc => ({
  ...definition,
  hash: hashChain(definition),
});

function definition(n = 1): ChainDoc {
  return withHash({
    id: id(n),
    defVersion: 1,
    hash: hash(0),
    history: [],
    card: { name: `Example ${n}` },
    inputs: [
      { port: 'i1', node: 'input' },
      { port: 'i2', node: 'spare' },
    ],
    outputs: [{ port: 'o1', node: 'output' }],
    params: [{ id: 'p1', name: 'Alphabet', targets: [{ node: 'op', param: 'alphabet' }] }],
    pair: null,
    sheet: {
      nodes: [
        {
          id: 'input',
          ...xy,
          type: 'chainInput',
          port: 'i1',
          name: 'PEM',
          order: 0,
          valueType: 'text',
          default: { form: 'text', value: 'a' },
          test: { form: 'text', value: 'b' },
        },
        {
          id: 'spare',
          ...xy,
          type: 'chainInput',
          port: 'i2',
          name: 'Spare',
          order: 1,
          valueType: 'text',
        },
        {
          id: 'op',
          ...xy,
          type: 'op',
          op: 'encode.base64.decode',
          opVersion: 1,
          params: { alphabet: 'standard' },
          advanced: false,
        },
        { id: 'constant', ...xy, type: 'input', source: 'src-1', width: 400, height: 200 },
        {
          id: 'output',
          ...xy,
          type: 'chainOutput',
          port: 'o1',
          name: 'DER',
          order: 0,
          valueType: 'bytes',
        },
      ],
      edges: [wire('input', 'op'), wire('op', 'output')],
      twinSockets: [{ ...wire('op', 'output'), fromTwin: true }],
    },
    sources: [
      { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '00' },
    ],
    view: { zoom: 1, pan: xy },
  });
}

function changeNode(chain: ChainDoc, node: string, changes: Record<string, unknown>) {
  chain.sheet.nodes = chain.sheet.nodes.map(n => (n.id === node ? { ...n, ...changes } : n));
}

function nested(parent: ChainDoc, child: Pick<ChainDoc, 'id' | 'hash'>): ChainDoc {
  parent.sheet.nodes.push(instance(child, 'nested'));
  parent.sheet.edges.push(wire('op', 'nested', 'out', 'i1'));
  return withHash(parent);
}

function manifest(entries: unknown[], ...nodes: ChainNodeDoc[]): ManifestDoc {
  const m = createManifest('doc-chains');
  m.chains = entries;
  m.sheets[0].nodes = nodes;
  return m;
}

function opened(input: unknown, options?: ChainReadOptions) {
  const read = parseManifest(input, options);
  if (!read.success) throw new Error(JSON.stringify(read.error));
  return read;
}

describe('chain schemas', () => {
  it('reads the two origins and the four chain shapes', () => {
    const chain = definition();
    expect(ChainSchema.safeParse(chain).success).toBe(true);
    expect(ChainNodeSchema.safeParse(instance(chain)).success).toBe(true);
    expect(ChainInputNodeSchema.safeParse(chain.sheet.nodes[0]).success).toBe(true);
    expect(ChainOutputNodeSchema.safeParse(chain.sheet.nodes[4]).success).toBe(true);
    expect(
      ChainNodeSchema.safeParse({ ...instance(chain), chain: 'encode.pem.strip-decode' }).success
    ).toBe(true);
    expect(ChainNodeSchema.safeParse({ ...instance(chain), chain: 'ch-short' }).success).toBe(
      false
    );
    expect(isBuiltInChainId(chain.id)).toBe(false);
    expect(isBuiltInChainId('encode.pem.strip-decode')).toBe(true);
  });

  it('keeps chains absent in an older manifest', () => {
    const old = createManifest('doc-old');
    expect(opened(serializeManifest(old)).manifest).toEqual(old);
    expect(opened(serializeManifest(old)).manifest).not.toHaveProperty('chains');
  });
});

describe('SHA-256', () => {
  it.each([
    ['short message', 'abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'multi-block message',
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
    [
      'one million bytes',
      'a'.repeat(1_000_000),
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    ],
  ])('matches the reference digest for the %s', (_label, message, expected) => {
    expect(sha256(new TextEncoder().encode(message))).toBe(expected);
  });

  it('matches Node crypto on random bytes at and across padding boundaries', () => {
    for (const size of [0, 1, 17, 55, 56, 63, 64, 65, 119, 120, 128, 1024, 8257]) {
      for (let i = 0; i < 4; i++) {
        const bytes = randomBytes(size);
        expect(sha256(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
      }
    }
  });
});

describe('chain hash', () => {
  it('writes a canonical pass-through definition as compact, key-sorted JSON', () => {
    const chain = definition();
    chain.inputs = [{ port: 'i1', node: 'in1' }];
    chain.outputs = [{ port: 'o1', node: 'out1' }];
    chain.params = [];
    chain.sources = [];
    chain.sheet = {
      nodes: [
        {
          id: 'in1',
          ...xy,
          type: 'chainInput',
          port: 'i1',
          name: 'In',
          order: 0,
          valueType: 'text',
        },
        {
          id: 'out1',
          ...xy,
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'text',
        },
      ],
      edges: [wire('in1', 'out1')],
    };
    expect(canonicalChain(chain)).toBe(
      '{"inputs":[{"node":"in1","port":"i1"}],"nodes":[' +
        '{"id":"in1","port":"i1","type":"chainInput","valueType":"text"},' +
        '{"id":"out1","port":"o1","type":"chainOutput","valueType":"text"}],' +
        '"outputs":[{"node":"out1","port":"o1"}],"pair":null,"params":[],"sources":[],' +
        '"wires":[{"from":{"node":"in1","port":"out"},"to":{"node":"out1","port":"in"}}]}'
    );
  });

  it('keeps the existing hash for a chain with a default and test value without reader metadata', () => {
    const chain = definition();
    chain.inputs = [{ port: 'i1', node: 'in1' }];
    chain.outputs = [{ port: 'o1', node: 'out1' }];
    chain.params = [];
    chain.sources = [];
    chain.sheet = {
      nodes: [
        ChainInputNodeSchema.parse({
          id: 'in1',
          ...xy,
          type: 'chainInput',
          port: 'i1',
          name: 'In',
          order: 0,
          valueType: 'number',
          default: { form: 'number', value: '42' },
          test: { form: 'number', value: '7' },
        }),
        {
          id: 'out1',
          ...xy,
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'text',
        },
      ],
      edges: [wire('in1', 'out1')],
    };
    expect(hashChain(chain)).toBe(
      'sha256:0251cc68996619ee72cdaa66647aac164ec7f67b5cc25ad90d0706fc4a125655'
    );
  });

  const same: [string, (c: ChainDoc) => void][] = [
    ['moving a node', c => changeNode(c, 'op', { x: 123, y: -23 })],
    ['resizing a node', c => changeNode(c, 'constant', { width: 600, height: 300 })],
    ['renaming a port', c => changeNode(c, 'input', { name: 'PEM text' })],
    [
      'reordering ports',
      c => {
        c.inputs.reverse();
        changeNode(c, 'input', { order: 1 });
        changeNode(c, 'spare', { order: 0 });
      },
    ],
    [
      'renaming a promoted parameter',
      c => {
        c.params[0].name = 'Variant';
        c.params[0].order = 1;
      },
    ],
    [
      'flipping a twin socket',
      c => {
        c.sheet.twinSockets = [{ ...wire('op', 'output'), toTwin: true }];
      },
    ],
    [
      'changing the card',
      c => {
        c.card = { name: 'New title', description: 'New words', colour: 'c2' };
      },
    ],
    [
      'panning and zooming',
      c => {
        c.view = { zoom: 2, pan: { x: 23, y: -42 } };
      },
    ],
    ['bumping an inner op version', c => changeNode(c, 'op', { opVersion: 2 })],
    ['naming an op', c => changeNode(c, 'op', { name: 'Decoded key' })],
    ['naming an Input', c => changeNode(c, 'constant', { name: 'Key' })],
    [
      'reordering nodes and wires',
      c => {
        c.sheet.nodes.reverse();
        c.sheet.edges.reverse();
      },
    ],
  ];
  it.each(same)('keeps the hash when %s', (_name, change) => {
    const before = definition();
    const after = definition();
    change(after);
    expect(hashChain(after)).toBe(before.hash);
  });

  it('keeps the hash when a node of any kind is named, one this build doesn’t know too', () => {
    const chain = definition();
    const others = [
      { id: 'h', ...xy, type: 'monitor', monitorType: 'hex', width: 560, height: 320 },
      { id: 'g', ...xy, type: 'monitor', monitorType: 'graph', series: [1] },
      { id: 'r', ...xy, type: 'recorder', rate: 2 },
      { ...instance(definition(2), 'c') },
    ];
    chain.sheet.nodes.push(...(others as ChainDoc['sheet']['nodes']));
    const before = hashChain(chain);
    for (const node of others) changeNode(chain, node.id, { name: `Node ${node.id}` });
    expect(hashChain(chain)).toBe(before);
    changeNode(chain, 'r', { rate: 3 });
    expect(hashChain(chain)).not.toBe(before);
  });

  it('keeps the hash when adding and removing two reroutes before a receiver converter', () => {
    const direct = definition();
    const converter = {
      op: 'text.encoding.encode',
      opVersion: 2,
      params: { encoding: 'utf-16le' },
    };
    direct.sheet.edges = [wire('op', 'output')];
    direct.sheet.convertedEdges = [{ ...wire('input', 'op'), converter }];
    const through = definition();
    through.sheet.nodes.push(
      { id: 'r1', type: 'reroute', ...xy },
      { id: 'r2', type: 'reroute', ...xy }
    );
    through.sheet.edges = [wire('op', 'output'), wire('input', 'r1'), wire('r1', 'r2')];
    through.sheet.convertedEdges = [
      { ...wire('r2', 'op'), converter: { ...converter, opVersion: 5 } },
    ];
    expect(canonicalChain(through)).toBe(canonicalChain(direct));
    expect(hashChain(through)).toBe(hashChain(direct));
    through.sheet.convertedEdges[0].converter.params = { encoding: 'utf-32le' };
    expect(hashChain(through)).not.toBe(hashChain(direct));
  });

  const different: [string, (c: ChainDoc) => void][] = [
    ['an op parameter', c => changeNode(c, 'op', { params: { alphabet: 'url' } })],
    [
      'a promoted target',
      c => {
        c.params[0].targets[0].param = 'other';
      },
    ],
    [
      'a wire',
      c => {
        c.sheet.edges[0] = wire('spare', 'op');
      },
    ],
    [
      'an inline constant',
      c => {
        c.sources[0].value = 'ff';
      },
    ],
    ['a port type', c => changeNode(c, 'output', { valueType: 'text' })],
    ['a port default', c => changeNode(c, 'input', { default: { form: 'text', value: 'c' } })],
    ['a port test value', c => changeNode(c, 'input', { test: { form: 'text', value: 'c' } })],
    [
      'a pair',
      c => {
        c.pair = { from: 'i1', to: 'o1' };
      },
    ],
  ];
  it.each(different)('changes the hash when changing %s', (_name, change) => {
    const chain = definition();
    change(chain);
    expect(hashChain(chain)).not.toBe(chain.hash);
  });

  it('changes the hash when changing a nested hash', () => {
    const child = definition(2);
    const before = nested(definition(1), child);
    const after = nested(definition(1), { ...child, hash: hash(88) });
    expect(after.hash).not.toBe(before.hash);
  });
});

describe('lineage', () => {
  it.each([
    ['newerAtSource', [], [hash(1)]],
    ['changedHere', [hash(2)], []],
    ['bothChanged', [hash(3)], [hash(3)]],
  ])('identifies %s', (status, here, source) => {
    expect(chainLineage({ hash: hash(1), history: here }, { hash: hash(2), history: source })).toBe(
      status
    );
  });

  it('recognizes the same version and caps new ancestry newest first', () => {
    const previous = Array.from({ length: 80 }, (_, n) => hash(80 - n));
    expect(chainHistory(hash(81), previous)).toEqual([hash(81), ...previous.slice(0, 63)]);
    expect(chainLineage({ hash: hash(1), history: [] }, { hash: hash(1), history: previous })).toBe(
      'same'
    );
  });
});

describe('chain read and write', () => {
  const options = { isEffectOp: (op: string) => op === 'bridge.words.send' };
  const refusals: [string, (c: ChainDoc) => unknown][] = [
    [
      'file',
      c => {
        c.sheet.nodes.push({ ...xy, id: 'file', type: 'source' });
        return c;
      },
    ],
    [
      'effect',
      c => {
        changeNode(c, 'op', { op: 'bridge.words.send' });
        return c;
      },
    ],
    [
      'inline',
      c => {
        Object.assign(c.sources[0], { mode: 'embedded' });
        return c;
      },
    ],
    [
      'constant',
      c => {
        c.sources[0].value = 'ff'.repeat(65537);
        return c;
      },
    ],
    [
      'constants',
      c => {
        c.sources[0].value = 'ff'.repeat(65536);
        for (let i = 2; i <= 17; i++) c.sources.push({ ...c.sources[0], id: `src-${i}` });
        return c;
      },
    ],
    [
      'schema',
      c => {
        c.sheet.nodes.push({ ...xy, id: 'key', type: 'secret', name: 'KEY', form: 'text' });
        return c;
      },
    ],
    ['missingSource', c => ({ ...c, sources: [] })],
    ['newerVersion', c => ({ ...c, defVersion: 2, unknown: { flag: true } })],
    [
      'schema',
      c => {
        changeNode(c, 'op', { op: undefined });
        return JSON.parse(JSON.stringify(c));
      },
    ],
    [
      'schema',
      c => {
        changeNode(c, 'input', { valueType: 'record' });
        return c;
      },
    ],
    ['missing', c => nested(c, { id: id(2), hash: hash(99) })],
  ];
  it.each(refusals)('retains an unreadable entry and its instance (%s)', (code, change) => {
    const chain = definition();
    const raw = change(chain);
    const node = instance(raw as ChainDoc);
    const m = manifest([raw], node);
    m.sources = definition().sources;
    const read = opened(m, options);
    expect(read.opaque.nodes).toBe(1);
    const status = chainsOf(read.manifest.chains).instance(node);
    expect(status.reason?.key).toBe(`tools.bitsmixer.document.chain.${code}`);
    const save = JSON.parse(serializeManifest(read.manifest));
    expect(save.chains).toEqual([raw]);
    expect(save.sheets[0].nodes).toEqual([node]);
  });

  it('counts 64 KiB of UTF-8 and 1 MiB of decoded hex at the inclusive limits', () => {
    const chain = definition();
    chain.sources[0].value = 'ff'.repeat(65536);
    for (let i = 2; i <= 15; i++) chain.sources.push({ ...chain.sources[0], id: `src-${i}` });
    const port = { form: 'text', value: 'é'.repeat(32768) };
    changeNode(chain, 'input', { default: port, test: null });
    expect(readChains([withHash(chain)]).entries[0]).toHaveProperty('definition');
    changeNode(chain, 'input', { default: { ...port, value: port.value + 'x' } });
    expect(readChains([chain]).entries[0]).toHaveProperty(
      'reason.key',
      'tools.bitsmixer.document.chain.constant'
    );
  });

  it('rejects another version of the same id on a path and accepts that version on its own', () => {
    const earlier = definition();
    const middle = nested(definition(2), earlier);
    const later = nested(definition(), middle);
    const found = readChains([earlier, middle, later]);
    expect(found.entries[0]).toHaveProperty('definition');
    expect(found.entries[1]).toHaveProperty('definition');
    expect(found.entries[2]).toHaveProperty('reason.key', 'tools.bitsmixer.document.chain.cycle');
  });

  it('accepts 16 definitions deep, and refuses the 17th without invalidating its dependencies', () => {
    const entries = [definition(1)];
    for (let n = 2; n <= 17; n++) entries.unshift(nested(definition(n), entries[0]));
    const found = readChains(entries);
    expect(found.entries[0]).toHaveProperty('reason.key', 'tools.bitsmixer.document.chain.depth');
    expect(found.entries[1]).toHaveProperty('definition');
  });

  it('keeps a caller opaque when the nested version is present but unreadable', () => {
    const child = definition(2);
    const future = { ...child, defVersion: 2 };
    const parent = nested(definition(), child);
    const read = opened(manifest([parent, future], instance(parent)));
    expect(chainsOf(read.manifest.chains).entries).toMatchObject([
      { raw: parent, reason: { key: 'tools.bitsmixer.document.chain.nested' } },
      { raw: future, reason: { key: 'tools.bitsmixer.document.chain.newerVersion' } },
    ]);
    expect(JSON.parse(serializeManifest(read.manifest)).chains).toEqual([parent, future]);
  });

  it('repairs hashes from the leaf to each caller and retargets the sheet without losing wires', () => {
    const child = definition(2);
    const parent = nested(definition(1), child);
    const node = instance(parent);
    const m = manifest([parent, child], node, instance(child, 'direct'));
    m.sheets[0].edges = [wire('direct', 'instance', 'o1', 'i1')];
    changeNode(child, 'op', { params: { alphabet: 'url' } });
    const read = opened(m);
    const entries = chainsOf(read.manifest.chains).entries;
    const nextChild = withHash(child);
    const nextParent = withHash({
      ...parent,
      sheet: {
        ...parent.sheet,
        nodes: parent.sheet.nodes.map(n =>
          n.type === 'chain' ? { ...n, hash: nextChild.hash } : n
        ),
      },
    });
    expect(entries[1]).toMatchObject({
      definition: { ...nextChild, history: [child.hash] },
      changedOutside: { key: 'tools.bitsmixer.document.chain.outside' },
    });
    expect(entries[0]).toMatchObject({ definition: { ...nextParent, history: [parent.hash] } });
    expect(read.manifest.sheets[0].nodes.map(n => n.hash)).toEqual([
      nextParent.hash,
      nextChild.hash,
    ]);
    expect(read.manifest.sheets[0].edges).toEqual(m.sheets[0].edges);
    const again = opened(serializeManifest(read.manifest)).manifest;
    expect(
      chainsOf(again.chains).entries.some(e => 'definition' in e && e.definition.editedOutside)
    ).toBe(true);
    expect(again).toEqual(read.manifest);
  });

  it('keeps a built-in chain edited outside BinEye changed here after a save, saying so once', () => {
    const shipped = withHash({
      ...definition(1),
      id: 'encode.fixture.edited',
      card: { name: 'Edited', category: 'encode', colour: null },
    } as ChainDoc);
    const edited = JSON.parse(JSON.stringify(shipped)) as ChainDoc;
    changeNode(edited, 'op', { params: { alphabet: 'url' } });
    const first = opened(manifest([edited], instance(edited)));
    const [entry] = chainsOf(first.manifest.chains).entries;
    expect(entry).toMatchObject({
      definition: { editedOutside: true, history: [shipped.hash] },
      changedOutside: { key: 'tools.bitsmixer.document.chain.outside' },
    });
    const again = opened(serializeManifest(first.manifest)).manifest;
    const [reopened] = chainsOf(again.chains).entries;
    // The notice was said by the read that repaired the hash; the stored flag stays
    expect(reopened).not.toHaveProperty('changedOutside');
    if (!('definition' in reopened)) throw new Error('The edited chain wasn’t read');
    expect(reopened.definition).toMatchObject({ editedOutside: true, history: [shipped.hash] });
    const lineage = lineageOf(reopened.definition, {
      library: null,
      builtIn: new Map([[shipped.id, shipped]]),
    });
    expect(lineage).toEqual({ origin: 'builtIn', case: 'changedHere', source: shipped });
  });

  it('prunes unused older versions, keeps each chain’s latest, deduplicates uses, and keeps separately named copies of identical content', () => {
    const child = definition(2);
    const parent = nested(definition(1), child);
    const older = definition(3);
    // The chain's latest version names the older one in its history: unused, it stays; the
    // older one goes
    const latest = withHash({
      ...definition(3),
      card: { name: 'Example 3' },
      history: [older.hash],
      pair: null,
      params: [],
    });
    const copy = definition(4);
    const rawUnreadable = { id: id(5), hash: hash(5), defVersion: 2 };
    const m = manifest(
      [parent, child, { ...child }, older, latest, copy, rawUnreadable],
      instance(parent),
      instance(copy, 'copy'),
      instance(parent, 'another')
    );
    expect(latest.hash).not.toBe(older.hash);
    expect(JSON.parse(serializeManifest(m)).chains).toEqual([
      parent,
      child,
      latest,
      copy,
      rawUnreadable,
    ]);
    expect(child.hash).toBe(copy.hash);
  });

  it('keeps the recorded dependency of an opaque version beside a repaired use', () => {
    const child = definition(2);
    const parent = { ...nested(definition(), child), defVersion: 2 };
    const m = manifest([parent, child], instance(parent), instance(child, 'readable'));
    changeNode(child, 'op', { params: { alphabet: 'url' } });
    const openedOnce = opened(m).manifest;
    const saved = JSON.parse(serializeManifest(openedOnce));
    expect(saved.chains).toEqual([
      parent,
      { ...withHash(child), history: [child.hash], editedOutside: true },
      child,
    ]);
    const reopened = opened(saved).manifest;
    const read = chainsOf(reopened.chains);
    expect(read.instance(reopened.sheets[0].nodes[1]).entry).toHaveProperty(
      'definition.editedOutside',
      true
    );
    expect(JSON.parse(serializeManifest(reopened))).toEqual(saved);
  });

  it('keeps Keep it here outside the hash, through a read and a write', () => {
    const chain = definition();
    const kept = { ...chain, keptHere: true };
    expect(hashChain(kept)).toBe(chain.hash);
    const read = opened(JSON.parse(serializeManifest(manifest([kept], instance(chain)))));
    expect(read.manifest.chains?.[0]).toEqual(kept);
    expect(read.opaque.nodes).toBe(0);
    const reopened = opened(JSON.parse(serializeManifest(read.manifest)));
    expect((reopened.manifest.chains?.[0] as { keptHere?: boolean }).keptHere).toBe(true);
  });

  it('reads and writes a nested built-in instance through the archived older codec', () => {
    const child = withHash({
      ...definition(2),
      id: 'encode.pem.strip-decode',
      card: { name: 'Built in', category: 'encode' },
    });
    // Keep it here on a version: an older reader keeps it as it keeps any field it doesn't know
    const parent = { ...nested(definition(), child), keptHere: true };
    const m = manifest([parent, child], instance(child, 'built-in'), instance(parent));
    m.sheets[0].edges = [wire('built-in', 'instance', 'o1', 'i1')];
    m.sheets[0].twinSockets = [{ ...m.sheets[0].edges[0], fromTwin: true }];
    const text = serializeManifest(m);
    const saved = throughOlderCodec(text, 2);
    expect(JSON.parse(saved)).toEqual(JSON.parse(text));
    const read = opened(saved);
    expect(read.opaque.nodes).toBe(0);
    expect(read.manifest).toEqual(m);
  });

  it('writes an export as an ordinary document an older reader keeps whole', () => {
    const inner = withHash({ ...definition(2), card: { name: 'Inner' } });
    const outer = nested(definition(), inner);
    const other = withHash({ ...definition(3), card: { name: 'Other' } });
    const m = chainsDocument([outer, other], [inner], 'Chains', 'doc-' + 'a'.repeat(32));
    expect(m.sheets).toHaveLength(1);
    expect(m.sheets[0].displayName).toBe('Chains');
    expect(m.sheets[0].edges).toEqual([]);
    // One unwired instance of each, in a row
    expect(m.sheets[0].nodes.map(n => [n.type, (n as { chain?: string }).chain, n.y])).toEqual([
      ['chain', outer.id, 0],
      ['chain', other.id, 0],
    ]);
    expect(m.sheets[0].nodes[1].x).toBeGreaterThan(m.sheets[0].nodes[0].x);
    const text = serializeManifest(m);
    const read = opened(text);
    expect(read.opaque.nodes).toBe(0);
    // The nested chain goes in as a document's do
    expect(read.manifest.chains?.map(c => (c as { id: string }).id).sort()).toEqual(
      [outer.id, inner.id, other.id].sort()
    );
    const saved = throughOlderCodec(text, 2);
    expect(JSON.parse(saved)).toEqual(JSON.parse(text));
  });
});

/**
 * A manifest's text read and written back by the archived older codec (`8cbb8deb`, the last build
 * before chains), which keeps unrecognized nodes opaque.
 */
function throughOlderCodec(text: string, opaqueNodes: number): string {
  const scratch = mkdtempSync(
    join(process.env.BINEYE_ARCHIVE_SCRATCH ?? tmpdir(), 'bitsmixer-codec-')
  );
  try {
    const archiveName = 'codec.tar';
    const archive = join(scratch, archiveName);
    const format = 'src-shared/typescript/format';
    execFileSync('git', [
      'archive',
      '--output',
      archive,
      '8cbb8debbf85f31b2f765eb05cb4f211a9aa568a',
      `${format}/bitsmixer`,
      `${format}/common`,
    ]);
    execFileSync('tar', ['-xf', archiveName], { cwd: scratch });
    writeFileSync(join(scratch, 'package.json'), '{"type":"commonjs"}');
    for (const path of [
      'bitsmixer/parse',
      'bitsmixer/schema',
      'bitsmixer/serialize',
      'common/int-schema',
      'common/int-value',
    ]) {
      const base = join(scratch, format, path);
      const result = ts.transpileModule(readFileSync(`${base}.ts`, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      });
      writeFileSync(`${base}.js`, result.outputText);
    }
    const saved = execFileSync(
      process.execPath,
      [
        '-e',
        `
      const { parseManifest } = require('./${format}/bitsmixer/parse.js');
      const { serializeManifest } = require('./${format}/bitsmixer/serialize.js');
      const read = parseManifest(require('node:fs').readFileSync(0, 'utf8'));
      require('node:assert/strict').equal(read.success && read.opaque.nodes, Number(process.env.BM_OPAQUE));
      process.stdout.write(serializeManifest(read.manifest));
    `,
      ],
      {
        cwd: scratch,
        input: text,
        encoding: 'utf8',
        env: childEnv({
          NODE_PATH: join(process.cwd(), 'node_modules'),
          BM_OPAQUE: String(opaqueNodes),
        }),
      }
    );
    return saved;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

it('round trips a Tree node and its wire through a reader that predates Tree', () => {
  const manifest = createManifest('tree-doc');
  const sheet = manifest.sheets[0];
  sheet.nodes = [
    { id: 'value', type: 'numberInput', ...xy, text: '1', bits: 8, signed: false },
    {
      id: 'tree',
      type: 'tree',
      ...xy,
      width: 540,
      height: 300,
      kindVersion: 1,
      treeVersion: 1,
      outline: [
        { id: 'root', parent: null, kind: 'object' },
        { id: 'row', parent: 'root', kind: 'text', value: '', wiredValue: true, name: 'value' },
      ],
    },
  ];
  sheet.edges = [wire('value', 'tree', 'out', 'row:value')];
  const text = serializeManifest(manifest);
  expect(JSON.parse(throughOlderCodec(text, 1))).toEqual(JSON.parse(text));
});

describe('Chain port readers', () => {
  it('accepts a Number constant with its reading and checks the value', () => {
    const value = {
      form: 'number',
      value: '42',
      numberReading: { bits: 64, signed: true },
    } as const;
    expect(constantFits('number', value)).toBe(true);
    expect(constantFits('number', { ...value, value: 'Infinity' })).toBe(true);
    expect(constantFits('number', { ...value, value: 'several' })).toBe(false);
  });

  it('validates List constants using the configured mark, grouping and number mode', () => {
    const reading = { mark: 'comma', group: 'dot', as: 'floating' } as const;
    const value = { form: 'list', value: '1.234,5\r\n-,25\r\n', listReading: reading } as const;
    expect(constantFits('list<number>', value)).toBe(true);
    expect(constantFits('list<number>', { ...value, value: '1.234,5\n2,3.456' })).toBe(false);
    expect(
      constantFits('list<number>', { ...value, listReading: { ...reading, group: 'comma' } })
    ).toBe(false);
    expect(badListLine('list<number>', '1.234,5\r\n2,3.456\r\n3,5', reading)).toBe(2);

    const integers = { ...reading, as: 'integer' } as const;
    expect(badListLine('list<number>', '1,5e3\n2,0\n3,5\n', integers)).toBe(3);
    expect(badListLine('list<number>', '0x1_ff\n0b1_0', { group: 'underscore' })).toBeNull();
    expect(badListLine('list<number>', '12 345,6', { mark: 'comma', group: 'space' })).toBeNull();
    expect(badListLine('list<number>', '1e500', reading)).toBe(1);
    expect(badListLine('list<number>', '1,,5', reading)).toBe(1);
  });
});
