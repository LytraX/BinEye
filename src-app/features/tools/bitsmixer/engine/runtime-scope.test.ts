import { setStep, useChainStep } from '@/bitsmixer/stores/chain-step';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import '@i18n';
import { chainsOf, hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import type { BmClientEvent, BmNodeStatus } from '@shared/tools/bitsmixer/client/types';
import { fromManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { inRun, useEngineStore } from '@/bitsmixer/stores/engine-store';
import { finishTreeBytes } from '@/bitsmixer/stores/history';
import { usePinDrafts, versionViewKey } from '@/bitsmixer/stores/pin-drafts';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { listDefaultId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { missingInput } from '@/bitsmixer/stores/ports';
import {
  chainInputHasValue,
  chainInputOrigin,
  chainInputSource,
  nodeOfEnginePath,
  engineScope,
  goTo,
  openAlone,
  openInstance,
  pageStateKey,
  useOpenChain,
} from '@/bitsmixer/stores/open-chain';
import { writeDetected } from '@/bitsmixer/features/text/use-auto-encoding';
import type { BmGraph } from '@shared/tools/bitsmixer/client/types';
import { keptResults } from './kept-results';
import { runtime } from './runtime';
import { scopeGraph } from './scope-graph';
import { shownErrorNode } from './scoped-client';
import { withProbes } from './probes';
import { chainErrorText } from '@shared/tools/bitsmixer/chain-path';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { i18n } from '@i18n';
import * as system from '@utils/system';
import * as vs from '@/bitsmixer/features/document/vscode-host';

/** The engine client's status calls, each answered when the test says */
const statusCalls: { nodes?: string[]; answer: (s: Record<string, BmNodeStatus>) => void }[] = [];
const mockClient = {
  on: jest.fn(),
  checkpoint: jest.fn(),
  generation: 1,
  load: () => Promise.resolve(1),
  edit: () => Promise.resolve(1),
  editAll: () => Promise.resolve(1),
  cancelNode: () => Promise.resolve(),
  enforceCancels: () => undefined,
  cancelReads: () => undefined,
  stats: () => Promise.resolve({}),
  request: () => ({ result: new Promise(() => undefined), cancel: () => undefined }),
  writeValue: jest.fn(),
  status: (nodes?: string[]) =>
    new Promise(ok => {
      statusCalls.push({
        nodes,
        answer: s => ok({ generation: 1, nodes: s }),
      });
    }),
};
jest.mock('./engine-client', () => ({
  engineClient: () => Promise.resolve(mockClient),
  isEngineOffline: () => false,
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { host: 'vscode', docId: 'test-doc' },
}));
jest.mock('@/bitsmixer/features/document/vscode-host', () => ({ request: jest.fn() }));

const xy = (x = 0, y = 0) => ({ x, y });
const edge = (from: string, to: string, port = 'out', receiver = 'in') => ({
  from: { node: from, port },
  to: { node: to, port: receiver },
});
const chainId = (n: number) => `ch-${n.toString(16).padStart(32, '0')}`;
const instance = (d: ChainDoc, id: string) => ({
  id,
  type: 'chain' as const,
  chain: d.id,
  hash: d.hash,
  params: {},
  ...xy(),
});

function definition(
  n: number,
  inner: ChainDoc['sheet']['nodes'],
  edges: ChainDoc['sheet']['edges']
) {
  const d: ChainDoc = {
    id: chainId(n),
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
          type: 'chainInput',
          port: 'i1',
          name: 'In',
          order: 0,
          valueType: 'bytes',
          ...xy(),
        },
        ...inner,
        {
          id: 'c2',
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'bytes',
          ...xy(),
        },
      ],
      edges,
    },
    sources: [],
    view: { zoom: 1, pan: xy() },
  };
  return { ...d, hash: hashChain(d) };
}

