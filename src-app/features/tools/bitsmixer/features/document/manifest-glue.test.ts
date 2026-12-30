import {
  createManifest,
  hashChain,
  parseManifest,
  serializeManifest,
} from '@shared/format/bitsmixer';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer';
import { fromManifest, toManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { lostChainValues } from './lost-values';

const AES = 'cipher.aes.decrypt';

/** A manifest with each kind, unknown fields, a second sheet, an opaque node and source */
function manifest(): ManifestDoc {
  const text = JSON.stringify({
    ...createManifest('doc-1'),
    topFuture: 1,
    sheets: [
      {
        id: 'sheet-1',
        displayName: 'Sheet 1',
        zoom: 0.75,
        pan: { x: 10, y: -20 },
        hideSpeedNotes: true,
        sheetFuture: 'kept',
        nodes: [
          { id: 'n1', type: 'source', x: 0, y: 0, source: 'src-1', nodeFuture: 2 },
          {
            id: 'n2',
            type: 'op',
            x: 300,
            y: 0,
            op: AES,
            opVersion: 1,
            params: { mode: 'cbc', key: { hex: '00' }, padding: 'pkcs7' },
            forms: { key: 'text' },
            advanced: true,
          },
          { id: 'n3', type: 'input', x: 0, y: 200, source: 'src-2' },
          { id: 'n4', type: 'monitor', monitorType: 'hex', x: 600, y: 0, width: 500, height: 300 },
          { id: 'n5', type: 'monitor', monitorType: 'graph', x: 900, y: 0, series: [1] },
          { id: 'n6', type: 'source', x: 0, y: 400 },
        ],
        edges: [{ from: { node: 'n1', port: 'out' }, to: { node: 'n2', port: 'in' } }],
      },
      { id: 'sheet-2', displayName: 'Other', zoom: 1, pan: { x: 0, y: 0 }, nodes: [], edges: [] },
    ],
    sources: [
      {
        id: 'src-1',
        kind: 'file',
        kindVersion: 1,
        mode: 'embedded',
        name: 'a.bin',
        size: 3,
        entry: 'sources/src-1/1.bin',
        masking: null,
      },
      { id: 'src-2', kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '0011' },
      { id: 'src-9', kind: 'url', kindVersion: 1, url: 'https://example.com' },
    ],
  });
  const r = parseManifest(text);
  if (!r.success) throw new Error(JSON.stringify(r.error));
  return r.manifest;
}

function parsed(text: string): ManifestDoc {
  const r = parseManifest(text);
  if (!r.success) throw new Error(JSON.stringify(r.error));
  return r.manifest;
}

it('round trips a chosen Number input width and reads a legacy width as adapted', () => {
  const m = manifest();
  const field = { type: 'numberInput', x: 0, y: 0, text: '10', bits: 16, signed: false };
  const nodes = [
    { ...field, id: 'legacy' },
    { ...field, id: 'chosen', widthChosen: true },
  ];
  const saved = parsed(JSON.stringify({ ...m, sheets: [{ ...m.sheets[0], nodes }] }));
  const ui = fromManifest(saved);
  expect(ui.sheets[0].nodes[0]).not.toHaveProperty('widthChosen');
  expect(ui.sheets[0].nodes[1]).toHaveProperty('widthChosen', true);
  const reopened = parsed(
    serializeManifest(toManifest(saved, ui.sheets, ui.activeSheet, ui.sources))
  );
  expect(reopened.sheets[0].nodes).toEqual(nodes);
});

describe('chain manifests', () => {
  const position = { x: 0, y: 0 };
  const chainId = 'ch-1234567890abcdef1234567890abcdef';
  const placeholderHash = `sha256:${'a'.repeat(64)}`;

  function chainManifest(): ManifestDoc {
    const definition: ChainDoc = {
      id: chainId,
      defVersion: 1,
      hash: placeholderHash,
      history: [],
      card: { name: 'Local constant' },
      inputs: [],
      outputs: [],
      params: [],
      pair: null,
      sheet: {
        nodes: [{ type: 'input', id: 'constant', source: 'src-1', ...position }],
        edges: [],
      },
      sources: [
        { kind: 'data', kindVersion: 1, mode: 'inline', id: 'src-1', form: 'text', value: 'local' },
      ],
      view: { pan: position, zoom: 2 },
    };
    definition.hash = hashChain(definition);
    const future = {
      id: 'encode.pem.future',
      hash: placeholderHash,
      defVersion: 2,
      data: { keep: true },
    };
    const manifest = createManifest('doc-test-chains');
    manifest.chains = [definition, future];
    manifest.sheets[0].nodes = [
      {
        ...position,
        id: 'chain',
        type: 'chain',
        chain: definition.id,
        hash: definition.hash,
        params: {},
        forms: {},
      },
      {
        ...position,
        id: 'future',
        type: 'chain',
        chain: future.id,
        hash: future.hash,
        params: {},
        limits: {},
      },
      { ...position, id: 'route', type: 'reroute' },
    ];
    manifest.sheets[0].edges = [
      { from: { node: 'chain', port: 'o1' }, to: { node: 'route', port: 'in' } },
    ];
    const converted = {
      from: { node: 'route', port: 'out' },
      to: { node: 'future', port: 'i1' },
      converter: { op: 'text.encoding.decode', opVersion: 1, params: { encoding: 'utf-16le' } },
    };
    manifest.sheets[0].convertedEdges = [converted];
    manifest.sheets[0].twinSockets = [{ from: converted.from, to: converted.to, toTwin: true }];
    return manifest;
  }

  it('keeps a chain number default’s chosen width on save and reopen', () => {
    const manifest = chainManifest();
    const chain = manifest.chains?.[0] as ChainDoc;
    const numberDefault = {
      form: 'number' as const,
      value: '250',
      numberReading: { bits: 8 as const, signed: false, widthChosen: true },
    };
    chain.inputs.push({ port: 'i1', node: 'number' });
    chain.sheet.nodes.push({
      ...position,
      id: 'number',
      type: 'chainInput',
      port: 'i1',
      name: 'Number',
      order: 0,
      valueType: 'number',
      default: numberDefault,
    });
    chain.hash = hashChain(chain);
    const instance = manifest.sheets[0].nodes[0];
    if (instance.type === 'chain') instance.hash = chain.hash;
    const opened = parsed(serializeManifest(manifest));
    const read = fromManifest(opened);
    const reopened = parsed(
      serializeManifest(toManifest(opened, read.sheets, read.activeSheet, read.sources))
    );
    expect((reopened.chains?.[0] as ChainDoc).sheet.nodes[1]).toHaveProperty(
      'default',
      numberDefault
    );
  });

  it('keeps definitions, instances, converters and twin sockets through open and save', () => {
    const manifest = parsed(JSON.stringify(chainManifest()));
    const read = fromManifest(manifest);
    expect(read.sheets[0].nodes[0]).toMatchObject({ kind: 'chain', raw: { type: 'chain' } });
    expect(read.sheets[0].nodes[1]).toMatchObject({
      kind: 'opaque',
      chainNotice: { key: 'tools.bitsmixer.document.chain.newerVersion' },
    });
    const saved = serializeManifest(
      toManifest(manifest, read.sheets, read.activeSheet, read.sources)
    );
    expect(JSON.parse(saved)).toEqual(manifest);
  });

  it('keeps the outside-edit notice available to the page', () => {
    const manifest = chainManifest();
    (manifest.chains?.[0] as ChainDoc).sources[0].value = 'changed';
    const opened = parsed(JSON.stringify(manifest));
    const read = fromManifest(opened);
    expect(read.sheets[0].nodes[0]).toMatchObject({
      kind: 'chain',
      chainNotice: { key: 'tools.bitsmixer.document.chain.outside' },
    });
    expect(read.sheets[0].nodes[0]).toHaveProperty(
      'raw.hash',
      (opened.chains?.[0] as ChainDoc).hash
    );
  });

  it('checks definition sources against the definition that owns them', () => {
    const manifest = chainManifest();
    const opened = parsed(JSON.stringify(manifest));
    const read = fromManifest(opened);
    expect(lostChainValues(read.chains)).toEqual([]);
    const chain = read.chains.entries[0];
    if (!('definition' in chain)) throw new Error('Expected a readable definition');
    chain.definition.sources = [];
    expect(lostChainValues(read.chains)).toEqual([
      { sheet: 'Local constant', node: 'constant', kind: 'input', source: 'src-1' },
    ]);
  });
});

describe('the sheets and their manifest', () => {
  it('reads every kind into the sheet', () => {
    const { sheets, sources } = fromManifest(manifest());
    const sheet = sheets[0];
    expect(sheet.nodes.map(n => n.kind)).toEqual([
      'file',
      'op',
      'input',
      'monitor.hex',
      'opaque',
      'file',
    ]);
    expect(sheet.nodes[5]).toMatchObject({ kind: 'file', source: null });
    expect(sheet.viewport).toEqual({ x: 10, y: -20, zoom: 0.75 });
    expect(sheet.hideSpeedNotes).toBe(true);
    expect(sources.map(s => s.id)).toEqual(['src-1', 'src-2', 'src-9']);
  });

  it('writes back what it read: unknown fields, the other sheet, opaque parts', () => {
    const m = manifest();
    const { sheets, activeSheet, sources } = fromManifest(m);
    const again = toManifest(m, sheets, activeSheet, sources);
    expect(JSON.parse(serializeManifest(again))).toEqual(JSON.parse(serializeManifest(m)));
  });

  it('a moved node and a new viewport are written', () => {
    const m = manifest();
    const { sheets, activeSheet, sources } = fromManifest(m);
    const sheet = sheets[0];
    sheet.nodes[4] = { ...sheet.nodes[4], x: 1234 };
    sheet.viewport = { x: 1, y: 2, zoom: 3 };
    const out = toManifest(m, sheets, activeSheet, sources);
    expect(out.sheets[0].nodes[4]).toMatchObject({
      id: 'n5',
      type: 'monitor',
      monitorType: 'graph',
      x: 1234,
      series: [1],
    });
    expect(out.sheets[0]).toMatchObject({ zoom: 3, pan: { x: 1, y: 2 }, sheetFuture: 'kept' });
    expect(parseManifest(serializeManifest(out)).success).toBe(true);
  });

  it('reads and writes the Number and List inputs, and an older build keeps them opaque', () => {
    const m = parsed(
      JSON.stringify({
        ...createManifest('doc-2'),
        sheets: [
          {
            id: 'sheet-1',
            displayName: 'Sheet 1',
            zoom: 1,
            pan: { x: 0, y: 0 },
            nodes: [
              { id: 'n1', type: 'numberInput', x: 0, y: 0, text: '-1', bits: 16, signed: true },
              {
                id: 'n2',
                type: 'listInput',
                x: 0,
                y: 200,
                source: 'src-1',
                itemType: 'number',
                mark: 'comma',
                future: 1,
              },
            ],
            edges: [],
          },
        ],
        sources: [
          {
            id: 'src-1',
            kind: 'data',
            kindVersion: 1,
            mode: 'inline',
            form: 'text',
            value: '1\n2',
          },
        ],
      })
    );
    const { sheets, activeSheet, sources } = fromManifest(m);
    expect(sheets[0].nodes[0]).toMatchObject({
      kind: 'input.number',
      text: '-1',
      bits: 16,
      signed: true,
    });
    expect(sheets[0].nodes[1]).toMatchObject({
      kind: 'input.list',
      source: 'src-1',
      itemType: 'number',
      mark: 'comma',
      group: 'none',
      as: 'automatic',
    });
    const again = toManifest(m, sheets, activeSheet, sources);
    expect(JSON.parse(serializeManifest(again))).toEqual(JSON.parse(serializeManifest(m)));
    // A width that isn't one is refused, as every invalid field of a known kind
    expect(
      parseManifest(
        JSON.stringify({
          ...createManifest('doc-3'),
          sheets: [
            {
              id: 'sheet-1',
              displayName: 'Sheet 1',
              zoom: 1,
              pan: { x: 0, y: 0 },
              nodes: [
                { id: 'n1', type: 'numberInput', x: 0, y: 0, text: '1', bits: 12, signed: false },
              ],
              edges: [],
            },
          ],
          sources: [],
        })
      ).success
    ).toBe(false);
  });

  it('reads and writes the channels an Image view draws, and none while all are on', () => {
    const m = manifest();
    const view = { type: 'monitor', monitorType: 'image', kindVersion: 1, x: 1, y: 2 };
    const size = { width: 360, height: 360 };
    m.sheets[0].nodes.push(
      { id: 'n7', ...view, ...size, zoom: 2, channels: 'gb', later: true } as never,
      { id: 'n8', ...view, ...size, channels: 'none' } as never,
      { id: 'n9', ...view, ...size } as never,
      // Not channels this BinEye draws: all are
      { id: 'n10', ...view, ...size, channels: 'cmyk' } as never
    );
    const { sheets, activeSheet, sources } = fromManifest(m);
    const read = (id: string) => sheets[0].nodes.find(n => n.id === id);
    expect(read('n7')).toMatchObject({ kind: 'monitor.image', zoom: 2, channels: 'gb' });
    expect(read('n8')).toMatchObject({ channels: 'none' });
    expect(read('n9')).not.toHaveProperty('channels');
    expect(read('n10')).not.toHaveProperty('channels');
    const written = toManifest(m, sheets, activeSheet, sources).sheets[0].nodes;
    const at = (id: string) => written.find(n => n.id === id);
    expect(at('n7')).toEqual(m.sheets[0].nodes.find(n => n.id === 'n7'));
    expect(at('n8')).toMatchObject({ channels: 'none' });
    expect(at('n9')).toEqual(m.sheets[0].nodes.find(n => n.id === 'n9'));
  });

  it('reads and writes a text monitor with its encoding', () => {
    const m = manifest();
    m.sheets[0].nodes.push(
      {
        id: 'n7',
        type: 'monitor',
        monitorType: 'text',
        x: 1,
        y: 2,
        width: 560,
        height: 320,
        encoding: 'windows-1253',
        later: true,
      } as never,
      {
        id: 'n8',
        type: 'monitor',
        monitorType: 'text',
        x: 0,
        y: 0,
        width: 400,
        height: 200,
      } as never
    );
    const { sheets, activeSheet, sources } = fromManifest(m);
    const sheet = sheets[0];
    expect(sheet.nodes[6]).toMatchObject({
      kind: 'monitor.text',
      encoding: 'windows-1253',
      width: 560,
      extra: { later: true },
    });
    expect(sheet.nodes[7]).toMatchObject({ kind: 'monitor.text', encoding: 'utf-8' });
    const out = toManifest(m, sheets, activeSheet, sources);
    expect(out.sheets[0].nodes[6]).toEqual(m.sheets[0].nodes[6]);
    // UTF-8, the default, isn't written
    expect(out.sheets[0].nodes[7]).not.toHaveProperty('encoding');
    expect(parseManifest(serializeManifest(out)).success).toBe(true);
  });

  it("keeps a Text view's Auto and a saved encoding as they were", () => {
    const m = manifest();
    const view = (id: string, encoding?: string) =>
      ({
        id,
        type: 'monitor',
        monitorType: 'text',
        x: 0,
        y: 0,
        width: 400,
        height: 200,
        ...(encoding ? { encoding } : {}),
      }) as never;
    m.sheets[0].nodes.push(view('n7', 'auto'), view('n8', 'shift_jis'), view('n9'));
    const { sheets, activeSheet, sources } = fromManifest(m);
    // Auto is read as itself; an encoding saved stays; none saved is UTF-8 (an older file's)
    expect(sheets[0].nodes[6]).toMatchObject({ kind: 'monitor.text', encoding: 'auto' });
    expect(sheets[0].nodes[7]).toMatchObject({ kind: 'monitor.text', encoding: 'shift_jis' });
    expect(sheets[0].nodes[8]).toMatchObject({ kind: 'monitor.text', encoding: 'utf-8' });
    const out = toManifest(m, sheets, activeSheet, sources);
    expect(out.sheets[0].nodes[6]).toMatchObject({ encoding: 'auto' });
    expect(out.sheets[0].nodes[7]).toMatchObject({ encoding: 'shift_jis' });
    expect(out.sheets[0].nodes[8]).not.toHaveProperty('encoding');
    expect(parseManifest(serializeManifest(out)).success).toBe(true);
  });

  it('reads and writes a Tree monitor with its pins, and keeps a newer one opaque', () => {
    const m = manifest();
    const pins = [
      { id: 'p1', name: 'name', path: '$.users[?@.id==42].name', type: 'text' },
      { id: 'p2', name: 'count', path: '$.count', type: 'number' },
      { id: 'p3', name: 'profile', path: '$.users[0].profile', type: 'record' },
    ];
    m.sheets[0].nodes.push(
      {
        id: 'n9',
        type: 'monitor',
        monitorType: 'tree',
        kindVersion: 1,
        x: 1,
        y: 2,
        width: 460,
        height: 360,
        pins,
        later: 'kept',
      } as never,
      {
        id: 'n10',
        type: 'monitor',
        monitorType: 'tree',
        kindVersion: 3,
        x: 3,
        y: 4,
        width: 460,
        height: 360,
        lenses: ['a newer field'],
      } as never,
      {
        id: 'n11',
        type: 'monitor',
        monitorType: 'tree',
        kindVersion: 1,
        x: 0,
        y: 0,
        width: 400,
        height: 300,
      } as never
    );
    // A wire from a pin's port: by the pin's id
    m.sheets[0].edges.push({ from: { node: 'n9', port: 'p1' }, to: { node: 'n10', port: 'in' } });
    const parsed = parseManifest(serializeManifest(m));
    expect(parsed.success).toBe(true);
    const { sheets, activeSheet, sources } = fromManifest(m);
    const sheet = sheets[0];
    const tree = sheet.nodes.find(n => n.id === 'n9');
    expect(tree).toMatchObject({
      kind: 'monitor.tree',
      width: 460,
      pins,
      extra: { later: 'kept' },
    });
    // kindVersion 3 is a newer BinEye's: kept as an opaque frame, written back as it was
    expect(sheet.nodes.find(n => n.id === 'n10')).toMatchObject({ kind: 'opaque' });
    expect(sheet.nodes.find(n => n.id === 'n11')).toMatchObject({ kind: 'monitor.tree', pins: [] });
    const out = toManifest(m, sheets, activeSheet, sources);
    expect(out.sheets[0].nodes.find(n => n.id === 'n9')).toEqual(
      m.sheets[0].nodes.find(n => n.id === 'n9')
    );
    expect(out.sheets[0].nodes.find(n => n.id === 'n10')).toEqual(
      m.sheets[0].nodes.find(n => n.id === 'n10')
    );
    // No pins: none written
    expect(out.sheets[0].nodes.find(n => n.id === 'n11')).not.toHaveProperty('pins');
    expect(out.sheets[0].edges).toContainEqual({
      from: { node: 'n9', port: 'p1' },
      to: { node: 'n10', port: 'in' },
    });
  });

  it('writes a Tree monitor with a list pin as kindVersion 2, and reads it back', () => {
    const m = manifest();
    const pins = [
      { id: 'p1', name: 'ids', path: '$.ids', type: 'list<number>' },
      { id: 'p2', name: 'name', path: '$.name', type: 'text' },
    ];
    m.sheets[0].nodes.push({
      id: 'n9',
      type: 'monitor',
      monitorType: 'tree',
      kindVersion: 2,
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      pins,
    } as never);
    expect(parseManifest(serializeManifest(m)).success).toBe(true);
    const { sheets, activeSheet, sources } = fromManifest(m);
    expect(sheets[0].nodes.find(n => n.id === 'n9')).toMatchObject({ kind: 'monitor.tree', pins });
    const out = toManifest(m, sheets, activeSheet, sources);
    expect(out.sheets[0].nodes.find(n => n.id === 'n9')).toMatchObject({ kindVersion: 2, pins });
    // Its list pin taken away: written as 1 again, so a BinEye that knows only version 1 reads it
    const tree = sheets[0].nodes.find(n => n.id === 'n9');
    if (tree?.kind !== 'monitor.tree') throw new Error('tree');
    tree.pins = tree.pins.filter(p => p.type === 'text');
    const back = toManifest(m, sheets, activeSheet, sources);
    expect(back.sheets[0].nodes.find(n => n.id === 'n9')).toMatchObject({ kindVersion: 1 });
  });

  it('saves a pin on a list’s row as a record pin is: its index path, kindVersion 1', () => {
    const m = manifest();
    const pins = [{ id: 'p1', name: 'item 8', path: '[8]', type: 'number' }];
    m.sheets[0].nodes.push({
      id: 'n9',
      type: 'monitor',
      monitorType: 'tree',
      kindVersion: 1,
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      pins,
    } as never);
    const { sheets, activeSheet, sources } = fromManifest(m);
    expect(sheets[0].nodes.find(n => n.id === 'n9')).toMatchObject({ kind: 'monitor.tree', pins });
    const out = toManifest(m, sheets, activeSheet, sources);
    expect(out.sheets[0].nodes.find(n => n.id === 'n9')).toMatchObject({ kindVersion: 1, pins });
    expect(parseManifest(serializeManifest(out)).success).toBe(true);
  });

  it('refuses a Tree monitor pin that isn’t one', () => {
    const m = manifest();
    m.sheets[0].nodes.push({
      id: 'n9',
      type: 'monitor',
      monitorType: 'tree',
      kindVersion: 1,
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      pins: [{ id: 'p1', name: 'x', path: '$.x', type: 'list' }],
    } as never);
    expect(parseManifest(serializeManifest(m)).success).toBe(false);
  });

  it('reads and writes three sheets: their names, their order, the active one', () => {
    const m = manifest();
    m.sheets.push({
      id: 'sheet-7',
      displayName: 'Keys',
      zoom: 2,
      pan: { x: 5, y: 6 },
      nodes: [{ id: 'n1', type: 'input', x: 0, y: 0, source: 'src-2' }],
      edges: [],
    } as never);
    const read = fromManifest(m);
    expect(read.sheets.map(s => [s.id, s.displayName])).toEqual([
      ['sheet-1', 'Sheet 1'],
      ['sheet-2', 'Other'],
      ['sheet-7', 'Keys'],
    ]);
    expect(read.activeSheet).toBe('sheet-1');
    expect(read.sheets[2].viewport).toEqual({ x: 5, y: 6, zoom: 2 });
    // Renamed, reordered, the renamed one (now second) shown: written so, and read back so
    const [a, b, c] = read.sheets;
    const out = toManifest(m, [c, { ...a, displayName: 'Cipher' }, b], 'sheet-1', read.sources);
    const text = serializeManifest(out);
    const again = fromManifest(parsed(text));
    expect(again.sheets.map(s => [s.id, s.displayName])).toEqual([
      ['sheet-7', 'Keys'],
      ['sheet-1', 'Cipher'],
      ['sheet-2', 'Other'],
    ]);
    expect(again.activeSheet).toBe('sheet-1');
    expect(JSON.parse(text).activeSheet).toBe('sheet-1');
    // Each sheet keeps its own nodes, its viewport and its unknown fields
    expect(again.sheets[0].nodes.map(n => n.id)).toEqual(['n1']);
    expect(again.sheets[0].viewport).toEqual({ x: 5, y: 6, zoom: 2 });
    expect(again.sheets[1].viewport).toEqual({ x: 10, y: -20, zoom: 0.75 });
    expect(parsed(text).sheets[1]).toMatchObject({ sheetFuture: 'kept' });
    // A sheet closed is gone from the file
    const two = toManifest(m, [a, c], 'sheet-1', read.sources);
    expect(two.sheets.map(s => s.id)).toEqual(['sheet-1', 'sheet-7']);
  });

  it('an active sheet that names no sheet, or isn’t a string, shows the first', () => {
    const m = manifest();
    expect(fromManifest({ ...m, activeSheet: 'sheet-9' }).activeSheet).toBe('sheet-1');
    expect(fromManifest({ ...m, activeSheet: 3 }).activeSheet).toBe('sheet-1');
    expect(fromManifest({ ...m, activeSheet: 'sheet-2' }).activeSheet).toBe('sheet-2');
  });

  it('a document showing its first sheet is written without activeSheet, as before 119', () => {
    const m = manifest();
    const read = fromManifest(m);
    expect(toManifest(m, read.sheets, 'sheet-1', read.sources)).not.toHaveProperty('activeSheet');
    // Once the file has it, it's kept up to date
    const had = { ...m, activeSheet: 'sheet-2' };
    expect(toManifest(had, read.sheets, 'sheet-1', read.sources).activeSheet).toBe('sheet-1');
  });

  it('an unknown field in a sheet survives a save, after its sheet changed', () => {
    const m = manifest();
    (m.sheets[1] as Record<string, unknown>).later = { kept: [1, 2] };
    const read = fromManifest(m);
    read.sheets[1] = {
      ...read.sheets[1],
      displayName: 'Renamed',
      viewport: { x: 9, y: 9, zoom: 1 },
    };
    const out = parsed(serializeManifest(toManifest(m, read.sheets, 'sheet-2', read.sources)));
    expect(out.sheets[1]).toMatchObject({
      displayName: 'Renamed',
      pan: { x: 9, y: 9 },
      later: { kept: [1, 2] },
    });
  });

  it('an older file (one sheet, no activeSheet) opens with its one sheet', () => {
    // The manifest of aes-117.bitsmixer.bineye, a file of an older build, as it was written (the
    // values shortened)
    const text = JSON.stringify({
      tool: 'bitsmixer',
      version: 1,
      id: 'doc-40aa64c4f7c44b37882e493f2d036236',
      sheets: [
        {
          id: 'sheet-1',
          displayName: 'Sheet 1',
          zoom: 1,
          pan: { x: 0, y: 0 },
          nodes: [
            { id: 'n1', type: 'input', x: 40, y: 40, source: 'src-1' },
            { id: 'n2', type: 'input', x: 80, y: 310, source: 'src-2' },
            {
              id: 'n3',
              type: 'op',
              x: 720,
              y: 60,
              op: AES,
              opVersion: 1,
              params: {
                mode: 'cbc',
                key: { hex: '' },
                iv: { hex: '000102030405060708090a0b0c0d0e0f' },
                padding: 'none',
              },
            },
            {
              id: 'n4',
              type: 'monitor',
              monitorType: 'hex',
              x: 720,
              y: 360,
              width: 560,
              height: 320,
            },
          ],
          edges: [
            { from: { node: 'n1', port: 'out' }, to: { node: 'n3', port: 'in' } },
            { from: { node: 'n2', port: 'out' }, to: { node: 'n3', port: 'key' } },
            { from: { node: 'n3', port: 'out' }, to: { node: 'n4', port: 'in' } },
          ],
        },
      ],
      sources: [
        { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: 'f58c' },
        { id: 'src-2', kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '603d' },
      ],
      masking: { algorithm: 'splitmix64-xor-v1', embedded: true },
    });
    const m = parsed(text);
    const read = fromManifest(m);
    expect(read.sheets).toHaveLength(1);
    expect(read.activeSheet).toBe('sheet-1');
    expect(read.sheets[0]).toMatchObject({ id: 'sheet-1', displayName: 'Sheet 1' });
    expect(read.sheets[0].nodes.map(n => n.kind)).toEqual(['input', 'input', 'op', 'monitor.hex']);
    // Written again as it was, with no activeSheet
    const out = toManifest(m, read.sheets, read.activeSheet, read.sources);
    expect(JSON.parse(serializeManifest(out))).toEqual(JSON.parse(text));
  });
});

describe("a place that only a sandbox's file portal knows", () => {
  const saved = (absolute: string) => {
    const path = { relative: '../2b/big.bin', absolute, platform: 'posix' };
    const base = createManifest('doc-1');
    const linked = {
      id: 'src-1',
      kind: 'file',
      kindVersion: 1,
      mode: 'linked',
      name: 'big.bin',
      path,
      fingerprint: { size: 3 },
    };
    const embedded = {
      id: 'src-2',
      kind: 'file',
      kindVersion: 1,
      mode: 'embedded',
      name: 'big.bin',
      size: 3,
      entry: 'sources/src-2/1.bin',
      masking: null,
      origin: { name: 'big.bin', path, size: 3 },
    };
    const number = {
      id: 'n1',
      type: 'numberInput',
      x: 0,
      y: 0,
      text: '1',
      bits: 8,
      signed: false,
      link: { kind: 'words', name: 'a.bineye', path, sheet: 's', label: 'A', value: '1' },
    };
    const text = JSON.stringify({
      ...base,
      sheets: [{ ...base.sheets[0], nodes: [number], edges: [] }],
      sources: [linked, embedded],
    });
    const read = fromManifest(parsed(text));
    const out = toManifest(parsed(text), read.sheets, read.activeSheet, read.sources);
    return { before: JSON.parse(text), after: JSON.parse(serializeManifest(out)) };
  };

  test.each(['/run/user/1000/doc/2b/big.bin', '/run/flatpak/doc/2b/big.bin'])(
    '%s is not written into a document, and the rest of the link is',
    place => {
      const { before, after } = saved(place);
      delete before.sources[0].path;
      delete before.sources[1].origin.path;
      delete before.sheets[0].nodes[0].link.path;
      expect(after).toEqual(before);
    }
  );

  test.each(['/home/lab/doc/2b/big.bin', '/run/user/1000/other/big.bin'])('%s is', place => {
    const { before, after } = saved(place);
    expect(after).toEqual(before);
  });
});
