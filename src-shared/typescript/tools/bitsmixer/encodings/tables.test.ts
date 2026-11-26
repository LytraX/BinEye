/**
 * @jest-environment node
 *
 * The generated tables (scripts/bitsmixer/gen-encodings.mjs) are what the standards' data files
 * give: the TypeScript table row by row, the C++ one byte for byte. And the facts the brief names:
 * ISO-8859-1 is the real Latin-1 (bytes 0x80 to 0x9F are the C1 controls, not windows-1252's).
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildCjk, buildEncodings, cjkCpp, tablesCpp, unpackIndex } from './gen-tables';
import { ENCODING_TABLE } from './tables.gen';
import { CJK_INDEXES } from './cjk-tables.gen';
import { encodingOf } from './encodings';

const REPO = path.resolve(__dirname, '../../../../..');
const built = buildEncodings(REPO);

describe('the generated encoding tables', () => {
  it('tables.gen.ts is what the data files give', () => {
    expect(ENCODING_TABLE.length).toBe(built.length);
    built.forEach((e, i) => {
      const row = ENCODING_TABLE[i];
      expect(row.id).toBe(e.id);
      expect(row.name).toBe(e.name);
      expect(row.short).toBe(e.short);
      expect(row.group).toBe(e.group);
      expect(row.kind).toBe(e.kind);
      expect(row.labels ?? []).toEqual(e.labels);
      expect(row.upper).toBe(
        e.upper ? e.upper.map(c => c.toString(16).padStart(4, '0')).join('') : null
      );
    });
  });

  it('encoding_tables.inc is what the data files give', () => {
    const file = path.join(REPO, 'src-shared/cpp/bineye/text/encoding_tables.inc');
    expect(fs.readFileSync(file, 'utf8')).toBe(tablesCpp(built));
  });

  it('cjk_tables.inc and cjk-tables.gen.ts are what the WHATWG indexes give (task 135)', () => {
    const cjk = buildCjk(REPO);
    const file = path.join(REPO, 'src-shared/cpp/bineye/text/cjk_tables.inc');
    expect(fs.readFileSync(file, 'utf8')).toBe(cjkCpp(cjk));
    for (const ix of cjk.indexes) {
      const page = CJK_INDEXES[ix.name];
      expect(page.pointers).toBe(ix.pointers);
      expect(page.data).toBe(Buffer.from(ix.data).toString('base64'));
      // The compact form holds every entry: as many code points as the file lists
      expect(unpackIndex(ix.pointers, ix.data).filter(c => c >= 0).length).toBe(ix.entries);
    }
  });

  it('has the forty encodings of bitsmixer-nodes.md 1.1, then the CJK ones and windows-874', () => {
    expect(built.map(e => e.id)).toEqual([
      'utf-8',
      'utf-16le',
      'utf-16be',
      'utf-32le',
      'utf-32be',
      'iso-8859-1',
      ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16].map(n => `iso-8859-${n}`),
      ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map(n => `windows-125${n}`),
      'macintosh',
      'x-mac-greek',
      'x-mac-cyrillic',
      'ibm437',
      'ibm737',
      'ibm850',
      'ibm852',
      'ibm866',
      'ibm869',
      'koi8-r',
      'koi8-u',
      'shift_jis',
      'euc-jp',
      'iso-2022-jp',
      'gbk',
      'gb18030',
      'big5',
      'euc-kr',
      'windows-874',
    ]);
  });

  it('reads ISO-8859-1 as the real Latin-1: 0x80 to 0x9F are the C1 controls', () => {
    const latin1 = encodingOf('iso-8859-1');
    if (!latin1) throw new Error('no Latin-1');
    const c1 = new Uint8Array(32).map((_, i) => 0x80 + i);
    const d = latin1.decode(c1);
    expect(d.badBytes).toBe(0);
    expect([...d.text].map(c => c.charCodeAt(0))).toEqual([...c1]);
    // WHATWG's label would give windows-1252's € for 0x80
    expect(new TextDecoder('iso-8859-1').decode(new Uint8Array([0x80]))).toBe('€');
    expect(latin1.encode('€').ok).toBe(false);
  });
});
