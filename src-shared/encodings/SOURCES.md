# The encodings' data files

BitsMixer's encoding tables are generated from these files (`scripts/bitsmixer/gen-encodings.mjs`,
`encodings.json` names which file each encoding takes). The files in `data/whatwg/` and
`data/unicode/` are the standards' own data, committed byte for byte as downloaded
(`.gitattributes`: never converted); the ones in `data/tables/` are ours. Downloaded on
**2026-11-20**; the CJK indexes and windows-874's on **2026-11-23** (task 135).

## The WHATWG Encoding Standard's index files (`data/whatwg/`)

From `https://encoding.spec.whatwg.org/index-<name>.txt`. Each file's header gives its date
(all **2024-09-18**) and its identifier (a SHA-256 of the index). A line is
`pointer<TAB>0xCODE<TAB>char (name)`; pointer *p* is byte 0x80 + *p*. A pointer missing from a file
is a byte the encoding doesn't define.

| File | Encoding |
| --- | --- |
| `index-iso-8859-2.txt` … `-8`, `-10`, `-13` … `-16` | ISO-8859-2 to -8, -10, -13 to -16 |
| `index-windows-1250.txt` … `-1258.txt` | Windows-1250 to 1258 |
| `index-koi8-r.txt`, `index-koi8-u.txt` | KOI8-R, KOI8-U (WHATWG's KOI8-U is KOI8-RU: 0xAE is ў, 0xBE is Ў) |
| `index-macintosh.txt` | Mac Roman |
| `index-x-mac-cyrillic.txt` | Mac Cyrillic |
| `index-ibm866.txt` | DOS Cyrillic (866) |
| `index-windows-874.txt` | windows-874 (Thai; task 135) |

The CJK indexes (task 135), the same dates. A line is `pointer<TAB>0xCODE<TAB>char`; each
encoding's handlers turn a byte sequence into a pointer (the standard's algorithms).

