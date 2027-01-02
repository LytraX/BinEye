/**
 * Random documents of lists, chains, chains inside chains and wires that bring nothing, with every
 * output's value worked out here, by the rules of each op and never by the page's or the engine's code
 */
import { hashChain } from '../../../format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '../../../format/bitsmixer/schema';

/**
 * What an output gives: its bytes as a string, a list of them, `NONE` for a wire that brings
 * nothing, or `FAILED` for an op's own error, which says nothing here of what is around it
 */
export const NONE = null;
export const FAILED: unique symbol = Symbol('failed');
export type Value = string | string[] | typeof NONE | typeof FAILED;

type Ports = Record<string, Value | undefined>;
type Doc = Record<string, unknown>;
interface End {
  node: string;
  port: string;
  list: boolean;
}
interface Definition {
  doc: ChainDoc;
  /** The type of each port, a list or not */
  inputs: Record<string, boolean>;
  outputs: Record<string, boolean>;
  run: (ports: Ports) => Ports;
}
export interface RandomDocument {
  manifest: ManifestDoc;
  /** What each source gives; one that isn't there is a missing file */
  sources: Map<string, string>;
  /** Every output of the sheet, and whether the sheet has a list there */
  outputs: { node: string; port: string; list: boolean; value: Value }[];
}

const at = { x: 0, y: 0 };
const TYPED_KEY = '\x01';
const DEFAULT = '\x02';
const hexOf = (text: string) =>
  [...text].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
const reversed = (text: string) => [...text].reverse().join('');
/** Where a value for a parameter promoted from inside is kept while a definition runs */
const promotedInto = (node: string, param: string) => `${node}#${param}`;
const xor = (text: string, key: string) =>
  [...text]
    .map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ key.charCodeAt(i % key.length)))
    .join('');

/** The ops: their ports, a list wherever one is taken or given, and what one run gives */
const OPS: Record<
  string,
  {
    params: Doc;
    ports: Record<string, 'single' | 'list' | 'parameter'>;
    list?: true;
    run: (ports: Record<string, string & string[]>) => string | string[] | typeof FAILED;
  }
> = {
  'bytes.order.reverse': {
    params: {},
    ports: { in: 'single' },
    run: ports => reversed(ports.in),
  },
  'bits.logic.xor': {
    params: { key: { hex: hexOf(TYPED_KEY) } },
    ports: { in: 'single', key: 'parameter' },
    run: ports => (ports.key ? xor(ports.in, ports.key) : FAILED),
  },
  'bytes.join.concat': {
    params: {},
    ports: { a: 'single', b: 'single' },
    run: ports => ports.a + ports.b,
  },
  'list.split.split': {
    params: { by: 'separator', separator: { hex: hexOf(',') } },
    ports: { in: 'single' },
    list: true,
    run: ports => (ports.in ? ports.in.split(',') : FAILED),
  },
  'list.join.join': {
    params: { separator: { hex: hexOf(',') } },
    ports: { in: 'list' },
    run: ports => ports.in.join(','),
  },
};

/** `other` for what isn't wired; a wire that brings nothing stays as it is */
const either = (value: Value | undefined, other: Value) => (value === undefined ? other : value);

/** One run, or a run per item over the lists in `lifted`: a list on every output then */
function runs(
  outputs: readonly string[],
  ports: Ports,
  lifted: readonly string[],
  run: (ports: Ports) => Ports
): Ports {
  const all = (value: Value): Ports => Object.fromEntries(outputs.map(port => [port, value]));
  if (!lifted.length) return run(ports);
  const lists = lifted.filter(port => ports[port] !== NONE);
  if (!lists.length) return all(NONE);
  const counts = lists.map(port => (ports[port] as string[]).length);
  if (counts.some(count => count !== counts[0])) return all(FAILED);
  const items = Array.from({ length: counts[0] }, (_, k) =>
    run({
      ...ports,
      ...Object.fromEntries(lists.map(port => [port, (ports[port] as string[])[k]])),
    })
  );
  if (items.some(item => Object.values(item).includes(FAILED))) return all(FAILED);
  return Object.fromEntries(
    outputs.map(port => {
      const values = items.map(item => item[port]);
      return [port, values.includes(NONE) ? NONE : (values as string[])];
    })
  );
}

