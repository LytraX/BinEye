/**
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { catalogFound } from '../headless/catalog';
import { main } from '../headless/main';
import { JsonText } from '../headless/output';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  CONTAINER,
  dataSource,
  inputNode,
  opNode,
  utf8,
  viewNode,
  wire,
} from '../headless/test-documents';
import { installHost, type StandIn } from '../headless/test-host';
import { IMAGES_MOST, REPLY_BUDGET, Room, sizeInReply } from './replies';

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

/** What an Input is saved with: short text as typed, other bytes as a file it links to */
function savedAs(input: string, bytes: Uint8Array) {
  const text = Buffer.from(bytes).toString('latin1');
  if (bytes.length <= 1000 && /^[\x20-\x7e]*$/.test(text)) return dataSource(`src-${input}`, text);
  return {
    ...{ id: `src-${input}`, kind: 'file', kindVersion: 1, mode: 'linked', name: `${input}.bin` },
    fingerprint: { size: bytes.length },
    path: { relative: `${input}.bin`, absolute: `/work/${input}.bin`, platform: 'posix' },
  };
}

/** A sheet of named Inputs, each shown by a Hex view: `[input, view, bytes]` */
function sheetOf(places: readonly (readonly [string, string, Uint8Array])[], more: object[] = []) {
  const inputs = places.map(([input]) => input);
  const bytesOf = new Map(places.map(([input, , bytes]) => [input, bytes]));
  return {
    files: {
      [DOCUMENT]: CONTAINER,
      ...Object.fromEntries([...bytesOf].map(([input, bytes]) => [`/work/${input}.bin`, bytes])),
    },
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
      [...bytesOf].map(([input, bytes]) => savedAs(input, bytes))
    ),
    values: Object.fromEntries(places.map(([input, , bytes]) => [`${input}:out`, bytes])),
  } satisfies StandIn;
}

/** One tool call on a server that reads /work and writes /out: its result */
async function ask(
  name: string,
  args: object,
  given: StandIn,
  at = { document: DOCUMENT, read: '/work', write: '/out' }
) {
  const request = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      _meta: META,
      name,
      arguments: name === 'find_ops' ? args : { document: at.document, ...args },
    },
  };
  const log = installHost({ ...given, messages: [JSON.stringify(request)] });
  await main(['mcp', '--allow-read', at.read, '--allow-write', at.write]);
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
    for (const values of [true, false]) {
      const full = await ask('describe_document', { full: true, values }, sheetOf(places));
      expect(JSON.stringify(full.structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
    }
  });
});

describe('a reply that is nearly full', () => {
  // A name a character longer at a time: at some length the last entry leaves next to no room
  it.each([
    ['describe_document', true],
    ['run_document', false],
  ])('%s counts the revision with the rest', async (tool, longInputs) => {
    for (let more = 0; more < 12; more++) {
      const places = Array.from({ length: 300 }, (_, i) => {
        const name = `${'x'.repeat(40 + more)}${i}`;
        return [longInputs ? `i${name}` : `In${i}`, `o${name}`, noise(4, i)] as const;
      });
      const { structuredContent } = await ask(tool, {}, sheetOf(places));
      expect(structuredContent.revision).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
    }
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
    expect(structuredContent.outputs?.map(({ text }) => text)).toEqual(['short', 'short']);
  });
});

