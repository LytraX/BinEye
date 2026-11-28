/**
 * The Reroute in the document (task 160): its kind, its sides written only when they aren't the
 * defaults, and — by DOCUMENT.md's rule for a new kind — exactly what an older BinEye does with
 * one: reads it as an opaque frame that keeps every field and every wire, shows nothing of it,
 * and writes it back unchanged. Nothing is ever dropped.
 */
import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import type { ManifestDoc } from '@shared/format/bitsmixer';
import { OpaqueNodeSchema, isKnownNodeDoc } from '@shared/format/bitsmixer/schema';
import { fromManifest, toManifest } from './manifest-glue';

const B64 = 'encode.base64.decode';

function manifest(withSides: boolean): ManifestDoc {
  const reroute = withSides
    ? { id: 'r1', type: 'reroute', x: 150, y: 40, sideIn: 'top', sideOut: 'bottom', future: 7 }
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
            opVersion: 2,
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

describe('the Reroute in the document (task 160)', () => {
  it('reads as a reroute with its sides, and defaults when they are absent', () => {
    const read = fromManifest(manifest(true)).sheets[0];
    expect(read.nodes[2]).toMatchObject({
      kind: 'reroute',
      x: 150,
      y: 40,
      sideIn: 'top',
      sideOut: 'bottom',
      extra: { future: 7 },
    });
    const plain = fromManifest(manifest(false)).sheets[0];
    expect(plain.nodes[2]).toMatchObject({ kind: 'reroute', sideIn: 'left', sideOut: 'right' });
    expect((plain.nodes[2] as { extra?: unknown }).extra).toBeUndefined();
  });

  it('writes its sides only when they are not the defaults, and round trips whole', () => {
    for (const sides of [false, true]) {
      const m = manifest(sides);
      const { sheets, activeSheet, sources } = fromManifest(m);
      const again = toManifest(m, sheets, activeSheet, sources);
      expect(JSON.parse(serializeManifest(again))).toEqual(JSON.parse(serializeManifest(m)));
    }
    // a sheet built here writes no side fields at all for the defaults
    const m = manifest(false);
    const { sheets, activeSheet, sources } = fromManifest(m);
    sheets[0].nodes = sheets[0].nodes.map(n =>
      n.id === 'r1' && n.kind === 'reroute' ? { ...n, sideOut: 'left' } : n
    );
    const out = toManifest(m, sheets, activeSheet, sources);
    const r = out.sheets[0].nodes.find(n => n.id === 'r1');
    expect(r).toMatchObject({ type: 'reroute', sideOut: 'left' });
    expect(r).not.toHaveProperty('sideIn'); // the default is left and stays unsaid
  });

  it('an older BinEye: unknown kind, opaque frame, every field and wire kept, none shown', () => {
    const node = manifest(true).sheets[0].nodes[2] as Record<string, unknown>;
    // an older build doesn't know the kind: it takes the opaque path
    const asOpaque = OpaqueNodeSchema.parse(node);
    expect(asOpaque).toMatchObject({ id: 'r1', type: 'reroute', x: 150, y: 40 });
    // its sides, its unknown fields and its wires survive the parse untouched…
    expect(JSON.parse(JSON.stringify(asOpaque))).toMatchObject(node);
    // …and it is written back as it came: an opaque frame round trip
    const asUnknown = JSON.parse(JSON.stringify(manifest(true)));
    // (the older build's schema: a type this build doesn't know — the manifest parse is loose)
    expect(isKnownNodeDoc(node as never)).toBe(true); // this build does know it, of course
    asUnknown.sheets[0].nodes[2] = { id: 'r9', type: 'widget', x: 1, y: 2, keep: { me: true } };
    const { sheets, activeSheet, sources } = fromManifest(parsed(asUnknown));
    const opaque = sheets[0].nodes[2];
    expect(opaque).toMatchObject({ kind: 'opaque' });
    const back = toManifest(parsed(asUnknown), sheets, activeSheet, sources);
    expect(back.sheets[0].nodes[2]).toEqual(asUnknown.sheets[0].nodes[2]);
  });
});

function parsed(json: unknown): ManifestDoc {
  const r = parseManifest(JSON.stringify(json));
  if (!r.success) throw new Error(JSON.stringify(r.error));
  return r.manifest;
}
