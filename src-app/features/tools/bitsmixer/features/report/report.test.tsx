import '@i18n';
import { readFileSync } from 'node:fs';
import { createRef } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import { REPORT_HTML, reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { BmWindow } from '@shared/tools/bitsmixer/client/types';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { fromManifest, nodeToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { reportHtml, reportMarkdownExport } from '@shared/tools/bitsmixer/report/export';
import { reportImageData } from '@shared/tools/bitsmixer/report/images';
import { ReportPreview, removeReportImage } from './report-preview';
import { reportLink, renderReport, type ReportValue } from '@shared/tools/bitsmixer/report/render';
import { REPORT_TEXT_MAX, reportWindow } from '@shared/tools/bitsmixer/report/values';
import { reportOptions, writeOption } from '@shared/tools/bitsmixer/report/options';
import { reportMarkdown } from '@shared/tools/bitsmixer/projection/report-markdown';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle r="5"/></svg>';
const url = 'https://images.example.test/chart.svg';
const enc = new TextEncoder();
const image = { url, size: enc.encode(svg).length, source: 'src-1' };
const imageData = 'data:image/svg+xml;base64,' + btoa(svg);
const base: ReportNode = {
  id: 'report',
  x: 0,
  y: 0,
  kind: 'monitor.report',
  width: 840,
  height: 380,
  text: '',
  syntax: 'dollar',
  mode: 'split',
  slots: [],
  images: [],
};
const report = (text: string, values = new Map<string, ReportValue>(), images = base.images) =>
  renderReport(
    { ...base, text, images },
    values,
    new Map([[image.source, { kind: 'image', data: imageData }]])
  );
const windowOf = (bytes: Uint8Array, size = bytes.length): BmWindow => ({
  bytes,
  size,
  offset: 0,
  state: 'done',
});

it('draws GFM through React and displays disallowed HTML as text', () => {
  const parts = report(
    [
      '# Section',
      '',
      '| A | B |',
      '| - | - |',
      '| **bold** | ~~old~~ |',
      '',
      '- [x] Done',
      '',
      '<kbd onclick="danger()">Key</kbd> <b title="fine">Bold</b> <u>under</u> <br>',
      '<script>danger()</script><iframe src="https://bad.example"></iframe>',
      '<details open style="color:red"><summary>More</summary><sub>2</sub><sup>3</sup></details>',
      '[unsafe](javascript:alert%281%29) <a href="java&#115;cript:alert(1)">raw</a>',
      '<!-- <img src="https://bad.example"> -->',
    ].join('\n')
  );
  const preview = createRef<HTMLDivElement>();
  const { container } = render(<ReportPreview node={base.id} parts={parts} preview={preview} />);
  expect(screen.getByRole('heading', { name: 'Section' })).toHaveAttribute('id', 'section');
  expect(screen.getByRole('table')).toHaveTextContent('bold');
  expect(screen.getByRole('checkbox')).toBeDisabled();
  expect(screen.getByRole('checkbox')).toBeChecked();
  expect(container.querySelector('kbd')).toHaveTextContent('Key');
  expect(container.querySelector('kbd')).not.toHaveAttribute('onclick');
  expect(container.querySelector('details')).toHaveAttribute('open');
  expect(container.querySelector('details')).not.toHaveAttribute('style');
  expect(container.querySelector('script, iframe, a, img')).toBeNull();
  expect(container).toHaveTextContent('<script>danger()</script>');
  expect(container).toHaveTextContent('<img src="https://bad.example">');
});

it('scopes fragments to the preview and calls the desktop opener on a click', () => {
  const open = jest.fn().mockResolvedValue(null);
  const original = window.openExternalUrl;
  window.openExternalUrl = open;
  try {
    const preview = createRef<HTMLDivElement>();
    render(
      <ReportPreview
        node={base.id}
        parts={report('[Go](#section) [Page](https://example.test/)\n\n## Section')}
        preview={preview}
      />
    );
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Go' })).toHaveAttribute('href', '#section');
    fireEvent.click(screen.getByRole('link', { name: 'Go' }));
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: 'Page' }));
    expect(open).toHaveBeenCalledWith('https://example.test/');
    for (const unsafe of [
      'javascript:1',
      'java\nscript:1',
      'data:text/html,test',
      'file:///C:/test',
      'vbscript:1',
    ])
      expect(reportLink(unsafe)).toBeNull();
  } finally {
    window.openExternalUrl = original;
  }
});

