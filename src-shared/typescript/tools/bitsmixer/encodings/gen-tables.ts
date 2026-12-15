/**
 * Builds BitsMixer's encoding tables from the standards' own data files (src-shared/encodings/:
 * the WHATWG Encoding Standard's index files and Unicode.org's mapping files, SOURCES.md), for both
 * engines: the TypeScript table (`tables.gen.ts`) and the C++ one (`text/encoding_tables.inc`).
 * `scripts/bitsmixer/gen-encodings.mjs` writes them; `tables.test.ts` checks the committed files
 * against what this builds, so a table can't be edited by hand or go stale.
 *
 * A single-byte table is its 128 upper code points (bytes 0x80 to 0xFF); 0xFFFD marks a byte the
 * encoding doesn't define. Bytes 0x00 to 0x7F are ASCII in every one of them: the build fails if a
 * data file says otherwise.
 *
 * The CJK encodings have no table of their own: they read the WHATWG indexes (jis0208,
 * jis0212, gb18030, big5, euc-kr), written once for both engines in a compact form (`packIndex`):
 * per pointer, the code point's distance from the previous pointer's as a zigzag varint plus one (0:
 * no code point there), so runs of consecutive code points are runs of the byte 2, which gzip folds.
 * The engines expand an index on its first use. ISO-2022-JP's katakana index and gb18030's ranges
 * are small, and written as they are.
 *
 * Node-only (fs); the app never imports it.
 */
import fs from 'node:fs';
import path from 'node:path';

export type EncodingKind =
  | 'utf-8'
  | 'utf-16le'
  | 'utf-16be'
  | 'utf-32le'
  | 'utf-32be'
  | 'single'
  | CjkKind;
export type CjkKind =
  | 'shift_jis'
  | 'euc-jp'
  | 'iso-2022-jp'
  | 'gbk'
  | 'gb18030'
  | 'big5'
  | 'euc-kr';
export type EncodingGroup =
  | 'unicode'
  | 'iso-8859'
  | 'windows'
  | 'mac'
  | 'dos'
  | 'koi8'
  | 'japanese'
  | 'chinese'
  | 'korean'
  | 'thai';

const CJK_KINDS: readonly CjkKind[] = [
  'shift_jis',
  'euc-jp',
  'iso-2022-jp',
  'gbk',
  'gb18030',
  'big5',
  'euc-kr',
];

/** The WHATWG indexes the CJK encodings read, by name (index-<name>.txt) */
export const CJK_INDEX_NAMES = ['jis0208', 'jis0212', 'gb18030', 'big5', 'euc-kr'] as const;
export type CjkIndexName = (typeof CJK_INDEX_NAMES)[number];

interface ListEntry {
  id: string;
  name: string;
  short: string;
  group: EncodingGroup;
  kind?: EncodingKind;
  table?: string;
  identity?: boolean;
  check?: string;
  indexes?: string[];
  labels?: string[];
}

export interface BuiltEncoding {
  id: string;
  name: string;
  short: string;
  group: EncodingGroup;
  kind: EncodingKind;
  /** The data file it comes from (relative to src-shared/encodings/data), or null for UTF and Latin-1 */
  source: string | null;
  /** A single-byte encoding's 128 upper code points; 0xFFFD where it has none */
  upper: number[] | null;
  /** Its WHATWG labels (the picker's search), where encodings.json lists them */
  labels: string[];
}

const UNDEFINED = 0xfffd;

/** A WHATWG index file: "pointer<TAB>0xCODE<TAB>..." lines; pointer p is byte 0x80 + p */
function parseWhatwg(text: string, file: string): number[] {
  const upper = new Array<number>(128).fill(UNDEFINED);
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const m = /^\s*(\d+)\s+0x([0-9A-Fa-f]+)/.exec(line);
    if (!m) throw new Error(`${file}: a line that isn't an index entry: ${line}`);
    const pointer = Number(m[1]);
    if (pointer > 127) throw new Error(`${file}: pointer ${pointer} is past a single-byte index`);
    upper[pointer] = parseInt(m[2], 16);
  }
  return upper;
}

