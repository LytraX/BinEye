import '@i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { BmWindow } from '@shared/tools/bitsmixer/client/types';
import { reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { decodeImage } from '../image/use-image-data';
import { ReportMonitorView } from './report-monitor-node';
import { storeReportImage, removeReportImage } from './report-preview';
import { ReportRuntime } from '@/bitsmixer/engine/report-runtime';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { currentSheet } from '@/bitsmixer/stores/sheet-store';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { collapse } from '@/bitsmixer/stores/chain-actions';
import { goTo, isScopedSource } from '@/bitsmixer/stores/open-chain';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { createManifest } from '@shared/format/bitsmixer';
import { fromManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { exportSignature } from '@shared/utils/export-signature';

const mockRequest = jest.fn();
const mockSave = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () => Promise.resolve({ request: mockRequest }),
  },
}));
jest.mock('../image/use-image-data', () => ({ decodeImage: jest.fn() }));
jest.mock('../document/links', () => ({
  saveBytesAs: (...args: unknown[]) => mockSave(...args),
}));

const sheet = useSheetStore.getState;
const size = { width: 840, height: 380, resizing: false };
const scalar = (n: number): BmWindow => ({
  bytes: Uint8Array.of(0, 0, 8, 0, n),
  size: 5,
  state: 'done',
  offset: 0,
});

function views(id: string) {
  function Views() {
    const node = useSheetStore(s => s.nodes.find(n => n.id === id));
    if (node?.kind !== 'monitor.report') return null;
    return (
      <>
        <section aria-label="Canvas">
          <ReportMonitorView node={node} place="node" size={size} />
        </section>
        <section aria-label="Sidebar">
          <ReportMonitorView node={node} place="sidebar" size={size} />
        </section>
      </>
    );
  }
  render(<Views />);
  return {
    canvas: within(screen.getByRole('region', { name: 'Canvas' })),
    sidebar: within(screen.getByRole('region', { name: 'Sidebar' })),
  };
}

beforeEach(() => {
  goTo(0);
  sheet().reset();
  useEngineStore.getState().reset();
  mockRequest.mockReset();
  mockSave.mockReset();
});

it('draws a changed upstream value in both views and drops the stale reply', async () => {
  const id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  const src = sheet().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  sheet().editReport(
    id,
    { text: 'Count: ${count}' },
    { name: 'count', from: { node: src, port: 'out' } }
  );
  let answerOld: ((window: BmWindow) => void) | undefined;
  const old = new Promise<BmWindow>(resolve => {
    answerOld = resolve;
  });
  const cancel = jest.fn();
  mockRequest
    .mockReturnValueOnce({ result: old, cancel })
    .mockReturnValue({ result: Promise.resolve(scalar(42)), cancel: jest.fn() });
  const client = {
    request: mockRequest,
    stageText: () =>
      Promise.resolve({ content: { id: 'report-test', hash: 'test' }, valueType: 'text' }),
  } as unknown as BmClient;
  const producer = new ReportRuntime(
    () => Promise.resolve(client),
    () => undefined
  );
  const sync = () => {
    const graphSheet = currentSheet();
    producer.project(projectGraph(graphSheet), graphSheet, {}, 'test', '', sheet().loads);
    producer.synced();
  };
  const { canvas, sidebar } = views(id);
  act(sync);
  await canvas.findByText('Waiting…');
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
  act(() => {
    useSheetStore.setState(s => ({
      nodes: s.nodes.map(node =>
        node.kind === 'input.number' && node.id === src ? { ...node, text: '42' } : node
      ),
    }));
    sync();
  });
  await canvas.findByText('Count: 42');
  expect(sidebar.getByText('Count: 42')).toBeTruthy();
  await act(async () => {
    answerOld?.(scalar(24));
    await old;
  });
  expect(cancel).toHaveBeenCalled();
  expect(screen.queryByText('Count: 24')).toBeNull();
  fireEvent.change(sidebar.getByRole('textbox'), { target: { value: 'Count: ${count} today' } });
  expect(canvas.getByRole('textbox')).toHaveValue('Count: ${count} today');
  expect(canvas.getByText('Count: 42 today')).toBeTruthy();
  fireEvent.change(canvas.getByRole('textbox'), { target: { value: 'A new report' } });
  expect(sidebar.getByRole('textbox')).toHaveValue('A new report');
  expect(sheet().edges.some(edge => edge.to.port === reportPortId('count'))).toBe(false);
});

