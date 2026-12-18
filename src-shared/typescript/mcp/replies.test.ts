/**
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { catalogFound } from '../headless/catalog';
import { main } from '../headless/main';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  CONTAINER,
  dataSource,
  inputNode,
  utf8,
  viewNode,
  wire,
} from '../headless/test-documents';
import { installHost, type StandIn } from '../headless/test-host';
import { REPLY_BUDGET } from './replies';

const META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

const DOCUMENT = '/work/doc.bineye';

/** Bytes that are none of the formats any detection knows */
const noise = (size: number, seed = 1) =>
  new Uint8Array(size).map((_, i) => ((i * 7919 + seed * 104729) >>> 3) & 0xff);

const PNG = new Uint8Array([
  ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  ...[0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0],
]);

/** A sheet of named Inputs, each shown by a Hex view: `[input, view, bytes]` */
function sheetOf(places: readonly (readonly [string, string, Uint8Array])[], more: object[] = []) {
  const inputs = places.map(([input]) => input);
  return {
    files: { [DOCUMENT]: CONTAINER },
    folders: ['/work', '/out'],
    manifest: bitsMixerDocument(
      [
        bitsMixerSheet(
          's',
          'Sheet',
          [
            ...[...new Set(inputs)].map(input => ({
              ...inputNode(input, `src-${input}`),
              name: input,
            })),
            ...places.map(([, view]) => viewNode(view, 'hex', view)),
            ...more,
          ],
          places.map(([input, view]) => wire(input, view))
        ),
      ],
      [...new Set(inputs)].map(input => dataSource(`src-${input}`, 'x'))
    ),
    values: Object.fromEntries(places.map(([input, , bytes]) => [`${input}:out`, bytes])),
  } satisfies StandIn;
}

/** One tool call on a server that reads /work and writes /out: its result */
async function ask(name: string, args: object, given: StandIn) {
  const request = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      _meta: META,
      name,
      arguments: name === 'find_ops' ? args : { document: DOCUMENT, ...args },
    },
  };
  const log = installHost({ ...given, messages: [JSON.stringify(request)] });
  await main(['mcp', '--allow-read', '/work', '--allow-write', '/out']);
  const { result } = JSON.parse(log.stdout) as {
    result: {
      content: { type: string; text?: string; data?: string; mimeType?: string }[];
      structuredContent: Record<string, unknown> & {
        outputs?: Record<string, unknown>[];
        left?: Record<string, unknown>;
        error?: { key: string; text: string };
      };
    };
  };
  return { ...result, log };
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('every reply within its budget', () => {
  it('gives a long byte value as a summary: its size, type, start and hash, and how to read on', async () => {
    const bytes = noise(100_000);
    const { structuredContent } = await ask('run_document', {}, sheetOf([['In', 'Out', bytes]]));
    const [out] = structuredContent.outputs ?? [];
    expect(out).toMatchObject({
      name: 'Out',
      size: 100_000,
      hex: Buffer.from(bytes.subarray(0, 64)).toString('hex'),
      cut: true,
      sha256: sha256(bytes),
      media: { type: 'application/octet-stream', extension: '.bin' },
    });
    expect(out.more).toContain('read_value with "output": "s/Out"');
  });

  it('gives a short one whole, as the command line does', async () => {
    const bytes = noise(1000);
    const { structuredContent } = await ask('run_document', {}, sheetOf([['In', 'Out', bytes]]));
    const [out] = structuredContent.outputs ?? [];
    expect(out.hex).toBe(Buffer.from(bytes).toString('hex'));
    expect(out).not.toHaveProperty('cut');
  });

  it('shows as much as preview asks for', async () => {
    const bytes = noise(8000);
    const { structuredContent } = await ask(
      'run_document',
      { preview: 4000 },
      sheetOf([['In', 'Out', bytes]])
    );
    const [out] = structuredContent.outputs ?? [];
    expect(out.hex).toBe(Buffer.from(bytes.subarray(0, 4000)).toString('hex'));
    expect(out.cut).toBe(true);
  });

  it('stops adding results before the budget, never in a value, and says what it left out', async () => {
    const places = Array.from(
      { length: 40 },
      (_, i) => [`In${i}`, `Out${i}`, noise(1500, i)] as const
    );
    const { structuredContent, content } = await ask('run_document', {}, sheetOf(places));
    expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
    expect(content[0].text?.length).toBeLessThanOrEqual(REPLY_BUDGET);
    const given = structuredContent.outputs ?? [];
    expect(given.length).toBeGreaterThan(0);
    for (const out of given) expect((out.hex as string).length).toBe(3000);
    const left = structuredContent.left as { outputs: number; ids: string[]; text: string };
    expect(left.outputs).toBe(40 - given.length);
    expect(left.ids[0]).toBe(`s/Out${given.length}`);
    expect(left.text).toMatch(/results were left out.*sheets, node or outputs/);
  });

  it('cuts a describe that would go over, and says how to ask for less', async () => {
    const places = Array.from(
      { length: 400 },
      (_, i) => [`In${i}`, `Out${i}`, noise(4, i)] as const
    );
    const { structuredContent } = await ask('describe_document', {}, sheetOf(places));
    expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
    expect(structuredContent.left).toMatchObject({ sheets: ['Sheet'] });
  });
});

