/**
 * For the tests of Collapse on lists: small random sheets, and what their nodes give, worked out by
 * the lists' rules alone (ENGINE.md, "The run per item: the lifting rule" and "Per item, Repeat and
 * Bypass") on a few ops written again here. Nothing of the page's typing or of Collapse is used.
 */
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { BmEdge, BmUiNode, ChainNode } from '@shared/tools/bitsmixer/projection/sheet';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import { definitionSheet } from '@shared/tools/bitsmixer/edit/chain-sheet';
import { newNodeOf } from '@shared/tools/bitsmixer/edit/new-node';
import { canWire } from '@shared/tools/bitsmixer/edit/wires';

/** A value: its type, and its bytes one a character; a list's are its items */
export type Value =
  | { type: string; one: string }
  | { type: string; items: string[] }
  | { failed: true };
export interface Sheet {
  nodes: BmUiNode[];
  edges: BmEdge[];
}

const FAILED: Value = { failed: true };
/** The numbers 0 to 1, the same for the same seed */
export function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Stop extends Error {}
const utf8 = (bytes: string) => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      Buffer.from(bytes, 'latin1')
    );
  } catch {
    throw new Stop();
  }
};
const byteString = (text: string) => Buffer.from(text, 'utf8').toString('latin1');
const xor = (a: string, key: string) => {
  if (!key) throw new Stop();
  return [...a]
    .map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ key.charCodeAt(i % key.length)))
    .join('');
};

interface ToyOp {
  /** Each input: what it takes, `list` whole */
  takes: Record<string, 'bytes' | 'text' | 'list'>;
  optional?: string[];
  /** One run: its inputs' values (a list's items for `list`), the type of the first */
  run(given: Record<string, string>, list: string[], type: string): string | string[];
  gives(type: string): string;
}
const hexOf = (a: string) => Buffer.from(a, 'latin1').toString('hex');

/** The ops the sheets are made of, as each one's page describes it */
export const TOY_OPS: Record<string, ToyOp> = {
  'text.case.change': {
    takes: { in: 'text' },
    run: ({ in: a }) => byteString(utf8(a).toUpperCase()),
    gives: () => 'text',
  },
  'encode.hex.encode': { takes: { in: 'bytes' }, run: g => hexOf(g.in), gives: () => 'bytes' },
  'encode.hex.decode': {
    takes: { in: 'bytes' },
    run: ({ in: a }) => {
      if (!/^([0-9a-fA-F]{2})*$/.test(a)) throw new Stop();
      return Buffer.from(a, 'hex').toString('latin1');
    },
    gives: () => 'bytes',
  },
  'bits.logic.xor': {
    takes: { in: 'bytes', key: 'bytes' },
    optional: ['key'],
    run: ({ in: a, key }) => xor(a, key ?? 'k'),
    gives: () => 'bytes',
  },
  'bytes.join.concat': {
    takes: { a: 'bytes', b: 'bytes' },
    run: g => g.a + g.b,
    gives: () => 'bytes',
  },
  'text.regex.replace': {
    takes: { in: 'bytes' },
    run: g => g.in.replace(/a/g, 'oo'),
    gives: type => type,
  },
  'list.join.join': { takes: { in: 'list' }, run: (_, l) => l.join('\n'), gives: type => type },
  'list.choose.sort': {
    takes: { in: 'list' },
    run: (_, l) => [...l].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    gives: type => type,
  },
  'list.shape.first': {
    takes: { in: 'list' },
    run: (_, l) => {
      if (!l.length) throw new Stop();
      return l[0];
    },
    gives: type => type,
  },
  'list.split.split': {
    takes: { in: 'bytes' },
    run: g => g.in.split(/\r\n|\r|\n/).filter((x, i, all) => x || i < all.length - 1),
    gives: type => type,
  },
};
const PARAMS: Record<string, object> = {
  'text.case.change': { to: 'upper' },
  'bits.logic.xor': { key: { hex: hexOf('k') } },
  'text.regex.replace': { pattern: 'a', with: 'oo' },
};