/** A Unicode.org mapping file: "0xBYTE<TAB>0xCODE<TAB>#name"; no code: the byte is undefined */
function parseUnicode(text: string, file: string): number[] {
  const all = new Array<number>(256).fill(UNDEFINED);
  for (const line of text.split(/\r?\n/)) {
    const body = line.replace(/#.*$/, '').trim();
    if (!body) continue;
    const m = /^0x([0-9A-Fa-f]{2})(?:\s+0x([0-9A-Fa-f]+))?$/.exec(body);
    if (!m) throw new Error(`${file}: a line that isn't a mapping: ${line}`);
    if (m[2] !== undefined) all[parseInt(m[1], 16)] = parseInt(m[2], 16);
  }
  for (let b = 0; b < 0x80; b++) {
    if (all[b] !== b) throw new Error(`${file}: byte 0x${b.toString(16)} isn't ASCII`);
  }
  return all.slice(0x80);
}

/** A table of ours: "BYTE CODE" in hex, bytes 0x80 to 0xFF in order; a byte left out is undefined */
function parseOwn(text: string, file: string): number[] {
  const upper = new Array<number>(128).fill(UNDEFINED);
  let last = 0x7f;
  for (const line of text.trimEnd().split(/\r?\n/)) {
    const m = /^([89A-F][0-9A-F]) ([0-9A-F]{4})$/.exec(line);
    if (!m) throw new Error(`${file}: a line that isn't a byte and its code point: ${line}`);
    const byte = parseInt(m[1], 16);
    if (byte <= last) throw new Error(`${file}: byte ${m[1]} is out of order`);
    last = byte;
    upper[byte - 0x80] = parseInt(m[2], 16);
  }
  return upper;
}

/** The folder of data/ a table is in says its format */
const PARSERS: Record<string, (text: string, file: string) => number[]> = {
  whatwg: parseWhatwg,
  unicode: parseUnicode,
  tables: parseOwn,
};

export function encodingsDir(repo: string): string {
  return path.join(repo, 'src-shared', 'encodings');
}

export function buildEncodings(repo: string): BuiltEncoding[] {
  const dir = encodingsDir(repo);
  const list = (
    JSON.parse(fs.readFileSync(path.join(dir, 'encodings.json'), 'utf8')) as {
      encodings: ListEntry[];
    }
  ).encodings;
  const ids = new Set<string>();
  return list.map(e => {
    if (ids.has(e.id)) throw new Error(`encodings.json: ${e.id} twice`);
    ids.add(e.id);
    const read = (rel: string) => fs.readFileSync(path.join(dir, 'data', rel), 'latin1');
    let upper: number[] | null = null;
    if (e.identity) {
      const identity = Array.from({ length: 128 }, (_, i) => 0x80 + i);
      upper = identity;
      if (e.check) {
        const checked = parseUnicode(read(e.check), e.check);
        if (checked.some((cp, i) => cp !== identity[i]))
          throw new Error(`${e.id}: ${e.check} isn't the identity`);
      }
    } else if (e.table) {
      upper = PARSERS[e.table.split('/')[0]](read(e.table), e.table);
      // A code point two bytes map to: the encoder takes the first (WHATWG's "index pointer")
    }
    const kind: EncodingKind = e.kind ?? 'single';
    if ((kind === 'single') !== (upper !== null)) throw new Error(`${e.id}: a table or a kind`);
    if (CJK_KINDS.includes(kind as CjkKind) !== !!e.indexes)
      throw new Error(`${e.id}: a CJK encoding names its indexes, and only it`);
    for (const ix of e.indexes ?? []) {
      if (!fs.existsSync(path.join(dir, 'data', 'whatwg', `index-${ix}.txt`)))
        throw new Error(`${e.id}: no index-${ix}.txt`);
    }
    return {
      id: e.id,
      name: e.name,
      short: e.short,
      group: e.group,
      kind,
      source: e.table ?? e.check ?? null,
      upper,
      labels: e.labels ?? [],
    };
  });
}

const HEADER =
  'Generated by scripts/bitsmixer/gen-encodings.mjs from src-shared/encodings/ (encodings.json and ' +
  'the data files SOURCES.md lists). Do not edit: change the list or the data, then run the script.';

/** tables.gen.ts: the list, and each table as 128 hex code points of 4 digits */
export function tablesTs(built: BuiltEncoding[]): string {
  const rows = built.map(e => {
    const upper = e.upper
      ? `'${e.upper.map(c => c.toString(16).padStart(4, '0')).join('')}'`
      : 'null';
    return (
      `  { id: '${e.id}', name: '${e.name.replace(/'/g, "\\'")}', short: '${e.short}', ` +
      `group: '${e.group}', kind: '${e.kind}', upper: ${upper}` +
      (e.labels.length ? `, labels: [${e.labels.map(l => `'${l}'`).join(', ')}]` : '') +
      ' },'
    );
  });
  return [
    `// ${HEADER}`,
    "import type { EncodingTableRow } from './table-types';",
    '',
    'export const ENCODING_TABLE: readonly EncodingTableRow[] = [',
    ...rows,
    '];',
    '',
  ].join('\n');
}

const CPP_KIND: Record<EncodingKind, string> = {
  'utf-8': 'Kind::Utf8',
  'utf-16le': 'Kind::Utf16le',
  'utf-16be': 'Kind::Utf16be',
  'utf-32le': 'Kind::Utf32le',
  'utf-32be': 'Kind::Utf32be',
  single: 'Kind::SingleByte',
  shift_jis: 'Kind::ShiftJis',
  'euc-jp': 'Kind::EucJp',
  'iso-2022-jp': 'Kind::Iso2022Jp',
  gbk: 'Kind::Gbk',
  gb18030: 'Kind::Gb18030',
  big5: 'Kind::Big5',
  'euc-kr': 'Kind::EucKr',
};

/** text/encoding_tables.inc: the tables as arrays, then the list; included by text/encodings.cpp */
export function tablesCpp(built: BuiltEncoding[]): string {
  const lines = [`// ${HEADER}`, '// Included by text/encodings.cpp only.', ''];
  const name = (id: string) => `kUpper_${id.replace(/-/g, '_')}`;
  for (const e of built) {
    if (!e.upper) continue;
    lines.push(`const uint16_t ${name(e.id)}[128] = {`);
    for (let i = 0; i < 128; i += 8) {
      const row = e.upper
        .slice(i, i + 8)
        .map(c => `0x${c.toString(16).toUpperCase().padStart(4, '0')}`);
      lines.push(`    ${row.join(', ')},`);
    }
    lines.push('};');
  }
  lines.push('', 'const Encoding kEncodings[] = {');
  for (const e of built) {
    const upper = e.upper ? name(e.id) : 'nullptr';
    lines.push(`    {"${e.id}", "${e.name}", ${CPP_KIND[e.kind]}, ${upper}},`);
  }
  lines.push('};', '');
  return lines.join('\n');
}

// ---- the CJK indexes -----------------------------------------------------------------------------

export interface CjkIndex {
  name: CjkIndexName;
  /** Pointers 0 to pointers - 1 */
  pointers: number;
  /** Code points defined */
  entries: number;
  /** The compact form (packIndex) */
  data: Uint8Array;
}

export interface CjkTables {
  indexes: CjkIndex[];
  /** index ISO-2022-JP katakana: U+FF61 + i's fullwidth code point */
  katakana: number[];
  /** index gb18030 ranges: [pointer, code point] in pointer order */
  gbRanges: [number, number][];
}

/** A WHATWG index file as pointer -> code point */
function parseIndex(dir: string, name: string): Map<number, number> {
  const file = `index-${name}.txt`;
  const text = fs.readFileSync(path.join(dir, 'data', 'whatwg', file), 'utf8');
  const m = new Map<number, number>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const r = /^\s*(\d+)\s+0x([0-9A-Fa-f]+)/.exec(line);
    if (!r) throw new Error(`${file}: a line that isn't an index entry: ${line}`);
    m.set(Number(r[1]), parseInt(r[2], 16));
  }
  return m;
}

