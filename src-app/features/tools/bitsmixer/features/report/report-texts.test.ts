import { i18n } from '@i18n';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmWindow } from '@shared/tools/bitsmixer/client/types';
import {
  reportViews,
  readReportView,
} from '@shared/tools/bitsmixer/projection/report-view-options';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { reportCommand } from './report-commands';
import { reportErrorText } from '@shared/tools/bitsmixer/report/errors';
import { reportHtml } from '@shared/tools/bitsmixer/report/export';
import { embedReportImage } from './report-embed';
import { reportOptions, reportWarningText } from '@shared/tools/bitsmixer/report/options';
import { renderReport, type ReportValue } from '@shared/tools/bitsmixer/report/render';
import {
  readReportSlot,
  reportReadError,
  reportWindow,
} from '@shared/tools/bitsmixer/report/values';
import { canvasPictures } from './report-pictures';
import { formatText, readReportImage } from './report-probe';
import { readReportViewExport } from '@shared/tools/bitsmixer/report/view-export';

const enc = new TextEncoder();
const { signal } = new AbortController();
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

/** An engine that answers every read from one value, of `size` bytes as it says */
function clientOf(bytes: Uint8Array, size = bytes.length): BmClient {
  return {
    request: (_node: string, _port: string, offset: number, length: number) => ({
      result: Promise.resolve({
        bytes: bytes.slice(offset, offset + length),
        offset,
        size,
        state: 'done',
      } as BmWindow),
      cancel: () => undefined,
    }),
  } as unknown as BmClient;
}

const short = clientOf(new Uint8Array(1));
const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
const largePng = clientOf(png, 11 * 1024 ** 2);
/** A PNG whose header asks for more pixels than a page draws */
const widePng = (() => {
  const bytes = new Uint8Array(40);
  bytes.set(png);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 100_000);
  view.setUint32(20, 100_000);
  return bytes;
})();

const slot = (type: string, client: BmClient) =>
  readReportSlot(
    client,
    'report',
    'in:a',
    { resultId: 'source', port: 'out', type },
    signal,
    formatText
  );
const view = (name: string, type: string, client: BmClient) => {
  const settings = readReportView('view=' + name);
  if (!settings) throw new Error(name);
  return readReportViewExport(
    client,
    'report',
    'in:a',
    'view',
    { resultId: 'source', port: 'out', type },
    settings,
    canvasPictures,
    signal
  );
};

const failures: [what: string, read: () => Promise<ReportValue> | ReportValue, text: string][] = [
  ['a short record', () => slot('record', short), 'The record is incomplete.'],
  ['a short list', () => slot('list<text>', short), 'The list is incomplete.'],
  ['a large image', () => slot('bytes', largePng), 'The image exceeds 10 MB.'],
  [
    'an image of too many pixels',
    () => slot('bytes', clientOf(widePng)),
    'The image exceeds the display limits.',
  ],
  [
    'a number that isn’t one',
    () => reportWindow('number', { bytes: new Uint8Array(), size: 0, offset: 0, state: 'done' }),
    'Invalid scalar value.',
  ],
  [
    'an image with no source',
    () => readReportImage(short, undefined, 1, signal),
    'Stored image is unavailable.',
  ],
  ['a tree of a short record', () => view('tree', 'record', short), 'The record is incomplete.'],
  ['a tree of a short list', () => view('tree', 'list<text>', short), 'The list is incomplete.'],
  ['a summary of a short record', () => view('hex', 'record', short), 'The record is incomplete.'],
  ['a view of a short list', () => view('text', 'list<text>', short), 'The list is incomplete.'],
  ['a view of no image', () => view('image', 'bytes', short), 'The value is not an image.'],
  ['a view of a large image', () => view('image', 'bytes', largePng), 'The image exceeds 10 MB.'],
  [
    'a view of too many pixels',
    () => view('image', 'bytes', clientOf(widePng)),
    'The image exceeds the display limits.',
  ],
  [
    'an error that isn’t one',
    () => Promise.reject('no' as unknown as Error),
    'Could not read the value.',
  ],
];

/** The page's body, as its bytes are written */
function bodyOf(
  text: string,
  values: ReadonlyMap<string, ReportValue>,
  images: ReportNode['images'] = [],
  stored?: ReadonlyMap<string, ReportValue>
) {
  const html = reportHtml(renderReport({ ...base, text, images }, values, stored));
  expect(html).toContain('<title>Report</title>');
  const start = '<body class="report-reading">';
  return html.slice(html.indexOf(start) + start.length, html.indexOf('</body>'));
}

it.each(failures)('writes %s into the page in its words', async (_what, read, text) => {
  const value = await Promise.resolve()
    .then(read)
    .catch((error: unknown) => reportReadError(error));
  expect(value).toEqual({ kind: 'error', text });
  expect(bodyOf('${a}', new Map([['a', value]]))).toBe(
    `<p><span class="report-slot-error">${text}</span></p>`
  );
});

it('writes a canvas that can’t be drawn on in its words', async () => {
  const context = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const counts = {
    request: () => ({
      result: Promise.resolve({ bytes: new Uint8Array(), offset: 0, size: 0, state: 'done' }),
      cancel: () => undefined,
    }),
  } as unknown as BmClient;
  const value = await view('entropy', 'bytes', counts).catch(reportReadError);
  expect(value).toEqual({ kind: 'error', text: 'Canvas drawing is unavailable.' });
  context.mockRestore();
});

