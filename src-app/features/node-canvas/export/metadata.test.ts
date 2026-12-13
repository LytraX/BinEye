/**
 * Where an exported file says it comes from. The PNG is written here by hand, chunk by chunk, with
 * Node's own CRC-32 and zlib as the other side.
 */
import zlib from 'node:zlib';
import '@utils/blob-test-utils';
import { crc32, signPng, svgMetadata } from './metadata';
import { renderSvg } from './render-svg';
import type { ExportScene } from './scene';

const SIGNATURE = {
  generator: 'BinEye 4.3.0 (BitsMixer)',
  madeWith: 'Made with',
  name: 'BinEye BitsMixer',
  url: 'https://bineye.lytrax.io',
};

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
}

/** A 2×1 RGB picture: red, green */
function png(): Buffer {
  const header = Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 0, 0, 0, 255, 0]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunksOf(bytes: Buffer) {
  const chunks: { type: string; data: Buffer; crcRight: boolean }[] = [];
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const body = bytes.subarray(at + 4, at + 8 + length);
    chunks.push({
      type: body.toString('latin1', 0, 4),
      data: body.subarray(4),
      crcRight: bytes.readUInt32BE(at + 8 + length) === zlib.crc32(body),
    });
    at += length + 12;
  }
  return chunks;
}

const signed = async (bytes: Buffer) =>
  Buffer.from(await (await signPng(new Blob([new Uint8Array(bytes)]), SIGNATURE)).arrayBuffer());

describe('the PNG', () => {
  it('counts the CRC-32 as zlib does', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
    const bytes = Uint8Array.from({ length: 1000 }, (_, i) => (i * 37) & 0xff);
    expect(crc32(bytes)).toBe(zlib.crc32(bytes));
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('gets the generator and the address right after its header, every CRC right', async () => {
    const chunks = chunksOf(await signed(png()));
    expect(chunks.map(c => c.type)).toEqual(['IHDR', 'tEXt', 'tEXt', 'IDAT', 'IEND']);
    expect(chunks.every(c => c.crcRight)).toBe(true);
    expect(chunks[1].data.toString('latin1')).toBe('Software\0BinEye 4.3.0 (BitsMixer)');
    expect(chunks[2].data.toString('latin1')).toBe('URL\0https://bineye.lytrax.io');
  });

  it('keeps its other chunks byte for byte, and is the same file each time', async () => {
    const before = png();
    const after = await signed(before);
    const others = chunksOf(after).filter(c => c.type !== 'tEXt');
    expect(others).toEqual(chunksOf(before));
    expect((await signed(before)).equals(after)).toBe(true);
  });

  it('refuses what is not a PNG', async () => {
    await expect(signPng(new Blob(['not a picture at all']), SIGNATURE)).rejects.toThrow(
      'Not a PNG'
    );
  });
});

describe('the SVG', () => {
  const scene: ExportScene = {
    bounds: { x: 0, y: 0, width: 100, height: 50 },
    background: { color: '#101418', opacity: 1 },
    lines: [],
    nodes: [],
  };

  it('says the generator and the address, parses as XML, and has no title of its own', () => {
    const svg = renderSvg(scene, { fonts: '', signature: SIGNATURE });
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    const metadata = doc.documentElement.firstElementChild;
    expect(metadata?.localName).toBe('metadata');
    const DC = 'http://purl.org/dc/elements/1.1/';
    expect(metadata?.getElementsByTagNameNS(DC, 'creator')[0].textContent).toBe(
      'BinEye 4.3.0 (BitsMixer)'
    );
    expect(metadata?.getElementsByTagNameNS(DC, 'source')[0].textContent).toBe(
      'https://bineye.lytrax.io'
    );
    // A browser shows an SVG's own <title> as the whole picture's tooltip
    expect([...doc.documentElement.children].some(el => el.localName === 'title')).toBe(false);
    expect(renderSvg(scene, { fonts: '', signature: SIGNATURE })).toBe(svg);
  });

  it('has none when nobody signs it, and escapes what it is given', () => {
    expect(renderSvg(scene, { fonts: '' })).not.toContain('<metadata>');
    expect(svgMetadata({ generator: 'A & <B>', url: 'https://a/?b&c' })).toContain(
      'A &amp; &lt;B&gt;'
    );
  });
});