/**
 * The compact form of an index: per pointer, zigzag(code point - the previous pointer's code
 * point) + 1 as a little-endian base-128 varint; 0 where the pointer has no code point
 */
export function packIndex(m: Map<number, number>): { pointers: number; data: Uint8Array } {
  const pointers = Math.max(...m.keys()) + 1;
  const out: number[] = [];
  let prev = 0;
  for (let p = 0; p < pointers; p++) {
    const cp = m.get(p);
    if (cp === undefined) {
      out.push(0);
      continue;
    }
    const d = cp - prev;
    prev = cp;
    let z = (d >= 0 ? d * 2 : -d * 2 - 1) + 1;
    while (z >= 0x80) {
      out.push((z & 0x7f) | 0x80);
      z = Math.floor(z / 128);
    }
    out.push(z);
  }
  return { pointers, data: Uint8Array.from(out) };
}

/** The compact form back: each pointer's code point, or -1 (what both engines do on first use) */
export function unpackIndex(pointers: number, data: Uint8Array): Int32Array {
  const out = new Int32Array(pointers);
  let at = 0;
  let prev = 0;
  for (let p = 0; p < pointers; p++) {
    let z = 0;
    let shift = 1;
    for (;;) {
      const b = data[at++];
      z += (b & 0x7f) * shift;
      if (b < 0x80) break;
      shift *= 128;
    }
    if (z === 0) {
      out[p] = -1;
      continue;
    }
    z -= 1;
    prev += z % 2 ? -(z + 1) / 2 : z / 2;
    out[p] = prev;
  }
  return out;
}