describe('one sheet, or one node', () => {
  const twoSheets = (): StandIn => ({
    files: { [DOCUMENT]: CONTAINER },
    manifest: bitsMixerDocument(
      [
        bitsMixerSheet(
          'a',
          'First',
          [{ ...inputNode('in', 'src'), name: 'website' }, viewNode('m', 'hex', 'Shown')],
          [wire('in', 'm')]
        ),
        bitsMixerSheet(
          'b',
          'Second',
          [{ ...inputNode('in2', 'src'), name: 'Other' }, viewNode('m2', 'text')],
          [wire('in2', 'm2')]
        ),
      ],
      [dataSource('src', 'x')]
    ),
    values: { 'in:out': utf8('https://lytrax.io'), 'in2:out': utf8('x') },
  });

  it('describes only the sheets asked for', async () => {
    const { structuredContent } = await ask(
      'describe_document',
      { sheets: ['Second'] },
      twoSheets()
    );
    const sheets = (list: unknown) => (list as { sheet: string }[]).map(({ sheet }) => sheet);
    expect(sheets(structuredContent.inputs)).toEqual(['Second']);
    expect(sheets(structuredContent.outputs)).toEqual(['Second']);
  });

  it('describes a node: what it is, its wires, and the way up to its input', async () => {
    const { structuredContent } = await ask('describe_document', { node: 'a/m' }, twoSheets());
    expect(structuredContent).toMatchObject({
      node: { sheetId: 'a', id: 'm', kind: 'monitor.hex', name: 'Shown' },
      wiresIn: [{ port: 'in', from: { id: 'in', name: 'website', port: 'out' } }],
      wiresOut: [],
      upstream: ['website (Input, in) → Shown (Hex view, m)'],
    });
    // By its name alone, where one node has it
    const byName = await ask('describe_document', { node: 'Shown' }, twoSheets());
    expect(byName.structuredContent.node).toEqual(structuredContent.node);
  });

  it('runs only the node asked for', async () => {
    const { structuredContent } = await ask('run_document', { node: 'b/m2' }, twoSheets());
    expect(
      structuredContent.outputs?.map(({ sheetId, id }) => `${String(sheetId)}/${String(id)}`)
    ).toEqual(['b/m2']);
  });

  it('names the nearest when no node has the name', async () => {
    const { structuredContent } = await ask('describe_document', { node: 'Shwn' }, twoSheets());
    expect(structuredContent.error).toMatchObject({ key: 'mcp.node.unknown' });
    expect(structuredContent.error?.text).toContain('Shown');
  });
});

describe('no value twice', () => {
  it('gives a value two views show once, by the port they show', async () => {
    const bytes = noise(5000);
    const { structuredContent } = await ask(
      'run_document',
      { all: true },
      sheetOf([
        ['In', 'First', bytes],
        ['In', 'Second', bytes],
      ])
    );
    const [first, second] = structuredContent.outputs ?? [];
    expect(first).toMatchObject({ name: 'First', sha256: sha256(bytes) });
    expect(second).toEqual({
      sheet: 'Sheet',
      sheetId: 's',
      name: 'Second',
      id: 'Second',
      type: 'bytes',
      size: 5000,
      media: expect.any(Object) as object,
      same_as: 's/First',
    });
  });

  it('gives the same bytes from two ports once, by their hash', async () => {
    const bytes = noise(5000);
    const { structuredContent } = await ask(
      'run_document',
      {},
      sheetOf([
        ['A', 'First', bytes],
        ['B', 'Second', bytes.slice()],
      ])
    );
    const [, second] = structuredContent.outputs ?? [];
    expect(second.same_as).toBe('s/First');
    expect(second).not.toHaveProperty('hex');
  });

  it('gives short values each time: a pointer would be no shorter', async () => {
    const { structuredContent } = await ask(
      'run_document',
      {},
      sheetOf([
        ['In', 'First', utf8('short')],
        ['In', 'Second', utf8('short')],
      ])
    );
    expect(structuredContent.outputs?.map(({ hex }) => hex)).toEqual(['73686f7274', '73686f7274']);
  });
});

describe('read_value on an input', () => {
  it('reads the value an input is saved with, as a result is read', async () => {
    const { structuredContent } = await ask(
      'read_value',
      { output: 'In', as: 'text' },
      sheetOf([['In', 'Out', utf8('https://lytrax.io')]])
    );
    expect(structuredContent).toMatchObject({
      name: 'In',
      input: true,
      type: 'bytes',
      size: 17,
      offset: 0,
      text: 'https://lytrax.io',
      media: { type: 'text/plain' },
    });
  });

  it('reads a large value a part at a time, within the budget', async () => {
    const bytes = noise(200_000);
    const { structuredContent } = await ask(
      'read_value',
      { output: 'In', offset: 100, length: 65536 },
      sheetOf([['In', 'Out', bytes]])
    );
    expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
    expect(structuredContent.hex).toBe(
      Buffer.from(bytes.subarray(100, 100 + (structuredContent.length as number))).toString('hex')
    );
    expect(structuredContent.more).toContain(
      `offset ${100 + (structuredContent.length as number)}`
    );
  });
});