it('draws values in their own form and exports the same safe document', () => {
  const value = 'a'.repeat(3 * 1024 ** 2);
  const first = enc.encode(value.slice(0, REPORT_TEXT_MAX + 1));
  const long = reportWindow('text', windowOf(first, value.length));
  const values = new Map<string, ReportValue>([
    ['number', reportWindow('number', windowOf(Uint8Array.of(0, 0, 8, 0, 42)))],
    ['flag', reportWindow('bool', windowOf(Uint8Array.of(1)))],
    ['short', { kind: 'inline', text: '*literal* <img src="x">' }],
    ['long', long],
    ['json', reportWindow('text', windowOf(enc.encode('{\n  "x": 1\n}')), 'json')],
    ['yaml', reportWindow('text', windowOf(enc.encode('x: 1')), 'yaml')],
    ['xml', reportWindow('text', windowOf(enc.encode('<x/>')), 'xml')],
    ['toml', reportWindow('text', windowOf(enc.encode('x = 1')), 'toml')],
    ['csv', reportWindow('text', windowOf(enc.encode('x,y\n1,2')), 'csv')],
    ['bytes', reportWindow('bytes', windowOf(Uint8Array.of(0, 255, 171)))],
    ['list', { kind: 'list', items: ['one', 'two'] }],
    ['image', { kind: 'image', data: imageData }],
    ['busy', { kind: 'waiting' }],
    ['failed', { kind: 'error', text: 'Invalid input.' }],
  ]);
  const parts = report(
    [...values.keys(), 'unwired'].map(name => '${' + name + '}').join('\n\n'),
    values
  );
  const html = reportHtml(parts);
  expect(html).toContain('>true</p>');
  expect(html).toContain('*literal* &lt;img');
  expect(html).toContain('first 64 KB of 3 MB');
  expect(html).toContain('00 ff ab');
  for (const format of ['json', 'yaml', 'xml', 'toml', 'csv'])
    expect(html).toContain('class="language-' + format + '"');
  expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
  expect(html).toContain(imageData);
  expect(html).toContain('Waiting…');
  expect(html).toContain('Invalid input.');
  expect(html).toContain('>unwired</span>');
  expect(html).not.toContain('<script');
  const markdown = reportMarkdownExport(parts);
  expect(markdown).toContain('```hex\n00 ff ab');
  expect(markdown).toContain('- one\n- two');
  expect(markdown).toContain(imageData);
});

it('uses an embedded address everywhere in the report and keeps missing images local', () => {
  const source = `![Chart](${url}) and <img alt="Chart two" src="${url}">`;
  const preview = createRef<HTMLDivElement>();
  const { rerender } = render(
    <ReportPreview node={base.id} parts={report(source)} preview={preview} />
  );
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Embed' })).toHaveLength(2);
  rerender(
    <ReportPreview node={base.id} parts={report(source, new Map(), [image])} preview={preview} />
  );
  expect(screen.getByRole('img', { name: 'Chart' })).toHaveAttribute('src', imageData);
  expect(screen.getByRole('img', { name: 'Chart two' })).toHaveAttribute('src', imageData);
  expect(screen.queryByRole('button', { name: 'Embed' })).toBeNull();
  expect(reportImageData(new Uint8Array(10 * 1024 ** 2 + 1))).toBeNull();
  expect(within(preview.current as HTMLElement).getAllByRole('img')).toHaveLength(2);
});