/** What an op or a chain gives, run once or once an item: `run` has single values and whole lists */
function lifted(
  wholes: ReadonlySet<string>,
  given: Record<string, Value>,
  run: (given: Record<string, Value>) => Record<string, Value>,
  outputs: string[]
): Record<string, Value> {
  const all = (v: Value) => Object.fromEntries(outputs.map(o => [o, v]));
  const values = Object.entries(given);
  if (values.some(([, v]) => 'failed' in v)) return all(FAILED);
  const each = values.filter(([port, v]) => 'items' in v && !wholes.has(port));
  if (!each.length) return run(given);
  const counts = each.map(([, v]) => ('items' in v ? v.items.length : 0));
  if (counts.some(n => n !== counts[0])) return all(FAILED);
  const out: Record<string, { type: string; items: string[] }> = {};
  for (let i = 0; i < counts[0]; i++) {
    const one = { ...given };
    for (const [port, v] of each) if ('items' in v) one[port] = { type: v.type, one: v.items[i] };
    const gave = run(one);
    for (const o of outputs) {
      const v = gave[o];
      if (!v || !('one' in v)) return all(FAILED);
      (out[o] ??= { type: v.type, items: [] }).items.push(v.one);
    }
  }
  // An empty list's type is asked of nothing: no item says it
  return Object.fromEntries(outputs.map(o => [o, out[o] ?? { type: '', items: [] }]));
}

/** What each node of a sheet gives; `sources`: its inputs' values, by node */
export function valuesOf(
  sheet: Sheet,
  sources: Readonly<Record<string, Value>>,
  versions: ChainDoc[]
): (node: string, port?: string) => Value {
  const memo = new Map<string, Record<string, Value>>();
  const into = (node: string, takes: (port: string) => string | undefined) => {
    const given: Record<string, Value> = {};
    for (const e of sheet.edges.filter(x => x.to.node === node)) {
      let v = read(e.from.node, e.from.port);
      if (!('failed' in v) && takes(e.to.port) === 'text' && v.type === 'bytes') {
        try {
          const texts = 'one' in v ? { one: utf8(v.one) && v.one } : { items: v.items };
          if ('items' in v) v.items.forEach(utf8);
          v = { type: 'text', ...texts } as Value;
        } catch {
          v = FAILED;
        }
      }
      given[e.to.port] = v;
    }
    return given;
  };
  const read = (id: string, port = 'out'): Value => {
    if (id in sources) return sources[id];
    let gave = memo.get(id);
    if (!gave) memo.set(id, (gave = compute(id)));
    return gave[port] ?? FAILED;
  };
  const compute = (id: string): Record<string, Value> => {
    const node = sheet.nodes.find(n => n.id === id);
    if (node?.kind === 'op') {
      const op = TOY_OPS[node.op];
      const given = into(id, port => op.takes[port]);
      if (Object.keys(op.takes).some(p => !given[p] && !op.optional?.includes(p)))
        return { out: FAILED };
      const wholes = new Set(Object.keys(op.takes).filter(p => op.takes[p] === 'list'));
      return lifted(
        wholes,
        given,
        g => {
          const main = g.in ?? g.a;
          if (!main || 'failed' in main) return { out: FAILED };
          const ones = Object.fromEntries(
            Object.entries(g).flatMap(([p, v]) => ('one' in v ? [[p, v.one]] : []))
          );
          if (wholes.size && !('items' in main)) return { out: FAILED };
          try {
            const r = op.run(ones, 'items' in main ? main.items : [], main.type);
            const type = op.gives(main.type);
            return { out: typeof r === 'string' ? { type, one: r } : { type, items: r } };
          } catch (e) {
            if (e instanceof Stop) return { out: FAILED };
            throw e;
          }
        },
        ['out']
      );
    }
    if (node?.kind === 'chain') return computeChain(node);
    if (node?.kind.startsWith('monitor.')) return { out: into(id, () => undefined).in ?? FAILED };
    return {};
  };
  const computeChain = (node: ChainNode): Record<string, Value> => {
    const inner = definitionSheet(
      node.definition,
      chainReadOf([node.definition, ...versions]),
      new Map()
    );
    const ins = inner.nodes.filter(n => n.kind === 'chainInput');
    const outs = inner.nodes.filter(n => n.kind === 'chainOutput');
    const typeOf = (port: string) => ins.find(n => n.raw.port === port)?.raw.valueType;
    const wholes = new Set(ins.flatMap(n => (/^list</.test(n.raw.valueType) ? [n.raw.port] : [])));
    const given = into(node.id, typeOf);
    const once = (g: Record<string, Value>, fail: boolean) => {
      const inside = Object.fromEntries(ins.map(n => [n.id, g[n.raw.port] ?? FAILED]));
      const values = valuesOf(
        { nodes: [...inner.nodes], edges: [...inner.edges] },
        inside,
        versions
      );
      const gave = outs.map(n => {
        const e = inner.edges.find(x => x.to.node === n.id);
        return [n.raw.port, e ? values(e.from.node, e.from.port) : FAILED] as const;
      });
      // Per item, an output that fails is the item's failure, and so every output's
      if (fail && gave.some(([, v]) => 'failed' in v))
        return Object.fromEntries(gave.map(([port]) => [port, FAILED]));
      return Object.fromEntries(gave);
    };
    const perItem = Object.entries(given).some(([p, v]) => 'items' in v && !wholes.has(p));
    // On single values its nodes are the sheet's own: one that fails fails what reads it alone
    if (!perItem) return once(given, false);
    return lifted(
      wholes,
      given,
      g => once(g, true),
      outs.map(n => n.raw.port)
    );
  };
  return read;
}