describe('read_value on an input', () => {
  it('reads the value an input is saved with, as a result is read', async () => {
    const { structuredContent } = await ask(
      'read_value',
      { output: 'In' },
      sheetOf([['In', 'Out', utf8('https://lytrax.io')]])
    );
    expect(structuredContent).toMatchObject({
      name: 'In',
      input: true,
      type: 'bytes',
      size: 17,
      offset: 0,
      text: 'https://lytrax.io',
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

  it('passes over a file in that folder that it didn’t make, for a free name', async () => {
    const given = sheetOf([['In', 'Mine', PNG]]);
    const { structuredContent, log } = await ask(
      'run_document',
      { into: [{ output: 'Mine', file: '/out' }] },
      { ...given, files: { ...given.files, '/out/Mine.png': 'mine' } }
    );
    const [out] = structuredContent.outputs ?? [];
    expect(out.written).toEqual({ file: '/out/Mine-2.png', size: PNG.length });
    expect(Object.keys(log.written)).toEqual(['/out/Mine-2.png']);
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

/** A list of numbers of one size (list-value.ts): one after another, then its trailer */
function numberList(items: Uint8Array[]): Uint8Array {
  const stride = items[0]?.length ?? 0;
  const payload = items.length * stride;
  const list = new Uint8Array(payload + 64);
  items.forEach((item, i) => list.set(item, i * stride));
  const trailer = new DataView(list.buffer, payload);
  list.set(utf8('BML1'), payload);
  trailer.setUint16(4, 1, true);
  trailer.setUint8(6, 3);
  trailer.setBigUint64(8, BigInt(items.length), true);
  trailer.setBigUint64(16, BigInt(payload), true);
  trailer.setBigUint64(24, BigInt(stride), true);
  trailer.setBigUint64(40, BigInt(stride), true);
  return list;
}
const float = (value: number) => {
  const bytes = new Uint8Array(12);
  bytes.set([1, 1, 64, 0]);
  new DataView(bytes.buffer).setFloat64(4, value, true);
  return bytes;
};

/** An Entropy view of 65,536 blocks, and a small Hex view after it */
function entropySheet() {
  const given = sheetOf(
    [['In', 'After', noise(100)]],
    [{ ...viewNode('Map', 'entropy', 'Map'), blockSize: 16, mode: 'entropy' }]
  );
  const manifest = given.manifest as { sheets: { nodes: object[]; edges: object[] }[] };
  const [sheet] = manifest.sheets;
  // The Entropy view first: what doesn't fit is before what does
  sheet.nodes = [...sheet.nodes.slice(-1), ...sheet.nodes.slice(0, -1)];
  sheet.edges.push(wire('In', 'Map'));
  const blocks = Array.from({ length: 65_536 }, (_, i) => float((i % 9) / 2));
  return {
    ...given,
    values: {
      ...given.values,
      'Map~entropy:blocks': numberList(blocks),
      'Map~entropy:entropy': float(3.5),
    },
  };
}

describe('the hash of a value given in part', () => {
  it('is the engine’s, asked once for each port, and the same as an independent one', async () => {
    const bytes = noise(5000);
    const { structuredContent, log } = await ask(
      'run_document',
      {},
      sheetOf([
        ['In', 'First', bytes],
        ['In', 'Second', bytes],
      ])
    );
    expect(log.digests.filter(port => !port.includes('~revision-'))).toEqual(['In:out']);
    expect(structuredContent.outputs?.[0]).toMatchObject({ sha256: sha256(bytes) });
  });

  it('isn’t asked of a value written into a file', async () => {
    const { log } = await ask(
      'run_document',
      { into: [{ output: 'Out', file: '/out' }] },
      sheetOf([['In', 'Out', noise(100_000)]])
    );
    expect(log.digests.filter(port => !port.includes('~revision-'))).toEqual([]);
    // Nor read whole to hash it here
    expect(log.windows.filter(({ length }) => length === 100_000)).toEqual([]);
    expect(log.written['/out/Out.bin']).toHaveLength(100_000);
  });

  it('isn’t asked of values past what a reply holds', async () => {
    const places = Array.from(
      { length: 200 },
      (_, i) => [`In${i}`, `Out${i}`, noise(3000, i)] as const
    );
    const { structuredContent, log } = await ask('run_document', {}, sheetOf(places));
    const given = (structuredContent.outputs ?? []).length;
    expect(given).toBeLessThan(200);
    expect(log.digests.length).toBeLessThanOrEqual(given + 1);
    // Nor read whole to hash them here
    expect(log.windows.filter(({ length }) => length === 3000)).toEqual([]);
  });
});

describe('two views of one port', () => {
  /** A port shown by a Hex view and a Text view */
  const twoViews = async (bytes: Uint8Array) => {
    const given = sheetOf(
      [['In', 'Hex', bytes]],
      [{ ...viewNode('Text', 'text', 'Text'), encoding: 'utf-8' }]
    );
    given.manifest.sheets[0].edges.push(wire('In', 'Text'));
    const { structuredContent } = await ask('run_document', { all: true }, given);
    return Object.fromEntries((structuredContent.outputs ?? []).map(one => [one.name, one]));
  };

  it('give the text once where both show text, as text', async () => {
    const text = 'The answer is 42. '.repeat(10);
    const byName = await twoViews(utf8(text));
    expect(byName.Hex).toMatchObject({ text });
    expect(byName.Hex).not.toHaveProperty('hex');
    expect(byName.Text).toMatchObject({ same_as: 's/Hex' });
  });

  it('give one value where two views show it alike', async () => {
    const { structuredContent } = await ask(
      'run_document',
      { all: true },
      sheetOf([
        ['In', 'First', noise(3000)],
        ['In', 'Second', noise(3000)],
      ])
    );
    const [, second] = structuredContent.outputs ?? [];
    expect(second.same_as).toBe('s/First');
  });
});

describe('an image', () => {
  /** 2 × 1 pixels of RGBA 8 with 3 bytes left over, as Make image gives them (image-value.ts) */
  const image = new Uint8Array(8 + 64);
  image.set(utf8('BMI1'), 8);
  const trailer = new DataView(image.buffer, 8);
  trailer.setUint16(4, 1, true);
  trailer.setUint8(6, 4);
  trailer.setUint32(8, 2, true);
  trailer.setUint32(12, 1, true);
  trailer.setBigUint64(16, 8n, true);
  trailer.setBigUint64(48, 3n, true);
  const picture = { width: 2, height: 1, format: 'rgba8', alpha: true, leftOver: 3 };
  const given = () => {
    const sheet = sheetOf(
      [['In', 'Hex', noise(11)]],
      [opNode('Op', 'image.raw.make'), { ...viewNode('Pic', 'image', 'Pic'), kindVersion: 1 }]
    );
    sheet.manifest.sheets[0].edges.push(wire('In', 'Op'), {
      ...wire('Op', 'Pic'),
      from: { node: 'Op', port: 'image' },
    });
    const values = { ...sheet.values, 'Op:image': image, 'Op~png~image:out': PNG };
    return { ...sheet, values };
  };

  it('gives its size and format, and no bytes', async () => {
    const { structuredContent, content } = await ask('run_document', { outputs: ['Pic'] }, given());
    const [output] = structuredContent.outputs ?? [];
    expect(output).toMatchObject({ type: 'image', picture });
    expect(output).not.toHaveProperty('size');
    expect(output).not.toHaveProperty('hex');
    expect(content).toHaveLength(1);
  });

  it('is its size and format to read_value too', async () => {
    const { structuredContent } = await ask('read_value', { output: 'Pic' }, given());
    expect(structuredContent).toMatchObject({ type: 'image', picture });
    expect(structuredContent).not.toHaveProperty('text');
  });

  /** The PNG's own size, cut to `size` bytes in all */
  const pngOf = (size: number) => {
    const png = noise(size);
    png.set(PNG);
    return png;
  };

  it('comes as a PNG of as many bytes as a reply carries, and one more isn’t sent', async () => {
    const reply = async (size: number) => {
      const from = given();
      const values = { ...from.values, 'Op~png~image:out': pngOf(size) };
      const asked = { outputs: ['Pic'], images: true };
      const { structuredContent, content } = await ask('run_document', asked, { ...from, values });
      return { image: structuredContent.outputs?.[0].image, content };
    };
    const most = await reply(IMAGES_MOST);
    expect(most.image).toEqual({ mimeType: 'image/png', content: 1 });
    expect(Buffer.from(most.content[1].data ?? '', 'base64')).toHaveLength(IMAGES_MOST);
    const over = await reply(IMAGES_MOST + 1);
    expect(over.image).toMatchObject({ left: expect.stringContaining('768 KB') as string });
    expect(over.content).toHaveLength(1);
  });

  it('is given once where two views show it, and twice for two pictures alike', async () => {
    const views = (second: string) => {
      const from = given();
      const [sheet] = from.manifest.sheets;
      sheet.nodes.push(
        { ...opNode('Op2', 'image.raw.make'), params: { bottomUp: true } },
        { ...viewNode('Pic2', 'image', 'Pic2'), kindVersion: 1 }
      );
      sheet.edges.push(wire('In', 'Op2'), {
        ...wire(second, 'Pic2'),
        from: { node: second, port: 'image' },
      });
      const values = { ...from.values, 'Op2:image': image, 'Op2~png~image:out': PNG };
      const asked = { outputs: ['Pic', 'Pic2'], images: true };
      return ask('run_document', asked, { ...from, values });
    };
    const once = await views('Op');
    expect(once.structuredContent.outputs?.[1]).toMatchObject({ same_as: 's/Pic' });
    expect(once.structuredContent.outputs?.[1]).not.toHaveProperty('picture');
    expect(once.content).toHaveLength(2);
    const two = await views('Op2');
    expect(two.structuredContent.outputs?.[1]).not.toHaveProperty('same_as');
    expect(two.content).toHaveLength(3);
  });

  it('comes as a PNG with images', async () => {
    const asked = { outputs: ['Pic'], images: true };
    const { structuredContent, content } = await ask('run_document', asked, given());
    expect(structuredContent.outputs?.[0]).toMatchObject({
      picture,
      image: { mimeType: 'image/png', content: 1 },
    });
    expect(content[1]).toMatchObject({ type: 'image', data: Buffer.from(PNG).toString('base64') });
  });
});

describe('pictures once', () => {
  it('give one picture where a port and a view of it show it', async () => {
    const picture = new Uint8Array([...PNG, ...noise(500)]);
    const given = sheetOf(
      [['In', 'Hex', noise(10)]],
      [opNode('Op', 'hash.sha1.digest'), { ...viewNode('Pic', 'image', 'Pic'), kindVersion: 1 }]
    );
    given.manifest.sheets[0].edges.push(wire('In', 'Op'), wire('Op', 'Pic'));
    const { structuredContent, content } = await ask(
      'run_document',
      { outputs: ['s/Op.out', 'Pic'], images: true },
      { ...given, values: { ...given.values, 'Op:out': picture } }
    );
    const [, second] = structuredContent.outputs ?? [];
    expect(second.same_as).toBe('s/Op.out');
    expect(content.filter(({ type }) => type === 'image')).toHaveLength(1);
  });
});

describe('same_as', () => {
  it('names only a value given earlier in the reply; the next copy is given where the first was left out', async () => {
    const bytes = noise(1800, 99);
    const filler = Array.from(
      { length: 12 },
      (_, i) => [`F${i}`, `Filler${i}`, noise(1800, i)] as const
    );
    // An unnamed view of the value first, then a reply's worth, then a named view of it
    const given = sheetOf([...filler, ['In', 'Named', bytes]], [viewNode('Copy', 'hex')]);
    given.manifest.sheets[0].edges.push(wire('In', 'Copy'));
    const { structuredContent } = await ask(
      'run_document',
      { outputs: ['s/Copy', ...filler.map(([, view]) => view), 'Named'], preview: 2048 },
      given
    );
    const outputs = structuredContent.outputs ?? [];
    const ids = outputs.map(({ sheetId, id }) => `${String(sheetId)}/${String(id)}`);
    outputs.forEach((one, i) => {
      if (typeof one.same_as === 'string') {
        const at = ids.indexOf(one.same_as);
        expect(at).toBeGreaterThanOrEqual(0);
        expect(at).toBeLessThan(i);
        expect(outputs[at]).not.toHaveProperty('same_as');
      }
    });
  });
});

describe('a result too large to give whole', () => {
  it('gives an Entropy view’s summary, and the results after it', async () => {
    const { structuredContent } = await ask('run_document', { all: true }, entropySheet());
    const outputs = structuredContent.outputs ?? [];
    expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
    const map = outputs.find(({ name }) => name === 'Map');
    expect(map?.entropy).toMatchObject({
      mode: 'entropy',
      blockCount: 65_536,
      min: 0,
      max: 4,
      cut: true,
    });
    expect(outputs.find(({ name }) => name === 'After')).toBeDefined();
  });

  it('is left out alone: a smaller one after it is still given', () => {
    const room = new Room({}, 5000);
    const kept = room.fill(
      'outputs',
      [{ id: 'big', text: 'x'.repeat(6000) }, { id: 'small' }],
      ({ id }) => ({ ref: id })
    );
    expect(kept.map(({ id }) => id)).toEqual(['small']);
    expect(room.leftOut.map(({ ref }) => ref)).toEqual(['big']);
  });

  it('is read by read_value in pieces', async () => {
    const { structuredContent } = await ask(
      'read_value',
      { output: 'Map', length: 100 },
      entropySheet()
    );
    expect(structuredContent.text).toMatch(/^\{"mode":"entropy"/);
    expect(structuredContent.length).toBe(100);
    expect(structuredContent.size).toBeGreaterThan(100_000);
    expect(structuredContent.more).toContain('offset 100');
  });
});

describe('a result that failed', () => {
  it('says its error, with no value, however large the value was', async () => {
    const given = sheetOf([['In', 'Theirs', noise(100_000)]]);
    const { structuredContent } = await ask(
      'run_document',
      { into: [{ output: 'Theirs', file: '/out/Theirs.bin' }] },
      { ...given, files: { ...given.files, '/out/Theirs.bin': 'theirs' } }
    );
    const [out] = structuredContent.outputs ?? [];
    expect(out.error).toMatchObject({ key: 'mcp.write.exists' });
    expect(out).not.toHaveProperty('hex');
    expect(structuredContent).not.toHaveProperty('left');
  });
});

describe('the name of a file in a folder', () => {
  it('passes over a file the call reads', async () => {
    const given = sheetOf([['In', 'Copy', noise(3000)]]);
    const { structuredContent } = await ask(
      'run_document',
      {
        inputs: [{ name: 'In', file: '/out/Copy.bin' }],
        into: [{ output: 'Copy', file: '/out' }],
      },
      { ...given, files: { ...given.files, '/out/Copy.bin': noise(3000) } }
    );
    expect(structuredContent.outputs?.[0].written).toMatchObject({ file: '/out/Copy-2.bin' });
  });

  it('gives a name Windows keeps for a device an underscore', async () => {
    const given = sheetOf([['In', 'CON', utf8('plain text '.repeat(10))]]);
    const { structuredContent } = await ask(
      'run_document',
      { into: [{ output: 'CON', file: 'C:\\out' }] },
      {
        ...given,
        platform: 'windows',
        files: { 'C:\\work\\doc.bineye': CONTAINER },
        folders: ['C:\\work', 'C:\\out'],
      },
      { document: 'C:\\work\\doc.bineye', read: 'C:\\work', write: 'C:\\out' }
    );
    const [out] = structuredContent.outputs ?? [];
    // The stand-in makes no file under a Windows path: the name is what is asked of it
    const error = out.error as { key: string; values?: { file?: string } } | undefined;
    const file = (out.written as { file: string } | undefined)?.file ?? error?.values?.file;
    expect(error?.key).not.toBe('cli.write.badName');
    expect(file).toMatch(/CON_\.txt$/);
  });

  it('never takes the name of a file the call names itself', async () => {
    const { structuredContent } = await ask(
      'run_document',
      {
        into: [
          { output: 'A', file: '/out' },
          { output: 'B', file: '/out/A.bin' },
        ],
      },
      sheetOf([
        ['In', 'A', noise(100, 1)],
        ['In2', 'B', noise(100, 2)],
      ])
    );
    const written = (structuredContent.outputs ?? []).map(one => one.written ?? one.error);
    expect(written).toEqual([
      { file: '/out/A-2.bin', size: 100 },
      { file: '/out/A.bin', size: 100 },
    ]);
  });
});

describe('describe_document within the budget', () => {
  it('gives one large sheet in parts, each input, output, node and wire once', async () => {
    const places = Array.from(
      { length: 400 },
      (_, i) => [`In${i}`, `Out${i}`, noise(4, i)] as const
    );
    const given = sheetOf(places);
    const nodes: string[] = [];
    const wires: string[] = [];
    const listed: Record<'inputs' | 'outputs', string[]> = { inputs: [], outputs: [] };
    let from: number | undefined = 0;
    for (let calls = 0; from !== undefined && calls < 60; calls++) {
      const { structuredContent } = await ask(
        'describe_document',
        { sheets: ['Sheet'], full: true, from },
        given
      );
      expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
      const [sheet] = structuredContent.sheets as {
        nodes: { id: string }[];
        wires: { to: { node: string } }[];
      }[];
      nodes.push(...sheet.nodes.map(({ id }) => id));
      wires.push(...sheet.wires.map(({ to }) => to.node));
      for (const list of ['inputs', 'outputs'] as const)
        listed[list].push(...(structuredContent[list] as { id: string }[]).map(({ id }) => id));
      from = (structuredContent.left as { from?: number } | undefined)?.from;
    }
    for (const list of ['inputs', 'outputs'] as const) {
      expect(listed[list]).toHaveLength(400);
      expect(new Set(listed[list]).size).toBe(400);
    }
    expect(nodes).toHaveLength(800);
    expect(new Set(nodes).size).toBe(800);
    expect(wires).toHaveLength(400);
  });

  it('keeps one node within the budget', async () => {
    const given = sheetOf(
      [['In', 'Out', noise(4)]],
      [{ ...viewNode('Note', 'text', 'Note'), encoding: 'utf-8' }]
    );
    const places = Array.from({ length: 2000 }, (_, i) => `n${i}`);
    const manifest = given.manifest as { sheets: { nodes: object[]; edges: object[] }[] };
    manifest.sheets[0].nodes.push(...places.map(id => viewNode(id, 'hex', `view number ${id}`)));
    manifest.sheets[0].edges.push(...places.map(id => wire('In', id)));
    const { structuredContent } = await ask('describe_document', { node: 'In' }, given);
    expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
    expect(structuredContent.left).toMatchObject({ wiresOut: expect.any(Number) as number });
  });
});

describe('read_value on an input saved as text', () => {
  it('gives what describe_document shows, in its characters', async () => {
    const given = sheetOf([['In', 'Out', utf8('https://lytrax.io')]]);
    const described = await ask('describe_document', { values: true }, given);
    const read = await ask('read_value', { output: 'In' }, given);
    const [input] = described.structuredContent.inputs as { value: { text: string } }[];
    expect(read.structuredContent.text).toBe(input.value.text);
    expect(read.structuredContent.size).toBe(input.value.text.length);
  });

  it('gives a result that is text as text, unless asked for hex', async () => {
    const text = 'plain words, nothing else';
    const given = sheetOf([['In', 'Out', utf8(text)]]);
    const asText = await ask('read_value', { output: 'Out' }, given);
    expect(asText.structuredContent.text).toBe(text);
    const asHex = await ask('read_value', { output: 'Out', as: 'hex' }, given);
    expect(asHex.structuredContent.hex).toBe(Buffer.from(text).toString('hex'));
  });
});

describe('results that failed, in the budget', () => {
  /** Inputs, `inputs` of them, that each link a file that isn't there, shown by `count` views */
  const failing = (count: number, inputs: number) => {
    const places = Array.from(
      { length: count },
      (_, i) => [`In${i % inputs}`, `Out${i}`, noise(3000, i % inputs)] as const
    );
    const given = sheetOf(places);
    const sources = given.manifest.sources as { name: string; path: object }[];
    sources.forEach((source, i) => {
      const absolute = `/elsewhere/a folder that isn’t there, number ${i}/In${i}.bin`;
      source.name = `In${i}.bin`;
      source.path = { relative: absolute.slice(1), absolute, platform: 'posix' };
    });
    return given;
  };

  it('are counted, and left out like values, with their ids', async () => {
    const { structuredContent } = await ask('run_document', { all: true }, failing(150, 150));
    const outputs = structuredContent.outputs ?? [];
    expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
    expect(outputs[0].error).toMatchObject({ key: expect.any(String) as string });
    expect((outputs[0].error as { text: string }).text.length).toBeLessThanOrEqual(301);
    expect(structuredContent.left).toMatchObject({
      outputs: 150 - outputs.length,
      ids: expect.arrayContaining([`s/Out${outputs.length}`]) as string[],
    });
  });

  it('are given once where one node fails them all, then point at it', async () => {
    const { structuredContent } = await ask('run_document', { all: true }, failing(150, 1));
    const [first, second] = structuredContent.outputs ?? [];
    expect(first.error).toMatchObject({ key: expect.any(String) as string });
    expect(second).toMatchObject({ id: 'Out1', same_as: 's/Out0' });
    expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
    expect(structuredContent).not.toHaveProperty('left');
  });
});

describe('pictures in the budget', () => {
  it('count what a value says of its picture with the value', async () => {
    const given = sheetOf(
      Array.from(
        { length: 150 },
        (_, i) => [`In${i}`, `Pic${i}`, new Uint8Array([...PNG, ...noise(30, i)])] as const
      )
    );
    const { structuredContent, content } = await ask(
      'run_document',
      { all: true, images: true },
      given
    );
    const outputs = structuredContent.outputs ?? [];
    expect(outputs[0]).toHaveProperty('image');
    expect(content.filter(({ type }) => type === 'image')).toHaveLength(outputs.length);
    expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
  });
});

describe('the hash of a value given in part, after many small ones', () => {
  it('comes with it, and tells it from a copy on another port', async () => {
    const small = Array.from(
      { length: 64 },
      (_, i) => [`S${i}`, `Small${i}`, noise(100, i)] as const
    );
    const large = noise(100_000, 7);
    const given = sheetOf([...small, ['Big1', 'Large1', large], ['Big2', 'Large2', large]]);
    const { structuredContent } = await ask('run_document', { all: true }, given);
    const byName = Object.fromEntries(
      (structuredContent.outputs ?? []).map(one => [one.name, one])
    );
    expect(byName.Large1).toMatchObject({ cut: true, sha256: expect.any(String) as string });
    expect(byName.Large2).toMatchObject({ same_as: 's/Large1' });
    expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
  });
});

describe('read_value in UTF-16', () => {
  const text = `a${'😀'.repeat(9000)}`;
  it.each([
    ['utf-16le', Buffer.from(text, 'utf16le')],
    ['utf-16be', Buffer.from(text, 'utf16le').swap16()],
  ])('joins its pieces back to the text in %s, from an odd offset too', async (encoding, bytes) => {
    const given = sheetOf([['In', 'Out', new Uint8Array(bytes)]]);
    const read = async (offset: number, length = 5001) =>
      (await ask('read_value', { output: 'Out', as: 'text', encoding, offset, length }, given))
        .structuredContent as { text: string; offset: number; length: number; more?: string };
    let joined = '';
    for (let offset: number | null = 0; offset !== null; ) {
      const piece = await read(offset);
      expect(piece.offset % 2).toBe(0);
      joined += piece.text;
      offset = piece.more === undefined ? null : piece.offset + piece.length;
    }
    expect(joined).toBe(text);
    const odd = await read(3, 7);
    expect(odd.offset).toBe(2);
    expect(odd.text).toBe('😀');
  });
});

describe('find_ops by whole words', () => {
  it('ranks SHA-2 first for “sha-256 hash of a file”', async () => {
    const { structuredContent } = await ask('find_ops', { words: 'sha-256 hash of a file' }, {});
    expect((structuredContent.found as { id: string }[])[0].id).toBe('hash.sha2.digest');
  });

  it.each([
    ['xz decompress', 'compress.xz.decompress'],
    ['7z list', 'compress.archive.list'],
  ])('keeps a two-letter word that is a whole word of a name: “%s”', async (words, first) => {
    const { structuredContent } = await ask('find_ops', { words }, {});
    expect((structuredContent.found as { id: string }[])[0].id).toBe(first);
  });

  it('lists everything for no words', async () => {
    const { structuredContent } = await ask('find_ops', { words: '' }, {});
    expect((structuredContent.found as object[]).length).toBe(20);
    expect(structuredContent.more).toBeGreaterThan(50);
  });
});

describe('a record', () => {
  it('is counted as the reply prints it', () => {
    const value = { id: 'n1', type: 'record', record: new JsonText('{"key":"value","n":12}') };
    expect(sizeInReply(value)).toBe(JSON.stringify(value).length);
  });
});

describe('what says what was left out', () => {
  it('is counted in the budget, ids and sheet names and all', () => {
    const room = new Room({}, 3000);
    const long = 'a sheet with a very long name '.repeat(3);
    room.fill(
      'outputs',
      Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, text: 'x'.repeat(200) })),
      ({ id }) => ({ ref: `${long}/${id}`, sheet: `${long} ${id}` })
    );
    const said = room.said('mcp.left.run');
    expect(room.leftOut.length).toBeGreaterThan(0);
    expect(3000 - room.free + sizeInReply(said)).toBeLessThanOrEqual(3000 + 600);
    expect(JSON.stringify(said).length).toBeLessThanOrEqual(3000);
  });
});

/** A list of texts (list-value.ts): the items, an index of where each is, then the trailer */
function textList(texts: string[]): Uint8Array {
  const items = texts.map(utf8);
  const payload = items.reduce((sum, item) => sum + item.length, 0);
  const list = new Uint8Array(payload + items.length * 16 + 64);
  const view = new DataView(list.buffer);
  let at = 0;
  items.forEach((item, i) => {
    list.set(item, at);
    view.setBigUint64(payload + i * 16, BigInt(at), true);
    view.setBigUint64(payload + i * 16 + 8, BigInt(item.length), true);
    at += item.length;
  });
  const end = payload + items.length * 16;
  list.set(utf8('BML1'), end);
  view.setUint16(end + 4, 1, true);
  view.setUint8(end + 6, 2);
  view.setBigUint64(end + 8, BigInt(items.length), true);
  view.setBigUint64(end + 16, BigInt(payload), true);
  view.setBigUint64(end + 40, BigInt(items.at(-1)?.length ?? 0), true);
  return list;
}

describe('read_value on what isn’t bytes or text', () => {
  const strings = (texts: string[]) => {
    const given = sheetOf([['In', 'Out', utf8('words')]], [opNode('S', 'extract.strings.find')]);
    given.manifest.sheets[0].edges.push(wire('In', 'S'));
    return {
      ...given,
      values: { ...given.values, 'S:values': textList(texts), 'S:count': float(texts.length) },
    };
  };

  it('reads a list as its items, a piece at a time by item', async () => {
    const texts = ['first', 'second', 'third'];
    const { structuredContent } = await ask(
      'read_value',
      { output: 's/S.values', length: 2 },
      strings(texts)
    );
    expect(structuredContent).toMatchObject({ type: 'list<text>', size: 3, offset: 0 });
    expect(structuredContent.items).toEqual(['first', 'second']);
    expect(structuredContent.more).toContain('offset 2');
    expect(structuredContent).not.toHaveProperty('text');
    expect(structuredContent).not.toHaveProperty('hex');
    const next = await ask('read_value', { output: 's/S.values', offset: 2 }, strings(texts));
    expect(next.structuredContent.items).toEqual(['third']);
    expect(next.structuredContent).not.toHaveProperty('more');
  });

  it('gives a large item in part', async () => {
    const large = 'x'.repeat(40_000);
    const { structuredContent } = await ask(
      'read_value',
      { output: 's/S.values' },
      strings([large, 'after'])
    );
    const [item] = structuredContent.items as { start: string; size: number; cut: boolean }[];
    expect(item).toMatchObject({ size: 40_000, cut: true });
    expect(large.startsWith(item.start)).toBe(true);
  });

  it('reads a number as the number, not the engine’s bytes for it', async () => {
    const { structuredContent } = await ask(
      'read_value',
      { output: 's/S.count' },
      strings(['a', 'b'])
    );
    expect(structuredContent).toMatchObject({ type: 'number', text: '2' });
    expect(structuredContent).not.toHaveProperty('hex');
  });
});

describe('an SVG with images', () => {
  it('says why it comes as its text, and gives it whole where it fits', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9">${'<path d="M0 0h9"/>'.repeat(130)}</svg>`;
    const { structuredContent } = await ask(
      'run_document',
      { images: true },
      sheetOf([['In', 'Picture', utf8(svg)]])
    );
    const [out] = structuredContent.outputs ?? [];
    expect(out.text).toBe(svg);
    expect(out).not.toHaveProperty('more');
    expect(out).not.toHaveProperty('hex');
    expect(out.image).toMatchObject({
      mimeType: 'image/svg+xml',
      left: expect.stringMatching(/no renderer/) as string,
    });
  });
});

describe('describe_document of the whole document with full', () => {
  it('gives every sheet’s counts and the Checks first, then the graphs', async () => {
    const sheets = Array.from({ length: 3 }, (_, s) =>
      bitsMixerSheet(
        `s${s}`,
        `Sheet ${s}`,
        [{ ...inputNode(`in${s}`, 'src'), name: `in${s}` }, viewNode(`v${s}`, 'hex', `View ${s}`)],
        [wire(`in${s}`, `v${s}`)]
      )
    );
    const { structuredContent } = await ask(
      'describe_document',
      { full: true },
      {
        files: { [DOCUMENT]: CONTAINER },
        manifest: bitsMixerDocument(sheets, [dataSource('src', 'x')]),
        values: { 'in0:out': utf8('x'), 'in1:out': utf8('x'), 'in2:out': utf8('x') },
      }
    );
    const listed = structuredContent.sheets as Record<string, unknown>[];
    const keys = Object.keys(structuredContent);
    expect(keys.indexOf('sheets')).toBeLessThan(keys.indexOf('inputs'));
    expect(listed.map(({ id }) => id)).toEqual(['s0', 's1', 's2']);
    for (const sheet of listed) {
      expect(sheet).toMatchObject({ nodeCount: 2, inputCount: 1, outputCount: 1 });
      expect(sheet.nodes).toHaveLength(2);
    }
  });
});

describe('a file that is there already', () => {
  it('isn’t replaced: an error on that output says what to do, and the other results come', async () => {
    const given = sheetOf([
      ['In', 'Mine', PNG],
      ['In2', 'Other', utf8('other')],
    ]);
    const { structuredContent, log } = await ask(
      'run_document',
      { all: true, into: [{ output: 'Mine', file: '/out/mine.png' }] },
      { ...given, files: { ...given.files, '/out/mine.png': 'mine' } }
    );
    expect(structuredContent.error).toBeUndefined();
    const byName = Object.fromEntries((structuredContent.outputs ?? []).map(o => [o.name, o]));
    expect(byName.Mine.error).toMatchObject({
      key: 'mcp.write.exists',
      text: expect.stringMatching(/Name another file, or give a folder/) as string,
    });
    expect(byName.Other).toMatchObject({ text: 'other' });
    expect(log.written).toEqual({});
  });
});

describe('a node no sheet has', () => {
  const given = () => sheetOf([['In', 'Out', utf8('x')]]);

  it('names the nearest nodes of its sheet in each tool', async () => {
    for (const [tool, args] of [
      ['describe_document', { node: 's/Ou' }],
      ['run_document', { node: 's/Ou' }],
      ['run_document', { outputs: ['s/Ou'] }],
      ['read_value', { output: 's/Ou' }],
    ] as const) {
      const { structuredContent } = await ask(tool, args, given());
      const said = structuredContent.error ?? (structuredContent.outputs?.[0]?.error as object);
      expect(said).toMatchObject({ text: expect.stringContaining('s/Out (Out)') as string });
    }
  });

  it('names the sheets where the sheet is unknown too', async () => {
    const { structuredContent } = await ask('read_value', { output: 'q/n99' }, given());
    expect(structuredContent.error?.text).toContain('s (Sheet)');
  });
});