it('round trips the Report and a sheet with older node kinds through the manifest', () => {
  const node: ReportNode = {
    ...base,
    text: '# Chart\n\n%a%\n\n![Chart](' + url + ')',
    syntax: 'percent',
    mode: 'preview',
    slots: [{ name: 'a' }],
    images: [image],
  };
  const manifest = createManifest('test-report');
  manifest.sources.push({
    id: image.source,
    kind: 'data',
    kindVersion: 1,
    mode: 'embedded',
    masking: null,
    size: image.size,
    entry: 'sources/src-1/1.bin',
  });
  const sheet = manifest.sheets[0];
  const older = {
    id: 'text',
    type: 'monitor',
    monitorType: 'text',
    x: 10,
    y: 10,
    width: 560,
    height: 320,
  } as const;
  sheet.nodes.push(older, { ...nodeToDoc(node), slots: [{ name: 'a', view: 'future' }] });
  sheet.edges.push({
    from: { node: node.id, port: REPORT_HTML },
    to: { node: older.id, port: 'in' },
  });
  const saved = serializeManifest(manifest);
  expect(saved).toMatch(/"view"\s*:\s*"future"/);
  const parsed = parseManifest(saved);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
  const read = fromManifest(parsed.manifest).sheets[0];
  expect(read.nodes[1]).toEqual(node);
  expect(nodeToDoc(read.nodes[0])).toEqual(older);
  expect(read.edges).toEqual(sheet.edges);
});

it('projects only the generated HTML into the engine and saves image removal in the sheet', () => {
  const store = useSheetStore.getState;
  store().reset();
  const src = store().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const id = store().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  const text = store().addNode({ kind: 'monitor.text' }, { x: 0, y: 0 });
  store().editReport(id, { text: '${value}', images: [image] });
  store().connect({ node: src, port: 'out' }, { node: id, port: reportPortId('value') });
  store().connect({ node: id, port: REPORT_HTML }, { node: text, port: 'in' });
  const graph = projectGraph(currentSheet());
  expect(graph.nodes[id]).toEqual({
    type: 'input',
    value: { pending: 'report', valueType: 'text' },
  });
  expect(graph.wires?.some(wire => wire.to.startsWith(id + '.'))).toBe(false);
  expect(graph.wires?.some(wire => wire.from === id + '.out')).toBe(true);
  removeReportImage(id, url);
  expect(store().nodes.find(n => n.id === id)).toMatchObject({ images: [] });
});

it('draws and exports each occurrence with its own options', () => {
  const picture = { kind: 'image', data: imageData } as const;
  const values = new Map<string, ReportValue>([
    ['image', picture],
    ['number', { kind: 'number', text: '12345' }],
    ['list', { kind: 'list', items: ['One', 'Two'] }],
    ['text', reportWindow('bytes', windowOf(enc.encode('Testing')), undefined, 'Testing')],
  ]);
  const text = [
    '${image | width=240, height=50%, align=center}',
    '${number | base=16}',
    '${number | group=on}',
    '${list | as=numbered}',
    '${list | as=table}',
    '${text}',
    '${text | as=hex}',
    '${text | as=quote}',
    '${text | as=code, lang=xml}',
    '${text | as=unknown}',
  ].join('\n\n');
  const parts = report(text, values);
  const html = reportHtml(parts);
  expect(html).toContain('width:240px;height:50%;display:block;margin-inline:auto');
  expect(html).toContain('<p>3039</p>');
  expect(html).toContain('<p>12,345</p>');
  expect(html).toContain('<ol><li>One</li><li>Two</li></ol>');
  expect(html).toContain('<table><tbody><tr><td>One</td></tr>');
  expect(html).toContain('<p>Testing</p>');
  expect(html).toContain('54 65 73 74 69 6e 67');
  const exportedQuote = new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector('blockquote');
  expect(exportedQuote?.textContent).toBe('Testing');
  expect(html).toContain('<code class="language-xml">Testing</code>');
  const md = reportMarkdownExport(parts);
  expect(md).toContain('width="240px" height="50%" align="center"');
  expect(md).toContain('1. One\n2. Two');
  expect(md).toContain('```xml\nTesting\n```');
  expect(reportHtml(report(md))).toContain('width:240px;height:50%');
});