const TEXTS = ['a', 'banana', '6162', '4A', 'zz', '', 'é', '00ff', 'Ab\nc'];

/** The random sheet of a seed: its sources, 1 to 6 ops wired as the canvas allows, some views */
export function randomSheet(seed: number): { sheet: Sheet; sources: Record<string, Value> } {
  const random = seeded(seed);
  const below = (n: number) => Math.floor(random() * n);
  const pick = <T>(of: readonly T[]) => of[below(of.length)];
  const nodes: BmUiNode[] = [];
  const edges: BmEdge[] = [];
  const sources: Record<string, Value> = {};
  const add = (node: BmUiNode) => (nodes.push(node), node.id);
  const lines = TEXTS.filter(t => t && !t.includes('\n'));
  const count = pick([0, 1, 2, 3, 3]);
  const lists = 1 + below(2);
  for (let k = 0; k < lists; k++) {
    // Two lists mostly pair; now and then their lengths differ
    const items = Array.from({ length: random() < 0.15 ? below(4) : count }, () =>
      byteString(pick(lines))
    );
    const id = add({
      ...{ id: `l${k}`, x: 0, y: k * 300, kind: 'input.list', source: `src-l${k}` },
      ...{ itemType: 'text', mark: 'dot', group: 'none', as: 'automatic' },
    } as BmUiNode);
    sources[id] = { type: 'text', items };
  }
  if (random() < 0.6) {
    const id = add({ id: 's', x: 0, y: 900, kind: 'input', source: 'src-s' } as BmUiNode);
    sources[id] = { type: 'bytes', one: byteString(pick(TEXTS)) };
  }
  const ends = nodes.map(n => n.id);
  // Mostly the ops that run per item, so that whole chains of them come up
  const each = Object.keys(TOY_OPS).filter(
    id => !Object.values(TOY_OPS[id].takes).includes('list')
  );
  const total = 1 + below(6);
  for (let k = 0; k < total; k++) {
    const op = pick(random() < 0.85 ? each : Object.keys(TOY_OPS));
    const id = `n${k}`;
    const node = newNodeOf(
      { kind: 'op', op, params: PARAMS[op] ?? {} } as Parameters<typeof newNodeOf>[0],
      { id, at: { x: 700 + k * 400, y: 0 }, nodes: [] }
    ) as BmUiNode;
    nodes.push(node);
    const { takes, optional } = TOY_OPS[op];
    for (const port of Object.keys(takes)) {
      if (optional?.includes(port) && random() < 0.3) continue;
      for (let tries = 0; tries < 6; tries++) {
        const from = { node: random() < 0.6 ? ends[ends.length - 1] : pick(ends), port: 'out' };
        const to = { node: id, port };
        if (!canWire({ nodes: [...nodes], edges: [...edges] } as never, from, to, true)) continue;
        edges.push({ from, to });
        break;
      }
    }
    ends.push(id);
  }
  // A view shows what each op nothing reads gives, and some of the others
  for (const n of nodes.filter(x => x.kind === 'op')) {
    if (edges.some(e => e.from.node === n.id) && random() < 0.8) continue;
    const id = `v${n.id}`;
    const at = { x: n.x, y: 600 };
    nodes.push(newNodeOf({ kind: 'monitor.hex' }, { id, at, nodes: [] }) as BmUiNode);
    edges.push({ from: { node: n.id, port: 'out' }, to: { node: id, port: 'in' } });
  }
  return { sheet: { nodes, edges }, sources };
}