it('writes waiting slots, notes and images the page doesn’t hold in the same bytes', () => {
  const [kept, waiting, failed, outside] = ['kept', 'waiting', 'failed', 'outside'].map(
    name => `https://images.example.test/${name}.png`
  );
  const images = [kept, waiting, failed].map(url => ({ url, source: url, size: 1 }));
  const values = new Map<string, ReportValue>([
    ['busy', { kind: 'waiting' }],
    [
      'long',
      reportWindow('text', {
        bytes: enc.encode('abc'),
        size: 3 * 1024 ** 2,
        offset: 0,
        state: 'done',
      }),
    ],
  ]);
  const body = bodyOf(
    [
      '${busy}',
      '${long}',
      `![](${waiting})`,
      `![](${failed})`,
      `![](${outside})`,
      '![](none)',
    ].join('\n\n'),
    values,
    images,
    new Map([[failed, { kind: 'error', text: 'Stored image is unavailable.' }]])
  );
  expect(body).toBe(
    '<p><span class="report-slot-waiting">Waiting…</span></p>' +
      '<p class="report-slot-text">abc</p>' +
      '<p><small class="report-slot-note">first 64 KB of 3 MB</small></p>' +
      '<p><span class="report-slot-waiting">Stored image · Waiting…</span></p>' +
      '<p><span class="report-slot-error">Stored image · Stored image is unavailable.</span></p>' +
      `<p><span class="report-image-placeholder">External image · ${outside}</span></p>` +
      '<p><span>Image unavailable</span></p>'
  );
});

describe('an image that can’t be embedded', () => {
  const address = 'https://images.example.test/a.png';
  const { fetch } = globalThis;
  afterEach(() => {
    globalThis.fetch = fetch;
  });

  it.each([
    ['address', 'file:///a.png', undefined, 'Use an HTTP or HTTPS image address.'],
    [
      'fetch',
      address,
      () => Promise.reject(new TypeError('Failed to fetch')),
      'Could not fetch the image. The server may disallow cross-origin access.',
    ],
    [
      'status',
      address,
      () => Promise.resolve({ ok: false, status: 404 }),
      'The server returned HTTP 404.',
    ],
    [
      'emptyImage',
      address,
      () => Promise.resolve({ ok: true, body: null }),
      'The server returned an empty image.',
    ],
  ])('says why by its key: %s', async (name, url, answer, text) => {
    globalThis.fetch = jest.fn(answer as () => Promise<unknown>) as unknown as typeof fetch;
    const error: unknown = await embedReportImage(url).catch((error: unknown) => error);
    expect(error).toMatchObject({ code: 'op-error', key: 'nodes.report.errors.' + name });
    expect(reportErrorText(error)).toBe(text);
  });
});

it('keeps the words of an error with no key', () => {
  expect(reportErrorText(new Error('The source image could not be decoded.'))).toBe(
    'The source image could not be decoded.'
  );
});

it.each([
  ['', 'empty', 'Enter an option after the separator.'],
  ['as', 'incomplete', 'Incomplete option: as'],
  ['as={{x}}', 'incomplete', 'Incomplete option: as={{x}}'],
  ['color=red', 'unknown', 'Unknown option: color'],
  ['as=$&@(a)', 'invalid', 'Invalid value for as: $&@(a)'],
  ['view=hex, as=code', 'ignored', 'as is ignored while a view is set'],
])('warns of the option “%s” in words', (typed, code, text) => {
  const { warnings } = reportOptions('text', typed);
  expect(warnings.map(warning => warning.code)).toEqual([code]);
  expect(warnings.map(reportWarningText)).toEqual([text]);
});

it('names every option a slot takes', () => {
  const options = ['text', 'image', 'number', 'list<text>'].flatMap(type => [
    ...reportOptions(type, undefined).fields,
    ...reportViews(type).flatMap(view => reportOptions(type, 'view=' + view).fields),
  ]);
  const names = new Map(
    options.map(({ key }) => [key, i18n.t(`tools.bitsmixer.nodes.report.options.${key}`)])
  );
  expect(Object.fromEntries(names)).toEqual({
    view: 'View',
    as: 'Display as',
    lang: 'Code language',
    width: 'Width',
    height: 'Height',
    align: 'Alignment',
    base: 'Base',
    group: 'Group digits',
    encoding: 'Encoding',
    block: 'Block size',
    mode: 'Mode',
    zoom: 'Zoom',
  });
});

it.each([
  ['bold', '****'],
  ['heading', '## Heading'],
  ['link', '[Link](https://)'],
  ['quote', '> Quote'],
  ['image', '![Image](https://)'],
  ['table', '| Column | Column |\n| --- | --- |\n| Cell | Cell |'],
  ['bullet', '- Item'],
  ['numbered', '1. Item'],
  ['task', '- [ ] Task'],
] as const)('starts an empty %s with its text', (command, text) => {
  expect(reportCommand(command, '', 0, 0).text).toBe(text);
});

it('a value made with a secret is written (covered)', () => {
  const error = new BmError('op-error', 'covered', { key: 'engine.errors.covered', values: {} });
  expect(reportReadError(error)).toEqual({ kind: 'inline', text: '(covered)' });
});