it('flows plain text and quotes and sizes scroll boxes in both preview and HTML', () => {
  const text = readFileSync(
    'src-app/features/tools/bitsmixer/features/report/__fixtures__/long-text.txt',
    'utf8'
  ).replace(/\r\n/g, '\n');
  const values = new Map<string, ReportValue>([
    ['long', { kind: 'paragraph', text }],
    ['short', { kind: 'code', language: 'json', text: '{"short":true}' }],
  ]);
  const source = [
    '${long | as=code}',
    '${long | as=text}',
    '${long | as=text, height=200}',
    '${long}',
    '${long | as=quote}',
    '${long | as=quote, height=1200}',
    '${long | as=hex, height=79}',
    '${short}',
    '```txt\nWritten fence\n```',
  ].join('\n\n');
  const parts = report(source, values);
  const { container } = render(
    <ReportPreview node={base.id} parts={parts} preview={createRef()} />
  );
  const html = new DOMParser().parseFromString(reportHtml(parts), 'text/html');
  for (const root of [container, html]) {
    const blocks = [...root.querySelectorAll<HTMLElement>('pre, p.report-slot-text, blockquote')];
    expect(blocks.map(block => block.style.maxHeight)).toEqual([
      '360px',
      '',
      '',
      '',
      '',
      '',
      '360px',
      '360px',
      '360px',
    ]);
    expect(blocks.map(block => block.style.height)).toEqual([
      '',
      '',
      '200px',
      '',
      '',
      '1200px',
      '',
      '',
      '',
    ]);
    expect(blocks.map(block => block.tabIndex)).toEqual([0, -1, 0, -1, -1, 0, 0, 0, 0]);
    expect(blocks[0].textContent).toBe(text);
    expect(blocks[1].textContent).toBe(text);
    expect(blocks[2].textContent).toBe(text);
    expect(blocks[7].textContent).toBe('{"short":true}');
  }
  const md = reportMarkdownExport(parts);
  expect(md).toBe(reportMarkdownExport(report(source.replace(/, height=\d+/g, ''), values)));
  expect(md).toContain(text);
});

it('gets view choices from monitor ports and removes only view settings in one occurrence', () => {
  const node = { ...base, text: '${image | height=450, view=image, zoom=3, as=quote, width=80}' };
  const {
    occurrences: [slot],
  } = reportMarkdown(node);
  const options = reportOptions('image', slot.options);
  expect(options.fields.map(field => field.key)).toEqual(['view', 'height', 'zoom']);
  expect(options.fields[0].choices).toEqual(['hex', 'text', 'entropy', 'image']);
  expect(options.warnings).toContainEqual({ code: 'ignored', values: { option: 'as' } });
  expect(reportOptions('record', 'view=entropy').warnings).toContainEqual({
    code: 'invalid',
    values: { option: 'view', typed: 'entropy' },
  });
  // A histogram's counts: the graph, without what only bytes have
  const counts = reportOptions('list<number>', 'view=entropy, mode=entropy, as=table');
  expect(counts.fields[0].choices).toEqual(['hex', 'text', 'tree', 'entropy']);
  expect(counts.fields.map(field => field.key)).toEqual(['view', 'height']);
  expect(counts.warnings).toEqual([{ code: 'ignored', values: { option: 'as' } }]);
  expect(reportOptions('list<bytes>', 'view=hex').fields[0].choices).toEqual([
    'hex',
    'text',
    'tree',
  ]);
  expect(writeOption(slot, '}', 'view', '')).toBe('${image | as=quote, width=80}');
});

