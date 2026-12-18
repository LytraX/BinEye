import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import type { ManifestDoc } from '@shared/format/bitsmixer';
import { OpaqueNodeSchema, isKnownNodeDoc } from '@shared/format/bitsmixer/schema';
import { fromManifest, toManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';

const B64 = 'encode.base64.decode';

function manifest(turned: boolean): ManifestDoc {
  const reroute = turned
    ? { id: 'r1', type: 'reroute', x: 150, y: 40, angleIn: 270, angleOut: 90, future: 7 }
    : { id: 'r1', type: 'reroute', x: 150, y: 40 };
  const text = JSON.stringify({
    ...createManifest('doc-1'),
    sheets: [
      {
        id: 'sheet-1',
        displayName: 'Sheet 1',
        zoom: 1,
        pan: { x: 0, y: 0 },
        nodes: [
          { id: 'n1', type: 'source', x: 0, y: 0, source: 'src-1' },
          {
            id: 'n2',
            type: 'op',
            x: 300,
            y: 0,
            op: B64,
            opVersion: 1,
            params: { alphabet: 'standard' },
          },
          reroute,
        ],
        edges: [
          { from: { node: 'n1', port: 'out' }, to: { node: 'r1', port: 'in' } },
          { from: { node: 'r1', port: 'out' }, to: { node: 'n2', port: 'in' } },
        ],
      },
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
    ],
  });
  const r = parseManifest(text);
  if (!r.success) throw new Error(JSON.stringify(r.error));
  return r.manifest;
}

describe('the Reroute in the document', () => {
  it('reads the saved angles and defaults the missing ones', () => {
    const read = fromManifest(manifest(true)).sheets[0];
    expect(read.nodes[2]).toMatchObject({
      kind: 'reroute',
      x: 150,
      y: 40,
      angleIn: 270,
      angleOut: 90,
      extra: { future: 7 },
    });
    const plain = fromManifest(manifest(false)).sheets[0];
    expect(plain.nodes[2]).toMatchObject({ kind: 'reroute', angleIn: 180, angleOut: 0 });
    expect((plain.nodes[2] as { extra?: unknown }).extra).toBeUndefined();
  });

  it('writes only the angles that aren’t the defaults', () => {
    const current = manifest(true);
    const read = fromManifest(current);
    const saved = toManifest(current, read.sheets, read.activeSheet, read.sources);
    expect(JSON.parse(serializeManifest(saved))).toEqual(JSON.parse(serializeManifest(current)));

    const m = manifest(false);
    const { sheets, activeSheet, sources } = fromManifest(m);
    sheets[0].nodes = sheets[0].nodes.map(n =>
      n.id === 'r1' && n.kind === 'reroute' ? { ...n, angleOut: 45 } : n
    );
    const out = toManifest(m, sheets, activeSheet, sources);
    const r = out.sheets[0].nodes.find(n => n.id === 'r1');
    expect(r).toMatchObject({ type: 'reroute', angleOut: 45 });
    expect(r).not.toHaveProperty('angleIn');
  });

  it('an older BinEye: unknown kind, opaque frame, every field and wire kept, none shown', () => {
    const current = manifest(true);
    const node = current.sheets[0].nodes[2];
    // an older build doesn't know the kind: it takes the opaque path
    const asOpaque = OpaqueNodeSchema.parse(node);
    expect(asOpaque).toMatchObject({ id: 'r1', type: 'reroute', x: 150, y: 40 });
    expect(JSON.parse(JSON.stringify(asOpaque))).toMatchObject(node);
    const asUnknown = JSON.parse(JSON.stringify(current));
    // (the older build's schema: a type this build doesn't know — the manifest parse is loose)
    expect(isKnownNodeDoc(node as never)).toBe(true); // this build does know it, of course
    asUnknown.sheets[0].nodes[2] = { ...node, type: 'widget' };
    const { sheets, activeSheet, sources } = fromManifest(parsed(asUnknown));
    const opaque = sheets[0].nodes[2];
    expect(opaque).toMatchObject({ kind: 'opaque' });
    const back = toManifest(parsed(asUnknown), sheets, activeSheet, sources);
    expect(back.sheets[0].nodes[2]).toEqual(asUnknown.sheets[0].nodes[2]);
    expect(back.sheets[0].edges).toEqual(current.sheets[0].edges);
  });
});

function parsed(json: unknown): ManifestDoc {
  const r = parseManifest(JSON.stringify(json));
  if (!r.success) throw new Error(JSON.stringify(r.error));
  return r.manifest;
}