export function buildCjk(repo: string): CjkTables {
  const dir = encodingsDir(repo);
  const indexes = CJK_INDEX_NAMES.map(name => {
    const m = parseIndex(dir, name);
    const { pointers, data } = packIndex(m);
    // The compact form must give the index back
    const back = unpackIndex(pointers, data);
    for (let p = 0; p < pointers; p++) {
      if ((m.get(p) ?? -1) !== back[p]) throw new Error(`index ${name}: pointer ${p} packs wrong`);
    }
    return { name, pointers, entries: m.size, data };
  });
  const kata = parseIndex(dir, 'iso-2022-jp-katakana');
  const katakana = Array.from({ length: 63 }, (_, i) => {
    const cp = kata.get(i);
    if (cp === undefined) throw new Error(`index ISO-2022-JP katakana: no pointer ${i}`);
    return cp;
  });
  const gbRanges = [...parseIndex(dir, 'gb18030-ranges').entries()].sort((a, b) => a[0] - b[0]);
  return { indexes, katakana, gbRanges };
}

/** cjk-tables.gen.ts: the page's lazily loaded chunk of the CJK indexes */
export function cjkTs(t: CjkTables): string {
  const b64 = (d: Uint8Array) => Buffer.from(d).toString('base64');
  return [
    `// ${HEADER}`,
    '// The CJK indexes in the compact form of gen-tables.ts (packIndex), as Base64; loaded only when',
    '// a CJK encoding is first used (cjk.ts).',
    '',
    'export const CJK_INDEXES = {',
    ...t.indexes.map(
      ix => `  '${ix.name}': { pointers: ${ix.pointers}, data: '${b64(ix.data)}' },`
    ),
    '} as const;',
    '',
    `export const ISO_2022_JP_KATAKANA: readonly number[] = [${t.katakana.join(', ')}];`,
    '',
    '/** index gb18030 ranges: the pointers, and their code points */',
    `export const GB18030_RANGE_POINTERS: readonly number[] = [${t.gbRanges
      .map(r => r[0])
      .join(', ')}];`,
    `export const GB18030_RANGE_CODE_POINTS: readonly number[] = [${t.gbRanges
      .map(r => r[1])
      .join(', ')}];`,
    '',
  ].join('\n');
}

/** text/cjk_tables.inc: the same, for text/cjk.cpp */
export function cjkCpp(t: CjkTables): string {
  const lines = [`// ${HEADER}`, '// Included by text/cjk.cpp only.', ''];
  const cname = (n: string) => `kIndex_${n.replace(/-/g, '_')}`;
  for (const ix of t.indexes) {
    lines.push(
      `// index ${ix.name}: ${ix.pointers} pointers, ${ix.entries} code points, ${ix.data.length} bytes`
    );
    lines.push(`const uint8_t ${cname(ix.name)}[${ix.data.length}] = {`);
    for (let i = 0; i < ix.data.length; i += 40) {
      lines.push(`    ${Array.from(ix.data.subarray(i, i + 40)).join(',')},`);
    }
    lines.push('};');
  }
  lines.push('', 'const CompactIndex kIndexes[] = {');
  for (const ix of t.indexes) {
    lines.push(`    {"${ix.name}", ${ix.pointers}, ${cname(ix.name)}, sizeof ${cname(ix.name)}},`);
  }
  lines.push('};', '');
  lines.push(`const uint16_t kKatakana[63] = {${t.katakana.join(', ')}};`, '');
  lines.push(`const uint32_t kGbRangePointers[${t.gbRanges.length}] = {`);
  for (let i = 0; i < t.gbRanges.length; i += 12) {
    lines.push(
      `    ${t.gbRanges
        .slice(i, i + 12)
        .map(r => r[0])
        .join(', ')},`
    );
  }
  lines.push('};');
  lines.push(`const uint32_t kGbRangeCodePoints[${t.gbRanges.length}] = {`);
  for (let i = 0; i < t.gbRanges.length; i += 12) {
    lines.push(
      `    ${t.gbRanges
        .slice(i, i + 12)
        .map(r => `0x${r[1].toString(16).toUpperCase()}`)
        .join(', ')},`
    );
  }
  lines.push('};', '');
  return lines.join('\n');
}
