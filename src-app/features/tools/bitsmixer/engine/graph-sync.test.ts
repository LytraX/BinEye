import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmEdit, BmGraph, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { GraphSync } from './graph-sync';

type Sent = { cmd: 'load'; graph: BmGraph } | { cmd: 'edit'; edits: BmEdit[] };

/**
 * A client that records the commands the engine takes; each takes a turn of the event loop. Edits
 * sent as one are asked of `edit`, which a test may have refuse some: then none is taken
 */
function fakeClient() {
  const sent: Sent[] = [];
  let gen = 0;
  const client = {
    get generation() {
      return gen;
    },
    async load(graph: BmGraph) {
      await Promise.resolve();
      sent.push({ cmd: 'load', graph });
      return ++gen;
    },
    async edit(edit: BmEdit) {
      await Promise.resolve();
      sent.push({ cmd: 'edit', edits: [edit] });
      return ++gen;
    },
    async editAll(edits: BmEdit[]) {
      const before = { gen, sent: sent.length };
      try {
        for (const edit of edits) await client.edit(edit);
      } finally {
        sent.length = before.sent;
        gen = before.gen;
      }
      sent.push({ cmd: 'edit', edits });
      return ++gen;
    },
  } as unknown as BmClient;
  return { client, sent };
}

/** Every edit the engine took, in order */
const editsIn = (sent: Sent[]) => sent.flatMap(s => (s.cmd === 'edit' ? s.edits : []));

const node = (op: string) => ({ type: 'op', op, params: {} }) as BmGraph['nodes'][string];

function graph(ids: Record<string, string>): BmGraph {
  const nodes: BmGraph['nodes'] = {};
  for (const [id, op] of Object.entries(ids)) nodes[id] = node(op);
  return { nodes, wires: [] };
}

/** Whether an input value is these hex bytes */
const hexIs = (hex: string) => (v: BmInputValue) => 'hex' in v && v.hex === hex;

async function settle(): Promise<void> {
  for (let k = 0; k < 60; k++) await Promise.resolve();
}

/** What the sync says on the console of an edit the engine refused */
const REFUSED_EDIT = 'BitsMixer: the engine refused an edit';

afterEach(() => jest.restoreAllMocks());

