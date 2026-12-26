/**
 * The Report's coloured code blocks: which blocks are coloured, that they wait for the grammars,
 * and what the preview, both exports and the runtime's `html` carry. The first tests run before
 * the grammars are loaded; loading them is for the file's life
 */
import '@i18n';
import { act, render, screen, within } from '@testing-library/react';
import hljs from 'highlight.js/lib/core';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmGraph } from '@shared/tools/bitsmixer/client/types';
import { projectDefinition } from '@shared/tools/bitsmixer/projection';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { createManifest } from '@shared/format/bitsmixer';
import { themeColor, themeCssColor } from '@shared/theme/theme';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { ReportRuntime } from '@/bitsmixer/engine/report-runtime';
import { collapse } from '@/bitsmixer/stores/chain-actions';
import { isOpen } from '@/bitsmixer/stores/open-chain';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { fromManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import {
  colouredReportParts,
  reportHtml,
  reportMarkdownExport,
} from '@shared/tools/bitsmixer/report/export';
import {
  highlightedCode,
  loadReportHighlighter,
  reportGrammar,
  reportHighlighterReady,
  REPORT_LANGUAGES,
} from '@shared/tools/bitsmixer/report/highlight';
import { ReportMonitorView } from './report-monitor-node';
import {
  plainText,
  renderReport,
  reportAwaitsHighlight,
  REPORT_TEXT_MAX,
  type ReportElement,
  type ReportPart,
  type ReportRenderCache,
  type ReportValue,
} from '@shared/tools/bitsmixer/report/render';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: jest.fn() }) },
}));

const sheet = useSheetStore.getState;
const position = { x: 0, y: 0 };
const size = { width: 840, height: 380, resizing: false };
const base: ReportNode = {
  id: 'report',
  ...position,
  kind: 'monitor.report',
  width: 840,
  height: 380,
  text: '',
  syntax: 'dollar',
  mode: 'split',
  slots: [],
  images: [],
};

const fence = (language: string, code: string) => '```' + language + '\n' + code + '\n```';
const text = [
  fence('js', 'const answer = 42; // why'),
  fence('py', 'def f(x):\n    return "<a>" + x'),
  '${data}',
  '${source | as=code, lang=c}',
  '${source | as=code, lang=cobol}',
  fence('', 'plain'),
  '| t |\n| - |\n| ${data} |',
].join('\n\n');
const values = new Map<string, ReportValue>([
  ['data', { kind: 'code', language: 'json', text: '{"a": [1, true, "s"]}' }],
  ['source', { kind: 'paragraph', text: 'int main(void) { return 0; }' }],
]);

function codes(parts: ReportPart[]): ReportElement[] {
  return parts.flatMap(part =>
    typeof part === 'string' ? [] : part.tag === 'code' ? [part] : codes(part.children)
  );
}
const draw = (cache?: ReportRenderCache, source = text) =>
  renderReport({ ...base, text: source }, values, new Map(), cache);

function setup() {
  const published: string[] = [];
  const client = {
    request: jest.fn(),
    stageText: (bytes: Uint8Array) => {
      published.push(new TextDecoder().decode(bytes));
      return Promise.resolve({
        content: { id: 'page-' + published.length, hash: String(published.length) },
        valueType: 'text',
      });
    },
  } as unknown as BmClient;
  const runtime = new ReportRuntime(() => Promise.resolve(client), jest.fn());
  return { runtime, published };
}

const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 250)));

const code = fence('js', 'let x = 1;');

