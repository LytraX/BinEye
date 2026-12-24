/**
 * Sources that come and go under random sheets of lists and ops of two inputs: the engine, which
 * checks the types once after a batch, refuses none, and has the page's graph after each
 */
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmEdit, BmGraph } from '@shared/tools/bitsmixer/client/types';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { refusedWires } from '@shared/tools/bitsmixer/projection/refused-wires-test-utils';
import { randomDocument } from '@shared/tools/bitsmixer/projection/random-document-test-utils';
import { manifestReader } from '@shared/tools/bitsmixer/projection/read-manifest';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { applyEdits, projectGraph } from './graph-glue';
import { editNode, GraphSync } from './graph-sync';

/** The engine as far as types go: what edits of wires and inputs leave after them must match */
function engine() {
  let graph: BmGraph = { nodes: {}, wires: [] };
  let generation = 0;
  const client = {
    load: (loaded: BmGraph) => {
      graph = loaded;
      return Promise.resolve(++generation);
    },
    edit: (edit: BmEdit) => client.editAll([edit]),
    editAll: (edits: BmEdit[]) => {
      const next = applyEdits(graph, edits);
      const changed = edits.flatMap(edit =>
        'connect' in edit || 'setInput' in edit || 'setNodeChain' in edit
          ? (editNode(edit) ?? [])
          : []
      );
      if (changed.length) {
        const after = new Set(changed);
        for (const node of after)
          for (const w of next.wires ?? [])
            if (w.from.startsWith(`${node}.`)) after.add(w.to.split('.')[0]);
        const bad = refusedWires(next, next.chains ?? {}, specOf).filter(to =>
          after.has(to.split('.')[0])
        );
        if (bad.length) return Promise.reject(new BmError('refused', bad.join(' ')));
      }
      graph = next;
      return Promise.resolve(++generation);
    },
  } as unknown as BmClient;
  return { client, graph: () => graph };
}

function dice(seed: number) {
  let state = seed;
  return (sides: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % sides;
  };
}

const at = { x: 0, y: 0 };
const SOURCES = ['s0', 's1', 's2'];

/** Files, then ops that make lists, take only lists, or have two inputs, some behind a Reroute */
function randomSheet(roll: (sides: number) => number): BmSheet {
  const sheet: BmSheet = { nodes: [], edges: [] };
  const outs: { node: string; list: boolean }[] = SOURCES.map(source => {
    sheet.nodes.push({ id: `f${source}`, ...at, kind: 'file', source });
    return { node: `f${source}`, list: false };
  });
  const add = (
    op: string,
    ports: string[],
    list: (lists: boolean[]) => boolean,
    want?: boolean
  ) => {
    const fits = outs.filter(o => want === undefined || o.list === want);
    if (!fits.length) return;
    const id = `n${sheet.nodes.length}`;
    // Mostly from the newest, so that the sheets are deep
    const from = ports.map(() => fits[Math.max(roll(fits.length), roll(fits.length))]);
    const reroute = op === 'reroute';
    sheet.nodes.push(
      reroute
        ? { id, ...at, kind: 'reroute', angleIn: 180, angleOut: 0 }
        : { id, ...at, kind: 'op', op, params: {} }
    );
    ports.forEach((port, k) =>
      sheet.edges.push({ from: { node: from[k].node, port: 'out' }, to: { node: id, port } })
    );
    outs.push({ node: id, list: list(from.map(f => f.list)) });
  };
  const any = (lists: boolean[]) => lists.includes(true);
  const kinds = [
    () => add('bytes.order.reverse', ['in'], any),
    () => add('reroute', ['in'], any),
    () => add('list.split.split', ['in'], () => true, false),
    () => add('list.split.split', ['in'], () => true, false),
    () => add('bytes.join.concat', ['a', 'b'], any),
    () => add('bits.logic.xor', ['in', 'key'], any),
    () => add('list.join.join', ['in'], () => false, true),
    () => add('list.join.join', ['in'], () => false, true),
  ];
  for (let k = 8 + roll(10); k > 0; k--) kinds[roll(kinds.length)]();
  return sheet;
}

/** The sheet's graph through a sync as each set of sources comes: how many batches had edits */
async function follow(name: string, sheet: BmSheet, states: ReadonlyMap<string, string>[]) {
  const { client, graph } = engine();
  const refused: BmEdit[] = [];
  let settled: () => void = () => undefined;
  const sync = new GraphSync(() => Promise.resolve(client), {
    synced: () => undefined,
    refused: edit => refused.push(edit),
    settled: () => settled(),
  });
  for (const [batch, values] of states.entries()) {
    const wanted = projectGraph(sheet, source => {
      const text = source === null ? undefined : values.get(source);
      return text === undefined ? null : { text };
    });
    await new Promise<void>(done => {
      settled = done;
      sync.update(wanted);
    });
    expect({ name, batch, refused }).toEqual({ name, batch, refused: [] });
    expect({ name, batch, graph: graph() }).toEqual({ name, batch, graph: wanted });
  }
  sync.dispose();
}

it('refuses nothing as files go missing and come back', async () => {
  for (let seed = 1; seed <= 400; seed++) {
    const roll = dice(seed);
    const sheet = randomSheet(roll);
    const states = Array.from(
      { length: 6 },
      (_, k) => new Map(SOURCES.filter(() => k === 0 || roll(3) > 0).map(s => [s, `${s} ${k}`]))
    );
    await follow(`sheet ${seed}`, sheet, states);
  }
});

it('nor under documents with chains', async () => {
  const { fromManifest } = manifestReader(specOf);
  for (let seed = 1; seed <= 300; seed++) {
    const roll = dice(seed);
    const { manifest, sources } = randomDocument(seed);
    const states = Array.from(
      { length: 4 },
      (_, k) => new Map([...sources].filter(() => k === 0 || roll(2) > 0))
    );
    await follow(`document ${seed}`, fromManifest(manifest).sheets[0], states);
  }
});