describe('GraphSync', () => {
  it('loads once, then sends edits', async () => {
    const { client, sent } = fakeClient();
    const synced = jest.fn();
    const sync = new GraphSync(() => Promise.resolve(client), { synced });
    sync.update(graph({ n1: 'a' }));
    await settle();
    sync.update(graph({ n1: 'a', n2: 'b' }));
    await settle();
    expect(sent.map(s => s.cmd)).toEqual(['load', 'edit']);
    expect(synced).toHaveBeenCalledTimes(2);
  });

  it('puts an edit off, skips what was asked for meanwhile, and sends the last', async () => {
    const { client, sent } = fakeClient();
    let release: (() => void) | null = null;
    let held = true;
    const hold = jest.fn(() => (held ? new Promise<void>(r => (release = r)) : null));
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn(), hold });
    const at = (frame: number) => {
      const g = graph({ n1: 'a' });
      return { ...g, nodes: { n1: { ...g.nodes.n1, params: { frame } } } } as BmGraph;
    };
    sync.update(at(1));
    await settle();
    sync.update(at(2));
    await settle();
    sync.update(at(3));
    await settle();
    expect(sent.map(s => s.cmd)).toEqual(['load']);
    // Asked again for each change
    expect(hold).toHaveBeenCalledTimes(2);
    held = false;
    (release as (() => void) | null)?.();
    await settle();
    expect(editsIn(sent)).toEqual([{ setParam: { node: 'n1', param: 'frame', value: 3 } }]);
  });

  it('says the engine has the change before the one it puts off, so that one is seen', async () => {
    const { client, sent } = fakeClient();
    const synced = jest.fn();
    const known: number[] = [];
    const hold = () => {
      known.push(synced.mock.calls.length);
      return known.length === 2 ? new Promise<void>(() => undefined) : null;
    };
    const sync = new GraphSync(() => Promise.resolve(client), { synced, hold });
    sync.update(graph({ n1: 'a' }));
    await settle();
    // The second comes while the engine is given the first
    sync.update(graph({ n1: 'a', n2: 'b' }));
    const edit = client.edit.bind(client);
    jest.spyOn(client, 'edit').mockImplementationOnce(e => {
      sync.update(graph({ n1: 'a', n2: 'b', n3: 'c' }));
      return edit(e);
    });
    await settle();
    expect(editsIn(sent)).toHaveLength(1);
    expect([known, synced.mock.calls.length]).toEqual([[1, 1], 2]);
  });

  it('says that a change is late which the engine doesn’t take, and not one that is put off', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    const { client } = fakeClient();
    const edit = client.edit.bind(client);
    const taken: (() => void)[] = [];
    client.edit = async e => {
      await new Promise<void>(resolve => taken.push(resolve));
      return edit(e);
    };
    const said: string[] = [];
    let isHeld = false;
    const sync = new GraphSync(() => Promise.resolve(client), {
      synced: () => said.push('synced'),
      late: () => said.push('late'),
      hold: () => (isHeld ? new Promise<void>(() => undefined) : null),
    });
    const after = async (ms: number) => {
      await settle();
      jest.advanceTimersByTime(ms);
      await settle();
    };
    sync.update(graph({ n1: 'a' }));
    await after(1000);
    sync.update(graph({ n1: 'b' }));
    await after(200);
    sync.update(graph({ n1: 'c' }));
    await after(150);
    expect(said).toEqual(['synced', 'late']);
    for (let n = 0; n < 9; n++) {
      taken.pop()?.();
      await after(100);
    }
    expect(said).toEqual(['synced', 'late', 'synced']);
    isHeld = true;
    sync.update(graph({ n1: 'd' }));
    await after(5000);
    expect(said).toEqual(['synced', 'late', 'synced']);
    jest.useRealTimers();
  });

  it('never keeps another sheet waiting for an edit that was put off', async () => {
    const { client, sent } = fakeClient();
    const hold = () => new Promise<void>(() => undefined);
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn(), hold });
    sync.update(graph({ n1: 'a' }));
    await settle();
    sync.update(graph({ n1: 'a', n2: 'b' }));
    await settle();
    sync.reload(graph({ n1: 'z' }));
    await settle();
    expect(sent.map(s => s.cmd)).toEqual(['load', 'load']);
  });

  it('says it settled after a batch, after a change that came to nothing, and after a refusal', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client, sent } = fakeClient();
    const synced = jest.fn();
    const settled = jest.fn();
    const sync = new GraphSync(() => Promise.resolve(client), { synced, settled });
    sync.update(graph({ n1: 'a' }));
    await settle();
    expect([synced.mock.calls.length, settled.mock.calls.length]).toEqual([1, 1]);
    // A node added and taken away while the pump is busy: nothing to send, no sync, but settled
    sync.update(graph({ n1: 'a', n2: 'b' }));
    sync.update(graph({ n1: 'a' }));
    await settle();
    expect(sent.map(s => s.cmd)).toEqual(['load']);
    expect(synced).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledTimes(2);
    // A probe's edit refused: the refusal is kept and named, and the sync settled
    (client as unknown as { edit: (e: BmEdit) => Promise<number> }).edit = () =>
      Promise.reject(new BmError('refused', 'no'));
    sync.update(graph({ n1: 'a', '~p': 'q' }));
    await settle();
    expect(settled).toHaveBeenCalledTimes(3);
    expect([...sync.refusedProbeNodes()]).toEqual(['~p']);
    expect(warn.mock.calls).toEqual([[REFUSED_EDIT, expect.anything(), expect.any(BmError)]]);
  });

  it('never says it settled for a batch older than a change made while it was sent', async () => {
    const { client, sent } = fakeClient();
    /** What the engine had been sent each time the sync said it settled */
    const seen: string[][] = [];
    const settled = jest.fn(() => seen.push(editsIn(sent).map(e => JSON.stringify(e))));
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn(), settled });
    sync.update(graph({ n1: 'a' }));
    await settle();
    seen.length = 0;
    // A batch on its way, then a probe's op changes before it ends
    sync.update(graph({ n1: 'a', n2: 'b' }));
    await Promise.resolve();
    sync.update(graph({ n1: 'a', n2: 'b', '~q': 'query' }));
    await settle();
    expect(seen).toHaveLength(1);
    expect(seen[0].some(e => e.includes('~q'))).toBe(true);
  });

  it('says that the engine has a change also when what was wanted meanwhile leaves nothing to send', async () => {
    const { client, sent } = fakeClient();
    const seen: (string | undefined)[] = [];
    const sync: GraphSync = new GraphSync(() => Promise.resolve(client), {
      synced: () => void seen.push((sync.engineGraph?.nodes.n1 as { op?: string } | undefined)?.op),
    });
    // Each time: changed, and while that is sent changed back and changed again
    const again = async (op: string, back: string) => {
      const before = sent.length;
      sync.update(graph({ n1: op }));
      await Promise.resolve();
      await Promise.resolve();
      sync.update(graph({ n1: back }));
      sync.update(graph({ n1: op }));
      await settle();
      expect(sent).toHaveLength(before + 1);
    };
    await again('a', 'z');
    expect(seen).toEqual(['a']);
    await again('b', 'a');
    expect(seen).toEqual(['a', 'b']);
  });

  it('says each graph before the engine gets it, and the one it still has when it refuses', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client, sent } = fakeClient();
    const said: string[] = [];
    const sync: GraphSync = new GraphSync(() => Promise.resolve(client), {
      synced: () => void said.push(`synced, ${sync.settled ? '' : 'not '}settled`),
      sending: g => void said.push(`${sent.length}: ${Object.keys(g?.nodes ?? {}).join('')}`),
    });
    sync.update(graph({ a: 'x' }));
    expect(sync.settled).toBe(false);
    await settle();
    sync.update(graph({ a: 'x', b: 'x', c: 'x' }));
    expect(sync.settled).toBe(false);
    await settle();
    expect(said.splice(0)).toEqual(['0: a', 'synced, settled', '1: abc', 'synced, settled']);
    jest
      .spyOn(client, 'edit')
      .mockRejectedValueOnce(new BmError('refused', 'no', { key: 'engine.errors.graphCycle' }));
    sync.update(graph({ a: 'x', b: 'x', c: 'x', d: 'x' }));
    await settle();
    expect(said).toEqual(['2: abcd', '2: abc', 'synced, settled']);
  });

  it('another sheet is a load of its graph, never edits from the one before', async () => {
    const { client, sent } = fakeClient();
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    sync.update(graph({ n1: 'a', n2: 'b' }));
    await settle();
    // The other sheet reuses n1 for another op: a load, not a removal and an addition
    const other = graph({ n1: 'c' });
    sync.reload(other);
    await settle();
    expect(sent.map(s => s.cmd)).toEqual(['load', 'load']);
    expect(sent[1]).toEqual({ cmd: 'load', graph: other });
    expect(sync.engineGraph).toBe(other);
    // Edits go on from the loaded graph
    sync.update(graph({ n1: 'c', n9: 'd' }));
    await settle();
    expect(sent.map(s => s.cmd)).toEqual(['load', 'load', 'edit']);
  });

  it('sends a change of many edits as one command', async () => {
    const { client, sent } = fakeClient();
    const synced = jest.fn();
    const sync = new GraphSync(() => Promise.resolve(client), { synced });
    sync.update(graph({ n1: 'a', n2: 'b' }));
    await settle();
    sync.update({ ...graph({ n1: 'a', n3: 'c' }), wires: [{ from: 'n3.out', to: 'n1.in' }] });
    await settle();
    expect(sent.map(s => s.cmd)).toEqual(['load', 'edit']);
    expect(editsIn(sent).map(e => Object.keys(e)[0])).toEqual(['removeNode', 'addNode', 'connect']);
    expect(synced.mock.calls).toEqual([[1], [2]]);
  });

  it('a switch while a batch is sent loads the new sheet next', async () => {
    const { client, sent } = fakeClient();
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    sync.update(graph({}));
    await settle();
    sync.update(graph({ n1: 'a', n2: 'b', n3: 'c' }));
    await Promise.resolve();
    const other = graph({ n1: 'z' });
    sync.reload(other);
    await settle();
    const after = sent.slice(1);
    // At most the batch under way when the switch came
    expect(after.slice(-1)).toEqual([{ cmd: 'load', graph: other }]);
    expect(after.length).toBeLessThan(3);
    expect(sync.engineGraph).toBe(other);
  });

  it('a switch while a refused batch goes edit by edit stops it, though the graph is the same', async () => {
    const { client, sent } = fakeClient();
    const original = client.edit.bind(client);
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    sync.update(graph({}));
    await settle();
    const target = graph({ n1: 'a', n2: 'b', n3: 'c' });
    let alone = 0;
    jest.spyOn(client, 'editAll').mockRejectedValue(new BmError('refused', 'no'));
    jest.spyOn(client, 'edit').mockImplementation(edit => {
      if (++alone === 1) sync.reload(target);
      return original(edit);
    });
    sync.update(target);
    await settle();
    expect(alone).toBe(1);
    expect(sent.map(s => s.cmd)).toEqual(['load', 'edit', 'load']);
    expect(sync.engineGraph).toBe(target);
    expect(sync.current).toBe(true);
  });

  it('sends a refused batch edit by edit, and what one still waited for once more', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client, sent } = fakeClient();
    const original = client.edit.bind(client);
    const refused = jest.fn();
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn(), refused });
    sync.update(graph({ n1: 'a' }));
    await settle();
    // n2 is refused until the engine has n4, n3 always
    let has = false;
    jest.spyOn(client, 'edit').mockImplementation(async edit => {
      const id = 'addNode' in edit && edit.addNode.id;
      if (id === 'n3' || (id === 'n2' && !has)) throw new BmError('refused', `no ${id}`);
      await original(edit);
      if (id === 'n4') has = true;
      return client.generation;
    });
    const all = jest.spyOn(client, 'editAll');
    const wanted = graph({ n1: 'a', n2: 'b', n3: 'c', n4: 'd' });
    sync.update(wanted);
    await settle();
    const { n3, ...rest } = wanted.nodes;
    expect(sync.engineGraph).toEqual({ nodes: rest, wires: [] });
    expect(refused.mock.calls).toEqual([
      [{ addNode: { id: 'n3', ...n3 } }, new BmError('refused', 'no n3')],
    ]);
    expect(all).toHaveBeenCalledTimes(1);
    // The next change is one command again: the edit refused goes after it, once
    sent.length = 0;
    sync.update(graph({ n1: 'a', n2: 'b', n3: 'c', n4: 'd', n5: 'e', n6: 'f' }));
    await settle();
    expect(sent.map(s => (s.cmd === 'edit' ? s.edits.length : s.cmd))).toEqual([2]);
    expect(all).toHaveBeenCalledTimes(2);
    expect(refused).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('loads sheets independently of a probe the engine refuses', async () => {
    const { client, sent } = fakeClient();
    const sheet = graph({ n1: 'a' });
    const withProbe = graph({ n1: 'a', '~probe~': 'unavailable' });
    const other = graph({ n1: 'b' });
    const probeAfterSwitch = graph({ n1: 'b', '~probe~': 'unavailable' });
    const refusal = new BmError('refused', 'unsupported op');
    const edit = jest.spyOn(client, 'edit').mockRejectedValue(refusal);
    const loadRefused = jest.fn();
    const refused = jest.fn();
    const sync = new GraphSync(() => Promise.resolve(client), {
      synced: jest.fn(),
      loadRefused,
      refused,
    });
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      sync.update(withProbe, sheet);
      await settle();
      expect(sync.engineGraph).toBe(sheet);
      sync.reload(probeAfterSwitch, other);
      await settle();
      expect(sent).toEqual([
        { cmd: 'load', graph: sheet },
        { cmd: 'load', graph: other },
      ]);
      expect(edit).toHaveBeenCalledTimes(2);
      expect(refused).toHaveBeenCalledTimes(2);
      expect(loadRefused).not.toHaveBeenCalled();
      expect(sync.engineGraph).toBe(other);
    } finally {
      log.mockRestore();
    }
  });
  it('reports a refused sheet once and can load a corrected sheet', async () => {
    jest.useFakeTimers();
    try {
      const { client, sent } = fakeClient();
      const prior = graph({ n1: 'prior' });
      const bad = graph({ n1: 'bad' });
      const good = graph({ n1: 'good' });
      const reason = new BmError('bad-command', 'invalid node id');
      const refused = jest.fn();
      const sync = new GraphSync(() => Promise.resolve(client), {
        synced: jest.fn(),
        loadRefused: refused,
      });
      sync.update(prior);
      await settle();
      const load = jest.spyOn(client, 'load').mockRejectedValueOnce(reason);
      sync.reload(bad);
      await settle();
      sync.update(bad);
      await settle();
      sync.update(bad);
      await jest.advanceTimersByTimeAsync(2000);
      expect(load).toHaveBeenCalledTimes(1);
      expect(refused).toHaveBeenCalledTimes(1);
      expect(refused).toHaveBeenCalledWith(reason);
      expect(sent.map(s => s.cmd)).toEqual(['load']);
      expect(sync.engineGraph).toBe(prior);
      sync.update(good);
      await settle();
      expect(load).toHaveBeenLastCalledWith(good);
      expect(sent.map(s => s.cmd)).toEqual(['load', 'load']);
      expect(sync.engineGraph).toBe(good);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports a refused sheet load though a probe changed while it was sent', async () => {
    const { client, sent } = fakeClient();
    const sheet = graph({ n1: 'a' });
    const reason = new BmError('refused', 'unsupported op');
    let reject: (error: BmError) => void = () => undefined;
    const load = jest
      .spyOn(client, 'load')
      .mockImplementationOnce(() => new Promise<number>((_, no) => (reject = no)));
    const loadRefused = jest.fn();
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn(), loadRefused });
    sync.update(graph({ n1: 'a', '~probe~': 'x' }), sheet);
    await settle();
    sync.update(graph({ n1: 'a', '~probe~': 'y' }), sheet);
    reject(reason);
    await settle();
    expect(loadRefused).toHaveBeenCalledWith(reason);
    expect(load).toHaveBeenCalledTimes(1);
    // The probe waits for a load that succeeds
    sync.update(graph({ n1: 'a' }), sheet);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
  });

  it('sends a refused probe edit once per version of the probe', async () => {
    const { client, sent } = fakeClient();
    const original = client.edit.bind(client);
    const refused = jest.fn();
    jest
      .spyOn(client, 'edit')
      .mockImplementation(edit =>
        'addNode' in edit && edit.addNode.id === '~probe~'
          ? Promise.reject(new BmError('refused', 'unsupported op'))
          : original(edit)
      );
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn(), refused });
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      sync.update(graph({ n1: 'a', '~probe~': 'x' }), graph({ n1: 'a' }));
      await settle();
      expect(refused).toHaveBeenCalledTimes(1);
      sync.update(graph({ n1: 'a', n2: 'b', '~probe~': 'x' }), graph({ n1: 'a', n2: 'b' }));
      await settle();
      sync.update(graph({ n1: 'a', n3: 'c', '~probe~': 'x' }), graph({ n1: 'a', n3: 'c' }));
      await settle();
      expect(refused).toHaveBeenCalledTimes(1);
      expect(editsIn(sent)).toHaveLength(3);
      sync.update(graph({ n1: 'a', n3: 'c', '~probe~': 'y' }), graph({ n1: 'a', n3: 'c' }));
      await settle();
      expect(refused).toHaveBeenCalledTimes(2);
    } finally {
      log.mockRestore();
    }
  });

  it('says a sheet loaded with its probes is synced once', async () => {
    const { client, sent } = fakeClient();
    const synced = jest.fn();
    const sync = new GraphSync(() => Promise.resolve(client), { synced });
    sync.update(graph({ n1: 'a', '~probe~': 'x' }), graph({ n1: 'a' }));
    await settle();
    expect(sent.map(s => s.cmd)).toEqual(['load', 'edit']);
    expect(synced).toHaveBeenCalledTimes(1);
    expect(synced).toHaveBeenCalledWith(2);
  });

  it('sends a refused sheet edit again with the next change of the sheet', async () => {
    const { client, sent } = fakeClient();
    const original = client.edit.bind(client);
    let refuse = true;
    // The wire is refused while its source node is wrong; the user then fixes the node
    jest.spyOn(client, 'edit').mockImplementation(edit => {
      if ('connect' in edit && refuse) return Promise.reject(new BmError('refused', 'bad source'));
      return original(edit);
    });
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sheet = (unit: number): BmGraph => ({
      nodes: {
        n1: node('a'),
        n2: { type: 'op', op: 'b', params: { unit } } as BmGraph['nodes'][string],
      },
      wires: [{ from: 'n2.out', to: 'n1.in' }],
    });
    try {
      sync.update(graph({ n1: 'a', n2: 'b' }));
      await settle();
      sync.update(sheet(1));
      await settle();
      expect(sync.engineGraph?.wires ?? []).toEqual([]);
      refuse = false;
      sync.update(sheet(2));
      await settle();
      const connects = editsIn(sent).filter(e => 'connect' in e);
      expect(connects).toHaveLength(1);
      expect(sync.engineGraph?.wires).toEqual([{ from: 'n2.out', to: 'n1.in' }]);
    } finally {
      log.mockRestore();
    }
  });

  it('sends a refused removal of a sheet node again with the next change of the sheet', async () => {
    const { client, sent } = fakeClient();
    const original = client.edit.bind(client);
    let refuse = true;
    jest.spyOn(client, 'edit').mockImplementation(edit => {
      if ('removeNode' in edit && refuse)
        return Promise.reject(new BmError('refused', 'still in use'));
      return original(edit);
    });
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      sync.update(graph({ n1: 'a', n2: 'b' }));
      await settle();
      // The node is deleted: the sheet's graph no longer has it, and its removal is refused
      sync.update(graph({ n1: 'a' }));
      await settle();
      expect(sync.engineGraph?.nodes).toHaveProperty('n2');
      refuse = false;
      sync.update(graph({ n1: 'a', n3: 'c' }));
      await settle();
      const removals = editsIn(sent).filter(e => 'removeNode' in e);
      expect(removals).toHaveLength(1);
      expect(Object.keys(sync.engineGraph?.nodes ?? {}).sort()).toEqual(['n1', 'n3']);
    } finally {
      log.mockRestore();
    }
  });

  it('sends a sheet chain’s drop refused twice again with the next change of the sheet', async () => {
    const { client, sent } = fakeClient();
    const original = client.edit.bind(client);
    let refuse = true;
    jest.spyOn(client, 'edit').mockImplementation(edit => {
      if ('dropChain' in edit && refuse)
        return Promise.reject(new BmError('refused', 'still in use'));
      return original(edit);
    });
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const chain = { nodes: {}, wires: [], outputs: [] } as unknown as NonNullable<
      BmGraph['chains']
    >[string];
    try {
      sync.update({ ...graph({ n1: 'a' }), chains: { 'sha256:s': chain } });
      await settle();
      // The sheet drops its chain: refused with this change, and again with the next one
      sync.update(graph({ n1: 'a' }));
      await settle();
      sync.update(graph({ n1: 'a', n2: 'b' }));
      await settle();
      expect(sync.engineGraph?.chains).toHaveProperty(['sha256:s']);
      refuse = false;
      sync.update(graph({ n1: 'a', n2: 'b', n3: 'c' }));
      await settle();
      const drops = editsIn(sent).filter(e => 'dropChain' in e);
      expect(drops).toEqual([{ dropChain: 'sha256:s' }]);
      expect(sync.engineGraph?.chains ?? {}).toEqual({});
    } finally {
      log.mockRestore();
    }
  });

  it('sends a refused drop of a sheet chain again, and keeps a probe chain’s refused', async () => {
    const { client, sent } = fakeClient();
    const original = client.edit.bind(client);
    let refuse = true;
    jest.spyOn(client, 'edit').mockImplementation(edit => {
      if ('dropChain' in edit && refuse)
        return Promise.reject(new BmError('refused', 'still in use'));
      return original(edit);
    });
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const chain = { nodes: {}, wires: [], outputs: [] } as unknown as NonNullable<
      BmGraph['chains']
    >[string];
    const withChains = (g: BmGraph, ...hashes: string[]): BmGraph => ({
      ...g,
      chains: Object.fromEntries(hashes.map(h => [h, chain])),
    });
    try {
      const sheet = withChains(graph({ n1: 'a' }), 'sha256:s');
      sync.update(withChains(graph({ n1: 'a', '~probe~': 'x' }), 'sha256:s', 'sha256:p'), sheet);
      await settle();
      // The sheet's chain and the probe's both go: each drop is refused
      sync.update(graph({ n1: 'a' }));
      await settle();
      expect(Object.keys(sync.engineGraph?.chains ?? {}).sort()).toEqual(['sha256:p', 'sha256:s']);
      refuse = false;
      sync.update(graph({ n1: 'a', n2: 'b' }));
      await settle();
      const drops = editsIn(sent).filter(e => 'dropChain' in e);
      // The sheet's drop is sent again with the change; the probe's waits for the probe
      expect(drops).toEqual([{ dropChain: 'sha256:s' }]);
      expect(Object.keys(sync.engineGraph?.chains ?? {})).toEqual(['sha256:p']);
    } finally {
      log.mockRestore();
    }
  });

  it('is current only once the shown sheet’s load landed: node ids repeat between sheets', async () => {
    const { client } = fakeClient();
    let release: (() => void) | null = null;
    const load = client.load.bind(client);
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    expect(sync.current).toBe(false);
    sync.update(graph({ n3: 'an op' }));
    await settle();
    expect(sync.current).toBe(true);
    // Another sheet, whose Input is n3 too: its load is held
    (client as unknown as { load: (g: BmGraph) => Promise<number> }).load = async g => {
      await new Promise<void>(done => (release = done));
      return load(g);
    };
    const input = {
      nodes: { n3: { type: 'input', value: { hex: '01' } } },
      wires: [],
    } as unknown as BmGraph;
    sync.reload(input);
    // Wanted, then sent: the engine's n3 is still the op
    expect(sync.current).toBe(false);
    await settle();
    expect(sync.engineGraph?.nodes.n3).toMatchObject({ type: 'op' });
    expect(sync.current).toBe(false);
    (release as unknown as () => void)();
    await settle();
    expect(sync.engineGraph?.nodes.n3).toMatchObject({ type: 'input' });
    expect(sync.current).toBe(true);
  });

  it('names an input whose value the engine refused, until it takes one', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client } = fakeClient();
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    const input = (hex: string) =>
      ({ nodes: { n1: { type: 'input', value: { hex } } }, wires: [] }) as unknown as BmGraph;
    sync.update(input('01'));
    await settle();
    const edit = client.edit.bind(client);
    (client as unknown as { edit: (e: BmEdit) => Promise<number> }).edit = () =>
      Promise.reject(new BmError('refused', 'no'));
    sync.update(input('02'));
    await settle();
    expect(sync.inputRefused('n1', hexIs('02'))).toBe(true);
    (client as unknown as { edit: (e: BmEdit) => Promise<number> }).edit = edit;
    sync.update(input('03'));
    await settle();
    expect(sync.inputRefused('n1', hexIs('03'))).toBe(false);
    expect(warn.mock.calls).toEqual([[REFUSED_EDIT, expect.anything(), expect.any(BmError)]]);
  });

  it('counts an input as refused only for the value refused', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client } = fakeClient();
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    const input = (hex: string) =>
      ({ nodes: { n1: { type: 'input', value: { hex } } }, wires: [] }) as unknown as BmGraph;
    sync.update(input('01'));
    await settle();
    (client as unknown as { edit: (e: BmEdit) => Promise<number> }).edit = () =>
      Promise.reject(new BmError('refused', 'no'));
    sync.update(input('02'));
    await settle();
    // The next value is held on its way: the refusal is the one before's
    (client as unknown as { edit: (e: BmEdit) => Promise<number> }).edit = () =>
      new Promise<number>(() => undefined);
    sync.update(input('03'));
    await settle();
    expect(sync.inputRefused('n1', hexIs('02'))).toBe(true);
    expect(sync.inputRefused('n1', hexIs('03'))).toBe(false);
    expect(warn.mock.calls).toEqual([[REFUSED_EDIT, expect.anything(), expect.any(BmError)]]);
  });

  it('drops the refusal of an edit of a sheet no longer shown', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client } = fakeClient();
    const sync = new GraphSync(() => Promise.resolve(client), { synced: jest.fn() });
    const input = (hex: string) =>
      ({ nodes: { n1: { type: 'input', value: { hex } } }, wires: [] }) as unknown as BmGraph;
    sync.update(input('01'));
    await settle();
    let refuse: (() => void) | null = null;
    (client as unknown as { edit: (e: BmEdit) => Promise<number> }).edit = () =>
      new Promise<number>((_, reject) => (refuse = () => reject(new BmError('refused', 'no'))));
    sync.update(input('02'));
    await settle();
    // Another sheet, whose Input is n1 too and wants the same value, shown while the edit is sent
    sync.reload(input('02'));
    (refuse as unknown as () => void)();
    await settle();
    expect(sync.inputRefused('n1', hexIs('02'))).toBe(false);
    expect(warn.mock.calls).toEqual([[REFUSED_EDIT, expect.anything(), expect.any(BmError)]]);
  });
});