function Drawn({ id }: { id: string }) {
  const node = useSheetStore(s => s.nodes.find(n => n.id === id)) as ReportNode;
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

let plainPage = '';
let plainMarkdown = '';

it('names each grammar by its own aliases, and shell for Bash', () => {
  for (const [grammar, aliases] of Object.entries(REPORT_LANGUAGES)) {
    const define = jest.requireActual<(h: typeof hljs) => { aliases?: string[] }>(
      'highlight.js/lib/languages/' + grammar
    );
    expect(aliases.filter(name => name !== 'shell')).toEqual(define(hljs).aliases ?? []);
  }
  expect(reportGrammar('JS')).toBe('javascript');
  expect(reportGrammar('shell')).toBe('bash');
  expect(reportGrammar('toml')).toBe('ini');
  expect(reportGrammar('html')).toBe('xml');
  for (const other of ['cobol', 'csv', 'hex', 'constructor', '', undefined])
    expect(reportGrammar(other)).toBeUndefined();
});

it('asks for the grammars only for a known language, drawing plain until they come', () => {
  expect(reportHighlighterReady()).toBe(false);
  expect(reportAwaitsHighlight(draw(undefined, fence('cobol', 'x') + '\n\n' + code))).toBe(true);
  expect(reportAwaitsHighlight(draw(undefined, fence('cobol', 'x') + '\n\nword'))).toBe(false);
  const parts = draw();
  for (const block of codes(parts))
    expect(block.children.every(c => typeof c === 'string')).toBe(true);
  plainPage = reportHtml(parts);
  plainMarkdown = reportMarkdownExport(parts);
  expect(plainPage).not.toContain('<span class="hljs-');
});

it('publishes the html once, coloured, with no view mounted', async () => {
  expect(reportHighlighterReady()).toBe(false);
  sheet().reset();
  const id = sheet().addNode({ kind: 'monitor.report' }, position);
  sheet().editReport(id, { text: code });
  const { runtime, published } = setup();
  runtime.project(projectGraph(currentSheet()), currentSheet(), {}, 'tab', '', 1);
  runtime.synced();
  await settle();
  expect(published).toHaveLength(1);
  expect(published[0]).toContain('<span class="hljs-keyword">let</span>');
  const saved = reportHtml(
    await colouredReportParts(() =>
      renderReport(currentSheet().nodes[0] as ReportNode, new Map(), new Map())
    )
  );
  expect(saved).toBe(published[0]);
  runtime.dispose();
});

it('colours each block by its fence, its lang option or the detected format', async () => {
  await loadReportHighlighter();
  const parts = draw();
  const [js, py, json, c, cobol, plain, cell] = codes(parts);
  for (const block of [js, py, json, c, cell]) expect(block.highlighted).toBe(true);
  for (const block of [cobol, plain]) {
    expect(block.highlighted).toBeUndefined();
    expect(block.children).toEqual([expect.any(String)]);
  }
  expect(cobol.attrs.class).toBe('language-cobol');
  const html = reportHtml(parts);
  expect(html).toContain('<span class="hljs-comment">// why</span>');
  expect(html).toContain('<span class="hljs-keyword">def</span>');
  expect(html).toContain('<span class="hljs-attr">&quot;a&quot;</span>');
  expect(html).toContain('<span class="hljs-type">int</span>');
  expect(html).toContain('&lt;a&gt;');
  expect(plainText([py])).toBe('def f(x):\n    return "<a>" + x');
  // The page's colours are its own, the light ones, whatever the app shows
  expect(html).toContain(
    `color: var(--report-code-keyword, ${themeColor('tools.bitsmixer.report.code.keyword', 'light')})`
  );
  const body = (page: string) => page.slice(page.indexOf('<body'));
  expect(body(html).replace(/<\/?span[^>]*>/g, '')).toBe(body(plainPage));
  expect(reportMarkdownExport(parts)).toBe(plainMarkdown);
});

it('leaves a block over the cap plain, and keeps a C# fence’s name', () => {
  const long = fence('json', '"' + 'a'.repeat(REPORT_TEXT_MAX) + '"');
  const [block] = codes(draw(undefined, long));
  expect(block.highlighted).toBeUndefined();
  expect(block.awaitsHighlight).toBeUndefined();
  const [sharp] = codes(draw(undefined, fence('c#', 'var x = 1;')));
  expect(sharp.attrs.class).toBe('language-c#');
  expect(sharp.highlighted).toBe(true);
});

it('highlights a block again only when its text or language changes', () => {
  const cache: ReportRenderCache = {};
  const before = codes(draw(cache, code + '\n\nafter'));
  const after = codes(draw(cache, code + '\n\nafter, typed'));
  expect(after[0]).toBe(before[0]);
  // Drawn again with no cache (the saved page), or with another block around it
  const wrapped = codes(draw(undefined, '<details>\n\n' + code + '\n\n</details>'));
  expect(wrapped[0].children).toBe(before[0].children);
  const other = codes(draw(cache, fence('ts', 'let x = 1;')));
  expect(other[0].children).not.toBe(before[0].children);
  expect(highlightedCode('javascript', 'let x = 1;')).toBe(before[0].children);
});

it('colours the canvas, the sidebar and a document opened or switched to', () => {
  sheet().reset();
  const id = sheet().addNode({ kind: 'monitor.report' }, position);
  sheet().editReport(id, { text: code });
  const drawn = render(<Drawn id={id} />);
  const keywords = (name: string) =>
    within(screen.getByRole('region', { name })).getByText('let', { selector: '.hljs-keyword' });
  expect(keywords('Canvas')).toBeTruthy();
  expect(keywords('Sidebar')).toBeTruthy();
  const preview = drawn.container.querySelector<HTMLElement>('[data-bm-report-preview]');
  expect(preview?.style.getPropertyValue('--report-code-keyword')).toBe(
    themeCssColor('tools.bitsmixer.report.code.keyword')
  );
  drawn.unmount();
  render(<Drawn id={id} />);
  expect(keywords('Canvas')).toBeTruthy();
});

it('colours a Report in an opened chain definition, and publishes its instance coloured', async () => {
  const manifest = fromManifest(createManifest());
  useSheetsStore.getState().loadAll(manifest.sheets, manifest.activeSheet);
  const id = sheet().addNode({ kind: 'monitor.report' }, position);
  sheet().editReport(id, { text: code });
  const view = sheet().addNode({ kind: 'monitor.text' }, position);
  sheet().connect({ node: id, port: 'html' }, { node: view, port: 'in' });
  expect(collapse([id])).toBeTruthy();
  // Collapsing the whole sheet shows the new definition
  expect(isOpen()).toBe(true);
  const drawn = render(<Drawn id={id} />);
  expect(
    within(screen.getByRole('region', { name: 'Canvas' })).getByText('let', {
      selector: '.hljs-keyword',
    })
  ).toBeTruthy();
  drawn.unmount();
  const { useChainsStore } = await import('@/bitsmixer/stores/chains');
  const definition = useChainsStore.getState().versions.at(-1) as ChainDoc;
  const body = projectDefinition(definition, chainReadOf([definition], []), specOf);
  const graph: BmGraph = {
    nodes: { one: { type: 'chain', chain: definition.hash, params: {} } },
    chains: { [definition.hash]: body },
    wires: [],
  };
  const { runtime, published } = setup();
  runtime.project(graph, { nodes: [], edges: [] }, {}, 'tab', '', 2);
  runtime.synced();
  await settle();
  expect(published).toHaveLength(1);
  expect(published[0]).toContain('<span class="hljs-keyword">let</span>');
  runtime.dispose();
});
