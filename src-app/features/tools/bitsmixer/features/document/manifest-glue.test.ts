import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import type { ManifestDoc } from '@shared/format/bitsmixer';
import { fromManifest, toManifest } from './manifest-glue';

const AES = 'cipher.aes.cbc-decrypt';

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
            opVersion: 2,
            params: { key: { hex: '00' }, padding: 'pkcs7' },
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

describe('the sheet and its manifest', () => {
  it('reads every kind into the sheet', () => {
    const { sheet, sources } = fromManifest(manifest());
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
    const { sheet, sources } = fromManifest(m);
    const again = toManifest(m, sheet, sources);
    expect(JSON.parse(serializeManifest(again))).toEqual(JSON.parse(serializeManifest(m)));
  });

  it('a moved node and a new viewport are written', () => {
    const m = manifest();
    const { sheet, sources } = fromManifest(m);
    sheet.nodes[4] = { ...sheet.nodes[4], x: 1234 };
    sheet.viewport = { x: 1, y: 2, zoom: 3 };
    const out = toManifest(m, sheet, sources);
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

  it('reads and writes a text monitor with its encoding (task 118)', () => {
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
    const { sheet, sources } = fromManifest(m);
    expect(sheet.nodes[6]).toMatchObject({
      kind: 'monitor.text',
      encoding: 'windows-1253',
      width: 560,
      extra: { later: true },
    });
    expect(sheet.nodes[7]).toMatchObject({ kind: 'monitor.text', encoding: 'utf-8' });
    const out = toManifest(m, sheet, sources);
    expect(out.sheets[0].nodes[6]).toEqual(m.sheets[0].nodes[6]);
    // UTF-8, the default, isn't written
    expect(out.sheets[0].nodes[7]).not.toHaveProperty('encoding');
    expect(parseManifest(serializeManifest(out)).success).toBe(true);
  });
});
