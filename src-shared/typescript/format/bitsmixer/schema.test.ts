import {
  embeddedDataVersion,
  MANIFEST_VERSION,
  createManifest,
  isEmbedded,
  isKnownNodeDoc,
  isKnownSourceDoc,
  jsonDepth,
  parseManifest,
  serializeManifest,
} from './index';

/** A manifest with every known kind, unknown fields on each, an opaque node and source */
function sample(): Record<string, unknown> {
  return {
    tool: 'bitsmixer',
    version: 1,
    id: 'doc-0123456789abcdef0123456789abcdef',
    futureTopField: { keep: [1, 2] },
    sheets: [
      {
        id: 'sheet-1',
        displayName: 'Sheet 1',
        zoom: 1.5,
        pan: { x: -10, y: 20 },
        sheetFuture: true,
        nodes: [
          {
            id: 'n1',
            type: 'source',
            x: 0,
            y: 0,
            source: 'src-1',
            nodeFuture: 'x',
          },
          {
            id: 'n2',
            type: 'op',
            x: 300,
            y: 0,
            op: 'cipher.aes.decrypt',
            opVersion: 2,
            params: { key: { hex: '00112233' }, padding: 'pkcs7', strict: true, n: 3 },
            forms: { key: 'hex' },
          },
          { id: 'n3', type: 'input', x: 0, y: 200, source: 'src-2' },
          { id: 'n4', type: 'monitor', monitorType: 'hex', x: 600, y: 0, width: 560, height: 320 },
          { id: 'n5', type: 'monitor', monitorType: 'graph', x: 900, y: 0, series: [1, 2, 3] },
          { id: 'n6', type: 'recorder', x: 900, y: 300, anything: { deep: true } },
        ],
        edges: [
          { from: { node: 'n1', port: 'out' }, to: { node: 'n2', port: 'in' }, edgeFuture: 1 },
          { from: { node: 'n3', port: 'out' }, to: { node: 'n2', port: 'key' } },
          { from: { node: 'n2', port: 'out' }, to: { node: 'n4', port: 'in' } },
        ],
      },
    ],
    sources: [
      {
        id: 'src-1',
        kind: 'file',
        kindVersion: 1,
        mode: 'linked',
        name: 'capture.pcap',
        path: {
          relative: 'data/capture.pcap',
          absolute: 'D:\\cases\\capture.pcap',
          platform: 'windows',
        },
        fingerprint: {
          size: 2147483648,
          mtime: '2026-11-16T17:02:11.000Z',
          quick: 'blake3:9f',
          content: null,
        },
        follow: 'snapshot',
        lastSeen: '2026-11-16T17:05:00Z',
        sourceFuture: 7,
      },
      {
        id: 'src-2',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'hex',
        value: '000102',
      },
      {
        id: 'src-3',
        kind: 'file',
        kindVersion: 1,
        mode: 'embedded',
        name: 'key.bin',
        size: 32,
        entry: 'sources/src-3/1.bin',
        masking: { seed: '0123456789abcdef0123456789abcdef' },
        content: 'blake3:aa',
      },
      { id: 'src-4', kind: 'url', kindVersion: 1, url: 'https://example.com/x' },
      { id: 'src-5', kind: 'file', kindVersion: 2, mode: 'linked', name: 'newer' },
      { id: 'src-6', kind: 'file', kindVersion: 1, mode: 'live', name: 'unknown mode' },
    ],
    masking: { algorithm: 'splitmix64-xor-v1', embedded: true },
  };
}

