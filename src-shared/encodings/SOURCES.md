# The encodings' data files

BitsMixer's single-byte encoding tables are generated from these files
(`scripts/bitsmixer/gen-encodings.mjs`, `encodings.json` names which file each encoding takes).
They are the standards' own data, committed byte for byte as downloaded (`.gitattributes`: never
converted). Downloaded on **2026-11-20**.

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

## Unicode.org's mapping files (`data/unicode/`)

For the encodings WHATWG doesn't have. A line is `0xBYTE<TAB>0xCODE<TAB>#name`; a byte with no
code is undefined.

| File | From | Its date | Encoding |
| --- | --- | --- | --- |
| `CP437.TXT`, `CP737.TXT`, `CP850.TXT`, `CP852.TXT`, `CP869.TXT` | `https://www.unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/` | 1996-04-24 (table version 2.00) | DOS 437, 737 (Greek), 850, 852, 869 (Greek 2) |
| `GREEK.TXT` | `https://www.unicode.org/Public/MAPPINGS/VENDORS/APPLE/GREEK.TXT` | version c02, 2005-04-05 | Mac Greek. Its header: the controls 0x00–0x1F and 0x7F aren't listed and are the standard ones |
| `8859-9.TXT`, `8859-11.TXT` | `https://www.unicode.org/Public/MAPPINGS/ISO8859/` | 1999-07-27 and 2002-10-07 (headers updated 2015-12-02) | ISO-8859-9 (WHATWG maps the label to windows-1254), ISO-8859-11 (WHATWG maps it to windows-874) |
| `8859-1.TXT` | the same | 1999-07-27 (header updated 2015-12-02) | a check only: ISO-8859-1 is the identity (below) |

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

Every other encoding agrees with Python's codec on every byte. The Jest test also checks the
WHATWG encodings against Node's `TextDecoder`.
