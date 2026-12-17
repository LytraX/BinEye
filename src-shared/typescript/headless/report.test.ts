/**
 * @jest-environment node
 */
import { version } from '../../../package.json';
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