/** `gone`: the sources (`text`, `lines`) that are missing files this time, in the same document */
export function randomDocument(seed: number, gone: readonly string[] = []): RandomDocument {
  let state = seed;
  const random = (n: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 16) % n;
  };
  const definitions: Definition[] = [];

  /** Nodes from first to last after those given, each port wired from one before it, or not at all */
  function body(given: { nodes: Doc[]; ends: End[] }, count: number) {
    const { nodes, ends } = given;
    const edges: { from: { node: string; port: string }; to: { node: string; port: string } }[] =
      [];
    /** What works the outputs of each node out, from first to last */
    const steps: ((values: Map<string, Value>) => void)[] = [];
    const connect = (node: string, port: string, takes: (end: End) => boolean): End | undefined => {
      const fitting = ends.filter(takes);
      if (!fitting.length || random(4) === 0) return undefined;
      // The later ones more often: longer ways
      const end = fitting[Math.max(random(fitting.length), random(fitting.length))];
      edges.push({ from: { node: end.node, port: end.port }, to: { node, port } });
      return end;
    };
    const valueOf = (values: Map<string, Value>, end: End | undefined) =>
      end && values.get(`${end.node}.${end.port}`);

    const addOp = (id: string) => {
      const names = Object.keys(OPS);
      const op = names[random(names.length)];
      const { params, ports, list, run } = OPS[op];
      nodes.push({ id, type: 'op', ...at, op, opVersion: 1, params, forms: {} });
      const from: Record<string, End | undefined> = {};
      for (const [port, takes] of Object.entries(ports))
        from[port] = connect(id, port, end => (takes === 'list' ? end.list : !list || !end.list));
      const lifted = Object.keys(ports).filter(p => ports[p] !== 'list' && from[p]?.list);
      ends.push({ node: id, port: 'out', list: !!list || lifted.length > 0 });
      steps.push(values => {
        const into: Ports = {};
        for (const [port, takes] of Object.entries(ports))
          into[port] =
            valueOf(values, from[port]) ??
            (from[port] || takes !== 'parameter'
              ? NONE
              : either(values.get(promotedInto(id, port)), TYPED_KEY));
        const got = Object.values(into);
        const value = got.includes(FAILED)
          ? FAILED
          : got.includes(NONE)
            ? NONE
            : runs(['out'], into, lifted, one => ({ out: run(one as never) })).out;
        values.set(`${id}.out`, value as Value);
      });
    };

    const addChain = (id: string) => {
      const definition = definitions[random(definitions.length)];
      const { doc, inputs, outputs } = definition;
      const how = (['once', 'once', 'repeated', 'bypassed'] as const)[random(4)];
      const repeats = how === 'repeated';
      nodes.push({
        ...{ id, type: 'chain', ...at, chain: doc.id, hash: doc.hash, params: {}, forms: {} },
        ...(how === 'bypassed' ? { bypass: true } : {}),
        ...(repeats ? { repeat: { until: 'count', max: 1, pass: 'last' } } : {}),
      });
      const canLift = !repeats && !Object.values(outputs).includes(true);
      const from: Record<string, End | undefined> = {};
      for (const [port, list] of Object.entries(inputs))
        from[port] = connect(id, port, end => (list ? end.list && !repeats : canLift || !end.list));
      const lifted = Object.keys(inputs).filter(p => !inputs[p] && from[p]?.list);
      const pairList = how === 'bypassed' && !!from.i1?.list;
      for (const [port, list] of Object.entries(outputs)) {
        const passes = how === 'bypassed' && port === 'o1' && from.i1 !== undefined;
        ends.push({ node: id, port, list: passes ? pairList : list || lifted.length > 0 });
      }
      const names = Object.keys(outputs);
      steps.push(values => {
        const into: Ports = {};
        for (const port of Object.keys(inputs))
          into[port] = from[port]
            ? valueOf(values, from[port])
            : values.get(promotedInto(id, port));
        const all = (value: Value): Ports => Object.fromEntries(names.map(port => [port, value]));
        let given: Ports;
        if (how === 'bypassed') given = { ...all(NONE), o1: into.i1 ?? NONE };
        else {
          // A chain made part of the sheet fails by output; one that has a run of its own, whole
          const whole = repeats || lifted.length > 0;
          if (whole && Object.values(into).includes(FAILED)) given = all(FAILED);
          else {
            given = runs(names, into, lifted, definition.run);
            const noPass = into.i1 === undefined || into.i1 === NONE || given.o1 === NONE;
            if (whole && Object.values(given).includes(FAILED)) given = all(FAILED);
            else if (repeats && noPass) given = all(NONE);
          }
        }
        for (const port of names) values.set(`${id}.${port}`, given[port] as Value);
      });
    };

    for (let k = 0; k < count; k++) {
      const id = `n${k}`;
      const kind = random(10);
      if (kind === 0) {
        // A node of a newer BinEye
        nodes.push({ id, type: 'linked', ...at });
        ends.push({ node: id, port: 'out', list: false });
        steps.push(values => void values.set(`${id}.out`, NONE));
      } else if (kind === 1) {
        nodes.push({ id, type: 'reroute', ...at });
        const from = connect(id, 'in', () => true);
        if (from) ends.push({ node: id, port: 'out', list: from.list });
        steps.push(values => void values.set(`${id}.out`, valueOf(values, from) ?? NONE));
      } else if (kind < 6 && definitions.length) addChain(id);
      else addOp(id);
    }
    return { nodes, edges, ends, steps, connect, valueOf };
  }

  const chainEnd = (
    id: string,
    port: string,
    order: number,
    valueType: string,
    more: Doc = {}
  ) => ({
    ...{ type: 'chainInput', id, port, valueType, order, name: port, ...at },
    ...more,
  });
  for (let k = 0, count = 1 + random(4); k < count; k++) {
    const second = (['default', 'needed', 'list', 'none'] as const)[random(4)];
    const inputs: Record<string, boolean> = { i1: false };
    const nodes: Doc[] = [chainEnd('i', 'i1', 0, 'bytes')];
    const ends: End[] = [{ node: 'i', port: 'out', list: false }];
    if (second !== 'none') {
      const list = second === 'list';
      inputs.i2 = list;
      nodes.push(
        chainEnd('j', 'i2', 1, list ? 'list<bytes>' : 'bytes', {
          ...(second === 'default' ? { default: { form: 'hex', value: hexOf(DEFAULT) } } : {}),
        })
      );
      ends.push({ node: 'j', port: 'out', list });
    }
    const made = body({ nodes, ends }, 1 + random(5));
    // A promoted Key, of an op or of a chain inside, that nothing inside is wired into
    const targets = made.nodes.flatMap(({ id, op, chain, bypass }) => {
      const inside = definitions.find(({ doc }) => doc.id === chain);
      const param = op === 'bits.logic.xor' ? 'key' : inside && 'p1' in inside.inputs ? 'p1' : null;
      const wired = made.edges.some(({ to }) => to.node === id && to.port === param);
      return param && !bypass && !wired ? [{ node: id as string, param }] : [];
    });
    const target = targets.length && random(3) > 0 ? targets[random(targets.length)] : null;
    if (target) inputs.p1 = false;
    const outputs: Record<string, boolean> = {};
    const from: Record<string, End | undefined> = {};
    for (let o = 1, last = 1 + random(3); o <= last; o++) {
      const port = `o${o}`;
      from[port] = made.connect(`z${o}`, 'in', end => o > 1 || !end.list);
      outputs[port] = from[port]?.list ?? false;
      made.nodes.push({
        ...chainEnd(`z${o}`, port, o, outputs[port] ? 'list<bytes>' : 'bytes'),
        type: 'chainOutput',
      });
    }
    const doc = {
      id: `ch-${String(k + 1).repeat(32)}`,
      hash: `sha256:${'0'.repeat(64)}`,
      defVersion: 1,
      history: [],
      card: {
        ...{ name: `Chain ${k + 1}`, description: '', aliases: [] },
        ...{ category: 'chain', colour: null },
      },
      inputs: [{ port: 'i1', node: 'i' }, ...('i2' in inputs ? [{ port: 'i2', node: 'j' }] : [])],
      outputs: Object.keys(outputs).map(port => ({ port, node: `z${port.slice(1)}` })),
      params: target ? [{ id: 'p1', name: 'Key', targets: [target] }] : [],
      pair: { from: 'i1', to: 'o1' },
      sheet: { nodes: made.nodes, edges: made.edges },
      sources: [],
      view: { zoom: 1, pan: at },
    } as unknown as ChainDoc;
    doc.hash = hashChain(doc);
    definitions.push({
      doc,
      inputs,
      outputs,
      run: ports => {
        const values = new Map<string, Value>();
        values.set('i.out', either(ports.i1, NONE));
        values.set('j.out', either(ports.i2, second === 'default' ? DEFAULT : NONE));
        if (target && ports.p1 !== undefined)
          values.set(promotedInto(target.node, target.param), ports.p1);
        for (const step of made.steps) step(values);
        return Object.fromEntries(
          Object.keys(outputs).map(port => [port, either(made.valueOf(values, from[port]), NONE)])
        );
      },
    });
  }

  const nodes: Doc[] = [
    { id: 'text', type: 'input', ...at, source: 'text' },
    { id: 'lines', type: 'listInput', ...at, source: 'lines', itemType: 'bytes' },
    { id: 'noLines', type: 'listInput', ...at, source: 'gone', itemType: 'bytes' },
    { id: 'noFile', type: 'source', ...at, source: 'gone' },
    ...[{ id: 'picked' }, { id: 'fixed', environment: 'two' }].map(more => ({
      ...{ type: 'variables', kindVersion: 1, ...at, group: 'given' },
      ...more,
    })),
  ];
  const TEXT = 'ab,cd,e';
  const LINES = ['fg', 'h', 'ijk'];
  const inputs: [string, Value][] = [
    ['text', gone.includes('text') ? NONE : TEXT],
    ['lines', gone.includes('lines') ? NONE : LINES],
    ['noLines', NONE],
    ['noFile', NONE],
  ];
  const variables: [node: string, port: string, value: Value][] = [
    ['picked', 'a', 'lm,n'],
    ['picked', 'b', NONE],
    ['fixed', 'a', NONE],
    ['fixed', 'b', 'op'],
  ];
  const made = body(
    {
      nodes,
      ends: [
        ...inputs.map(([node]) => ({ node, port: 'out', list: node.endsWith('ines') })),
        ...variables.map(([node, port]) => ({ node, port, list: false })),
      ],
    },
    3 + random(7)
  );
  const values = new Map<string, Value>([
    ...inputs.map(([node, value]): [string, Value] => [`${node}.out`, value]),
    ...variables.map(([node, port, value]): [string, Value] => [`${node}.${port}`, value]),
  ]);
  for (const step of made.steps) step(values);
  const inline = { kind: 'data', kindVersion: 1, mode: 'inline', form: 'text' };
  const sources = new Map([
    ['text', TEXT],
    ['lines', LINES.map(hexOf).join('\n')],
  ]);
  const manifest = {
    ...{ tool: 'bitsmixer', version: 1, id: `doc-${'0'.repeat(32)}` },
    sheets: [
      {
        ...{ id: 'sheet-1', displayName: 'Sheet 1', zoom: 1, pan: at },
        ...{ nodes: made.nodes, edges: made.edges },
      },
    ],
    sources: [
      ...[...sources].map(([id, value]) => ({ id, ...inline, value })),
      {
        ...{ id: 'gone', kind: 'file', kindVersion: 1, mode: 'linked', name: 'gone.bin' },
        ...{ path: { relative: 'gone.bin' }, follow: 'snapshot' },
        fingerprint: { size: 1, mtime: null, quick: 'blake3:00', content: null },
      },
    ],
    chains: definitions.map(({ doc }) => doc),
    variables: {
      version: 1,
      groups: [
        {
          ...{ id: 'given', name: 'Given', picked: 'one' },
          variables: ['a', 'b'].map(id => ({ id, name: id })),
          environments: [
            { id: 'one', name: 'One', values: { a: 'lm,n' } },
            { id: 'two', name: 'Two', values: { b: 'op' } },
          ],
        },
      ],
    },
    masking: { algorithm: 'splitmix64-xor-v1', embedded: true },
  } as unknown as ManifestDoc;
  const outputs = made.ends.map(({ node, port, list }) => ({
    ...{ node, port, list },
    value: values.get(`${node}.${port}`) as Value,
  }));
  for (const source of gone) sources.delete(source);
  return { manifest, sources, outputs };
}
