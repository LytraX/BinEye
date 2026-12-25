import { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmChain, BmGraph, BmWindow } from '@shared/tools/bitsmixer/client/types';
import { projectDefinition } from '@shared/tools/bitsmixer/projection';
import type { BmSheet, ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import { reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { ReportRuntime } from './report-runtime';
import { projectGraph } from './graph-glue';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { collapse, showOnChain } from '../stores/chain-actions';
import { useDocStore } from '../stores/doc-store';
import { useSheetStore } from '../stores/sheet-store';
import { goTo, openInstance } from '../stores/open-chain';
import { project } from '../stores/chain-test-utils';
import { useChainsStore } from '../stores/chains';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';

const position = { x: 0, y: 0 };
const scalar = (n: number): BmWindow => ({
  bytes: Uint8Array.of(0, 0, 8, 0, n),
  offset: 0,
  size: 5,
  state: 'done',
});
const report: ReportNode = {
  id: 'report',
  kind: 'monitor.report',
  ...position,
  text: '# Score\n\n${score}',
  syntax: 'dollar',
  width: 840,
  height: 380,
  mode: 'split',
  slots: [{ name: 'score' }],
  images: [],
};
const value = (graph: BmGraph, id: string, ...instances: string[]) => {
  let nodes: BmChain['nodes'] | undefined = graph.nodes;
  for (const instance of instances) {
    const caller: BmChain['nodes'][string] | undefined = nodes?.[instance];
    nodes = caller?.type === 'chain' ? graph.chains?.[caller.chain]?.nodes : undefined;
  }
  const node = nodes?.[id];
  return node?.type === 'input' ? node.value : undefined;
};

function setup(settled = () => true) {
  const published: string[] = [];
  const request = jest.fn();
  const stage = jest.fn((bytes: Uint8Array) => {
    const html = new TextDecoder().decode(bytes);
    let index = published.indexOf(html);
    if (index < 0) index = published.push(html) - 1;
    return Promise.resolve({
      content: { id: 'page-' + index, hash: String(index) },
      valueType: 'text',
    });
  });
  const client = { request, stageText: stage } as unknown as BmClient;
  const changed = jest.fn();
  const runtime = new ReportRuntime(() => Promise.resolve(client), changed, false, settled);
  return { runtime, request, stage, changed, published };
}

afterEach(() => jest.useRealTimers());

it('waits headlessly for slots, debounces text, and restores the current reference on a tab switch', async () => {
  jest.useFakeTimers();
  const { runtime, request, stage, published } = setup();
  let answer!: (window: BmWindow) => void;
  request.mockReturnValue({
    result: new Promise<BmWindow>(resolve => (answer = resolve)),
    cancel: jest.fn(),
  });
  const sheet: BmSheet = {
    nodes: [
      report,
      { id: 'number', kind: 'input.number', ...position, text: '42', bits: 8, signed: false },
    ],
    edges: [
      {
        from: { node: 'number', port: 'out' },
        to: { node: report.id, port: reportPortId('score') },
      },
    ],
  };
  const project = (context = 'tab-a', load = 1) =>
    runtime.project(projectGraph(sheet), sheet, {}, context, '', load);
  expect(value(project(), report.id)).toMatchObject({ pending: expect.any(String) });
  runtime.synced();
  await jest.advanceTimersByTimeAsync(200);
  expect(stage).not.toHaveBeenCalled();
  answer(scalar(42));
  await jest.advanceTimersByTimeAsync(0);
  await jest.advanceTimersByTimeAsync(1);
  expect(value(project(), report.id)).toHaveProperty('content');
  expect(published[0]).toContain('<p>42</p>');
  sheet.nodes[0] = { ...report, text: report.text + '\n\nChanged' };
  expect(value(project(), report.id)).toHaveProperty('pending');
  runtime.synced();
  await jest.advanceTimersByTimeAsync(100);
  sheet.nodes[0] = { ...report, text: report.text + '\n\nFinal' };
  project();
  runtime.synced();
  await jest.advanceTimersByTimeAsync(149);
  expect(stage).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(published[1]).toContain('<p>Final</p>');
  expect(request).toHaveBeenCalledTimes(1);
  const ready = value(project(), report.id);
  expect(value(project('tab-b'), report.id)).toHaveProperty('pending');
  expect(value(project(), report.id)).toEqual(ready);
  expect(value(project('tab-a', 2), report.id)).toHaveProperty('pending');
});

it('says a slot has nothing for a wire that brings none, and never asks for its value', async () => {
  jest.useFakeTimers();
  const { runtime, request, published } = setup();
  const source = '1';
  const slot = { node: report.id, port: reportPortId('score') };
  const newer = { op: 'text.newer.op', opVersion: 1, params: {} };
  for (const [value, converter] of [
    [null, undefined],
    [{ hex: '41' }, { op: 'text.newer.op', params: {}, raw: newer }],
  ] as const) {
    const sheet: BmSheet = {
      nodes: [report, { id: 'file', kind: 'file', ...position, source }],
      edges: [{ from: { node: 'file', port: 'out' }, to: slot, ...(converter && { converter }) }],
    };
    published.length = 0;
    const graph = projectGraph(sheet, () => value);
    runtime.project(graph, sheet, {}, value ? 'newer' : 'missing', '', 1);
    runtime.synced();
    await jest.advanceTimersByTimeAsync(200);
    expect(published[0]).toContain('engine.errors.inputMissing');
  }
  expect(request).not.toHaveBeenCalled();
});

it('renders each instance from its own boundary inputs without mounting Report', async () => {
  jest.useFakeTimers();
  const store = useSheetStore.getState;
  store().reset();
  const src = store().addNode({ kind: 'input.number' }, position);
  const id = store().addNode({ kind: 'monitor.report' }, position);
  store().editReport(
    id,
    { text: report.text },
    { name: 'score', from: { node: src, port: 'out' } }
  );
  const test = store().addNode({ kind: 'monitor.text' }, position);
  store().connect({ node: id, port: 'html' }, { node: test, port: 'in' });
  if (!collapse([id]))
    throw new Error(useDocStore.getState().message?.text ?? 'Collapse was refused');
  const chainModule = await import('../stores/chains');
  const definition = chainModule.useChainsStore.getState().versions.at(-1) as ChainDoc;
  const read = chainReadOf([definition], []);
  const body = projectDefinition(definition, read, specOf);
  expect(body.outputs[0].from).toBe(id + '.out');
  const instance = { type: 'chain' as const, chain: definition.hash, params: {} };
  const graph: BmGraph = {
    nodes: {
      apple: { type: 'input', value: { hex: '0000080007', valueType: 'number' } },
      pear: { type: 'input', value: { hex: '0000080009', valueType: 'number' } },
      one: instance,
      two: instance,
    },
    chains: { [definition.hash]: body },
    wires: [
      { from: 'apple.out', to: 'one.' + definition.inputs[0].port },
      { from: 'pear.out', to: 'two.' + definition.inputs[0].port },
    ],
  };
  const { runtime, request, published } = setup();
  request.mockImplementation((node: string) => ({
    result: Promise.resolve(scalar(node === 'apple' ? 7 : 9)),
    cancel: jest.fn(),
  }));
  const project = () => runtime.project(graph, { nodes: [], edges: [] }, {}, 'tab', '', 1);
  const pending = project();
  expect(value(pending, id, 'one')).toHaveProperty('pending');
  expect(value(pending, id, 'two')).toHaveProperty('pending');
  runtime.synced();
  await jest.advanceTimersByTimeAsync(150);
  const completed = project();
  expect(value(completed, id, 'one')).toHaveProperty('content');
  expect(value(completed, id, 'two')).toHaveProperty('content');
  expect(published.join('')).toContain('<p>7</p>');
  expect(published.join('')).toContain('<p>9</p>');
  expect(JSON.stringify(completed)).not.toContain('<!doctype html>');

  const repeat = { until: 'count' as const, max: 2 };
  graph.nodes.one = { ...instance, repeat };
  graph.nodes.two = { ...instance, repeat, bypass: true };
  const grouped = project();
  expect(value(grouped, id, 'one')).toEqual({ error: 'reportGrouped', valueType: 'text' });
  expect(value(grouped, id, 'two')).not.toHaveProperty('error');

  graph.nodes.one = instance;
  const pendingRequest = jest.fn();
  let answerCancelled!: (error: BmError) => void;
  request.mockImplementationOnce(() => ({
    result: new Promise<BmWindow>((_resolve, reject) => (answerCancelled = reject)),
    cancel: pendingRequest,
  }));
  const reopening = () => runtime.project(graph, { nodes: [], edges: [] }, {}, 'tab', '', 2);
  reopening();
  runtime.synced();
  await jest.advanceTimersByTimeAsync(0);
  runtime.cancel(['apple', 'one']);
  expect(pendingRequest).toHaveBeenCalledTimes(1);
  answerCancelled(new BmError('cancelled', 'Cancelled'));
  runtime.synced();
  await jest.advanceTimersByTimeAsync(200);
  expect(value(reopening(), id, 'one')).toHaveProperty('pending');
  runtime.run(['apple', 'one']);
  await jest.advanceTimersByTimeAsync(2);
  expect(value(reopening(), id, 'one')).toHaveProperty('content');

  request.mockImplementationOnce(() => ({
    result: Promise.reject(new BmError('cancelled', 'Cancelled')),
    cancel: jest.fn(),
  }));
  const moved = () => runtime.project(graph, { nodes: [], edges: [] }, {}, 'another-tab', '', 2);
  moved();
  runtime.synced();
  await jest.advanceTimersByTimeAsync(200);
  expect(value(moved(), id, 'one')).toHaveProperty('pending');
  runtime.run();
  await jest.advanceTimersByTimeAsync(2);
  expect(value(moved(), id, 'one')).toHaveProperty('content');
  expect(published.join('')).not.toContain('Cancelled');
});

it('publishes the selected monitor rows in a chain before opening any preview', async () => {
  jest.useFakeTimers();
  goTo(0);
  const store = useSheetStore.getState;
  store().reset();
  const src = store().addNode({ kind: 'input.number' }, position);
  const reportId = store().addNode({ kind: 'monitor.report' }, position);
  store().editReport(
    reportId,
    { text: '${score | view=text, height=600}' },
    { name: 'score', from: { node: src, port: 'out' } }
  );
  const target = store().addNode({ kind: 'monitor.text' }, position);
  store().connect({ node: reportId, port: 'html' }, { node: target, port: 'in' });
  expect(collapse([reportId])).toBe(true);
  const definition = useChainsStore.getState().versions.at(-1) as ChainDoc;
  const body = projectDefinition(definition, chainReadOf([definition], []), specOf);
  const graph: BmGraph = {
    nodes: {
      input: { type: 'input', value: { hex: '0000080007', valueType: 'number' } },
      instance: { type: 'chain', chain: definition.hash, params: {} },
    },
    chains: { [definition.hash]: body },
    wires: [{ from: 'input.out', to: 'instance.' + definition.inputs[0].port }],
  };
  const { runtime, request, published } = setup();
  request.mockReturnValue({ result: Promise.resolve(scalar(7)), cancel: jest.fn() });
  const project = () => runtime.project(graph, { nodes: [], edges: [] }, {}, 'tab', '', 1);
  expect(value(project(), reportId, 'instance')).toHaveProperty('pending');
  runtime.synced();
  await jest.advanceTimersByTimeAsync(150);
  expect(value(project(), reportId, 'instance')).toHaveProperty('content');
  expect(published[0]).toContain(
    '<pre data-report-scroll tabindex="0" style="max-height:600px"><code>7</code></pre>'
  );
  runtime.dispose();
  goTo(0);
});

it.each([
  { receiver: 'promoted parameter', nested: false },
  { receiver: 'promoted parameter', nested: true },
  { receiver: 'chain input', nested: false },
])('lifts a $receiver without a mounted Report (nested: $nested)', async ({ receiver, nested }) => {
  jest.useFakeTimers();
  const store = useSheetStore.getState;
  goTo(0);
  store().reset();
  const scalarInput = store().addNode({ kind: 'input.number' }, position);
  const list = store().addNode({ kind: 'input.list' }, position);
  store().setInputFields(list, { itemType: 'number' });
  const pad = store().addNode({ kind: 'op', op: 'text.pad.pad' }, position);
  const text = store().addNode({ kind: 'input' }, position);
  store().connect({ node: text, port: 'out' }, { node: pad, port: 'in' });
  const promoted = receiver === 'promoted parameter';
  if (!promoted)
    expect(store().connect({ node: scalarInput, port: 'out' }, { node: pad, port: 'length' })).toBe(
      true
    );
  const id = store().addNode({ kind: 'monitor.report' }, position);
  store().editReport(
    id,
    { text: report.text },
    { name: 'score', from: { node: pad, port: 'out' } }
  );
  const monitor = store().addNode({ kind: 'monitor.text' }, position);
  store().connect({ node: id, port: 'html' }, { node: monitor, port: 'in' });
  expect(collapse([pad, id])).toBe(true);
  if (promoted) expect(showOnChain(pad, 'length', 'Length')).toBe(true);
  goTo(0);
  const activeChain = () => {
    const chain = store().nodes.find(n => n.kind === 'chain');
    if (!chain) throw new Error('Expected a chain instance');
    return chain;
  };
  const chain = activeChain();
  const instance = chain.id;
  const port = portsOf(chain).find(port => port.direction === 'in' && port.type === 'number')?.id;
  if (!port) throw new Error('Expected a Number receiver');
  const to = { node: instance, port };
  expect(store().connect({ node: list, port: 'out' }, to)).toBe(true);
  const path = [instance];
  if (nested) {
    expect(collapse([list, instance])).toBe(true);
    goTo(0);
    path.unshift(activeChain().id);
  }

  const { runtime, request, published } = setup();
  const output = (load: number) => {
    const sheet = store();
    const graph = project(sheet, useChainsStore.getState().versions);
    return value(runtime.project(graph, sheet, {}, 'tab', '', load), id, ...path);
  };
  expect(output(1)).toEqual({ error: 'reportGrouped', valueType: 'text' });
  runtime.synced();
  expect(output(2)).toEqual({ error: 'reportGrouped', valueType: 'text' });
  await jest.advanceTimersByTimeAsync(150);
  expect(request).not.toHaveBeenCalled();

  if (nested) expect(openInstance(path[0])).toBe(true);
  const replacement = nested ? store().addNode({ kind: 'input.number' }, position) : scalarInput;
  expect(store().connect({ node: replacement, port: 'out' }, to)).toBe(true);
  if (nested) goTo(0);
  const bytes = new TextEncoder().encode('Ready');
  request.mockReturnValue({
    result: Promise.resolve({ bytes, offset: 0, size: bytes.length, state: 'done' }),
    cancel: jest.fn(),
  });
  expect(output(2)).toHaveProperty('pending');
  runtime.synced();
  await jest.advanceTimersByTimeAsync(150);
  expect(output(2)).toHaveProperty('content');
  expect(published[0]).toContain('<p>Ready</p>');
  runtime.dispose();
});

it('waits for both a slot source and its encoding reader during a projection change', async () => {
  jest.useFakeTimers();
  const { runtime, request, stage, published } = setup();
  const sheet: BmSheet = {
    nodes: [report, { id: 'value', kind: 'input', ...position, source: 'source' }],
    edges: [
      {
        from: { node: 'value', port: 'out' },
        to: { node: report.id, port: reportPortId('score') },
      },
    ],
  };
  let helperReady = false;
  let sourceReady = false;
  const text = new TextEncoder();
  request.mockImplementation((node: string, port: string) => {
    const detector = node.endsWith('~detect');
    const bytes = detector
      ? port === 'found'
        ? Uint8Array.of(1)
        : text.encode('utf-8')
      : text.encode('Testing');
    const value: BmWindow = { bytes, offset: 0, size: bytes.length, state: 'done' };
    const result =
      (detector && !helperReady) || (!detector && !sourceReady)
        ? Promise.reject(
            new BmError('op-error', 'Unknown node', { key: 'engine.errors.graphUnknownNode', node })
          )
        : Promise.resolve(value);
    return { result, cancel: jest.fn() };
  });
  const project = () =>
    runtime.project(
      projectGraph(sheet, () => ({ text: 'Testing' })),
      sheet,
      {},
      'tab',
      '',
      1
    );
  expect(value(project(), report.id)).toHaveProperty('pending');
  runtime.synced();
  await jest.advanceTimersByTimeAsync(99);
  expect(stage).not.toHaveBeenCalled();
  sourceReady = true;
  await jest.advanceTimersByTimeAsync(100);
  expect(stage).not.toHaveBeenCalled();
  helperReady = true;
  await jest.advanceTimersByTimeAsync(3);
  expect(value(project(), report.id)).toHaveProperty('content');
  expect(published[0]).toContain('<p>Testing</p>');
});
import '@i18n';

it('draws a Text view of a Query’s matches and of a list’s first item in its html', async () => {
  jest.useFakeTimers();
  const store = useSheetStore.getState;
  goTo(0);
  store().reset();
  const input = store().addNode({ kind: 'input' }, position);
  const parse = store().addNode({ kind: 'op', op: 'parse.json.parse' }, position);
  const query = store().addNode({ kind: 'op', op: 'record.path.query' }, position);
  store().connect({ node: input, port: 'out' }, { node: parse, port: 'in' });
  store().connect({ node: parse, port: 'out' }, { node: query, port: 'in' });
  const list = store().addNode({ kind: 'input.list' }, position);
  store().setInputFields(list, { itemType: 'bytes' });
  const id = store().addNode({ kind: 'monitor.report' }, position);
  store().editReport(
    id,
    { text: '${matches | view=text}' },
    { name: 'matches', from: { node: query, port: 'out' } }
  );
  store().editReport(
    id,
    { text: '${matches | view=text}\n\n${items | view=text}' },
    { name: 'items', from: { node: list, port: 'out' } }
  );

  const sheet = store();
  const graph = projectGraph(sheet);
  const { runtime, request, published } = setup();
  const text = new TextEncoder();
  const answered = (bytes: Uint8Array, size = bytes.length) => ({
    result: Promise.resolve({ bytes, offset: 0, size, state: 'done' as const }),
    cancel: jest.fn(),
  });
  // A list of one item of 10 bytes: the item, then its trailer (a stride, so no index)
  const item = text.encode('item bytes');
  const listValue = new Uint8Array(item.length + 64);
  listValue.set(item);
  listValue.set([0x42, 0x4d, 0x4c, 0x31, 1, 0, 1], item.length);
  const trailer = new DataView(listValue.buffer, item.length, 64);
  trailer.setBigUint64(8, 1n, true);
  trailer.setBigUint64(16, BigInt(item.length), true);
  trailer.setBigUint64(24, BigInt(item.length), true);
  trailer.setBigUint64(40, BigInt(item.length), true);
  const asked: string[] = [];
  request.mockImplementation((node: string, port: string, offset: number, length: number) => {
    asked.push(node);
    // Every op asked is in the graph the runtime was given
    if (!(node in graph.nodes))
      return {
        result: Promise.reject(
          new BmError('op-error', node, { key: 'engine.errors.graphUnknownNode' })
        ),
        cancel: jest.fn(),
      };
    if (node.endsWith('~json')) return answered(text.encode('[\n  "first"\n]'));
    if (port === 'found') return answered(Uint8Array.of(1));
    if (port === 'encoding') return answered(text.encode('utf-8'));
    if (node === list) return answered(listValue.slice(offset, offset + length), listValue.length);
    return answered(offset ? new Uint8Array() : item);
  });
  runtime.project(graph, sheet, {}, 'tab', '', 1);
  runtime.synced();
  await jest.advanceTimersByTimeAsync(3000);
  expect(asked.filter(node => !(node in graph.nodes))).toEqual([]);
  expect(published.at(-1)).toContain('&quot;first&quot;');
  expect(published.at(-1)).toContain('item bytes');
  expect(published.at(-1)).not.toContain('graphUnknownNode');
  runtime.dispose();
});

it('gives a chain’s definition the same readers for a Report’s Text view of a list as the sheet', () => {
  goTo(0);
  const store = useSheetStore.getState;
  store().reset();
  const list = store().addNode({ kind: 'input.list' }, position);
  store().setInputFields(list, { itemType: 'bytes' });
  const id = store().addNode({ kind: 'monitor.report' }, position);
  store().editReport(
    id,
    { text: '${items | view=text}' },
    { name: 'items', from: { node: list, port: 'out' } }
  );
  const target = store().addNode({ kind: 'monitor.text' }, position);
  store().connect({ node: id, port: 'html' }, { node: target, port: 'in' });
  const readers = (nodes: Record<string, unknown>) =>
    Object.keys(nodes)
      .filter(key => key !== id && key.includes(id))
      .sort();
  const onSheet = readers(projectGraph(store()).nodes);
  expect(onSheet.some(key => key.includes('export'))).toBe(true);
  expect(collapse([id])).toBe(true);
  const definition = useChainsStore.getState().versions.at(-1) as ChainDoc;
  const body = projectDefinition(definition, chainReadOf([definition], []), specOf);
  expect(readers(body.nodes)).toEqual(onSheet);
  goTo(0);
});

it('reads nothing before the engine has the graph its slots are of', async () => {
  let settled = false;
  const { runtime, request } = setup(() => settled);
  request.mockReturnValue({ result: Promise.resolve(scalar(42)), cancel: jest.fn() });
  const sheet: BmSheet = {
    nodes: [
      report,
      { id: 'number', kind: 'input.number', ...position, text: '42', bits: 8, signed: false },
    ],
    edges: [
      {
        from: { node: 'number', port: 'out' },
        to: { node: report.id, port: reportPortId('score') },
      },
    ],
  };
  runtime.project(projectGraph(sheet), sheet, {}, 'tab', '', 1);
  runtime.synced();
  runtime.run();
  await Promise.resolve();
  expect(request).not.toHaveBeenCalled();
  settled = true;
  runtime.synced();
  await Promise.resolve();
  expect(request).toHaveBeenCalled();
});