it('reopens hostile and delimiter-like Markdown export values as data', () => {
  const hostile = 'a\n\n![t](https://evil.example/p.png)\n\n[Link](https://evil.example/)';
  const plain = '- dash\n+ plus\n1. ordered\n=\n---\n    indent\n&lt;b&gt;\nhttps://evil.example/';
  const parts = report(
    '| One |\n| --- |\n| ${cell} |\n\n${plain}\n\n`&lt;b&gt;`',
    new Map([
      ['cell', { kind: 'paragraph', text: hostile }],
      ['plain', { kind: 'paragraph', text: plain }],
    ])
  );
  const md = reportMarkdownExport(parts);
  expect(md).toContain('a&#10;&#10;![t]');
  const reopened = report(md);
  render(<ReportPreview node="reopened" parts={reopened} preview={createRef()} />);
  const preview = document.querySelector('[data-bm-report-preview]');
  expect(preview?.querySelector('td')?.textContent).toBe(hostile);
  expect(preview?.querySelector('code')?.textContent).toBe('&lt;b&gt;');
  expect(
    preview?.querySelectorAll('img,a,[data-bm-report-image-placeholder],ol,ul,hr')
  ).toHaveLength(0);
  expect(preview?.textContent).toContain('- dash');
  expect(preview?.textContent).toContain('1. ordered');
  expect(preview?.textContent).toContain('    indent');
  expect(preview?.textContent).toContain('&lt;b&gt;');
});

it.each([
  ['details', '<details open>\n<summary>More</summary>', '</details>'],
  ['blockquote', '<blockquote>', '</blockquote>'],
  ['p', '<p>', '</p>'],
  ['table', '<table>\n<tbody><tr><td>', '</td></tr></tbody></table>'],
])('keeps multiline raw %s in one cached block and in both exports', (tag, start, end) => {
  const node = { ...base, text: `${start}\n\nSome **text**\n\n${end}\n\nAfter` };
  const values = new Map<string, ReportValue>();
  const cache = {};
  const parts = renderReport(node, values, new Map(), cache);
  const edited = renderReport({ ...node, text: node.text + ' edited' }, values, new Map(), cache);
  expect(edited[0]).toBe(parts[0]);
  expect(reportHtml(parts)).toBe(reportHtml(renderReport(node, values)));
  for (const content of [parts, report(reportMarkdownExport(parts))]) {
    const { container, unmount } = render(
      <ReportPreview node={base.id} parts={content} preview={createRef()} />
    );
    expect(container.querySelector(tag + ' strong')).toHaveTextContent('text');
    expect(container.querySelector(tag)).not.toHaveTextContent('After');
    unmount();
  }
});

it('round trips decimals, ordered-list markers and hard breaks in slot quotes', () => {
  const numbers = '2.5\n3.14\nVersion 2.0\n1) marker\n2. marker';
  const parts = report(
    '${numbers}\n\n${quote | as=quote}',
    new Map([
      ['numbers', { kind: 'paragraph', text: numbers }],
      ['quote', { kind: 'paragraph', text: 'a\nb' }],
    ])
  );
  const exported = reportMarkdownExport(parts);
  const { container } = render(
    <ReportPreview node={base.id} parts={report(exported)} preview={createRef()} />
  );
  expect(container.querySelector('p')?.textContent).toBe(numbers.replace(/\n/g, ''));
  expect(container.querySelector('ol')).toBeNull();
  expect(container.querySelector('blockquote br')).toBeInTheDocument();
  expect(container.querySelector('blockquote')).toHaveTextContent('ab');
});

it.each(['kbd', 'mark', 'sub', 'sup', 'u', 'details', 'summary'])(
  'reopens a value inside inline %s without creating a link or image',
  tag => {
    const text = '![t](https://evil.example/p.png) https://evil.example';
    const parts = report(`x <${tag}>\${v}</${tag}>!`, new Map([['v', { kind: 'inline', text }]]));
    const reopened = report(reportMarkdownExport(parts));
    const { container } = render(
      <ReportPreview node={base.id} parts={reopened} preview={createRef()} />
    );
    expect(container.querySelector(tag)?.textContent).toBe(text);
    expect(container.querySelector('a,img,[data-bm-report-image-placeholder]')).toBeNull();
  }
);
