/**
 * @jest-environment node
 */
import { version } from '../../../package.json';
import { bytesToBase64 } from '../utils/base64';
import type { NotRun } from './output';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  dataSource,
  inputNode,
  runDocument,
  runProgram,
  utf8,
  viewNode,
} from './test-documents';

const SIGNATURE =
  '\n---\n\n<sub>Made with [BinEye BitsMixer](https://bineye.lytrax.io)</sub>\n\n' +
  `<!-- BinEye ${version} (BitsMixer) -->\n`;

const slotWire = (from: string, slot: string) => ({
  from: { node: from, port: 'out' },
  to: { node: 'r', port: `slot:${slot}` },
});

/** A Report named Summary, `text` in its brace syntax, its slot `a` wired from an Input of `hex` */
const reportDocument = (text: string, hex = '68656c6c6f') =>
  bitsMixerDocument(
    [
      bitsMixerSheet(
        's',
        'Sheet',
        [
          inputNode('a', 'src'),
          { ...viewNode('r', 'report', 'Summary'), text, slots: [{ name: 'a' }] },
        ],
        [slotWire('a', 'a')]
      ),
    ],
    [dataSource('src', hex, { form: 'hex' })]
  );

/** A list of 64-bit floats (list-value.ts): one after another, then its trailer */
function floatList(values: number[]): Uint8Array {
  const items = values.map(value => {
    const bytes = new Uint8Array(12);
    bytes.set([1, 1, 64, 0]);
    new DataView(bytes.buffer).setFloat64(4, value, true);
    return bytes;
  });
  const payload = items.length * 12;
  const list = new Uint8Array(payload + 64);
  items.forEach((item, i) => list.set(item, i * 12));
  const trailer = new DataView(list.buffer, payload);
  list.set(utf8('BML1'), payload);
  trailer.setUint16(4, 1, true);
  trailer.setUint8(6, 3);
  trailer.setBigUint64(8, BigInt(items.length), true);
  trailer.setBigUint64(16, BigInt(payload), true);
  trailer.setBigUint64(24, 12n, true);
  trailer.setBigUint64(40, 12n, true);
  return list;
}

const TEXT = utf8('hello');
/** The Report's Detect encoding found the bytes are UTF-8 */
const AS_BYTES = {
  'r~report~slot:a~detect:found': new Uint8Array([1]),
  'r~report~slot:a~detect:encoding': utf8('utf-8'),
};