it('copies source with a check and writes resolved HTML and Markdown from one button', async () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const copies: string[] = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: async ([item]: ClipboardItem[]) => {
        copies.push(await (await item.getType('text/plain')).text());
      },
    },
  });
  const originalItem = globalThis.ClipboardItem;
  globalThis.ClipboardItem = class {
    constructor(private readonly types: Record<string, Promise<Blob>>) {}
    getType(type: string) {
      return this.types[type].then(blob => ({
        text: () =>
          new Promise<string>(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.readAsText(blob);
          }),
      }));
    }
  } as unknown as typeof ClipboardItem;
  const saves = new Map<string, string>();
  mockSave.mockImplementation(
    async (name: string, fill: (client: unknown, file: string) => Promise<void>) => {
      await fill(
        {
          fileWrite: (_file: string, _at: number, bytes: Uint8Array) =>
            Promise.resolve(
              saves.set(name, (saves.get(name) ?? '') + new TextDecoder().decode(bytes))
            ),
        },
        'saved'
      );
      return null;
    }
  );
  try {
    const id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
    const text = '# Title\n\n${empty | as=text}';
    sheet().editReport(id, { text });
    const { canvas } = views(id);
    const copy = canvas.getByRole('button', { name: 'Copy' });
    fireEvent.click(copy);
    await waitFor(() => expect(copy).toHaveAttribute('data-copy-complete'));
    expect(copies).toEqual([text]);
    fireEvent.click(canvas.getByRole('button', { name: 'Save the data as a file…' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'HTML (.html)' }));
    await waitFor(() => expect(saves.get('Report.html')).toContain('<h1 id="title">Title</h1>'));
    const { generator } = exportSignature('bitsmixer');
    const page = new DOMParser().parseFromString(saves.get('Report.html') ?? '', 'text/html');
    expect(page.querySelector('meta[name="generator"]')?.getAttribute('content')).toBe(generator);
    const footer = page.querySelector('body > footer:last-child');
    expect(footer?.textContent).toBe('Made with BinEye BitsMixer');
    expect(footer?.querySelector('a')?.getAttribute('href')).toBe('https://bineye.lytrax.io');
    fireEvent.click(canvas.getByRole('button', { name: 'Save the data as a file…' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Markdown (.md)' }));
    await waitFor(() => expect(saves.get('Report.md')).toContain('-->'));
    expect(saves.get('Report.md')).toBe(
      '# Title\n\nempty\n\n---\n\n' +
        '<sub>Made with [BinEye BitsMixer](https://bineye.lytrax.io)</sub>\n\n' +
        `<!-- ${generator} -->\n`
    );
    // A named report's files have its name
    act(() => sheet().setNodeName(id, 'Summary'));
    for (const [format, file] of [
      ['HTML (.html)', 'Summary.html'],
      ['Markdown (.md)', 'Summary.md'],
    ]) {
      fireEvent.click(canvas.getByRole('button', { name: 'Save the data as a file…' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: format }));
      await waitFor(() => expect(saves.has(file)).toBe(true));
    }
  } finally {
    globalThis.ClipboardItem = originalItem;
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('embeds a chosen file as a document source, replaces by address, and removes the old entry', async () => {
  const id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"/>';
  const bytes = new TextEncoder().encode(svg);
  const file = new Blob([bytes], { type: 'image/svg+xml' });
  file.arrayBuffer = () => Promise.resolve(bytes.buffer);
  jest.mocked(decodeImage).mockResolvedValue({
    dims: { width: 12, height: 12 },
    picture: document.createElement('img'),
    release: jest.fn(),
  });
  const address = 'https://images.example.test/chart.svg';
  const images = () => {
    const node = sheet().nodes.find(n => n.id === id);
    return node?.kind === 'monitor.report' ? node.images : [];
  };
  await storeReportImage(id, address, file);
  const [first] = images();
  expect(first).toMatchObject({ url: address, size: bytes.length });
  expect(useSourceStore.getState().sources[first.source]?.ref).toMatchObject({
    kind: 'data',
    mode: 'embedded',
  });
  await storeReportImage(id, address, file);
  expect(images()).toHaveLength(1);
  expect(useSourceStore.getState().sources[first.source]).toBeUndefined();
  removeReportImage(id, address);
  expect(images()).toEqual([]);
});

it('keeps moved and newly embedded Report images in the definition and its instance', async () => {
  const manifest = fromManifest(createManifest());
  useSheetsStore.getState().loadAll(manifest.sheets, manifest.activeSheet);
  const id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"/>';
  const bytes = new TextEncoder().encode(svg);
  const file = new Blob([bytes], { type: 'image/svg+xml' });
  file.arrayBuffer = () => Promise.resolve(bytes.buffer);
  jest.mocked(decodeImage).mockResolvedValue({
    dims: { width: 12, height: 12 },
    picture: document.createElement('img'),
    release: jest.fn(),
  });
  const urls = ['http://localhost:5600/moved.svg', 'http://localhost:5600/definition.svg'];
  const text = urls.map((url, i) => `![Image ${i}](${url})`).join('\n\n');
  sheet().editReport(id, { text });
  await storeReportImage(id, urls[0], file);
  expect(collapse([id])).toBe(true);
  await storeReportImage(id, urls[1], file);
  const report = sheet().nodes.find(node => node.id === id);
  if (report?.kind !== 'monitor.report') throw new Error('Report missing');
  expect(report.images.map(image => image.url)).toEqual(urls);
  for (const image of report.images) expect(isScopedSource(image.source)).toBe(true);
  const graphSheet = currentSheet();
  const client = {
    stageText: () =>
      Promise.resolve({ content: { id: 'report-test', hash: 'test' }, valueType: 'text' }),
  } as unknown as BmClient;
  const producer = new ReportRuntime(
    () => Promise.resolve(client),
    () => undefined
  );
  producer.project(
    projectGraph(graphSheet),
    graphSheet,
    useSourceStore.getState().sources,
    'definition',
    '',
    sheet().loads
  );
  producer.synced();
  const { canvas } = views(id);
  await canvas.findByAltText('Image 1');
  act(() => goTo(0));
  const instance = sheet().nodes.find(node => node.kind === 'chain');
  if (instance?.kind !== 'chain') throw new Error('Instance missing');
  const chain = useChainsStore
    .getState()
    .versions.find(version => version.hash === instance.definition.hash);
  expect(chain?.sources).toHaveLength(2);
  expect(chain?.sources.every(source => source.form === 'hex')).toBe(true);
  expect(report.images.every(image => !useSourceStore.getState().sources[image.source])).toBe(true);
});

it('drops an image source when its only sheet closes', () => {
  const manifest = fromManifest(createManifest());
  useSheetsStore.getState().loadAll(manifest.sheets, manifest.activeSheet);
  const tab = useSheetsStore.getState().add();
  const id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  const sources = useSourceStore.getState();
  const source = sources.newId();
  sources.put(source, {
    ref: { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '00' },
    state: 'ready',
    size: 1,
    value: { hex: '00' },
  });
  sheet().editReport(id, { images: [{ url: 'http://localhost:5600/only.png', source, size: 1 }] });
  useSheetsStore.getState().close(tab);
  expect(useSourceStore.getState().sources[source]).toBeUndefined();
});
