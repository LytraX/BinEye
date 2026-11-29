import '@i18n';
import { chainsOf, hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import type { BmNodeStatus } from '@shared/tools/bitsmixer/client/types';
import { fromManifest } from '@/bitsmixer/features/document/manifest-glue';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { usePinDrafts, versionViewKey } from '@/bitsmixer/stores/pin-drafts';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { listDefaultId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { missingInput } from '@/bitsmixer/stores/ports';
import {
  chainInputHasValue,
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
import { runtime, scopeGraph, shownErrorNode } from './runtime';

/** The engine client's status calls, each answered when the test says */
const statusCalls: { nodes?: string[]; answer: (s: Record<string, BmNodeStatus>) => void }[] = [];
const mockClient = {
  on: jest.fn(),
  generation: 1,
  load: () => Promise.resolve(1),
  edit: () => Promise.resolve(1),
  cancelNode: () => Promise.resolve(),
  stats: () => Promise.resolve({}),
  request: () => ({ result: new Promise(() => undefined), cancel: () => undefined }),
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
  [instance(inner, 'part')],
  [edge('c1', 'part', 'out', 'i1'), edge('part', 'c2', 'o1')]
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
        ],
        edges: [edge('rev', 'js'), edge('js', 'tr')],
      },
    ],
    chains: [outer, inner, defaults, holder],
  } as unknown as ManifestDoc;
  const read = fromManifest(manifest);
  useChainsStore.getState().loadRead(chainsOf(manifest.chains));
  useSheetsStore.getState().loadAll(read.sheets, read.activeSheet);
  jest.spyOn(runtime, 'refreshAll');
  runtime.start();
  for (let i = 0; i < 20; i++) await Promise.resolve();
});

/** The inner chain's version as the document holds it (the reader repairs a fixture's hash) */
const innerHash = () =>
  (useChainsStore.getState().versions.find(v => v.id === inner.id) as ChainDoc).hash;

const ticks = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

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

it('projects a copy’s probe inside an instance, never on a tab Tree of the same id', async () => {
  goTo(0);
  openInstance('n5');
  openInstance('part');
  usePinDrafts.getState().setProbe(pageStateKey('tr'), { path: '$.a', first: false, seq: 1 });
  const graph = scopeGraph(engineScope());
  expect(graph.chains?.[innerHash()]?.nodes['tr~copy']).toMatchObject({ op: 'parse.path.bytes' });
  expect(graph.nodes['tr~copy']).toBeUndefined();
  // What the copy waits for: the probe in the engine's nodes the shown sheet names
  await ticks();
  expect(runtime.engineParams('tr~copy')).toMatchObject({ path: '$.a' });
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
    expect(chainInputSource('c1')).toEqual({ end: { node: prefix + 'c1', port: 'out' } });
    expect(chainInputSource('c3')).toEqual({
      end: { node: prefix + listDefaultId('c3'), port: 'out' },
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

describe('a Tree monitor and Auto inside an instance', () => {
  it('projects a row menu’s queries in the version, never on a tab Tree of the same id', async () => {
    goTo(0);
    openInstance('n5');
    openInstance('part');
    usePinDrafts.getState().setQueries(pageStateKey('tr'), ['$.a']);
    const graph = scopeGraph(engineScope());
    expect(graph.chains?.[innerHash()]?.nodes['tr~query~0']).toMatchObject({
      op: 'parse.record.query',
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
    expect(chainInputHasValue('c1')).toBe(true);
    expect(chainInputHasValue('c3')).toBe(true);
    expect(chainInputHasValue('c4')).toBe(false);
    const sheet = useSheetStore.getState();
    expect(missingInput(sheet, 'c4')).not.toBeNull();
    expect(missingInput(sheet, 'r4')).not.toBeNull();
    expect(missingInput(sheet, 'r1')).toBeNull();
    // A test value alone gives it one
    useSheetStore.getState().setBoundary('c4', { test: { form: 'hex', value: '41' } } as never);
    expect(chainInputHasValue('c4')).toBe(true);
    expect(missingInput(useSheetStore.getState(), 'r4')).toBeNull();
    goTo(0);
  });
});