describe('a Report', () => {
  it('has no value from a wire whose converter is a newer BinEye’s, never the unconverted one', async () => {
    const manifest = reportDocument('Said: {a}.');
    const converter = { op: 'text.newer.op', opVersion: 1, params: {} };
    Object.assign(manifest.sheets[0], {
      edges: [],
      convertedEdges: [{ ...slotWire('a', 'a'), converter }],
    });
    const values = { 'a:out': TEXT, ...AS_BYTES };
    const { stdout } = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(stdout).toBe(`Said: Nothing comes into a.\n${SIGNATURE}`);
  });

  it('is its page as Markdown, signed as the app saves it', async () => {
    const manifest = reportDocument('Said: {a}.');
    const values = { 'a:out': TEXT, ...AS_BYTES };
    const { stdout } = await runProgram({ manifest, values }, ['run', '/work/doc.bineye']);
    expect(stdout).toBe(`Said: hello.\n${SIGNATURE}`);
    const { result, exitCode } = await runDocument({ manifest, values });
    expect(exitCode).toBe(0);
    expect(result.outputs[0]).toMatchObject({
      name: 'Summary',
      type: 'report',
      report: { markdown: `Said: hello.\n${SIGNATURE}` },
    });
    expect(result.notRun).toEqual([]);
  });

  it('has a picture that is longer than what the engine gives of an entry at once', async () => {
    const png = Uint8Array.from({ length: 150_000 }, (_, at) => at % 251);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    png.set([0, 0, 0, 1, 0, 0, 0, 1, 8, 2], 16);
    const entry = 'sources/pic/1.bin';
    const manifest = bitsMixerDocument(
      [
        bitsMixerSheet(
          's',
          'Sheet',
          [
            {
              ...viewNode('r', 'report', 'Summary'),
              ...{ text: '![pic](a.png)', slots: [] },
              images: [{ url: 'a.png', source: 'pic', size: png.length }],
            },
          ],
          []
        ),
      ],
      [
        {
          ...{ id: 'pic', kind: 'data', kindVersion: 1, mode: 'embedded', form: 'hex' },
          ...{ size: png.length, entry, masking: null },
        },
      ]
    );
    const { log } = await runProgram({ manifest, entryBytes: { [entry]: png } }, [
      ...['run', '/work/doc.bineye', '--allow-writes', '--out', 'Summary=/work/out.md'],
    ]);
    const markdown = new TextDecoder().decode(log.written['/work/out.md']);
    // Not toContain: a failure would print all of it
    expect(markdown.includes(bytesToBase64(png))).toBe(true);
  });

  it('is HTML in a file named .html or .htm, Markdown in any other', async () => {
    const run = (file: string) =>
      runProgram(
        {
          manifest: reportDocument('# Title\n\nSaid: {a}.'),
          values: { 'a:out': TEXT, ...AS_BYTES },
        },
        ['run', '/work/doc.bineye', '--allow-writes', '--out', `Summary=${file}`]
      );
    const page = new TextDecoder().decode(
      (await run('/work/page.HTM')).log.written['/work/page.HTM']
    );
    expect(page.startsWith('<!doctype html>\n<html lang="en">')).toBe(true);
    expect(page).toContain(`<meta name="generator" content="BinEye ${version} (BitsMixer)">`);
    expect(page).toContain('<h1 id="title">Title</h1>');
    expect(page).toContain('<p>Said: hello.</p>');
    const markdown = (await run('/work/page.md')).log.written['/work/page.md'];
    expect(new TextDecoder().decode(markdown)).toBe(`# Title\n\nSaid: hello.\n${SIGNATURE}`);
  });

  it('refuses an image over the app’s limits, its size found past the first read', async () => {
    // A JPEG of 20,000 × 20,000 pixels, past the limit of 100,000,000, its frame header after
    // 17 segments of 65,535 bytes, so after the first megabyte the view reads
    const segment = new Uint8Array(2 + 65535);
    segment.set([0xff, 0xe1, 0xff, 0xff]);
    const frame = [
      0xff, 0xc0, 0, 17, 8, 0x4e, 0x20, 0x4e, 0x20, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1,
    ];
    const parts = [[0xff, 0xd8], ...Array<Uint8Array>(17).fill(segment), frame, [0xff, 0xd9]];
    const jpeg = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    parts.reduce((at, part) => (jpeg.set(part, at), at + part.length), 0);
    expect(jpeg.length).toBeGreaterThan(1024 * 1024);
    const manifest = reportDocument('{a|view=image}');
    const { result } = await runDocument({ manifest, values: { 'a:out': jpeg } });
    const markdown = result.outputs[0].report?.markdown ?? '';
    expect(markdown).toContain('The image exceeds the display limits.');
    expect(markdown).not.toContain('data:image');
  });

  it('writes every block of an Entropy view into its file, past the lines a view’s text shows', async () => {
    const many = 70000;
    const view = 'r~report-view~a~0~entropy';
    const values = {
      'a:out': new Uint8Array(many * 16),
      [`${view}:blocks`]: floatList(Array<number>(many).fill(1)),
    };
    const manifest = reportDocument('{a|view=entropy,block=16}');
    const words = ['run', '/work/doc.bineye', '--allow-writes', '--out', 'Summary=/work/r.md'];
    const { log } = await runProgram({ manifest, values }, words);
    const lines = new TextDecoder().decode(log.written['/work/r.md']).split('\n');
    expect(lines.filter(line => / {2}1\.00$/.test(line))).toHaveLength(many);
    // 69,999 × 16 = 1,119,984 = 0x1116f0
    expect(lines).toContain('0x001116f0  1.00');
  });

  it('gives an Entropy view’s numbers, and says the chart is the page’s', async () => {
    // Two blocks of 16 bytes: the first has 16 values once each, 4 bits a byte; the second is zeros
    const view = 'r~report-view~a~0~entropy';
    const values = {
      'a:out': new Uint8Array(32),
      [`${view}:blocks`]: floatList([4, 0]),
    };
    const manifest = reportDocument('{a|view=entropy,block=16}');
    const { result } = await runDocument({ manifest, values });
    expect(result.outputs[0].report?.markdown).toBe(
      // The app's export starts a page that opens with a block with a blank line
      '\n```\n0x00000000  4.00\n0x00000010  0.00\n```\n' + SIGNATURE
    );
    expect(result.notRun).toEqual<NotRun[]>([
      {
        sheet: 'Sheet',
        sheetId: 's',
        name: 'Summary',
        id: 'r',
        kind: 'monitor.report',
        text: 'The Entropy view of “a” is its numbers: the chart is drawn in the app’s window.',
      },
    ]);
    expect(result.ok).toBe(true);
  });
});