describe('the type of a byte result', () => {
  it('says what the bytes are: by their signature, by the engine’s detection, or nothing known', async () => {
    const gzip = new Uint8Array([0x1f, 0x8b, 8, 0, ...noise(100)]);
    const given = sheetOf([
      ['A', 'Png', PNG],
      ['B', 'Gzip', gzip],
      ['C', 'Svg', utf8('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>')],
      ['D', 'Other', noise(100)],
    ]);
    const formats = {
      complete: true,
      matches: [
        {
          ...{ id: 'gzip', title: 'gzip stream', family: 'compressed', strength: 'strong' },
          ...{ confirmation: 'passed', chain: [], offset: 0, length: gzip.length },
        },
      ],
    };
    const { structuredContent } = await ask(
      'run_document',
      {},
      { ...given, formats: { 'B:out': formats } }
    );
    expect(structuredContent.outputs?.map(({ media }) => media)).toEqual([
      { type: 'image/png', name: 'PNG', extension: '.png' },
      { type: 'application/gzip', name: 'gzip stream', extension: '.gz' },
      { type: 'image/svg+xml', name: 'SVG', extension: '.svg' },
      { type: 'application/octet-stream', name: 'bytes', extension: '.bin' },
    ]);
  });

  it('writes into a folder a file named after the result, and says its name', async () => {
    const given = sheetOf([['In', 'Code', PNG]]);
    const { structuredContent, log } = await ask(
      'run_document',
      { into: [{ output: 'Code', file: '/out' }] },
      given
    );
    const [out] = structuredContent.outputs ?? [];
    expect(out.written).toEqual({ file: '/out/Code.png', size: PNG.length });
    expect(log.written['/out/Code.png']).toEqual(PNG);
  });

  it('never replaces a file in that folder that it didn’t make', async () => {
    const given = sheetOf([['In', 'Mine', PNG]]);
    const { structuredContent, log } = await ask(
      'run_document',
      { into: [{ output: 'Mine', file: '/out' }] },
      { ...given, files: { ...given.files, '/out/Mine.png': 'mine' } }
    );
    const [out] = structuredContent.outputs ?? [];
    expect(out.error).toMatchObject({ key: 'mcp.write.exists' });
    expect(log.written).toEqual({});
  });
});

describe('find_ops with several words', () => {
  it('finds an op by any word, the one with the most first, and says none has them all', async () => {
    const { structuredContent } = await ask('find_ops', { words: 'digest checksum crc' }, {});
    const found = structuredContent.found as { id: string; matched?: string[] }[];
    expect(structuredContent.every).toBe(false);
    expect(structuredContent.text).toMatch(/No op has every word/);
    expect(found[0]).toMatchObject({ id: 'hash.crc.checksum', matched: ['checksum', 'crc'] });
    expect(found.every(({ matched }) => matched && matched.length >= 1)).toBe(true);
    const counts = found.map(({ matched = [] }) => matched.length);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
  });

  it('gives what has every word first, in the app’s list’s order', async () => {
    const { structuredContent } = await ask('find_ops', { words: 'sha-256', limit: 100 }, {});
    const found = (structuredContent.found as { id: string }[]).map(({ id }) => id);
    expect(structuredContent).not.toHaveProperty('every');
    expect(found).toEqual(
      catalogFound('sha-256')
        .slice(0, 100)
        .map(({ id }) => id)
    );
  });
});

describe('pictures', () => {
  it('come as MCP image content with images, and not without', async () => {
    const given = sheetOf([['In', 'Picture', PNG]]);
    const without = await ask('run_document', {}, given);
    expect(without.content.map(({ type }) => type)).toEqual(['text']);
    const { content, structuredContent } = await ask('run_document', { images: true }, given);
    expect(content[1]).toEqual({
      type: 'image',
      data: Buffer.from(PNG).toString('base64'),
      mimeType: 'image/png',
    });
    expect(structuredContent.outputs?.[0].image).toEqual({ mimeType: 'image/png', content: 1 });
  });

  it('give an SVG as its text', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9">${' '.repeat(3000)}</svg>`;
    const { content, structuredContent } = await ask(
      'run_document',
      { images: true },
      sheetOf([['In', 'Picture', utf8(svg)]])
    );
    expect(content).toHaveLength(1);
    expect(structuredContent.outputs?.[0].text).toBe(svg);
  });

  it('leave out a picture past what a reply carries, and say so', async () => {
    const large = new Uint8Array(900 * 1024);
    large.set(PNG);
    const { content, structuredContent } = await ask(
      'run_document',
      { images: true },
      sheetOf([['In', 'Picture', large]])
    );
    expect(content).toHaveLength(1);
    expect(structuredContent.outputs?.[0].image).toMatchObject({
      mimeType: 'image/png',
      left: expect.stringMatching(/isn’t sent/) as string,
    });
  });
});