describe('the BitsMixer manifest', () => {
  test('reads every known kind and keeps the unknown ones opaque', () => {
    const r = parseManifest(JSON.stringify(sample()));
    if (!r.success) throw new Error(JSON.stringify(r.error));
    expect(r.opaque).toEqual({ nodes: 2, sources: 3 });
    const nodes = r.manifest.sheets[0].nodes;
    expect(nodes.filter(isKnownNodeDoc).map(n => n.id)).toEqual(['n1', 'n2', 'n3', 'n4']);
    expect(r.manifest.sources.filter(isKnownSourceDoc).map(s => s.id)).toEqual([
      'src-1',
      'src-2',
      'src-3',
    ]);
    expect(r.manifest.sources.filter(isEmbedded).map(s => s.id)).toEqual(['src-3']);
  });

  test('writes back what it read, unknown fields, nodes and sources included', () => {
    const r = parseManifest(JSON.stringify(sample()));
    if (!r.success) throw new Error('refused');
    const again = JSON.parse(serializeManifest(r.manifest)) as unknown;
    expect(again).toEqual(sample());
  });

  test('a round trip through the text is stable', () => {
    const r1 = parseManifest(serializeManifest(createManifest('doc-a')));
    if (!r1.success) throw new Error('refused');
    const text = serializeManifest(r1.manifest);
    const r2 = parseManifest(text);
    if (!r2.success) throw new Error('refused');
    expect(serializeManifest(r2.manifest)).toBe(text);
    expect(text).toContain('\n  "tool": "bitsmixer"');
  });

  test('a newer version is refused with its number', () => {
    const r = parseManifest({ ...sample(), version: MANIFEST_VERSION + 1 });
    expect(r).toEqual({ success: false, error: { code: 'newerVersion', version: 2 } });
  });

  test.each([
    ['not JSON', '{', 'invalidJson'],
    ['a Words document', '{"tool":"words","version":2,"sheets":[]}', 'invalidStructure'],
    ['no version', '{"tool":"bitsmixer"}', 'invalidStructure'],
    ['a version of 0', '{"tool":"bitsmixer","version":0}', 'invalidStructure'],
    ['a fractional version', '{"tool":"bitsmixer","version":1.5}', 'invalidStructure'],
    ['no sheets', '{"tool":"bitsmixer","version":1,"id":"d","sources":[]}', 'invalidStructure'],
    ['nested past 64', '['.repeat(65) + ']'.repeat(65), 'tooDeep'],
  ])('%s is refused (%s)', (_name, text, code) => {
    const r = parseManifest(text);
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.code).toBe(code);
  });

  test('a known node or source with invalid fields fails the document, naming it', () => {
    const bad = sample();
    (bad.sheets as { nodes: Record<string, unknown>[] }[])[0].nodes[1].params = 'nope';
    const r = parseManifest(bad);
    expect(r.success).toBe(false);
    if (!r.success && r.error.code === 'invalidValue') expect(r.error.where).toContain('node n2');

    const bad2 = sample();
    (bad2.sources as Record<string, unknown>[])[0].fingerprint = { size: 'big' };
    const r2 = parseManifest(bad2);
    expect(r2.success).toBe(false);
    if (!r2.success && r2.error.code === 'invalidValue')
      expect(r2.error.where).toBe('source src-1');
  });

  test('ids follow the engine rule, and are unique', () => {
    const bad = sample();
    (bad.sheets as { nodes: Record<string, unknown>[] }[])[0].nodes[0].id = 'has space';
    expect(parseManifest(bad).success).toBe(false);
    const dup = sample();
    (dup.sources as Record<string, unknown>[])[1].id = 'src-1';
    expect(parseManifest(dup).success).toBe(false);
  });

  test('edges to missing nodes are dropped, and a receiver keeps its first edge', () => {
    const s = sample();
    const sheet = (s.sheets as { edges: unknown[] }[])[0];
    sheet.edges.push(
      { from: { node: 'gone', port: 'out' }, to: { node: 'n2', port: 'iv' } },
      { from: { node: 'n3', port: 'out' }, to: { node: 'n2', port: 'in' } }
    );
    const r = parseManifest(s);
    if (!r.success) throw new Error('refused');
    expect(r.manifest.sheets[0].edges).toHaveLength(3);
  });

  test('a node of an unknown kind or a newer version keeps every edge into a port', () => {
    const s = sample();
    const sheet = (
      s.sheets as { nodes: unknown[]; edges: unknown[]; convertedEdges?: unknown }[]
    )[0];
    const { edges } = sheet;
    sheet.nodes.push(
      { id: 'sum', type: 'sum', x: 0, y: 0 },
      { id: 'newer', type: 'op', op: 'encode.hex.encode', x: 0, y: 0, kindVersion: 9 }
    );
    const wire = (from: string, to: string) => ({
      from: { node: from, port: 'out' },
      to: { node: to, port: 'in' },
    });
    const kept = ['sum', 'newer'].flatMap(id => [wire('n1', id), wire('n2', id)]);
    const converted = ['sum', 'newer'].map(id => ({
      ...wire('n1', id),
      converter: { op: 'text.encoding.decode', opVersion: 1 },
    }));
    sheet.edges = [...edges, ...kept];
    sheet.convertedEdges = converted;
    const r = parseManifest(JSON.stringify(s));
    if (!r.success) throw new Error('refused');
    expect(JSON.parse(serializeManifest(r.manifest))).toMatchObject({
      sheets: [{ edges: [...edges, ...kept], convertedEdges: converted }],
    });
  });

  test('what a `__proto__` in the file has is not a field of the object', () => {
    const s = sample();
    const [sheet] = s.sheets as Record<string, unknown>[];
    s.sheets = [{ ...sheet, mark: 0, pan: { x: 0, y: 0, mark: 1 } }];
    const text = JSON.stringify(s)
      .replace('"mark":0', '"__proto__":{"hideSpeedNotes":true},"mark":0')
      .replace('"mark":1', '"__proto__":{"z":5},"mark":1');
    const r = parseManifest(text);
    if (!r.success) throw new Error('refused');
    const [read] = r.manifest.sheets;
    expect(read).toHaveProperty('mark', 0);
    expect(read).not.toHaveProperty('hideSpeedNotes');
    expect(read.pan).toHaveProperty('mark', 1);
    expect(read.pan).not.toHaveProperty('z');
  });

  test('jsonDepth skips strings', () => {
    expect(jsonDepth('{"a":"[[[[{{{{","b":[1,[2]]}')).toBe(3);
    expect(jsonDepth('"\\"[[["')).toBe(0);
  });

  test('a new document is valid and has an id of the engine rule', () => {
    const m = createManifest();
    expect(m.id).toMatch(/^doc-[0-9a-f]{32}$/);
    expect(parseManifest(serializeManifest(m)).success).toBe(true);
  });

  test("an Input's text in another encoding (kindVersion 2), its view and its node's size", () => {
    const m = sample();
    const sheet = (m.sheets as { nodes: Record<string, unknown>[] }[])[0];
    sheet.nodes = sheet.nodes.map(n => (n.id === 'n3' ? { ...n, width: 480, height: 200 } : n));
    m.sources = [
      ...(m.sources as unknown[]),
      {
        id: 'src-7',
        kind: 'data',
        kindVersion: 2,
        mode: 'inline',
        form: 'text',
        encoding: 'utf-16le',
        value: 'Καλημέρα',
      },
      {
        id: 'src-8',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'hex',
        view: 'text',
        value: 'ff00',
      },
      {
        id: 'src-9',
        kind: 'data',
        kindVersion: 1,
        mode: 'embedded',
        form: 'text',
        encoding: 'iso-8859-1',
        size: 5000,
        entry: 'sources/src-9/1.bin',
        masking: null,
      },
      // A version past 2 (an embedded value's 2 is a patch) stays opaque
      { id: 'src-10', kind: 'data', kindVersion: 3, mode: 'embedded', size: 1, entry: 'x' },
    ];
    const r = parseManifest(JSON.stringify(m));
    if (!r.success) throw new Error(JSON.stringify(r.error));
    const known = r.manifest.sources.filter(isKnownSourceDoc).map(s => s.id);
    expect(known).toEqual(expect.arrayContaining(['src-7', 'src-8', 'src-9']));
    expect(known).not.toContain('src-10');
    expect(r.manifest.sheets[0].nodes.find(n => n.id === 'n3')).toMatchObject({
      width: 480,
      height: 200,
    });
    expect(JSON.parse(serializeManifest(r.manifest))).toEqual(m);
    // A view that isn't hex or text fails the document, as any invalid field of a known kind
    const bad = sample();
    bad.sources = [
      {
        id: 'src-2',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'hex',
        value: '',
        view: 'b64',
      },
    ];
    expect(parseManifest(JSON.stringify(bad)).success).toBe(false);
  });

  test("an Input's loaded file: its origin is optional, kept as written, and an old sheet stays valid", () => {
    const origin = {
      name: 'key.bin',
      path: { absolute: 'D:\\cases\\key.bin', platform: 'windows' },
      size: 32,
      loadedAt: '2026-11-19T20:00:00.000Z',
      originFuture: true,
    };
    const m = sample();
    m.sources = [
      ...(m.sources as unknown[]),
      {
        id: 'src-7',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'hex',
        value: '00',
        name: 'key.bin',
        origin,
      },
      {
        id: 'src-8',
        kind: 'data',
        kindVersion: 1,
        mode: 'embedded',
        size: 5000,
        entry: 'sources/src-8/1.bin',
        masking: null,
        name: 'big.bin',
        // The web gives no path: the name, the size and the time only
        origin: { name: 'big.bin', size: 5000, loadedAt: '2026-11-19T20:01:00.000Z' },
      },
    ];
    const r = parseManifest(JSON.stringify(m));
    if (!r.success) throw new Error(JSON.stringify(r.error));
    const known = r.manifest.sources.filter(isKnownSourceDoc);
    expect(known.find(s => s.id === 'src-7')).toMatchObject({ origin });
    expect(known.find(s => s.id === 'src-8')).toMatchObject({ origin: { name: 'big.bin' } });
    expect(JSON.parse(serializeManifest(r.manifest))).toEqual(m);
    // An Input's source may have no origin (an older file's): the sample's src-2 has none, and
    // reads
    expect(known.find(s => s.id === 'src-2')).not.toHaveProperty('origin');
    // An origin that isn't an object fails its source, as any invalid field of a known kind
    const bad = sample();
    bad.sources = [
      {
        id: 'src-2',
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'hex',
        value: '',
        origin: 'D:\\key.bin',
      },
    ];
    expect(parseManifest(JSON.stringify(bad)).success).toBe(false);
  });
  test("an Input's patch over its entry: version 2, kept, and refused without it", () => {
    const patched = {
      id: 'src-11',
      kind: 'data',
      kindVersion: 2,
      mode: 'embedded',
      form: 'hex',
      size: 10485761,
      entry: 'sources/src-11/1.bin',
      masking: { seed: '0123456789abcdef0123456789abcdef' },
      patch: [
        { at: 2, delete: 2, hex: '' },
        { at: 5242880, delete: 1, hex: 'aa' },
        { at: 10485758, delete: 0, hex: '010203' },
      ],
    };
    const m = sample();
    m.sources = [...(m.sources as unknown[]), patched];
    const r = parseManifest(JSON.stringify(m));
    if (!r.success) throw new Error(JSON.stringify(r.error));
    const s = r.manifest.sources.find(x => x.id === 'src-11');
    expect(s && isKnownSourceDoc(s)).toBe(true);
    expect((s as { patch?: unknown[] }).patch).toHaveLength(3);
    expect(JSON.parse(serializeManifest(r.manifest))).toEqual(m);
    expect(embeddedDataVersion(patched.patch)).toBe(2);
    expect(embeddedDataVersion([])).toBe(1);
    expect(embeddedDataVersion(undefined)).toBe(1);
    // A patch on version 1 (a reader without patches would read the entry without its edits), and
    // a piece of the wrong shape, fail the document
    for (const bad of [
      { ...patched, kindVersion: 1 },
      { ...patched, patch: [{ at: 1.5, delete: 0, hex: 'aa' }] },
      { ...patched, patch: [{ at: 1, hex: 'aa' }] },
    ]) {
      const b = sample();
      b.sources = [...(b.sources as unknown[]), bad];
      expect(parseManifest(JSON.stringify(b)).success).toBe(false);
    }
    // A newer version of it (3) stays opaque: "needs a newer BinEye", written back as it was
    const newer = sample();
    newer.sources = [...(newer.sources as unknown[]), { ...patched, kindVersion: 3 }];
    const rn = parseManifest(JSON.stringify(newer));
    if (!rn.success) throw new Error(JSON.stringify(rn.error));
    const o = rn.manifest.sources.find(x => x.id === 'src-11');
    expect(o && isKnownSourceDoc(o)).toBe(false);
    expect(JSON.parse(serializeManifest(rn.manifest))).toEqual(newer);
  });

  test('a Request and its reply: kept as written, and a newer one is opaque', () => {
    const signIn = {
      kind: 'bearer',
      token: '{{TOKEN}}',
      user: '',
      password: '',
      header: 'X-API-Key',
    };
    const request = {
      id: 'n7',
      type: 'request.http',
      kindVersion: 1,
      x: 0,
      y: 400,
      name: 'Items',
      source: 'reply-1',
      nodeFuture: 1,
      request: {
        method: 'POST',
        address: 'https://api.example.com/items?page={{page}}',
        parked: [{ at: 1, text: 'sort=name' }],
        signIn: { ...signIn, key: '', signInFuture: 2 },
        headers: [{ name: 'Accept', value: '*/*', off: true }],
        body: { kind: 'text', text: '{}', textAs: 'json', form: [], bodyFuture: 3 },
        options: { follow: true, limit: 60, largest: 16, save: true, optionFuture: 4 },
      },
    };
    const source = {
      id: 'reply-1',
      kind: 'data',
      kindVersion: 1,
      mode: 'embedded',
      size: 2,
      entry: 'sources/reply-1/1.bin',
      masking: { seed: '0123456789abcdef0123456789abcdef' },
      // Whatever is in it is for who reads the reply, and never fails the document
      reply: { version: 9, anything: ['a newer BinEye wrote'] },
    };
    const withNode = (node: object) => {
      const m = sample();
      const [sheet] = m.sheets as [{ nodes: unknown[]; edges: unknown[] }];
      sheet.nodes.push(node);
      sheet.edges.push({ from: { node: 'n7', port: 'raw' }, to: { node: 'n5', port: 'a' } });
      m.sources = [...(m.sources as unknown[]), source];
      const read = parseManifest(JSON.stringify(m));
      if (read.success) expect(JSON.parse(serializeManifest(read.manifest))).toEqual(m);
      return read.success
        ? { opaque: read.opaque.nodes, source: read.manifest.sources.at(-1) }
        : read.error;
    };
    expect(withNode(request)).toEqual({ opaque: 2, source });
    expect(withNode({ ...request, kindVersion: 2 })).toMatchObject({ opaque: 3 });
    const short = { ...request.request, options: undefined };
    expect(withNode({ ...request, request: short })).toMatchObject({ code: 'invalidValue' });
  });

  test("its integers are read by the documents' common reader: readInt's forms, as numbers", () => {
    const m = sample();
    const sheet = (m.sheets as Record<string, unknown>[])[0];
    const nodes = sheet.nodes as Record<string, unknown>[];
    const sources = m.sources as Record<string, unknown>[];
    // What BitsMixer writes, JSON numbers, reads; a string of readInt's forms reads too
    nodes[1].opVersion = '0x2';
    (sources[0].fingerprint as Record<string, unknown>).size = '0x80000000';
    sources[2].size = '0b100000';
    const r = parseManifest(JSON.stringify(m));
    if (!r.success) throw new Error(JSON.stringify(r.error));
    const op = r.manifest.sheets[0].nodes[1] as { opVersion?: unknown };
    expect(op.opVersion).toBe(2);
    const src = r.manifest.sources as unknown as Record<string, Record<string, unknown>>[];
    expect(src[0].fingerprint.size).toBe(2147483648);
    expect((src[2] as unknown as { size: unknown }).size).toBe(32);
    // Written as JSON numbers, the form BitsMixer has always written
    expect(JSON.parse(serializeManifest(r.manifest))).toEqual(sample());
  });

  test.each([
    ['a fraction', 1.5],
    ['past 2^53 - 1 as a number', 2 ** 53],
    ['past 2^53 - 1 as a string', '0x20000000000000'],
    ['not a number', 'ten'],
    ['an empty string', ''],
  ])('an integer field refuses %s, naming the source', (_, size) => {
    const m = sample();
    (m.sources as Record<string, unknown>[])[2].size = size;
    const r = parseManifest(JSON.stringify(m));
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error).toMatchObject({ code: 'invalidValue', where: 'source src-3' });
  });

  test("a patch's offsets and a check's index and count take readInt's forms too", () => {
    const m = sample();
    const nodes = (m.sheets as Record<string, unknown>[])[0].nodes as Record<string, unknown>[];
    nodes.push({
      id: 'n7',
      type: 'monitor',
      monitorType: 'check',
      kindVersion: 1,
      checkVersion: 1,
      x: 0,
      y: 600,
      width: 300,
      height: 200,
      rows: [
        {
          id: 'r1',
          what: { input: 'A', prop: 'item', index: '0x1' },
          test: 'exists',
          quant: 'exactly',
          n: '0o3',
        },
      ],
    });
    m.sources = [
      ...(m.sources as unknown[]),
      {
        id: 'src-11',
        kind: 'data',
        kindVersion: 2,
        mode: 'embedded',
        form: 'hex',
        size: '10',
        entry: 'sources/src-11/1.bin',
        masking: { seed: '0123456789abcdef0123456789abcdef' },
        patch: [{ at: '0x4', delete: '-0', hex: 'aa' }],
      },
    ];
    const r = parseManifest(JSON.stringify(m));
    if (!r.success) throw new Error(JSON.stringify(r.error));
    const chk = r.manifest.sheets[0].nodes.find(n => n.id === 'n7') as unknown as {
      rows: { n?: unknown; what: { index?: unknown } }[];
    };
    expect(chk.rows[0].n).toBe(3);
    expect(chk.rows[0].what.index).toBe(1);
    const data = r.manifest.sources.find(x => x.id === 'src-11') as unknown as {
      size: unknown;
      patch: { at: unknown; delete: unknown }[];
    };
    expect(data.size).toBe(10);
    expect(data.patch[0]).toMatchObject({ at: 4, delete: 0 });
  });
});
