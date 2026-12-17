/**
 * Where an exported file says it comes from, in its own format's metadata: the generator (the app,
 * its version, the tool) and the app's address. Nothing about the sheet, the user or the time, so
 * the same sheet always gives the same file. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#metadata.
 */
import type { ExportSignature } from '@shared/utils/export-signature';
import { escapeXml } from './render-svg';

type Signature = Pick<ExportSignature, 'generator' | 'url'>;

/**
 * An SVG's `<metadata>`: RDF with Dublin Core's creator and source, the form Inkscape shows in its
 * document's properties and keeps. No `<title>`: a browser shows it over the whole picture.
 */
export function svgMetadata({ generator, url }: Signature): string {
  return (
    '<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"' +
    ' xmlns:cc="http://creativecommons.org/ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    '<cc:Work rdf:about=""><dc:format>image/svg+xml</dc:format>' +
    '<dc:type rdf:resource="http://purl.org/dc/dcmitype/StillImage"/>' +
    `<dc:creator><cc:Agent><dc:title>${escapeXml(generator)}</dc:title></cc:Agent></dc:creator>` +
    `<dc:source>${escapeXml(url)}</dc:source></cc:Work></rdf:RDF></metadata>`
  );
}

/** The PNG signature and the IHDR chunk (its length, its type, 13 bytes, its CRC) */
const PNG_HEAD = 8 + 4 + 4 + 13 + 4;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

let crcTable: Uint32Array | null = null;

/** The CRC-32 a PNG's chunks carry */
export function crc32(bytes: Uint8Array): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A `tEXt` chunk: a keyword and its text, both Latin-1 */
function textChunk(keyword: string, text: string): Uint8Array {
  const body = Uint8Array.from(`tEXt${keyword}\0${text}`, c => c.charCodeAt(0) & 0xff);
  const chunk = new Uint8Array(body.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, body.length - 4);
  chunk.set(body, 4);
  view.setUint32(body.length + 4, crc32(body));
  return chunk;
}

/** The PNG with its metadata after its header; its other chunks, the pixels, stay as they are */
export async function signPng(png: Blob, { generator, url }: Signature): Promise<Blob> {
  const head = new Uint8Array(await png.slice(0, PNG_HEAD).arrayBuffer());
  if (PNG_SIGNATURE.some((byte, i) => head[i] !== byte)) throw new Error('Not a PNG');
  const parts = [head, textChunk('Software', generator), textChunk('URL', url)];
  return new Blob([...(parts as BlobPart[]), png.slice(PNG_HEAD)], { type: 'image/png' });
}