const rev = {
  id: 'rev',
  type: 'op' as const,
  op: 'bytes.order.reverse',
  params: { unit: 1 },
  ...xy(),
};
const text = {
  id: 'tv',
  type: 'monitor' as const,
  monitorType: 'text',
  width: 300,
  height: 100,
  encoding: 'auto',
  ...xy(),
};
const tree = {
  id: 'tr',
  type: 'monitor' as const,
  monitorType: 'tree',
  kindVersion: 1,
  width: 300,
  height: 200,
  pins: [],
  ...xy(),
};
const json = { id: 'js', type: 'op' as const, op: 'parse.json.parse', params: {}, ...xy() };
const inner = definition(
  1,
  [rev, text, json, tree],
  [edge('c1', 'rev'), edge('rev', 'c2'), edge('rev', 'tv'), edge('rev', 'js'), edge('js', 'tr')]
);
const outer = definition(
  2,
  [instance(inner, 'part'), instance(inner, 'n5')],
  [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1')]
);
const pack = definition(
  12,
  [
    {
      ...xy(),
      id: 'pack',
      type: 'tree',
      width: 400,
      height: 200,
      kindVersion: 1,
      treeVersion: 1,
      outline: [
        { id: 'root', kind: 'object', parent: null },
        {
          id: 'payload',
          kind: 'text',
          parent: 'root',
          name: 'payload',
          value: '',
          wiredValue: true,
          bytesPending: { role: 'value', token: 'payload-bytes' },
        },
      ],
    },
    { ...xy(), id: 'format', type: 'op', op: 'format.json.format', params: {} },
  ],
  [edge('c1', 'pack', 'out', 'payload:value'), edge('pack', 'format'), edge('format', 'c2')]
);

/**
 * Chain inputs with each kind of default: `c1` text (a scalar), `c3` a list of texts, `c4` none;
 * each into an inner node
 */
const defaults = (() => {
  const d = definition(
    3,
    [
      {
        id: 'c3',
        type: 'chainInput',
        port: 'i2',
        name: 'Lines',
        order: 1,
        valueType: 'list<text>',
        default: { form: 'list', value: 'a\nb\n' },
        ...xy(),
      },
      {
        id: 'c4',
        type: 'chainInput',
        port: 'i3',
        name: 'None',
        order: 2,
        valueType: 'bytes',
        ...xy(),
      },
      { ...rev, id: 'r1' },
      { ...rev, id: 'r4' },
      { ...text, id: 't3' },
    ] as ChainDoc['sheet']['nodes'],
    [edge('c1', 'r1'), edge('r1', 'c2'), edge('c3', 't3'), edge('c4', 'r4')]
  );
  const body = {
    ...d,
    inputs: [...d.inputs, { port: 'i2', node: 'c3' }, { port: 'i3', node: 'c4' }],
    sheet: {
      ...d.sheet,
      nodes: d.sheet.nodes.map(n =>
        n.id === 'c1' ? { ...n, valueType: 'text', default: { form: 'text', value: 'hi' } } : n
      ),
    },
  } as ChainDoc;
  return { ...body, hash: hashChain(body) };
})();
/** A chain holding `defaults` with its ports unwired: two levels down */
const holder = definition(4, [instance(defaults, 'dd')], []);

const seek = (() => {
  const d = definition(8, [rev], [edge('c1', 'rev'), edge('rev', 'c2')]);
  const body: ChainDoc = {
    ...d,
    sheet: {
      ...d.sheet,
      nodes: d.sheet.nodes.map(n =>
        n.id === 'c1' ? { ...n, default: { form: 'hex', value: '000102030405060708090a' } } : n
      ),
    },
  };
  return { ...body, hash: hashChain(body) };
})();

/** A Chain input with a default into an XOR, whose key is the chain's too, and into a Reverse */
const keyed = (() => {
  const d = definition(
    13,
    [rev, { ...xy(), id: 'x', type: 'op', op: 'bits.logic.xor', params: { key: { hex: '01' } } }],
    [edge('c1', 'rev'), edge('c1', 'x'), edge('x', 'c2')]
  );
  const body: ChainDoc = {
    ...d,
    params: [{ id: 'p1', name: 'Key', targets: [{ node: 'x', param: 'key' }] }],
    sheet: {
      ...d.sheet,
      nodes: d.sheet.nodes.map(n =>
        n.id === 'c1' ? { ...n, default: { form: 'hex', value: '0001' } } : n
      ),
    },
  };
  return { ...body, hash: hashChain(body) };
})();
/** Its own port gives the key of the one inside */
const keyedHolder = definition(14, [instance(keyed, 'kk')], [edge('c1', 'kk', 'out', 'p1')]);

beforeAll(async () => {
  const manifest = {
    tool: 'bitsmixer',
    version: 1,
    id: 'doc-' + '2'.repeat(32),
    sources: [],
    sheets: [
      {
        id: 'sheet-1',
        displayName: 'Sheet 1',
        zoom: 1,
        pan: xy(),
        nodes: [
          instance(outer, 'n5'),
          { ...rev, id: 'rev' },
          json,
          tree,
          instance(defaults, 'nd'),
          instance(holder, 'nh'),
          instance(seek, 'seek'),
          instance(pack, 'firstPack'),
          instance(pack, 'secondPack'),
          instance(keyed, 'kd'),
          instance(keyedHolder, 'kh'),
        ],
        edges: [edge('rev', 'js'), edge('js', 'tr')],
      },
    ],
    chains: [outer, inner, defaults, holder, seek, pack, keyed, keyedHolder],
  } as unknown as ManifestDoc;
  const read = fromManifest(manifest);
  useChainsStore.getState().loadRead(chainsOf(manifest.chains));
  useSheetsStore.getState().loadAll(read.sheets, read.activeSheet);
  jest.spyOn(runtime, 'refreshAll');
  runtime.start();
  for (let i = 0; i < 20; i++) await Promise.resolve();
});

test('an operation status naming a failed File input makes that link reloadable', () => {
  goTo(0);
  const sheet = useSheetStore.getState();
  const sources = useSourceStore.getState();
  const source = sources.newId();
  const file = sheet.addNode({ kind: 'file' }, xy());
  sources.put(source, {
    ref: {
      id: source,
      kind: 'file',
      kindVersion: 1,
      mode: 'linked',
      name: 'snapshot.zip',
      follow: 'snapshot',
      fingerprint: { size: 20 << 20, mtime: null, quick: '', content: null },
    },
    value: { file: 'opened' },
    size: 20 << 20,
    state: 'ready',
  });
  sheet.setSource(file, source);
  try {
    const notify = mockClient.on.mock.calls[0][0];
    const error = { key: 'engine.errors.ioError', values: {}, node: file };
    notify({ type: 'status', generation: 1, nodes: { rev: { state: 'error', error } } });
    expect(useSourceStore.getState().sources[source]).toMatchObject({
      state: 'changed',
      value: null,
    });
  } finally {
    sheet.removeNode(file);
    sources.remove(source);
  }
});

test.each([false, true])('marks both links to a failed snapshot (first deleted: %s)', deleted => {
  goTo(0);
  const sheet = useSheetStore.getState();
  const sources = useSourceStore.getState();
  const addFile = (fileStamp: string | undefined, file: string, path?: string) => {
    const source = sources.newId();
    const node = sheet.addNode({ kind: 'file' }, xy());
    sources.put(source, {
      ref: {
        id: source,
        kind: 'file',
        kindVersion: 1,
        mode: 'linked',
        name: 'snapshot.zip',
        follow: 'snapshot',
        fingerprint: { size: 20 << 20, mtime: null, quick: '', content: null },
      },
      fileStamp,
      resolvedPath: path,
      value: { file },
      size: 20 << 20,
      state: 'ready',
    });
    sheet.setSource(node, source);
    return { source, node };
  };
  const first = addFile('old-snapshot', 'f1');
  const second = addFile('old-snapshot', 'f2', '/same/snapshot.zip');
  const samePath = addFile(undefined, 'f3', '/same/snapshot.zip');
  const other = addFile('other-snapshot', 'f4', '/other/snapshot.zip');
  const repicked = addFile('new-snapshot', 'f5', '/same/snapshot.zip');
  const remove = ({ source, node }: ReturnType<typeof addFile>) => {
    sheet.removeNode(node);
    sources.remove(source);
  };
  try {
    if (deleted) remove(first);
    const notify = mockClient.on.mock.calls[0][0];
    const error = {
      key: 'engine.errors.ioError',
      values: { what: 'reading an input', fileStamp: 'old-snapshot' },
      node: first.node,
    };
    notify({ type: 'status', generation: 1, nodes: { rev: { state: 'error', error } } });
    for (const { source } of deleted ? [second, samePath] : [first, second, samePath]) {
      expect(useSourceStore.getState().sources[source]).toMatchObject({
        state: 'changed',
        value: null,
      });
    }
    expect(useSourceStore.getState().sources[other.source].state).toBe('ready');
    expect(useSourceStore.getState().sources[repicked.source]).toMatchObject({
      state: 'ready',
      value: { file: 'f5' },
    });
  } finally {
    if (!deleted) remove(first);
    [second, samePath, other, repicked].forEach(remove);
  }
});

/** The inner chain's version as the document holds it (the reader repairs a fixture's hash) */
const innerHash = () =>
  (useChainsStore.getState().versions.find(v => v.id === inner.id) as ChainDoc).hash;

/** Every promise that can settle, a task that strips' answers can wait for, and what it settles */
const ticks = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise(r => setTimeout(r, 0));
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

test('three finished VS Code strips wait for one stat pass and leave missing links alone', async () => {
  goTo(0);
  const sheet = useSheetStore.getState();
  const sources = useSourceStore.getState();
  const ids = Array.from({ length: 3 }, () => sheet.addNode({ kind: 'input' }, xy()));
  const size = 20 << 20;
  const links = (['ready', 'missing'] as const).map(state => {
    const id = sources.newId();
    sources.put(id, {
      ref: {
        id,
        kind: 'file',
        kindVersion: 1,
        mode: 'linked',
        name: id + '.zip',
        follow: 'snapshot',
        fingerprint: { size, mtime: null, quick: null, content: null },
      },
      resolvedPath: '/files/' + id + '.zip',
      state,
      size,
      value: state === 'ready' ? { file: id } : null,
    });
    return id;
  });
  await ticks();
  const host = jest.replaceProperty(system, 'isVSCode', true);
  const request = jest.spyOn(mockClient, 'request').mockReturnValue({
    result: Promise.resolve({ bytes: Uint8Array.of(1), size: 1, state: 'done' }),
    cancel: () => undefined,
  });
  let finishStat!: (result: Record<string, unknown>) => void;
  const stat = new Promise<Record<string, unknown>>(resolve => {
    finishStat = resolve;
  });
  const statRequest = jest
    .mocked(vs.request)
    .mockImplementation(req => (req.op === 'stat' ? stat : Promise.resolve({ state: 'missing' })));
  try {
    for (const id of ids) runtime.refreshStrip(id);
    await ticks();
    expect(request).toHaveBeenCalledTimes(3);
    expect(ids.every(id => !useEngineStore.getState().results[id])).toBe(true);
    finishStat({ exists: true, size: size + 1 });
    await ticks();
    expect(statRequest.mock.calls.map(([r]) => r.op)).toEqual(['stat']);
    expect(useSourceStore.getState().sources[links[0]].state).toBe('changed');
    expect(useSourceStore.getState().sources[links[1]].state).toBe('missing');
    expect(ids.every(id => useEngineStore.getState().results[id]?.state === 'done')).toBe(true);
  } finally {
    finishStat({ exists: true, size });
    await ticks();
    statRequest.mockReset();
    request.mockRestore();
    host.restore();
    ids.forEach(id => sheet.removeNode(id));
    links.forEach(id => sources.remove(id));
  }
});

// Every status call answered, so the next test starts with none under way
afterEach(async () => {
  for (let k = 0; k < 5; k++) {
    for (const c of statusCalls.splice(0)) c.answer({});
    await ticks();
  }
});

it('projects a Text view inside an instance with its version’s page state', () => {
  goTo(0);
  openInstance('n5');
  openInstance('part');
  expect(pageStateKey('tv')).toBe(versionViewKey(innerHash(), 'tv'));
  // Auto's encoding found for the view inside the instance: its line index is in the engine's form
  usePinDrafts.getState().setDetected(pageStateKey('tv'), 'utf-8');
  const graph = scopeGraph(engineScope());
  expect(Object.keys(graph.chains?.[innerHash()]?.nodes ?? {})).toContain('tv~lines');
  // A tab node of the same id shares none of it
  expect(usePinDrafts.getState().detected.tv).toBeUndefined();
  usePinDrafts.getState().setDetected(pageStateKey('tv'), null);
  goTo(0);
});

it('keeps detection per value when the same Tree definition is opened from either instance', () => {
  goTo(0);
  const graph = () => scopeGraph(engineScope());
  const template = () =>
    Object.values(graph().chains ?? {}).find(chain => chain.nodes.pack)?.nodes.pack;
  for (const [id, bytes] of [
    ['firstPack', 'text'],
    ['secondPack', 'base64'],
  ] as const) {
    expect(openInstance(id)).toBe(true);
    finishTreeBytes('pack', 'payload-bytes', bytes);
    expect(template()).toMatchObject({
      params: { template: expect.stringContaining('"bytes":"detect"') },
    });
    goTo(0);
    expect(template()).toMatchObject({
      params: { template: expect.stringContaining('"bytes":"detect"') },
    });
  }
});

it('projects a copy’s probe inside an instance, never on a tab Tree of the same id', async () => {
  goTo(0);
  openInstance('n5');
  openInstance('part');
  usePinDrafts.getState().setProbe(pageStateKey('tr'), { path: '$.a', first: false, seq: 1 });
  const graph = scopeGraph(engineScope());
  expect(graph.chains?.[innerHash()]?.nodes['tr~copy']).toMatchObject({ op: 'record.path.bytes' });
  expect(graph.nodes['tr~copy']).toBeUndefined();
  // What the copy waits for: the probe in the engine's nodes the shown sheet names
  await ticks();
  expect(runtime.engineParams('tr~copy')).toMatchObject({ path: '$.a' });
  // A built record's copy: a Query with the pin's path
  usePinDrafts
    .getState()
    .setProbe(pageStateKey('tr'), { path: '$.a', first: true, seq: 2, query: true });
  expect(scopeGraph(engineScope()).chains?.[innerHash()]?.nodes['tr~copy']).toMatchObject({
    op: 'record.path.query',
    params: { expression: '$.a' },
  });
  usePinDrafts.getState().setProbe(pageStateKey('tr'), null);
  goTo(0);
});

it('keeps a version’s view when its level is left: no reload, the tab’s statuses asked', async () => {
  goTo(0);
  openInstance('n5');
  openInstance('part');
  await ticks();
  usePinDrafts.getState().setStep(pageStateKey('tv'), 2);
  usePinDrafts.getState().setDetected(pageStateKey('tv'), 'utf-8');
  await ticks();
  for (const c of statusCalls.splice(0)) c.answer({});
  await ticks();
  const loads = jest.spyOn(mockClient, 'load');
  goTo(0);
  await ticks();
  // The tab's graph holds the version as the engine has it: the view's ops are still there
  const graph = scopeGraph(engineScope());
  expect(Object.keys(graph.chains?.[innerHash()]?.nodes ?? {})).toContain('tv~lines');
  expect(loads).not.toHaveBeenCalled();
  expect(statusCalls.some(c => c.nodes === undefined)).toBe(true);
  loads.mockRestore();
  usePinDrafts.getState().setDetected(versionViewKey(innerHash(), 'tv'), null);
});

it('keeps a definition opened on its own apart from a tab node of the same id', () => {
  goTo(0);
  openAlone({ id: inner.id, hash: innerHash() });
  expect(pageStateKey('tv')).toBe(versionViewKey(innerHash(), 'tv'));
  usePinDrafts.getState().setDetected(pageStateKey('tv'), 'utf-16le');
  const graph = scopeGraph(engineScope());
  expect(graph.nodes['tv~lines']).toBeDefined();
  goTo(0);
  // The tab's own Tree and node ids see nothing of it
  expect(usePinDrafts.getState().detected.tv).toBeUndefined();
  usePinDrafts.getState().setDetected(versionViewKey(innerHash(), 'tv'), null);
});

it('asks for the tab statuses once when an instance is left', async () => {
  goTo(0);
  openInstance('n5');
  await ticks();
  for (const c of statusCalls.splice(0)) c.answer({});
  await ticks();
  goTo(0);
  await ticks();
  expect(statusCalls.some(c => c.nodes === undefined)).toBe(true);
});

it('asks again for the new level when the level changes while statuses are asked', async () => {
  goTo(0);
  openInstance('n5');
  await ticks();
  // The first ask, still unanswered; the level changes meanwhile
  const pending = statusCalls.filter(c => c.nodes?.some(n => n.startsWith('n5/')));
  expect(pending.length).toBeGreaterThan(0);
  statusCalls.length = 0;
  openInstance('part');
  for (const c of pending) c.answer({});
  await ticks();
  expect(statusCalls.some(c => c.nodes?.every(n => n.startsWith('n5/part/')))).toBe(true);
  for (const c of statusCalls) c.answer({});
  goTo(0);
});

it('keeps a cancelled tab node cancelled when an instance is opened and left', async () => {
  goTo(0);
  useEngineStore.getState().setCancelled(['rev'], true);
  openInstance('n5');
  await ticks();
  expect(useEngineStore.getState().cancelled.rev).toBeUndefined();
  goTo(0);
  await ticks();
  expect(useEngineStore.getState().cancelled.rev).toBe(true);
  expect(useEngineStore.getState().status.rev?.state).toBe('cancelled');
  useEngineStore.getState().setCancelled(['rev'], false);
});

it('clears cancellations on a document load with the same sheet and node IDs', async () => {
  goTo(0);
  const { nodes, edges, viewport, hideSpeedNotes, frames } = useSheetStore.getState();
  const sheet = {
    id: 'sheet-1',
    displayName: 'Sheet 1',
    nodes,
    edges,
    viewport,
    hideSpeedNotes,
    frames,
  };
  runtime.cancel('n5');
  openInstance('n5');
  await ticks();
  useSheetsStore.getState().loadAll([sheet], sheet.id);
  await ticks();
  expect(useEngineStore.getState().cancelled.n5).toBeUndefined();
  expect(useEngineStore.getState().status.n5?.state).not.toBe('cancelled');
});

it('refreshes an unchanged graph when the document is reopened', async () => {
  const { nodes, edges, viewport, hideSpeedNotes, frames } = useSheetStore.getState();
  const original = {
    id: 'sheet-1',
    displayName: 'Sheet 1',
    nodes,
    edges,
    viewport,
    hideSpeedNotes,
    frames,
  };
  const identical = { ...original, nodes: nodes.filter(n => n.id === 'rev'), edges: [] };
  useSheetsStore.getState().loadAll([identical], identical.id);
  await ticks();
  const loads = jest.spyOn(mockClient, 'load');
  const refresh = jest.spyOn(runtime, 'refreshAll').mockClear();
  try {
    statusCalls.splice(0).forEach(call => call.answer({}));
    runtime.cancel('rev');
    useSheetsStore.getState().loadAll([identical], identical.id);
    await ticks();
    expect(loads).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
    expect(statusCalls.some(call => call.nodes === undefined)).toBe(true);
    expect(useEngineStore.getState().cancelled.rev).toBeUndefined();
  } finally {
    loads.mockRestore();
    useSheetsStore.getState().loadAll([original], original.id);
    await ticks();
  }
});

it('keeps Run in effect across level changes and clears descendants when an instance runs', async () => {
  goTo(0);
  runtime.cancel('rev');
  openInstance('n5');
  await ticks();
  goTo(0);
  expect(useEngineStore.getState().cancelled.rev).toBe(true);
  runtime.run('rev');
  openInstance('n5');
  openInstance('part');
  runtime.cancel('rev');
  goTo(0);
  runtime.run('n5');
  openInstance('n5');
  openInstance('part');
  expect(useEngineStore.getState().cancelled.rev).toBeUndefined();
  goTo(0);
  expect(useEngineStore.getState().cancelled.rev).toBeUndefined();
});

it('drops parked inner cancellations after an upstream edit', async () => {
  goTo(0);
  const sheet = useSheetStore.getState();
  const input = { node: 'n5', port: 'i1' };
  const number = sheet.addNode({ kind: 'input.number' }, xy());
  const bytes = sheet.addNode({ kind: 'op', op: 'bridge.number.write' }, xy());
  const wire = (from: string, to: typeof input) =>
    expect(sheet.connect({ node: from, port: 'out' }, to)).toBe(true);
  wire(number, { node: bytes, port: 'in' });
  wire(bytes, { node: 'rev', port: 'in' });
  wire('rev', input);
  openInstance('n5');
  openInstance('part');
  runtime.cancel('rev');
  goTo(0);
  useSheetStore.getState().setParam('rev', 'unit', 4);
  await ticks();
  openInstance('n5');
  openInstance('part');
  expect(useEngineStore.getState().cancelled.rev).toBeUndefined();
  goTo(0);
  useSheetStore.getState().disconnect(input);
  for (const id of [number, bytes]) useSheetStore.getState().removeNode(id);
});

it('keeps an inner cancellation through text detection and clears it when its own input changes', async () => {
  goTo(0);
  openInstance('n5');
  openInstance('part');
  runtime.cancel('rev');
  const key = pageStateKey('tv');
  usePinDrafts.getState().setDetected(key, 'utf-16le');
  await ticks();
  expect(useEngineStore.getState().cancelled.rev).toBe(true);
  useSheetStore.getState().disconnect({ node: 'rev', port: 'in' });
  await ticks();
  expect(useEngineStore.getState().cancelled.rev).toBeUndefined();
  expect(
    useSheetStore.getState().connect({ node: 'c1', port: 'out' }, { node: 'rev', port: 'in' })
  ).toBe(true);
  usePinDrafts.getState().setDetected(key, null);
  goTo(0);
});

it('keeps a parked cancellation while a deeper Text view steps', async () => {
  goTo(0);
  openInstance('n5');
  runtime.cancel('n5');
  openInstance('part');
  const key = pageStateKey('tv');
  usePinDrafts.getState().setStep(key, 2);
  await ticks();
  goTo(1);
  expect(useEngineStore.getState().cancelled.n5).toBe(true);
  runtime.run('n5');
  usePinDrafts.getState().setStep(key, 0);
  goTo(0);
});

it('clears a parked tab cancellation when an upstream instance changes version', async () => {
  goTo(0);
  const edgeIn = { node: 'rev', port: 'in' };
  expect(useSheetStore.getState().connect({ node: 'n5', port: 'o1' }, edgeIn)).toBe(true);
  runtime.cancel('rev');
  openInstance('n5');
  openInstance('part');
  const unit = useSheetStore.getState().nodes.find(n => n.id === 'rev');
  const before = unit?.kind === 'op' ? unit.params?.unit : 1;
  useSheetStore.getState().setParam('rev', 'unit', 6);
  await ticks();
  goTo(0);
  expect(useEngineStore.getState().cancelled.rev).toBeUndefined();
  useSheetStore.getState().disconnect(edgeIn);
  openInstance('n5');
  openInstance('part');
  useSheetStore.getState().setParam('rev', 'unit', before ?? 1);
  goTo(0);
});

function withErrorWords(key: string, words: string, run: () => void) {
  const resource = 'tools.bitsmixer.' + key;
  const previous = i18n.getResource('en', 'translation', resource);
  i18n.addResource('en', 'translation', resource, words);
  try {
    run();
  } finally {
    if (previous === undefined) {
      const errors = i18n.getResource('en', 'translation', 'tools.bitsmixer.engine.errors');
      delete errors[key.split('.').at(-1) as string];
    } else {
      i18n.addResource('en', 'translation', resource, previous);
    }
  }
}

it('names the nested chain from the engine scope when the shown sheet has the same root ID', () => {
  goTo(0);
  openInstance('n5');
  withErrorWords(
    'engine.errors.chainNoItem',
    '{{node}} has no item {{item}}: its list has {{items}}',
    () => {
      expect(
        chainErrorText(useSheetStore.getState(), 'part', {
          key: 'engine.errors.chainNoItem',
          node: 'part',
          values: { node: 'n5/part', item: '3', items: '1' },
        })
      ).toBe('Chain 2 › Chain 1 has no item 3: its list has 1');
    }
  );
  goTo(0);
});

it('names the refusing instance in the sheet or in its owning definition', () => {
  goTo(0);
  const key = 'engine.errors.repeatNeverFails';
  const def = useChainsStore.getState().versions.find(v => v.id === outer.id)?.hash as string;
  withErrorWords(key, '{{node}} accepts any input, so it never fails', () => {
    expect(errorText({ key, values: { node: 'n5' } })).toBe(
      'Chain 2 accepts any input, so it never fails'
    );
    expect(errorText({ key, values: { node: 'n5', in: def } })).toBe(
      'Chain 1 accepts any input, so it never fails'
    );
  });
});

it('refreshes the cancelled result strip when its done status arrives', async () => {
  goTo(0);
  openInstance('seek');
  await ticks();
  runtime.cancel('rev');
  const bytes = Uint8Array.of(10, 9);
  const request = jest.spyOn(mockClient, 'request').mockReturnValueOnce({
    result: Promise.resolve({ bytes, offset: 0, size: 2, state: 'done' }),
    cancel: () => undefined,
  });
  try {
    const pending = statusCalls.find(call => call.nodes?.includes('seek/rev'));
    expect(pending).toBeDefined();
    pending?.answer({ 'seek/rev': { state: 'done' } });
    await ticks();
    expect(useEngineStore.getState().cancelled.rev).toBeUndefined();
    expect(useEngineStore.getState().results.rev).toMatchObject({ head: bytes, state: 'done' });
  } finally {
    request.mockRestore();
    goTo(0);
  }
});

it('leaves no read of a cancelled op at work, whoever asked, until Run', async () => {
  goTo(0);
  openInstance('seek');
  await ticks();
  const cancel = jest.fn();
  const request = jest
    .spyOn(mockClient, 'request')
    .mockImplementation(() => ({ result: new Promise(() => undefined), cancel }));
  const asked = () =>
    (request.mock.calls as unknown[][]).filter(([, port]) => port === 'facts').length;
  try {
    const client = await runtime.ensureClient();
    const ask = (size: number) =>
      client.request('rev', 'facts', 0, size).result.catch(() => undefined);
    void ask(100);
    expect(asked()).toBe(1);
    cancel.mockClear();
    runtime.cancel('rev');
    expect(cancel).toHaveBeenCalled();
    void ask(50);
    await ticks();
    expect(asked()).toBe(1);
    runtime.run('rev');
    expect(asked()).toBe(3);
  } finally {
    request.mockRestore();
    goTo(0);
  }
});

it('keeps and clamps the stepper count from inner status replies', async () => {
  goTo(0);
  useSheetStore.getState().setRepeat(['n5'], { until: 'count', max: 3 });
  openInstance('n5');
  const answer = async (s: BmNodeStatus) => {
    runtime.refreshAll();
    await ticks();
    const ask = statusCalls.find(call => call.nodes?.includes('n5'));
    expect(ask).toBeDefined();
    if (ask) statusCalls.splice(statusCalls.indexOf(ask), 1);
    ask?.answer({ n5: s });
    await ticks();
  };
  await answer({ state: 'running', lift: { items: 5, done: 1 } });
  setStep({ item: 5 });
  await answer({ state: 'running' });
  expect(useChainStep.getState()).toMatchObject({ item: 5, items: 5 });
  await answer({ state: 'done', lift: { items: 3, done: 3 } });
  expect(useChainStep.getState()).toMatchObject({ item: 3, items: 3 });
  await answer({
    state: 'error',
    error: { key: 'engine.errors.chainNoItem', values: { items: '1', item: '3' } },
  });
  expect(useChainStep.getState()).toMatchObject({ item: 1, items: 1 });
  goTo(0);
  useSheetStore.getState().setRepeat(['n5'], null);
});

it('keeps a failed third pass selected when status reports two successful passes', async () => {
  goTo(0);
  useSheetStore.getState().setRepeat(['n5'], { until: 'count', max: 3 });
  await ticks();
  openInstance('n5');
  setStep({ pass: 3 });
  await ticks();
  const ask = statusCalls.find(call => call.nodes?.includes('n5'));
  expect(ask).toBeDefined();
  ask?.answer({
    n5: { state: 'error', repeat: { on: true, last: 2, passes: 3, list: [] } },
  } as Record<string, BmNodeStatus>);
  await ticks();
  expect(useChainStep.getState()).toMatchObject({ pass: 3, passes: 3 });
  // A save of a node inside writes the value its views show: the instance's own node, of that pass
  const client = await runtime.ensureClient();
  await client.writeValue('rev', undefined, 0, 9, { file: 'f1', at: 0 }, { priority: 2 });
  const asked = ['n5/rev', undefined, 0, 9, { file: 'f1', at: 0 }, { priority: 2, pass: 3 }];
  expect(mockClient.writeValue.mock.calls).toEqual([asked]);
  goTo(0);
  useSheetStore.getState().setRepeat(['n5'], null);
});

it('runs a cancelled inner node again after an edit upstream, never a tab node of its id', async () => {
  goTo(0);
  useEngineStore.getState().setCancelled(['rev'], true);
  openInstance('n5');
  openInstance('part');
  await ticks();
  // Inside: the inner rev cancelled; an edit of rev runs it again
  useEngineStore.getState().setCancelled(['rev'], true);
  useSheetStore.getState().setParam('rev', 'unit', 2);
  await ticks();
  expect(useEngineStore.getState().cancelled.rev).toBeUndefined();
  for (const c of statusCalls) c.answer({});
  goTo(0);
});

describe('an unwired Chain input inside an instance', () => {
  // The document's versions: the reader may repair a fixture's hash
  const holderOf = (id: string) =>
    useChainsStore.getState().versions.find(v => v.id === id) as ChainDoc;
  it.each([
    ['one level', ['nd'], 'nd/'],
    ['two levels', ['nh', 'dd'], 'nh/dd/'],
  ])('reads its default, else nothing, %s down', (_, path, prefix) => {
    goTo(0);
    for (const id of path) expect(openInstance(id)).toBe(true);
    expect(holderOf(holder.id)).toBeDefined();
    // A scalar default: the boundary itself; a list default: its producer
    expect(chainInputSource('c1')).toEqual({
      end: { node: prefix + 'c1', port: 'out' },
      ownDefault: true,
    });
    const input = useSheetStore.getState().nodes.find(n => n.id === 'c1');
    expect(input?.kind === 'chainInput' && chainInputOrigin(input.raw)).toBe('instanceDefault');
    expect(chainInputSource('c3')).toEqual({
      end: { node: prefix + listDefaultId('c3'), port: 'out' },
      ownDefault: true,
    });
    // Neither: nothing, and what it feeds says "no input"
    expect(chainInputSource('c4')).toEqual({ none: true });
    const sheet = useSheetStore.getState();
    expect(missingInput(sheet, 'c4')).not.toBeNull();
    expect(missingInput(sheet, 'r4')).not.toBeNull();
    expect(missingInput(sheet, 'r1')).toBeNull();
    expect(missingInput(sheet, 't3')).toBeNull();
    goTo(0);
    // On the tab, no level: nothing of it applies
    expect(chainInputSource('c1')).toBeNull();
  });

  it('names an inner error by the shown node, and a node outside by its own title', async () => {
    goTo(0);
    openInstance('nd');
    await ticks();
    const reject = (node: string) => () => ({
      result: Promise.reject(
        new BmError('op-error', 'failed', { key: 'engine.errors.ioError', node })
      ),
      cancel: () => undefined,
    });
    const request = jest.spyOn(mockClient, 'request').mockImplementation(reject('nd/r1'));
    runtime.refreshStrip('r1');
    await ticks();
    expect(useEngineStore.getState().results.r1?.error?.node).toBe('r1');
    request.mockImplementation(reject('rev'));
    runtime.refreshStrip('r1');
    await ticks();
    const outside = useEngineStore.getState().results.r1?.error?.node as string;
    expect(outside).toBe('/rev');
    // Named from the level that holds it: the tab's Reverse
    expect(nodeOfEnginePath(outside.slice(1))?.id).toBe('rev');
    expect(shownErrorNode('nd/', 'nd/r1')).toBe('r1');
    request.mockRestore();
    goTo(0);
  });
});

describe('an instance with a wire that brings nothing', () => {
  it.each([
    ['its input', 'kd', 'i1', ['kd'], { c1: true, x: 'in', rev: 'in' }],
    ['its promoted Key', 'kd', 'p1', ['kd'], { c1: false, x: 'key', rev: null }],
    ['the Key of the one inside', 'kh', 'i1', ['kh', 'kk'], { c1: false, x: 'key', rev: null }],
  ])('opened: %s has neither the default nor the typed value', (_, node, port, path, wanted) => {
    goTo(0);
    const store = useSheetStore.getState();
    const file = store.addNode({ kind: 'file' }, xy());
    expect(store.connect({ node: file, port: 'out' }, { node, port })).toBe(true);
    const read = () => {
      goTo(0);
      for (const id of path) expect(openInstance(id)).toBe(true);
      const sheet = useSheetStore.getState();
      return {
        c1: JSON.stringify(chainInputSource('c1')) === '{"none":true}',
        x: missingInput(sheet, 'x'),
        rev: missingInput(sheet, 'rev'),
      };
    };
    expect(read()).toEqual(wanted);
    goTo(0);
    useSheetStore.getState().removeNode(file);
    // The holder's own input has no default: with no wire either, the key has nothing
    expect(read()).toEqual({ c1: false, x: node === 'kh' ? 'key' : null, rev: null });
    goTo(0);
  });
});

describe('a refusal ends the node’s run', () => {
  it('a node last said running, then its value is refused: not busy, and the refusal shows', async () => {
    goTo(0);
    openInstance('nd');
    await ticks();
    const engine = useEngineStore.getState();
    // The last status the engine sent was taken while the node ran; no final one comes
    engine.mergeStatus({ r1: { state: 'running' } }, engine.generation);
    expect(inRun(useEngineStore.getState(), 'r1', performance.now())).toBe(true);
    const refusal = new BmError('op-error', 'refused', {
      key: 'pq.key.read.errors.ekSize',
      values: { got: '2,400' },
      node: 'nd/r1',
    });
    const request = jest.spyOn(mockClient, 'request').mockImplementation(() => ({
      result: Promise.reject(refusal),
      cancel: () => undefined,
    }));
    runtime.refreshStrip('r1');
    await ticks();
    const after = useEngineStore.getState();
    expect(after.results.r1?.error).toMatchObject({ key: 'pq.key.read.errors.ekSize', node: 'r1' });
    // Of which value it is: an old one's error goes while the next is made
    expect(after.results.r1?.key).toBe(after.keys.r1);
    expect(after.keys.r1).toBeDefined();
    expect(inRun(after, 'r1', performance.now())).toBe(false);
    expect(after.runningSince.r1).toBeUndefined();
    expect(after.status.r1).toBeUndefined();
    request.mockRestore();
    goTo(0);
  });
});

describe('a Tree monitor and Auto inside an instance', () => {
  it('projects a row menu’s queries in the version, never on a tab Tree of the same id', async () => {
    goTo(0);
    openInstance('n5');
    openInstance('part');
    usePinDrafts.getState().setQueries(pageStateKey('tr'), ['$.a']);
    const graph = scopeGraph(engineScope());
    expect(graph.chains?.[innerHash()]?.nodes['tr~query~0']).toMatchObject({
      op: 'record.path.query',
      params: { expression: '$.a' },
    });
    expect(graph.nodes['tr~query~0']).toBeUndefined();
    // The row's count: its op among the engine's nodes the shown sheet names
    await ticks();
    expect(runtime.engineParams('tr~query~0')).toMatchObject({ expression: '$.a' });
    // The monitor gone: its queries go
    usePinDrafts.getState().dropQueries('tr');
    expect(usePinDrafts.getState().queries).toEqual({});
    goTo(0);
  });

  it('puts a detection made right after an edit on the version the edit made', () => {
    goTo(0);
    openInstance('n5');
    openInstance('part');
    const before = useOpenChain.getState().levels[1].chain.hash;
    useSheetStore.getState().setParam('rev', 'unit', 3);
    const after = useOpenChain.getState().levels[1].chain.hash;
    expect(after).not.toBe(before);
    // No render in between: the key is read as it's written
    writeDetected('tv', true, { state: 'detected', id: 'utf-16le' });
    expect(usePinDrafts.getState().detected[versionViewKey(after, 'tv')]).toBe('utf-16le');
    expect(usePinDrafts.getState().detected[versionViewKey(before, 'tv')]).toBeUndefined();
    usePinDrafts.getState().setDetected(versionViewKey(after, 'tv'), null);
    goTo(0);
  });
});

describe('a Chain input of a definition opened on its own', () => {
  it('has its test value, else its default, else no value', () => {
    goTo(0);
    const version = useChainsStore.getState().versions.find(v => v.id === defaults.id) as ChainDoc;
    // c1: a default only; c3: a list default; c4: neither
    expect(openAlone({ id: version.id, hash: version.hash })).toBe(true);
    const origin = (id: string) => {
      const node = useSheetStore.getState().nodes.find(n => n.id === id);
      return node?.kind === 'chainInput' ? chainInputOrigin(node.raw) : undefined;
    };
    expect(origin('c1')).toBe('default');
    expect(origin('c3')).toBe('default');
    expect(origin('c4')).toBeUndefined();
    expect(chainInputHasValue('c1')).toBe(true);
    expect(chainInputHasValue('c3')).toBe(true);
    expect(chainInputHasValue('c4')).toBe(false);
    const sheet = useSheetStore.getState();
    expect(missingInput(sheet, 'c4')).not.toBeNull();
    expect(missingInput(sheet, 'r4')).not.toBeNull();
    expect(missingInput(sheet, 'r1')).toBeNull();
    // A test value alone gives it one
    useSheetStore.getState().setBoundary('c4', { test: { form: 'hex', value: '41' } } as never);
    expect(origin('c4')).toBe('test');
    expect(chainInputHasValue('c4')).toBe(true);
    expect(missingInput(useSheetStore.getState(), 'r4')).toBeNull();
    goTo(0);
  });
});

describe('probes alongside a sheet', () => {
  it('preserves cancelled nodes through probe insertion and removal', async () => {
    goTo(0);
    await ticks();
    useEngineStore.getState().setCancelled(['rev'], true);
    runtime.setProbe('extra', {
      nodes: {
        '~probe~input': { type: 'input', value: { hex: '00' } },
        '~probe~rev': { type: 'op', op: 'bytes.order.reverse', params: {} },
      },
      wires: [{ from: '~probe~input.out', to: '~probe~rev.in' }],
    });
    await ticks();
    expect(useEngineStore.getState().cancelled.rev).toBe(true);
    runtime.setProbe('extra', null);
    await ticks();
    expect(useEngineStore.getState().cancelled.rev).toBe(true);
    useEngineStore.getState().setCancelled(['rev'], false);
  });

  it('keeps the second item of a Text view when a probe shares its definition', () => {
    goTo(0);
    openInstance('nh');
    openInstance('dd');
    const key = pageStateKey('t3');
    const version = useOpenChain.getState().levels[1].chain.hash;
    const plain = scopeGraph(engineScope());
    usePinDrafts.getState().setStep(key, 1);
    const sheet = scopeGraph(engineScope());
    const view = sheet.chains?.[version];
    const plainDefinition = plain.chains?.[version];
    if (!plainDefinition) throw new Error('The unprojected chain is missing');
    expect(view?.nodes['t3~item']).toMatchObject({ params: { index: 1 } });
    expect(plainDefinition.nodes['t3~item']).toMatchObject({ params: { index: 0 } });
    const result = withProbes(sheet, [
      {
        nodes: {},
        wires: [],
        chains: { ...plain.chains, 'probe-only': plainDefinition },
      },
    ]);
    expect(result.chains?.[version]).toBe(view);
    expect(result.chains?.['probe-only']).toBe(plainDefinition);
    usePinDrafts.getState().setStep(key, 0);
    goTo(0);
  });

  it('sends the sheet’s view of a definition a probe set through the runtime shares', async () => {
    goTo(0);
    openInstance('nh');
    openInstance('dd');
    const key = pageStateKey('t3');
    const version = useOpenChain.getState().levels[1].chain.hash;
    usePinDrafts.getState().setStep(key, 0);
    const plainDefinition = scopeGraph(engineScope()).chains?.[version];
    if (!plainDefinition) throw new Error('The unprojected chain is missing');
    usePinDrafts.getState().setStep(key, 1);
    await ticks();
    runtime.setProbe('shared', {
      nodes: { '~probe~in': { type: 'input', value: { hex: '00' } } },
      wires: [],
      chains: { [version]: plainDefinition, 'probe-only': plainDefinition },
    });
    await ticks();
    const sent = (runtime as unknown as { sync: { engineGraph: BmGraph | null } }).sync.engineGraph;
    expect(sent?.nodes['~probe~in']).toBeDefined();
    expect(sent?.chains?.[version]?.nodes['t3~item']).toMatchObject({ params: { index: 1 } });
    expect(sent?.chains?.['probe-only']).toEqual(plainDefinition);
    runtime.setProbe('shared', null);
    await ticks();
    usePinDrafts.getState().setStep(key, 0);
    goTo(0);
  });
});

it('asks for the values inside an instance once the engine has the edits there, not at each', async () => {
  goTo(0);
  openInstance('n5');
  openInstance('part');
  await ticks();
  let taken: (generation: number) => void = () => undefined;
  const send = jest
    .spyOn(mockClient, 'editAll')
    .mockImplementationOnce(() => new Promise(resolve => (taken = resolve)));
  useSheetStore.getState().setParam('rev', 'unit', 6);
  await ticks();
  expect(send).toHaveBeenCalledTimes(1);
  const request = jest.spyOn(mockClient, 'request');
  useSheetStore.getState().setParam('rev', 'unit', 7);
  useSheetStore.getState().setParam('rev', 'unit', 8);
  await ticks();
  expect(request).not.toHaveBeenCalled();
  taken(1);
  await ticks();
  expect(request).toHaveBeenCalled();
  send.mockRestore();
  request.mockRestore();
  goTo(0);
});

it('records an exact and done strip from an instance window', async () => {
  goTo(0);
  await ticks();
  const request = jest.spyOn(mockClient, 'request').mockReturnValue({
    result: Promise.resolve({ bytes: new Uint8Array([2, 1]), size: 11, state: 'done' }),
    cancel: () => undefined,
  });
  runtime.refreshStrip('seek');
  await ticks();
  expect(useEngineStore.getState().results.seek).toMatchObject({
    size: 11,
    state: 'done',
    known: 2,
  });
  request.mockRestore();
});

it('asks a node run per item for the first output that has a value there', async () => {
  goTo(0);
  await ticks();
  const asked: [string, string | undefined][] = [];
  const request = jest.spyOn(mockClient, 'request').mockImplementation(((
    node: string,
    port?: string
  ) => {
    asked.push([node, port]);
    return { result: new Promise(() => undefined), cancel: () => undefined };
  }) as never);
  const sheet = useSheetStore.getState();
  const number = sheet.addNode({ kind: 'input.number' }, xy());
  const bytes = sheet.addNode({ kind: 'op', op: 'bridge.number.write' }, xy());
  const list = sheet.addNode({ kind: 'op', op: 'list.split.split' }, xy());
  const find = sheet.addNode({ kind: 'op', op: 'bytes.find.find' }, xy());
  expect(sheet.connect({ node: number, port: 'out' }, { node: bytes, port: 'in' })).toBe(true);
  expect(sheet.connect({ node: bytes, port: 'out' }, { node: list, port: 'in' })).toBe(true);
  for (const [from, port] of [
    [bytes, undefined],
    [list, 'count'],
  ] as const) {
    expect(sheet.connect({ node: from, port: 'out' }, { node: find, port: 'in' })).toBe(true);
    await ticks();
    asked.length = 0;
    runtime.refreshStrip(find);
    expect(asked).toEqual([[find, port]]);
  }
  sheet.removeNodes([number, bytes, list, find]);
  await ticks();
  request.mockRestore();
});

it('a strip given up with the node after it is asked for again', async () => {
  goTo(0);
  await ticks();
  const answer = (result: Promise<unknown>) => () => ({ result, cancel: () => undefined });
  const request = jest
    .spyOn(mockClient, 'request')
    .mockImplementationOnce(answer(Promise.reject(new BmError('stale', 'given up'))) as never)
    .mockImplementation(
      answer(Promise.resolve({ bytes: new Uint8Array([7]), size: 1, state: 'done' })) as never
    );
  runtime.refreshStrip('seek');
  await waitFor(() =>
    expect(useEngineStore.getState().results.seek).toMatchObject({ size: 1, state: 'done' })
  );
  expect(request).toHaveBeenCalledTimes(2);
  request.mockRestore();
});

it('a value changed and changed back at once is read again, its first read being stale', async () => {
  goTo(0);
  await ticks();
  const reads: ((e: BmError) => void)[] = [];
  const request = jest.spyOn(mockClient, 'request').mockImplementation(((node: string) => ({
    result: new Promise((_, no) => {
      if (node === 'rev') reads.push(no);
    }),
    cancel: () => undefined,
  })) as never);
  const { unmount } = renderHook(() => useListFacts('rev', undefined, true));
  await waitFor(() => expect(reads).toHaveLength(1));
  // The engine takes the first change only once the second is made
  let took: (generation: number) => void = () => undefined;
  const edit = jest
    .spyOn(mockClient, 'edit')
    .mockImplementationOnce(() => new Promise(ok => (took = ok)));
  const unit = useSheetStore.getState().nodes.find(n => n.id === 'rev');
  const before = unit?.kind === 'op' ? unit.params.unit : undefined;
  useSheetStore.getState().setParam('rev', 'unit', 8);
  await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
  useSheetStore.getState().setParam('rev', 'unit', before as number);
  // No strips meanwhile: only the list's read is counted
  const strips = jest.spyOn(runtime, 'refreshStrip').mockImplementation(() => undefined);
  await act(async () => {
    reads[0](new BmError('stale', 'changed'));
    took(1);
    await ticks();
  });
  expect(edit).toHaveBeenCalledTimes(2);
  expect(reads.length).toBeGreaterThan(1);
  unmount();
  for (const spy of [request, edit, strips]) spy.mockRestore();
});

it('a value that goes on changing gives the page its last key only', async () => {
  goTo(0);
  await ticks();
  let took: (generation: number) => void = () => undefined;
  const edit = jest
    .spyOn(mockClient, 'edit')
    .mockImplementationOnce(() => new Promise(ok => (took = ok)));
  let keys = 0;
  const off = useEngineStore.subscribe((s, before) => {
    if (s.keys.rev !== before.keys.rev) keys++;
  });
  useSheetStore.getState().setParam('rev', 'unit', 8);
  await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
  useSheetStore.getState().setParam('rev', 'unit', 16);
  took(1);
  await ticks();
  expect(edit).toHaveBeenCalledTimes(2);
  expect(keys).toBe(1);
  off();
  useSheetStore.getState().setParam('rev', 'unit', 1);
  await ticks();
  edit.mockRestore();
});

describe('the strips of a large sheet', () => {
  const COUNT = 120;
  let number = '';
  let ids: string[] = [];
  /** Each strip's answer, the last asked of a node's */
  const answers = new Map<string, () => void>();
  let request: jest.SpyInstance;
  beforeEach(async () => {
    goTo(0);
    const at = Array.from({ length: COUNT }, (_, k) => xy(k, 500));
    const sheet = useSheetStore.getState();
    number = sheet.addNode({ kind: 'input.number' }, xy());
    ids = at.map(p => sheet.addNode({ kind: 'op', op: 'bridge.number.write' }, p));
    for (const node of ids) sheet.connect({ node: number, port: 'out' }, { node, port: 'in' });
    await ticks();
    answers.clear();
    request = jest.spyOn(mockClient, 'request').mockImplementation(((node: string) => ({
      result: new Promise(ok => {
        const bytes = new TextEncoder().encode(node);
        answers.set(node, () => ok({ bytes, size: bytes.length, state: 'done' }));
      }),
      cancel: () => undefined,
    })) as never);
    runtime.refreshAll();
  });
  afterEach(async () => {
    request.mockRestore();
    for (const id of [number, ...ids]) useSheetStore.getState().removeNode(id);
    await ticks();
  });
  /** How many results each change of the store brought, until every task is done */
  const changes = async (during: () => Promise<void>) => {
    const sizes: number[] = [];
    const off = useEngineStore.subscribe((s, before) => {
      if (s.results === before.results) return;
      const count = ids.filter(id => s.results[id] !== before.results[id]).length;
      if (count) sizes.push(count);
    });
    await during();
    for (let k = 0; k < 20; k++) await ticks();
    off();
    return sizes;
  };
  /** One after another, as the worker's messages come: a message's promises settle before the next */
  const answerAll = async () => {
    for (const id of ids) {
      answers.get(id)?.();
      for (let k = 0; k < 5; k++) await Promise.resolve();
    }
  };

  it('come in portions: no change with many, and far fewer changes than React allows in a row', async () => {
    const sizes = await changes(answerAll);
    expect(sizes.reduce((a, n) => a + n, 0)).toBe(COUNT);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(25);
    expect(sizes.length).toBeLessThan(10);
    const { results } = useEngineStore.getState();
    for (const id of ids) expect(results[id].size).toBe(id.length);
  });

  it('change nothing with an answer that another request has replaced', async () => {
    const sizes = await changes(async () => {
      await answerAll();
      // Asked again before the turns of those that wait: none of them is shown
      runtime.refreshAll();
      answers.clear();
    });
    // The first one was shown at once
    expect(sizes).toEqual([1]);
  });

  it('go in one change when their nodes lose their input', async () => {
    await changes(answerAll);
    const sizes = await changes(async () => {
      useSheetStore.getState().removeNode(number);
      await ticks();
    });
    expect(sizes).toEqual([COUNT]);
  });
});

it('what reads a pin of a Tree view gets its value when the answers come together', async () => {
  goTo(0);
  const sheet = useSheetStore.getState();
  const number = sheet.addNode({ kind: 'input.number' }, xy());
  const json = sheet.addNode({ kind: 'op', op: 'bridge.number.write' }, xy());
  const parse = sheet.addNode({ kind: 'op', op: 'parse.json.parse' }, xy());
  const tree = sheet.addNode({ kind: 'monitor.tree' }, xy());
  const pin = sheet.addPin(tree, { name: 'n', path: '$.n', type: 'number' });
  const op = sheet.addNode({ kind: 'op', op: 'bridge.number.write' }, xy());
  const wire = (node: string, port: string, to: string) =>
    expect(sheet.connect({ node, port }, { node: to, port: 'in' })).toBe(true);
  wire(number, 'out', json);
  wire(json, 'out', parse);
  wire(parse, 'out', tree);
  wire(tree, pin, op);
  await ticks();
  useEngineStore.getState().atOnce(() => {
    for (const id of Object.keys(useEngineStore.getState().results))
      useEngineStore.getState().setResult(id, null);
  });
  const bytes = new Uint8Array([7]);
  const request = jest.spyOn(mockClient, 'request').mockImplementation((() => ({
    result: Promise.resolve({ bytes, size: 1, state: 'done' }),
    cancel: () => undefined,
  })) as never);
  runtime.refreshAll();
  for (let k = 0; k < 5; k++) await ticks();
  expect(useEngineStore.getState().results[op]?.size).toBe(1);
  request.mockRestore();
  for (const id of [op, tree, parse, json, number]) sheet.removeNode(id);
  await ticks();
});

describe('an engine started again, which counts its generations anew', () => {
  const restart = (before: number, generation: number) => {
    const [listener] = mockClient.on.mock.calls[0] as [(e: BmClientEvent) => void];
    listener({ type: 'restart', restarts: 1, replayed: 1, before, generation });
    return useEngineStore.getState().synced;
  };
  const synced = useEngineStore.getState().synced;
  afterEach(() => useEngineStore.getState().setSynced(synced));

  it('leaves the sheet in step, so a save doesn’t wait for an edit', () => {
    useEngineStore.getState().setSynced(7);
    expect(restart(7, 1)).toBe(1);
  });

  it('isn’t in step while an edit is on its way, even at the same number', () => {
    useEngineStore.getState().setSynced(7);
    expect(restart(8, 7)).toBe(0);
  });
});

describe('the results a sheet edit keeps', () => {
  const node = (id: string) => ({ id, kind: 'op', op: 'encode.pem.decode', params: {}, ...xy() });
  it('keeps a wire’s converter and a record’s JSON while their node is there', () => {
    // An edit that leaves the graph as it was (a value written again) brings no sync to ask a
    // strip again: what this drops stays gone (an input row's size)
    const nodes = [node('dec'), node('js')] as unknown as Parameters<typeof keptResults>[0];
    const kept = keptResults(nodes, ['dec', 'dec~conv~in', 'js~json~out', 'gone~conv~in', 'old']);
    expect(kept.has('dec~conv~in')).toBe(true);
    expect(kept.has('js~json~out')).toBe(true);
    // Their node gone, or a node no longer on the sheet: dropped
    expect(kept.has('gone~conv~in')).toBe(false);
    expect(kept.has('old')).toBe(false);
  });
});
