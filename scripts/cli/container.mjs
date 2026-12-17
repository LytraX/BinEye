// A BitsMixer document's file from its manifest (docs/en/architecture/bitsmixer/DOCUMENT.md, "The
// container"), for checks outside the app: stored entries, all but `mimetype` ZIP64.
import { crc32 } from 'node:zlib';

const MIMETYPE = 'application/x-bineye-bitsmixer';

function fields(...parts) {
  return Buffer.concat(
    parts.map(([size, value]) => {
      const b = Buffer.alloc(size);
      if (size === 8) b.writeBigUInt64LE(BigInt(value));
      else if (size === 4) b.writeUInt32LE(value >>> 0);
      else b.writeUInt16LE(value);
      return b;
    })
  );
}

const NONE = 0xffffffff;

/** The file's bytes; `entries`: the embedded sources' bytes by name */
export function containerBytes(manifest, entries = {}) {
  const files = [
    ['mimetype', Buffer.from(MIMETYPE)],
    ['manifest.json', Buffer.from(JSON.stringify(manifest))],
    ...Object.entries(entries),
  ];
  const parts = [];
  const directory = [];
  let at = 0;
  for (const [name, bytes] of files) {
    const wide = name !== 'mimetype';
    const id = Buffer.from(name);
    const size = wide ? NONE : bytes.length;
    // Version, flags (UTF-8 names), method 0, a fixed time and date, the CRC and both sizes
    const common = fields([2, 45], [2, 0x800], [2, 0], [2, 0], [2, 0x21]);
    const sums = fields([4, crc32(bytes)], [4, size], [4, size]);
    const local = wide
      ? fields([2, 1], [2, 16], [8, bytes.length], [8, bytes.length])
      : Buffer.alloc(0);
    const central = wide
      ? fields([2, 1], [2, 24], [8, bytes.length], [8, bytes.length], [8, at])
      : Buffer.alloc(0);
    const head = [
      fields([4, 0x04034b50]),
      common,
      sums,
      fields([2, id.length], [2, local.length]),
      id,
      local,
    ];
    parts.push(...head, bytes);
    directory.push(
      fields([4, 0x02014b50], [2, 45]),
      common,
      sums,
      fields(
        [2, id.length],
        [2, central.length],
        [2, 0],
        [2, 0],
        [2, 0],
        [4, 0],
        [4, wide ? NONE : at]
      ),
      id,
      central
    );
    at += head.reduce((n, b) => n + b.length, 0) + bytes.length;
  }
  const list = Buffer.concat(directory);
  const count = files.length;
  return Buffer.concat([
    ...parts,
    list,
    fields([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count]),
    fields([8, list.length], [8, at]),
    fields([4, 0x07064b50], [4, 0], [8, at + list.length], [4, 1]),
    fields([4, 0x06054b50], [2, 0], [2, 0], [2, 0xffff], [2, 0xffff], [4, NONE], [4, NONE], [2, 0]),
  ]);
}