| File | Encodings |
| --- | --- |
| `index-jis0208.txt` | Shift_JIS, EUC-JP, ISO-2022-JP |
| `index-jis0212.txt` | EUC-JP (decoding only, as the standard has it) |
| `index-iso-2022-jp-katakana.txt` | ISO-2022-JP's encoder (half-width katakana to full-width) |
| `index-gb18030.txt` | GBK, gb18030. The 2024-09-18 file has gb18030-2022's changes (the 18 code points moved out of the private use area) |
| `index-gb18030-ranges.txt` | gb18030's four-byte ranges |
| `index-big5.txt` | Big5 (with HKSCS, as the standard's) |
| `index-euc-kr.txt` | EUC-KR (with Windows' extension, as the standard's). The detector also takes KS X 1001's 2,350 Hangul syllables from it |

Their license is in `data/whatwg/LICENSE`.

## Unicode.org's mapping files (`data/unicode/`)

For the ISO 8859 parts WHATWG doesn't have. Their license is `../unicode/LICENSE.txt`. A line is `0xBYTE<TAB>0xCODE<TAB>#name`; a byte with no
code is undefined.

| File | From | Its date | Encoding |
| --- | --- | --- | --- |
| `8859-9.TXT`, `8859-11.TXT` | `https://www.unicode.org/Public/MAPPINGS/ISO8859/` | 1999-07-27 and 2002-10-07 (headers updated 2015-12-02) | ISO-8859-9 (WHATWG maps the label to windows-1254), ISO-8859-11 (WHATWG maps it to windows-874) |
| `8859-1.TXT` | the same | 1999-07-27 (header updated 2015-12-02) | a check only: ISO-8859-1 is the identity (below) |

## Our own tables (`data/tables/`)

For the DOS pages WHATWG doesn't have, and Mac Greek. A line is `BYTE CODE`, both in hex: a byte
from `80` to `FF` and its code point. A byte left out is undefined (DOS 869 leaves out nine); bytes
00 to 7F are ASCII in all of them. The published mapping files give no permission to pass them on,
so the repository has only the values, checked byte by byte on **2026-12-15** against:

| File | Encoding | Checked against |
| --- | --- | --- |
| `ibm437.txt` | DOS 437 | `https://www.unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/CP437.TXT` (table version 2.00, 1996-04-24) |
| `ibm737.txt` | DOS 737 (Greek) | the same folder's `CP737.TXT` |
| `ibm850.txt` | DOS 850 | the same folder's `CP850.TXT` |
| `ibm852.txt` | DOS 852 | the same folder's `CP852.TXT` |
| `ibm869.txt` | DOS 869 (Greek 2) | the same folder's `CP869.TXT` |
| `x-mac-greek.txt` | Mac Greek | `https://www.unicode.org/Public/MAPPINGS/VENDORS/APPLE/GREEK.TXT` (version c02, 2005-04-05) |

Python's own codecs (`cp437`, `cp737`, `cp850`, `cp852`, `cp869`, `mac_greek`) give the same values.

## ISO-8859-1 is the real Latin-1

WHATWG maps the label `iso-8859-1` to windows-1252, as browsers do. BitsMixer means the real
ISO-8859-1: every byte is its own code point, so bytes 0x80 to 0x9F are the C1 controls
(U+0080 to U+009F), not windows-1252's `€‚ƒ„…`. The generator checks the identity against
`8859-1.TXT`, and `tables.test.ts` tests it. Windows-1252 is its own entry.

## Where Python's codecs disagree

`scripts/bitsmixer/encoding-oracle.py` writes the shared vectors (`vectors.json`) with Python's
codecs, and compares Python's own codec for each encoding with the table above. Where they differ,
the table wins (the vectors use Python's charmap codec with the table), and `vectors.json`'s
`python` field lists each difference:
- **Windows-1250, 1251, 1252, 1253, 1254, 1255, 1257, 1258:** WHATWG defines the bytes Microsoft
  left empty as the C1 controls (1252's 0x81 is U+0081); Python's cp125x leaves them undefined.
  Windows-1255's 0xCA is also U+05BA in WHATWG and undefined in Python.
- **KOI8-U:** WHATWG's 0xAE and 0xBE are ў and Ў (KOI8-RU); Python's koi8_u has box drawings there.
- **windows-874** (task 135): as the Windows pages above, the bytes Microsoft left empty (0x81 to 0x84,
  0x86 to 0x90, 0x98 to 0x9F) are the C1 controls in WHATWG's index; Python's cp874 leaves them undefined.

Every other single-byte encoding agrees with Python's codec on every byte. The Jest test also
checks the single-byte WHATWG encodings against Node's `TextDecoder`.

**The CJK encodings** (task 135) have their own oracle, `scripts/bitsmixer/whatwg_cjk.py`, written
from the standard's text and the index files: Python's codecs aren't WHATWG's, and Node's
`TextDecoder` is ICU's. `encoding-oracle.py` counts where Python's codec differs from it over every
byte pair (decoding) and every code point (encoding):

| WHATWG | Python codec | Byte pairs that decode differently | Code points that encode differently |
| --- | --- | --- | --- |
| Shift_JIS | `shift_jis` | 4,354 | 459 |
| Shift_JIS | `cp932` | 2,388 | 2,264 (the valid mappings are the same) |
| EUC-JP | `euc_jp` | 5,288 | 6,244 |
| ISO-2022-JP | `iso2022_jp` | 0 | 521 |
| GBK | `gbk` | 2,468 | 2,166 |
| gb18030 | `gb18030` | 339 | 21 (gb18030-2022's changes and 0xA3A0) |
| Big5 | `big5` | 10,220 | 1,219 |
| Big5 | `big5hkscs` | 5,279 | 3,829 |
| EUC-KR | `euc_kr` | 11,509 | 8,822 |
| EUC-KR | `cp949` | 2,686 | 0 |

## The detector's corpus (`corpus/`)

Task 135's texts for Detect encoding's and Fix mojibake's measurements: one short text each in
English, French, German, Portuguese, Polish, Czech, Turkish, Russian, Greek, Hebrew, Arabic, Thai,
Japanese, Chinese (simplified and traditional) and Korean, written for BinEye (no source, no
licence of another's). UTF-8, LF.

## Unihan (`../unicode/unihan/`)

Detect encoding's and Fix mojibake's common Han characters (task 135): Unihan 18.0.0 (2026-07-31),
`https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip`, downloaded 2026-11-23. Only the lines of the
fields read are kept (kHanyuPinlu; kJoyoKanji and kJinmeiyoKanji; kGradeLevel), each file's header
saying so. Unicode's terms of use: `../unicode/LICENSE.txt`.
