import '@i18n';
import type { BmEdge, BmUiNode, ChainNode, OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { bytesToHex } from '@shared/utils/hex';
import { estimatedSize, INPUT_DEFAULT_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import type { ChainDoc, InlineDataDoc, SourceDoc } from '@shared/format/bitsmixer/schema';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { opTitle } from '@shared/tools/bitsmixer/ops';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { readsOf } from './chain-test-utils';
import { numberConstantValue } from '@shared/format/bitsmixer/chain-constants';
import { INPUT_BITS } from '@shared/tools/bitsmixer/projection/number-input';
import { definitionSheet } from '@shared/tools/bitsmixer/edit/chain-sheet';
import { newDefinition as definitionOf } from './chain-actions';
import { newNodeOf } from '@shared/tools/bitsmixer/edit/new-node';
import { sourceValue, useSourceStore } from './source-store';
import { expandEnvOf } from './expand-env';
import { knownTypeOf, portTypeOf } from '@shared/tools/bitsmixer/edit/collapse-env';
import {
  collapseAllIds as allIds,
  collapseSelection as collapseIn,
  expandInstance as expandIn,
  type CollapseEnv,
  type CollapseSheet as WholeSheet,
  type ExpandEnv,
  type Collapsed,
} from '@shared/tools/bitsmixer/edit/collapse';

type CollapseSheet = Omit<WholeSheet, 'frames'>;
const whole = (sheet: CollapseSheet): WholeSheet => ({ frames: [], ...sheet });
type DefinitionRest = Parameters<typeof definitionOf> extends [unknown, ...infer R] ? R : never;
const newDefinition = (sheet: CollapseSheet, ...rest: DefinitionRest) =>
  definitionOf(whole(sheet), ...rest);
const collapseAllIds = (sheet: CollapseSheet) => allIds(whole(sheet));
const collapseSelection = (sheet: CollapseSheet, ids: readonly string[], rules: CollapseEnv) =>
  collapseIn(whole(sheet), ids, rules);
const expandInstance = (sheet: CollapseSheet, id: string, inner: WholeSheet, rules: ExpandEnv) =>
  expandIn(whole(sheet), id, inner, rules);

// ---- sheets -------------------------------------------------------------------------------------

function op(id: string, opId: string, x: number, y: number, params = {}): BmUiNode {
  return newNodeOf({ kind: 'op', op: opId, params }, { id, at: { x, y }, nodes: [] }) as BmUiNode;
}

/** A source in the store, its bytes as the document reads them (its text in its encoding) */
function putInline(id: string, fields: Partial<InlineDataDoc>): void {
  const ref = {
    id,
    kind: 'data',
    kindVersion: 1,
    mode: 'inline',
    form: 'text',
    value: '',
    ...fields,
  } as InlineDataDoc;
  const bytes = inlineBytes(ref) ?? new Uint8Array(0);
  useSourceStore.getState().put(id, {
    ref: ref as SourceDoc,
    state: 'ready',
    value: { hex: bytesToHex(bytes) },
    size: bytes.length,
  });
}

const linkedNumber = (id: string): BmUiNode => ({
  ...{ id, x: 0, y: 0, kind: 'input.number', text: '2', bits: 8, signed: false },
  link: { kind: 'words', name: 'keys.words.bineye', sheet: 's', label: 'Length', value: '2' },
});

let sourceCount = 0;
function input(
  id: string,
  x: number,
  y: number,
  text: string,
  fields: Partial<InlineDataDoc> = {}
): BmUiNode {
  const source = `src-t${++sourceCount}`;
  putInline(source, { value: text, ...fields });
  return { id, x, y, kind: 'input', source };
}

function list(id: string, x: number, y: number, lines: string): BmUiNode {
  const node = input(id, x, y, lines) as Extract<BmUiNode, { kind: 'input' }>;
  return {
    ...node,
    kind: 'input.list',
    itemType: 'text',
    mark: 'dot',
    group: 'none',
    as: 'automatic',
  };
}

const hex = (id: string, x: number, y: number): BmUiNode =>
  newNodeOf({ kind: 'monitor.hex' }, { id, at: { x, y }, nodes: [] }) as BmUiNode;

function wire(from: string, to: string, port = 'in', out = 'out', extra = {}): BmEdge {
  return { from: { node: from, port: out }, to: { node: to, port }, ...extra };
}

const env = (sheet: CollapseSheet, id = 'n99', chain = chainId) => ({
  outputTypeOf: knownTypeOf,
  portTypeOf,
  typeWords: (type: string) => type,
  portLabel: (n: BmUiNode) => nodeTitle(n),
  nodeTitle,
  instanceId: id,
  define: (inner: { nodes: BmUiNode[]; edges: BmEdge[] }) =>
    newDefinition(inner, 'Chain 1', useSourceStore.getState().sources, new Map(), chain),
  sheet,
});
const chainId = `ch-${'a'.repeat(32)}`;

function collapsed(
  sheet: CollapseSheet,
  ids: string[],
  instanceId = 'n99',
  chain = chainId
): Collapsed {
  const r = collapseSelection(sheet, ids, env(sheet, instanceId, chain));
  if ('refusal' in r) throw new Error(r.refusal.key);
  return r;
}

let nextId = 200;
function expanded(sheet: CollapseSheet, id: string, versions: ChainDoc[] = []) {
  const node = sheet.nodes.find(n => n.id === id) as ChainNode;
  const read = chainReadOf([node.definition, ...versions]);
  const inner = definitionSheet(node.definition, read, new Map());
  const r = expandInstance(
    sheet,
    id,
    inner,
    expandEnvOf(
      () => `n${nextId++}`,
      (form, value, encoding) => {
        const source = `src-e${nextId++}`;
        putInline(source, { form, value, ...(encoding ? { encoding } : {}) });
        return source;
      }
    )
  );
  if ('refusal' in r) throw new Error(r.refusal.key);
  return r;
}

/**
 * The constants a recipe reads, a number as its whole number value (the integer, its width, its
 * reading): a number constant's text (a Chain input's default) as the engine reads it, at the
 * narrowest width that holds it, signed when negative; a Number input's number value as it is;
 * other bytes as hex
 */
function numbersOf(recipe: string): string[] {
  const value = (v: bigint, bits: number, signed: boolean) =>
    `int ${v} /${bits} ${signed ? 'signed' : 'unsigned'}`;
  return [...recipe.matchAll(/in\(([0-9a-f]*)\)/g)].map(([, hex]) => {
    const bytes = (hex.match(/../g) ?? []).map(b => parseInt(b, 16));
    const text = new TextDecoder().decode(new Uint8Array(bytes));
    const constant = /^[+-]?(0x[\da-f]+|0b[01]+|0o[0-7]+|\d+)$/i.test(text)
      ? numberConstantValue(text, 'dec')
      : null;
    if (constant?.integer) {
      const v = constant.value;
      const signed = v < 0n;
      const bits = INPUT_BITS.find(b =>
        signed ? v >= -(1n << BigInt(b - 1)) : v < 1n << BigInt(b)
      ) as number;
      return value(v, bits, signed);
    }
    // The number value: kind, signed, width (two bytes), then the pattern, little-endian
    if (bytes[0] === 0 && bytes.length === 4 + (bytes[2] | (bytes[3] << 8)) / 8) {
      const pattern = bytes.slice(4).reduceRight((v, b) => (v << 8n) | BigInt(b), 0n);
      const bits = bytes[2] | (bytes[3] << 8);
      const signed = (bytes[1] & 1) !== 0;
      return value(signed ? BigInt.asIntN(bits, pattern) : pattern, bits, signed);
    }
    return hex;
  });
}

const utf16 = { op: 'text.encoding.encode', params: { encoding: 'utf-16le' } };
const latin1 = { op: 'text.encoding.decode', params: { encoding: 'iso-8859-1' } };

/** A Chain input or output node of a definition's sheet */
function boundary(
  id: string,
  kind: 'chainInput' | 'chainOutput',
  x: number,
  y: number,
  raw: { port: string; valueType: string; order?: number; default?: unknown }
): BmUiNode {
  return {
    id,
    x,
    y,
    kind,
    raw: { id, type: kind, x, y, name: raw.port, order: 0, ...raw },
  } as unknown as BmUiNode;
}

/** A chain from its sheet, a document chain of its own */
function chainOf(nodes: BmUiNode[], edges: BmEdge[]): ChainDoc {
  return newDefinition(
    { nodes, edges },
    'P',
    useSourceStore.getState().sources,
    new Map(),
    chainId
  );
}

function instanceOf(definition: ChainDoc, id = 'n5'): ChainNode {
  return {
    kind: 'chain',
    id,
    x: 400,
    y: 0,
    raw: {
      id,
      type: 'chain',
      x: 400,
      y: 0,
      chain: definition.id,
      hash: definition.hash,
      params: {},
    },
    definition,
    params: {},
  };
}

/**
 * Recipes with what a conversion of a constant gives folded into the constant: Encode text of a
 * UTF-8 text without a BOM is the text in that encoding, Decode text from UTF-8 (a BOM kept, or
 * none there) is the text itself
 */
function folded(reads: Record<string, string[]>): Record<string, string[]> {
  const conversion = /text\.encoding\.(encode|decode)(\{[^()]*\})\(in=in\(([0-9a-f]*)\)\)\.out/g;
  const fold = (recipe: string): string => {
    const next = recipe.replace(conversion, (all, kind: string, json: string, hex: string) => {
      const params = JSON.parse(json) as Record<string, unknown>;
      const bytes = new Uint8Array((hex.match(/../g) ?? []).map(b => parseInt(b, 16)));
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        return all;
      }
      if (kind === 'decode') {
        const bom = text.startsWith('\uFEFF');
        return params.encoding === 'utf-8' && (!bom || params.bom === 'keep') ? `in(${hex})` : all;
      }
      if (params.bom === true || typeof params.encoding !== 'string') return all;
      const out = inlineBytes({
        id: 'x',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'text',
        value: text,
        encoding: params.encoding,
      } as InlineDataDoc);
      return out ? `in(${bytesToHex(out)})` : all;
    });
    return next === recipe ? recipe : fold(next);
  };
  return Object.fromEntries(Object.entries(reads).map(([k, v]) => [k, v.map(fold)]));
}

/** A sheet up to ids: nodes by place and kind, wires by their ends' places */
function shape(sheet: CollapseSheet) {
  const place = new Map(sheet.nodes.map(n => [n.id, `${n.kind}@${n.x},${n.y}`]));
  const value = (n: BmUiNode) =>
    n.kind === 'input' || n.kind === 'input.list'
      ? sourceValue(n.source)
      : n.kind === 'op'
        ? { op: n.op, params: n.params }
        : null;
  return {
    nodes: sheet.nodes.map(n => JSON.stringify([place.get(n.id), value(n)])).sort(),
    edges: sheet.edges
      .map(e =>
        JSON.stringify([
          place.get(e.from.node),
          e.from.port,
          place.get(e.to.node),
          e.to.port,
          e.converter ?? null,
          !!e.fromTwin,
          !!e.toTwin,
        ])
      )
      .sort(),
  };
}

// ---- the tests ----------------------------------------------------------------------------------

/** in → xor(key) → reverse → hex view; in also into a second Hex view (fan-out outside) */
function sample(): CollapseSheet {
  return {
    nodes: [
      input('in', 0, 0, 'hello world'),
      input('key', 0, 200, 'k'),
      op('xor', 'bits.logic.xor', 400, 0),
      op('rev', 'bytes.order.reverse', 800, 0),
      hex('view', 1200, 0),
      hex('view2', 1200, 300),
    ],
    edges: [
      wire('in', 'xor'),
      wire('key', 'xor', 'key'),
      wire('xor', 'rev'),
      wire('rev', 'view'),
      wire('in', 'view2'),
    ],
  };
}

describe('Collapse', () => {
  it('makes one Chain input per outside port, fanning out, and one Chain output per port used', () => {
    const sheet: CollapseSheet = {
      nodes: [
        input('in', 0, 0, 'abc'),
        op('a', 'bytes.order.reverse', 400, 0),
        op('b', 'bytes.order.reverse', 400, 300),
        op('c', 'bytes.join.concat', 800, 0),
        hex('v1', 1200, 0),
        hex('v2', 1200, 300),
      ],
      edges: [
        wire('in', 'a'),
        wire('in', 'b'),
        wire('a', 'c', 'a'),
        wire('b', 'c', 'b'),
        wire('c', 'v1'),
        wire('c', 'v2'),
      ],
    };
    const r = collapsed(sheet, ['a', 'b', 'c']);
    const ins = r.inner.nodes.filter(n => n.kind === 'chainInput');
    const outs = r.inner.nodes.filter(n => n.kind === 'chainOutput');
    expect(ins).toHaveLength(1);
    expect(outs).toHaveLength(1);
    expect(r.definition.inputs).toEqual([{ port: 'i1', node: ins[0].id }]);
    expect((ins[0] as { raw: { valueType: string } }).raw.valueType).toBe('bytes');
    // The Chain input fans out to both receivers inside
    expect(
      r.inner.edges
        .filter(e => e.from.node === ins[0].id)
        .map(e => e.to.node)
        .sort()
    ).toEqual(['a', 'b']);
    // Outside: one wire into the instance, two out of its one output
    expect(r.outer.edges.filter(e => e.to.node === 'n99')).toHaveLength(1);
    expect(
      r.outer.edges
        .filter(e => e.from.node === 'n99')
        .map(e => e.to.node)
        .sort()
    ).toEqual(['v1', 'v2']);
    expect(r.definition.history).toEqual([]);
    expect(r.instance.x).toBe(400);
    expect(r.instance.y).toBe(0);
    // Relative positions kept inside
    const at = (id: string) => r.inner.nodes.find(n => n.id === id);
    expect([at('a')?.x, at('b')?.y, at('c')?.x]).toEqual([400, 300, 800]);
  });

  it('keeps every outside value as it was (the values, inlined, are the same)', () => {
    const sheet = sample();
    const before = readsOf(sheet, [], ['view', 'view2']);
    const r = collapsed(sheet, ['xor', 'rev']);
    const after = readsOf(r.outer, [r.definition], ['view', 'view2']);
    expect(after).toEqual(before);
    expect(before.view[0]).toContain('bits.logic.xor');
  });

  it('makes a wire into a parameter’s port a Chain input wired to that port inside', () => {
    const r = collapsed(sample(), ['xor', 'rev']);
    const key = r.inner.edges.find(e => e.to.node === 'xor' && e.to.port === 'key');
    const boundary = r.inner.nodes.find(n => n.id === key?.from.node);
    expect(boundary?.kind).toBe('chainInput');
    expect(r.outer.edges.some(e => e.from.node === 'key' && e.to.node === 'n99')).toBe(true);
  });

  it('gives an image’s wire an image port, with the Pixels to bytes chip inside', () => {
    const { inner, outer } = collapsed(
      {
        nodes: [
          input('in', 0, 0, 'abcd'),
          op('make', 'image.raw.make', 300, 0),
          op('enc', 'image.file.encode', 600, 0),
          op('sha', 'hash.sha2.digest', 600, 300),
          op('b64', 'encode.base64.encode', 900, 0),
        ],
        edges: [
          wire('in', 'make'),
          wire('make', 'enc', 'in', 'image'),
          wire('make', 'sha', 'in', 'image'),
          wire('enc', 'b64'),
        ],
      },
      ['enc', 'sha', 'b64']
    );
    const ports = inner.nodes.filter(n => n.kind === 'chainInput');
    expect(ports.map(n => n.kind === 'chainInput' && n.raw.valueType)).toEqual(['image']);
    expect(ports[0]).not.toHaveProperty('raw.default');
    expect(inner.edges.filter(e => e.from.node === ports[0].id)).toHaveLength(2);
    expect(outer.edges.filter(e => e.from.node === 'make')).toHaveLength(1);
  });

  it('keeps a converter chip with its receiver, inside for a wire in and outside for a wire out', () => {
    const chip = { op: 'text.encoding.decode', params: { encoding: 'latin1' } };
    const sheet: CollapseSheet = {
      nodes: [
        input('in', 0, 0, 'abc'),
        op('rev', 'bytes.order.reverse', 400, 0),
        op('up', 'text.case.change', 800, 0),
        op('up2', 'text.case.change', 800, 300),
      ],
      edges: [
        wire('in', 'rev', 'in', 'out', { toTwin: true }),
        wire('rev', 'up', 'in', 'out', { converter: chip }),
        wire('in', 'up2', 'in', 'out', { converter: chip }),
      ],
    };
    const before = readsOf(sheet, [], ['up', 'up2']);
    // A wire in, its chip on the receiver inside
    const a = collapsed(sheet, ['up2']);
    expect(a.inner.edges.find(e => e.to.node === 'up2')?.converter).toEqual(chip);
    expect(a.outer.edges.find(e => e.to.node === 'n99')?.converter).toBeUndefined();
    expect(readsOf(a.outer, [a.definition], ['up'])).toEqual({ up: before.up });
    // A wire out, its chip stays outside with its receiver; the twin socket kept on its end
    const b = collapsed(sheet, ['rev']);
    expect(b.outer.edges.find(e => e.to.node === 'up')?.converter).toEqual(chip);
    expect(b.inner.edges.find(e => e.to.node === 'rev')?.toTwin).toBe(true);
    expect(readsOf(b.outer, [b.definition], ['up', 'up2'])).toEqual(before);
  });

  it('types a port as the engine does: the items of a text split are texts', () => {
    const sheet = {
      nodes: [
        op('n1', 'text.template.fill', 0, 0, { template: 'a,b,c' }),
        op('n2', 'list.split.split', 400, 0, { by: 'separator', separator: { hex: '2c' } }),
        newNodeOf({ kind: 'monitor.tree' }, { id: 'n3', at: { x: 800, y: 0 }, nodes: [] }),
      ] as BmUiNode[],
      edges: [wire('n1', 'n2'), wire('n2', 'n3')],
    };
    const types = ({ definition }: Collapsed) =>
      [...definition.sheet.nodes]
        .filter(n => n.type === 'chainInput' || n.type === 'chainOutput')
        .map(n => n.valueType);
    expect(types(collapsed(sheet, ['n2']))).toEqual(['text', 'list<text>']);
    // Bytes split stay bytes
    const bytes = { ...sheet, nodes: [input('n1', 0, 0, 'a,b,c'), ...sheet.nodes.slice(1)] };
    expect(types(collapsed(bytes, ['n2']))).toEqual(['bytes', 'list<bytes>']);
  });

  it.each<[string, BmUiNode[], BmEdge[], string[]]>([
    [
      'a list: per item, typed as the port takes it',
      [op('n1', 'encode.hex.encode', 400, 0)],
      [wire('l', 'n1'), wire('n1', 'v')],
      ['bytes', 'bytes'],
    ],
    [
      'two lists paired',
      [op('n1', 'bytes.join.concat', 400, 0)],
      [wire('l', 'n1', 'a'), wire('k', 'n1', 'b'), wire('n1', 'v')],
      ['bytes', 'bytes', 'bytes'],
    ],
    [
      'a list and a single value',
      [op('n1', 'bytes.join.concat', 400, 0)],
      [wire('l', 'n1', 'a'), wire('s', 'n1', 'b'), wire('n1', 'v')],
      ['bytes', 'bytes', 'bytes'],
    ],
    [
      'taken whole at once',
      [op('n1', 'list.choose.sort', 400, 0)],
      [wire('l', 'n1'), wire('n1', 'v')],
      ['list<text>', 'list<text>'],
    ],
    [
      'taken whole after a node that runs per item',
      [op('n1', 'text.case.change', 400, 0), op('n2', 'list.join.join', 800, 0)],
      [wire('l', 'n1'), wire('n1', 'n2'), wire('n2', 'v')],
      ['list<text>', 'text'],
    ],
    [
      'a view inside',
      [op('n1', 'text.case.change', 400, 0), hex('n2', 800, 0)],
      [wire('l', 'n1'), wire('n1', 'n2'), wire('n1', 'v')],
      ['list<text>', 'list<text>'],
    ],
    [
      'a Repeat',
      [{ ...op('n1', 'text.case.change', 400, 0), repeat: { count: 2 } } as unknown as BmUiNode],
      [wire('l', 'n1'), wire('n1', 'v')],
      ['list<text>', 'list<text>'],
    ],
    [
      // Run per item, a failing hex would fail the other output too
      'two outputs, one of which may fail by itself',
      [op('n1', 'encode.hex.decode', 400, 0), op('n2', 'encode.hex.encode', 400, 300)],
      [wire('l', 'n1'), wire('l', 'n2'), wire('n1', 'v'), wire('n2', 'w')],
      ['list<text>', 'list<bytes>', 'list<bytes>'],
    ],
  ])('types the ports of nodes on %s', (_what, chosen, edges, types) => {
    const outside = [
      list('l', 0, 0, 'a\nb'),
      list('k', 0, 300, 'c\nd'),
      input('s', 0, 600, 'x'),
      hex('v', 1200, 0),
      hex('w', 1200, 300),
    ];
    const ids = chosen.map(n => n.id);
    const { definition } = collapsed({ nodes: [...outside, ...chosen], edges }, ids);
    expect(
      definition.sheet.nodes.flatMap(n =>
        n.type === 'chainInput' || n.type === 'chainOutput' ? [n.valueType] : []
      )
    ).toEqual(types);
  });

  it('refuses a wire that leaves the selection and comes back, naming both nodes', () => {
    const sheet: CollapseSheet = {
      nodes: [
        input('in', 0, 0, 'abc'),
        op('a', 'bytes.order.reverse', 400, 0),
        op('x', 'bits.logic.xor', 800, 0),
        op('b', 'bytes.join.concat', 1200, 0),
      ],
      edges: [wire('in', 'a'), wire('a', 'x'), wire('x', 'b', 'a'), wire('a', 'b', 'b')],
    };
    const r = collapseSelection(sheet, ['a', 'b'], env(sheet));
    expect(r).toEqual({
      refusal: {
        key: 'tools.bitsmixer.collapse.refused.comesBack',
        values: { left: opTitle('bytes.order.reverse'), back: opTitle('bits.logic.xor') },
      },
    });
  });

  it('refuses a selection of only File nodes, monitors or reroutes, and a promoted target', () => {
    const sheet: CollapseSheet = {
      nodes: [
        { id: 'f', x: 0, y: 0, kind: 'file', source: null },
        hex('v', 400, 0),
        newNodeOf({ kind: 'reroute' }, { id: 'r', at: { x: 0, y: 0 }, nodes: [] }) as BmUiNode,
        op('a', 'bytes.order.reverse', 400, 0),
      ],
      edges: [],
    };
    expect(collapseSelection(sheet, ['f', 'v', 'r'], env(sheet))).toEqual({
      refusal: { key: 'tools.bitsmixer.collapse.refused.nothing', values: {} },
    });
    const promoted = collapseSelection(sheet, ['a'], {
      ...env(sheet),
      promoted: new Map([['a', 'Unit']]),
    });
    expect(promoted).toMatchObject({
      refusal: { key: 'tools.bitsmixer.collapse.refused.promoted' },
    });
  });

  it('leaves File nodes outside: their wires cross in', () => {
    const sheet: CollapseSheet = {
      nodes: [
        { id: 'f', x: 0, y: 0, kind: 'file', source: null },
        op('a', 'bytes.order.reverse', 400, 0),
      ],
      edges: [wire('f', 'a')],
    };
    const r = collapsed(sheet, ['f', 'a']);
    expect(r.outer.nodes.map(n => n.id)).toEqual(['f', 'n99']);
    expect(r.definition.sheet.nodes.some(n => n.type === 'source')).toBe(false);
  });

  it('collapses all of a sheet but its File nodes and Numbers linked to Words', () => {
    const file = { id: 'f', x: 0, y: 0, kind: 'file', source: null } as const;
    const sheet: CollapseSheet = {
      nodes: [file, linkedNumber('n'), ...sample().nodes],
      edges: sample().edges,
    };
    expect(collapseAllIds(sheet)).toEqual(['in', 'key', 'xor', 'rev', 'view', 'view2']);
  });

  it('leaves a Number linked to Words outside, feeding the parameter of the chain', () => {
    const sheet: CollapseSheet = {
      nodes: [linkedNumber('n'), input('in', 0, 100, 'abc'), op('t', 'bytes.range.slice', 400, 0)],
      edges: [wire('in', 't'), wire('n', 't', 'length')],
    };
    const r = collapsed(sheet, ['n', 'in', 't']);
    expect(r.outer.nodes.find(n => n.id === 'n')).toEqual(linkedNumber('n'));
    expect(r.outer.edges.filter(({ from }) => from.node === 'n')).toHaveLength(1);
    expect(r.definition.sheet.nodes.some(n => n.type === 'numberInput')).toBe(false);
  });
});

describe('Expand', () => {
  it('gives back the graph Collapse took, up to ids (fan-out, a parameter port, a converter, a list)', () => {
    const chip = { op: 'text.encoding.decode', params: { encoding: 'latin1' } };
    const graphs: [string, CollapseSheet, string[]][] = [
      [
        'fan-out',
        {
          nodes: [
            input('in', 0, 0, 'abc'),
            op('a', 'bytes.order.reverse', 400, 0),
            op('b', 'bytes.order.reverse', 400, 300),
            op('c', 'bytes.join.concat', 800, 0),
            hex('v1', 1200, 0),
            hex('v2', 1200, 300),
          ],
          edges: [
            wire('in', 'a'),
            wire('in', 'b'),
            wire('a', 'c', 'a'),
            wire('b', 'c', 'b'),
            wire('c', 'v1'),
            wire('c', 'v2', 'in', 'out', { fromTwin: true }),
          ],
        },
        ['a', 'b', 'c'],
      ],
      [
        'mixed sockets on a fan-out',
        {
          nodes: [
            input('in', 0, 0, 'abc'),
            op('a', 'bytes.order.reverse', 400, 0),
            op('b', 'bytes.order.reverse', 400, 300),
            hex('v1', 800, 0),
            hex('v2', 800, 300),
          ],
          edges: [
            wire('in', 'a', 'in', 'out', { fromTwin: true }),
            wire('in', 'b'),
            wire('a', 'v1'),
            wire('b', 'v2'),
          ],
        },
        ['a', 'b'],
      ],
      ['a parameter port', sample(), ['xor', 'rev']],
      [
        'a converter',
        {
          nodes: [
            input('in', 0, 0, 'abc'),
            op('rev', 'bytes.order.reverse', 400, 0),
            op('up', 'text.case.change', 800, 0),
          ],
          edges: [wire('in', 'rev'), wire('rev', 'up', 'in', 'out', { converter: chip })],
        },
        ['up'],
      ],
      [
        'a list',
        {
          nodes: [
            list('l', 0, 0, 'one\ntwo'),
            op('up', 'text.case.change', 400, 0),
            hex('v', 800, 0),
          ],
          edges: [wire('l', 'up'), wire('up', 'v')],
        },
        ['l', 'up'],
      ],
    ];
    for (const [name, sheet, ids] of graphs) {
      const c = collapsed(sheet, ids);
      const e = expanded(c.outer, 'n99');
      expect([name, shape(e.sheet)]).toEqual([name, shape(sheet)]);
    }
  });

  it('keeps the values: promoted values into their targets, a wired one into each target’s port', () => {
    const sheet = sample();
    const c = collapsed(sheet, ['xor', 'rev']);
    // Promote Reverse's unit with a value set on the instance
    const definition: ChainDoc = {
      ...c.definition,
      params: [{ id: 'p1', name: 'Unit', targets: [{ node: 'rev', param: 'unit' }] }],
    };
    const instance: ChainNode = {
      ...c.instance,
      definition,
      params: { p1: 2 },
      raw: { ...c.instance.raw, params: { p1: 2 } },
    };
    const outer = { ...c.outer, nodes: c.outer.nodes.map(n => (n.id === 'n99' ? instance : n)) };
    const before = readsOf(outer, [definition], ['view']);
    expect(before.view[0]).toContain('"unit":2');
    const e = expanded(outer, 'n99');
    expect(readsOf(e.sheet, [], ['view'])).toEqual(before);
  });

  it('turns an unwired Chain input’s default into the node that holds it, values unchanged', () => {
    const d: ChainDoc['sheet']['nodes'] = [
      {
        id: 'c1',
        type: 'chainInput',
        x: 0,
        y: 0,
        port: 'i1',
        name: 'Lines',
        order: 0,
        valueType: 'list<text>',
        default: { form: 'list', value: 'a\nb' },
      },
      {
        id: 'c2',
        type: 'chainInput',
        x: 0,
        y: 200,
        port: 'i2',
        name: 'Data',
        order: 1,
        valueType: 'bytes',
        default: { form: 'hex', value: 'cafe' },
      },
      {
        id: 'c3',
        type: 'chainInput',
        x: 0,
        y: 400,
        port: 'i3',
        name: 'Unit',
        order: 2,
        valueType: 'number',
        default: { form: 'hex', value: '2' },
      },
      { id: 'up', type: 'op', x: 400, y: 0, op: 'text.case.change', params: {} },
      { id: 'rev', type: 'op', x: 400, y: 200, op: 'bytes.order.reverse', params: { unit: 1 } },
      {
        id: 'o1',
        type: 'chainOutput',
        x: 800,
        y: 0,
        port: 'o1',
        name: 'Up',
        order: 0,
        valueType: 'list<text>',
      },
      {
        id: 'o2',
        type: 'chainOutput',
        x: 800,
        y: 200,
        port: 'o2',
        name: 'Rev',
        order: 1,
        valueType: 'bytes',
      },
    ];
    const definition = newDefinition(
      definitionSheet(
        {
          id: chainId,
          defVersion: 1,
          hash: '',
          history: [],
          card: { name: 'D' },
          inputs: [],
          outputs: [],
          params: [],
          pair: null,
          sheet: {
            nodes: d,
            edges: [
              { from: { node: 'c1', port: 'out' }, to: { node: 'up', port: 'in' } },
              { from: { node: 'c2', port: 'out' }, to: { node: 'rev', port: 'in' } },
              { from: { node: 'c3', port: 'out' }, to: { node: 'rev', port: 'unit' } },
              { from: { node: 'up', port: 'out' }, to: { node: 'o1', port: 'in' } },
              { from: { node: 'rev', port: 'out' }, to: { node: 'o2', port: 'in' } },
            ],
          },
          sources: [],
          view: { zoom: 1, pan: { x: 0, y: 0 } },
        } as unknown as ChainDoc,
        chainReadOf([])
      ) as never,
      'D'
    );
    const instance: ChainNode = {
      kind: 'chain',
      id: 'n5',
      x: 100,
      y: 100,
      raw: {
        id: 'n5',
        type: 'chain',
        x: 100,
        y: 100,
        chain: definition.id,
        hash: definition.hash,
        params: {},
      },
      definition,
      params: {},
    };
    const sheet: CollapseSheet = {
      nodes: [instance, hex('v1', 900, 0), hex('v2', 900, 300)],
      edges: [wire('n5', 'v1', 'in', 'o1'), wire('n5', 'v2', 'in', 'o2')],
    };
    const before = readsOf(sheet, [definition], ['v1', 'v2']);
    const e = expanded(sheet, 'n5');
    expect(e.sheet.nodes.map(n => n.kind).sort()).toEqual(
      ['input', 'input.list', 'input.number', 'monitor.hex', 'monitor.hex', 'op', 'op'].sort()
    );
    const after = readsOf(e.sheet, [], ['v1', 'v2']);
    expect(after.v1).toEqual(before.v1);
    // The number: the default's text as a constant, the Number input's value at its narrowest
    // width; both the integer 2
    expect(numbersOf(after.v2[0])).toEqual(numbersOf(before.v2[0]));
    expect(numbersOf(after.v2[0])).toEqual(['cafe', 'int 2 /8 unsigned']);
    const number = e.sheet.nodes.find(n => n.kind === 'input.number');
    expect(number).toMatchObject({ text: '2', bits: 8, signed: false });
  });

  it('gives the node that holds a default its port’s name, unless nobody gave the port one', () => {
    const port = (id: string, name: string, valueType: string, form: string, value: string) =>
      boundary(id, 'chainInput', 0, 200 * Number(id.slice(1)), {
        port: `i${id.slice(1)}`,
        valueType,
        default: { form, value },
        ...({ name } as object),
      });
    const nodes = [
      port('c1', 'Key', 'bytes', 'hex', '00'),
      port('c2', 'Input 2', 'bytes', 'hex', '01'),
      port('c3', 'Salt', 'text', 'text', 'x'),
      port('c4', 'Number', 'bytes', 'hex', '02'),
      port('c5', 'a\nb', 'bytes', 'hex', '03'),
      ...[1, 2, 3, 4, 5].map(k => op(`rev${k}`, 'bytes.order.reverse', 400, 200 * k)),
    ];
    const definition = chainOf(
      nodes,
      [1, 2, 3, 4, 5].map(k => wire(`c${k}`, `rev${k}`))
    );
    const taken = { ...input('other', 0, 0, 'abc'), name: 'Key' } as BmUiNode;
    const { sheet } = expanded({ nodes: [taken, instanceOf(definition)], edges: [] }, 'n5');
    expect(
      sheet.nodes.flatMap(n => (n.kind === 'input' ? [(n as { name?: string }).name] : []))
    ).toEqual(['Key', 'Key 2', undefined, 'Salt', undefined, undefined]);
  });

  it('keeps a text default’s value: an Input holding it in the encoding its wires encode it in', () => {
    const definition = chainOf(
      [
        boundary('c1', 'chainInput', 0, 0, {
          port: 'i1',
          valueType: 'text',
          default: { form: 'text', value: 'héllo' },
        }),
        op('rev', 'bytes.order.reverse', 400, 0),
        boundary('o1', 'chainOutput', 800, 0, { port: 'o1', valueType: 'bytes' }),
      ],
      [wire('c1', 'rev', 'in', 'out', { converter: utf16 }), wire('rev', 'o1')]
    );
    const sheet = {
      nodes: [instanceOf(definition), hex('v', 900, 0)],
      edges: [wire('n5', 'v', 'in', 'o1')],
    };
    const before = readsOf(sheet, [definition], ['v']);
    const e = expanded(sheet, 'n5');
    expect(folded(readsOf(e.sheet, [], ['v']))).toEqual(folded(before));
    const held = e.sheet.nodes.find(n => n.kind === 'input') as Extract<
      BmUiNode,
      { kind: 'input' }
    >;
    const source = useSourceStore.getState().sources[held.source];
    expect(source?.ref).toMatchObject({ form: 'text', value: 'héllo', encoding: 'utf-16le' });
    expect(source?.value).toEqual({ hex: '6800e9006c006c006f00' });
    // Its wire carries the bytes as they are
    expect(e.sheet.edges.find(x => x.from.node === held.id)?.converter).toBeUndefined();
  });

  it('keeps a text default decoded back where its wires take it in more than one way', () => {
    const definition = chainOf(
      [
        boundary('c1', 'chainInput', 0, 0, {
          port: 'i1',
          valueType: 'text',
          default: { form: 'text', value: 'héllo' },
        }),
        op('rev', 'bytes.order.reverse', 400, 0),
        op('up', 'text.case.change', 400, 300),
        boundary('o1', 'chainOutput', 800, 0, { port: 'o1', valueType: 'bytes' }),
        boundary('o2', 'chainOutput', 800, 300, { port: 'o2', valueType: 'text', order: 1 }),
      ],
      [
        wire('c1', 'rev', 'in', 'out', { converter: utf16 }),
        wire('c1', 'up'),
        wire('rev', 'o1'),
        wire('up', 'o2'),
      ]
    );
    const sheet = {
      nodes: [instanceOf(definition), hex('v1', 900, 0), hex('v2', 900, 300)],
      edges: [wire('n5', 'v1', 'in', 'o1'), wire('n5', 'v2', 'in', 'o2')],
    };
    const before = readsOf(sheet, [definition], ['v1', 'v2']);
    const e = expanded(sheet, 'n5');
    expect(folded(readsOf(e.sheet, [], ['v1', 'v2']))).toEqual(folded(before));
    // The Input holds the text as UTF-8, and one Decode text node gives the text back
    const decode = e.sheet.nodes.filter(n => n.kind === 'op' && n.op === 'text.encoding.decode');
    expect(decode).toHaveLength(1);
  });

  it('keeps two conversions on one path: Decode outside, Encode inside, as a node and a chip', () => {
    const definition = chainOf(
      [
        boundary('c1', 'chainInput', 0, 0, { port: 'i1', valueType: 'text' }),
        op('rev', 'bytes.order.reverse', 400, 0),
        boundary('o1', 'chainOutput', 800, 0, { port: 'o1', valueType: 'bytes' }),
      ],
      [wire('c1', 'rev', 'in', 'out', { converter: utf16 }), wire('rev', 'o1')]
    );
    const sheet = {
      nodes: [input('in', 0, 0, 'e9', { form: 'hex' }), instanceOf(definition), hex('v', 900, 0)],
      edges: [wire('in', 'n5', 'i1', 'out', { converter: latin1 }), wire('n5', 'v', 'in', 'o1')],
    };
    const before = readsOf(sheet, [definition], ['v']);
    expect(before.v[0]).toContain('iso-8859-1');
    expect(before.v[0]).toContain('utf-16le');
    const e = expanded(sheet, 'n5');
    expect(readsOf(e.sheet, [], ['v'])).toEqual(before);
    const decode = e.sheet.nodes.find(n => n.kind === 'op' && n.op === 'text.encoding.decode');
    expect(decode).toMatchObject({ params: { encoding: 'iso-8859-1' } });
    const into = e.sheet.edges.find(x => x.from.node === decode?.id);
    expect(into?.converter).toEqual(utf16);
  });

  it('keeps the chips of both outside wires of a Chain input wired straight to a Chain output', () => {
    const definition = chainOf(
      [
        boundary('c1', 'chainInput', 0, 0, { port: 'i1', valueType: 'text' }),
        boundary('o1', 'chainOutput', 800, 0, { port: 'o1', valueType: 'text' }),
      ],
      [wire('c1', 'o1')]
    );
    const sheet = {
      nodes: [
        input('in', 0, 0, 'e9', { form: 'hex' }),
        instanceOf(definition),
        op('rev', 'bytes.order.reverse', 900, 0),
        hex('v', 1300, 0),
      ],
      edges: [
        wire('in', 'n5', 'i1', 'out', { converter: latin1 }),
        wire('n5', 'rev', 'in', 'o1', { converter: utf16 }),
        wire('rev', 'v'),
      ],
    };
    const before = readsOf(sheet, [definition], ['v']);
    expect(before.v[0]).toContain('iso-8859-1');
    expect(before.v[0]).toContain('utf-16le');
    const e = expanded(sheet, 'n5');
    expect(readsOf(e.sheet, [], ['v'])).toEqual(before);
  });

  /** A text Chain input with a default, wired inside to Reverse through `chip` and to a text port */
  function textDefaultChain(text: string, chip: { op: string; params: object }, toText = true) {
    return chainOf(
      [
        boundary('c1', 'chainInput', 0, 0, {
          port: 'i1',
          valueType: 'text',
          default: { form: 'text', value: text },
        }),
        op('rev', 'bytes.order.reverse', 400, 0),
        op('up', 'text.case.change', 400, 300),
        boundary('o1', 'chainOutput', 800, 0, { port: 'o1', valueType: 'bytes' }),
        boundary('o2', 'chainOutput', 800, 300, { port: 'o2', valueType: 'text', order: 1 }),
      ],
      [
        wire('c1', 'rev', 'in', 'out', { converter: chip }),
        ...(toText ? [wire('c1', 'up')] : []),
        wire('rev', 'o1'),
        wire('up', 'o2'),
      ]
    );
  }
  const twoMonitors = (definition: ChainDoc) => ({
    nodes: [instanceOf(definition), hex('v1', 900, 0), hex('v2', 900, 300)],
    edges: [wire('n5', 'v1', 'in', 'o1'), wire('n5', 'v2', 'in', 'o2')],
  });
  const decodes = (sheet: CollapseSheet) =>
    sheet.nodes.filter((n): n is OpNode => n.kind === 'op' && n.op === 'text.encoding.decode');

  it('keeps a text default’s leading U+FEFF: the decode back keeps it', () => {
    const definition = textDefaultChain('\uFEFF' + 'hi', utf16);
    const sheet = twoMonitors(definition);
    const before = readsOf(sheet, [definition], ['v1', 'v2']);
    const e = expanded(sheet, 'n5');
    expect(folded(readsOf(e.sheet, [], ['v1', 'v2']))).toEqual(folded(before));
    expect(decodes(e.sheet).map(n => n.params.bom)).toEqual(['keep']);
  });

  it('decodes a text default back when its encoding can’t hold it, or the chip adds a BOM or replaces', () => {
    const latin = { encoding: 'iso-8859-1', unencodable: 'error' };
    const cases: [string, object][] = [
      ['Āb', latin],
      ['hi', { encoding: 'utf-16le', bom: true }],
      ['hi', { encoding: 'utf-16le', unencodable: 'replace' }],
    ];
    for (const [text, params] of cases) {
      const definition = textDefaultChain(text, { op: 'text.encoding.encode', params }, false);
      const sheet = twoMonitors(definition);
      const before = readsOf(sheet, [definition], ['v1']);
      const e = expanded(sheet, 'n5');
      expect([text, params, folded(readsOf(e.sheet, [], ['v1']))]).toEqual([
        text,
        params,
        folded(before),
      ]);
      // The Input holds the text as UTF-8, decoded back, then the chip as it was
      const input = e.sheet.nodes.find(n => n.kind === 'input') as Extract<
        BmUiNode,
        { kind: 'input' }
      >;
      expect(useSourceStore.getState().sources[input.source]?.ref).not.toHaveProperty('encoding');
      expect(decodes(e.sheet)).toHaveLength(1);
      // The chip keeps what isn't its default (`unencodable: error` is)
      const kept = Object.fromEntries(
        Object.entries(params).filter(([k, v]) => !(k === 'unencodable' && v === 'error'))
      );
      expect(e.sheet.edges.find(x => x.from.node === decodes(e.sheet)[0].id)?.converter).toEqual({
        op: 'text.encoding.encode',
        params: kept,
      });
    }
  });

  it('shares the instance’s own chip as one node for a fan-out that needs it as a node', () => {
    const definition = chainOf(
      [
        boundary('c1', 'chainInput', 0, 0, { port: 'i1', valueType: 'text' }),
        op('rev', 'bytes.order.reverse', 400, 0),
        op('up', 'text.case.change', 400, 300),
        boundary('o1', 'chainOutput', 800, 0, { port: 'o1', valueType: 'bytes' }),
        boundary('o2', 'chainOutput', 800, 300, { port: 'o2', valueType: 'text', order: 1 }),
      ],
      [
        wire('c1', 'rev', 'in', 'out', { converter: utf16 }),
        wire('c1', 'up'),
        wire('rev', 'o1'),
        wire('up', 'o2'),
      ]
    );
    const sheet = {
      nodes: [
        input('in', 0, 0, 'e9', { form: 'hex' }),
        instanceOf(definition),
        hex('v1', 900, 0),
        hex('v2', 900, 300),
      ],
      edges: [
        wire('in', 'n5', 'i1', 'out', { converter: latin1 }),
        wire('n5', 'v1', 'in', 'o1'),
        wire('n5', 'v2', 'in', 'o2'),
      ],
    };
    const before = readsOf(sheet, [definition], ['v1', 'v2']);
    const e = expanded(sheet, 'n5');
    expect(readsOf(e.sheet, [], ['v1', 'v2'])).toEqual(before);
    // One Decode for both receivers, and no Latin-1 chip besides it
    expect(decodes(e.sheet)).toHaveLength(1);
    expect(e.sheet.edges.filter(x => x.converter?.op === 'text.encoding.decode')).toEqual([]);
  });

  it('makes one node for a Chain output’s inner chip, whatever its receivers’ own chips', () => {
    const definition = chainOf(
      [
        boundary('c1', 'chainInput', 0, 0, { port: 'i1', valueType: 'bytes' }),
        op('rev', 'bytes.order.reverse', 400, 0),
        boundary('o1', 'chainOutput', 800, 0, { port: 'o1', valueType: 'text' }),
      ],
      [wire('c1', 'rev'), wire('rev', 'o1', 'in', 'out', { converter: latin1 })]
    );
    const sheet = {
      nodes: [
        input('in', 0, 0, 'e9', { form: 'hex' }),
        instanceOf(definition),
        op('up', 'text.case.change', 900, 0),
        op('r2', 'bytes.order.reverse', 900, 300),
        op('r3', 'bytes.order.reverse', 900, 600),
        hex('v1', 1300, 0),
        hex('v2', 1300, 300),
        hex('v3', 1300, 600),
      ],
      edges: [
        wire('in', 'n5', 'i1'),
        wire('n5', 'up', 'in', 'o1'),
        wire('n5', 'r2', 'in', 'o1', { converter: utf16 }),
        wire('n5', 'r3', 'in', 'o1'),
        wire('up', 'v1'),
        wire('r2', 'v2'),
        wire('r3', 'v3'),
      ],
    };
    const before = readsOf(sheet, [definition], ['v1', 'v2', 'v3']);
    const e = expanded(sheet, 'n5');
    expect(readsOf(e.sheet, [], ['v1', 'v2', 'v3'])).toEqual(before);
    expect(decodes(e.sheet)).toHaveLength(1);
    expect(e.sheet.edges.filter(x => x.converter?.op === 'text.encoding.decode')).toEqual([]);
  });

  it('keeps a converter it can’t run where it’s the path’s one conversion, else refuses', () => {
    const newer = {
      op: 'text.encoding.transcode',
      params: {},
      raw: { op: 'text.encoding.transcode', opVersion: 9, params: {} },
    };
    const plain = chainOf(
      [
        boundary('c1', 'chainInput', 0, 0, { port: 'i1', valueType: 'bytes' }),
        op('rev', 'bytes.order.reverse', 400, 0),
        boundary('o1', 'chainOutput', 800, 0, { port: 'o1', valueType: 'bytes' }),
      ],
      [wire('c1', 'rev'), wire('rev', 'o1')]
    );
    const sheet = {
      nodes: [input('in', 0, 0, 'ab'), instanceOf(plain), hex('v', 900, 0)],
      edges: [wire('in', 'n5', 'i1', 'out', { converter: newer }), wire('n5', 'v', 'in', 'o1')],
    };
    const e = expanded(sheet, 'n5');
    const into = e.sheet.edges.find(x => x.from.node === 'in');
    expect(into?.converter).toEqual(newer);
    // With a chip inside on the same path, the converter can't be carried: refused, naming the wire
    const chipped = chainOf(
      [
        boundary('c1', 'chainInput', 0, 0, { port: 'i1', valueType: 'text' }),
        op('rev', 'bytes.order.reverse', 400, 0),
        boundary('o1', 'chainOutput', 800, 0, { port: 'o1', valueType: 'bytes' }),
      ],
      [wire('c1', 'rev', 'in', 'out', { converter: utf16 }), wire('rev', 'o1')]
    );
    const refused = {
      nodes: [input('in', 0, 0, 'ab'), instanceOf(chipped), hex('v', 900, 0)],
      edges: [wire('in', 'n5', 'i1', 'out', { converter: newer }), wire('n5', 'v', 'in', 'o1')],
    };
    const node = refused.nodes[1] as ChainNode;
    const r = expandInstance(
      refused,
      'n5',
      definitionSheet(node.definition, chainReadOf([node.definition]), new Map()),
      expandEnvOf(
        () => `n${nextId++}`,
        () => 's'
      )
    );
    expect(r).toMatchObject({
      refusal: {
        key: 'tools.bitsmixer.collapse.refused.unknownConverter',
        values: { to: nodeTitle(op('rev', 'bytes.order.reverse', 0, 0)) },
      },
    });
  });

  it('places the nodes it makes where they overlap nothing', () => {
    const definition = textDefaultChain('héllo', utf16);
    const sheet = twoMonitors(definition);
    const e = expanded(sheet, 'n5');
    const made = new Set(
      e.sheet.nodes.filter(n => n.kind === 'input' || decodes(e.sheet).includes(n as OpNode))
    );
    expect(made.size).toBe(2);
    const box = (n: BmUiNode) => {
      const size = estimatedSize(n);
      const width = n.kind === 'input' ? (n.width ?? INPUT_DEFAULT_SIZE.width) : size.width;
      return { l: n.x, t: n.y, r: n.x + width, b: n.y + size.height };
    };
    for (const m of made)
      for (const n of e.sheet.nodes) {
        if (n === m) continue;
        const a = box(m);
        const b = box(n);
        const overlap = a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
        expect([m.id, n.id, overlap]).toEqual([m.id, n.id, false]);
      }
  });

  it('refuses an unwired bool default: no node holds a bool', () => {
    const definition = newDefinition(
      {
        nodes: [
          {
            id: 'c1',
            x: 0,
            y: 0,
            kind: 'chainInput',
            raw: {
              id: 'c1',
              type: 'chainInput',
              x: 0,
              y: 0,
              port: 'i1',
              name: 'Flag',
              order: 0,
              valueType: 'bool',
              default: { form: 'bool', value: true },
            },
          },
        ],
        edges: [],
      },
      'B'
    );
    const instance: ChainNode = {
      kind: 'chain',
      id: 'n5',
      x: 0,
      y: 0,
      raw: {
        id: 'n5',
        type: 'chain',
        x: 0,
        y: 0,
        chain: definition.id,
        hash: definition.hash,
        params: {},
      },
      definition,
      params: {},
    };
    const sheet = { nodes: [instance], edges: [] };
    const inner = definitionSheet(definition, chainReadOf([definition]));
    const r = expandInstance(
      sheet,
      'n5',
      inner,
      expandEnvOf(
        () => 'x',
        () => 's'
      )
    );
    expect(r).toMatchObject({
      refusal: { key: 'tools.bitsmixer.collapse.refused.boolDefault', values: { port: 'Flag' } },
    });
  });

  it('expands one level: a nested instance stays an instance', () => {
    const inner = collapsed(sample(), ['rev']);
    const outer = collapsed(inner.outer, ['xor', 'n99'], 'n98', `ch-${'b'.repeat(32)}`);
    const sheet = outer.outer;
    const before = readsOf(sheet, [inner.definition, outer.definition], ['view', 'view2']);
    const e = expanded(sheet, 'n98', [inner.definition]);
    const nested = e.sheet.nodes.filter((n): n is ChainNode => n.kind === 'chain');
    expect(nested).toHaveLength(1);
    expect(nested[0].definition.id).toBe(inner.definition.id);
    expect(e.sheet.nodes.some(n => n.kind === 'op' && n.op === 'bits.logic.xor')).toBe(true);
    expect(e.sheet.nodes.some(n => n.kind === 'op' && n.op === 'bytes.order.reverse')).toBe(false);
    expect(readsOf(e.sheet, [inner.definition], ['view', 'view2'])).toEqual(before);
  });

  it('places the nodes it makes clear of a folded option its wires show', () => {
    const op = { kind: 'op', op: 'cipher.rc4.crypt' } as const;
    const rc4 = newNodeOf(op, { id: 'rc4', at: { x: 0, y: 0 }, nodes: [] }) as BmUiNode;
    const text = input('text', 0, 195, 'abc');
    const place = (edges: BmEdge[]) =>
      expandEnvOf(
        () => 'x',
        () => 's'
      )
        .placer([rc4], edges)
        .place(text);
    // 195 is free under the folded node, and inside it once Drop's row is drawn
    expect(place([])).toEqual({ x: 0, y: 195 });
    expect(place([wire('number', 'rc4', 'drop')])).not.toEqual({ x: 0, y: 195 });
  });

  it('throws on a taken instance id: the caller gives a free one', () => {
    expect(() => collapseSelection(sample(), ['xor'], env(sample(), 'rev'))).toThrow();
  });
});
