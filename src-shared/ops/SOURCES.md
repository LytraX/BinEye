# The op vectors' standards files

Where the standards' cases of the op vectors come from, and when they were read. The files are
read as data, never run: `scripts/bitsmixer/hash-oracle.py --standards <dir>` reads them from a
folder of the downloads and writes each op's `vectors/<file>.json`, its expected values the
standard's own. The downloads aren't committed; the cases are, and the oracle checks each again
(ENGINE.md, "Hashes, checksums, HMAC and the KDFs").

## Task 136: the hashes, the checksums, HMAC and the KDFs

Downloaded on **2026-11-24**. The SHA-256 of each download, its first 16 hex digits:

| Download | Its source | SHA-256 (start) | Written to |
| --- | --- | --- | --- |
| `rfc1321.txt` | RFC 1321 (1992), section A.5's test suite | `284a79d148400d9c` | `hash/md5/vectors/rfc1321.json` (7 cases) |
| `rfc6234.txt` | RFC 6234 (2011), section 8.4's `shatest.c`: hash tests 1, 2 and 4 (TEST3, a million "a"s, isn't committed) | `8f39f02a57bfd1da` | `hash/sha1/vectors/rfc6234.json` (3), `hash/sha2/vectors/rfc6234.json` (12) |
| `shabytetestvectors.zip` | NIST CAVP, the SHA byte vectors: the SHA-1 to SHA-512 files dated 2011-05-12, SHA-512/224 and SHA-512/256 dated 2017-07-10 | `929ef80b7b3418ac` | `hash/sha1/vectors/cavp.json` (9), `hash/sha2/vectors/cavp.json` (94) |
| `sha-3bytetestvectors.zip` | NIST CAVP, the SHA-3 byte vectors, dated 2016-01-28 | `cd07701af2e47f5c` | `hash/sha3/vectors/cavp.json` (74) |
| `shakebytetestvectors.zip` | NIST CAVP, the SHAKE byte vectors, dated 2016-01-28 | `debfebc3157b3cee` | `hash/shake/vectors/cavp.json` (68) |
| `rfc7693.txt` | RFC 7693 (2015), Appendices A and B: BLAKE2b-512("abc"), BLAKE2s-256("abc") | `c943754888364fe2` | `hash/blake2b/vectors/rfc7693.json`, `hash/blake2s/vectors/rfc7693.json` (1 each) |
| `test_vectors.json` | The BLAKE3 repository (BLAKE3-team/BLAKE3, `test_vectors/test_vectors.json` on its default branch) | `dcb91ea8accc77e6` | `hash/blake3/vectors/test-vectors.json` (120), its longer inputs `input-<n>.bin` (bytes i mod 251) |
| `rfc2202.txt` | RFC 2202 (1997): HMAC-MD5's and HMAC-SHA-1's seven cases (its SHA-1 section repeats cases 5 to 7 after the 7th: the first of each counts) | `c19effeca47e801b` | `hash/hmac/vectors/rfc2202.json` (14) |
| `rfc4231.txt` | RFC 4231 (2005), section 4: test cases 1 to 4, 6 and 7 for SHA-224 to SHA-512 (case 5 is truncated to 128 bits) | `72178527ce93500e` | `hash/hmac/vectors/rfc4231.json` (24) |
| `rfc6070.txt` | RFC 6070 (2011): PBKDF2-HMAC-SHA1's six cases | `e8cb0810032ad90f` | `kdf/pbkdf2/vectors/rfc.json` |
| `rfc7914.txt` | RFC 7914 (2016): section 11 (PBKDF2-HMAC-SHA256, two cases), section 12 (scrypt, four) | `df55932f8b6a5d27` | `kdf/pbkdf2/vectors/rfc.json` (8 with RFC 6070's), `kdf/scrypt/vectors/rfc7914.json` (4) |
| `rfc5869.txt` | RFC 5869 (2010), Appendix A's seven test cases | `7a40eb3835b35fc9` | `kdf/hkdf/vectors/rfc5869.json` (21: each whole, extract only, expand only) |
| `all.htm` | The CRC RevEng catalogue, `reveng.sourceforge.io/crc-catalogue/all.htm` (its pages updated 4 August 2023): each preset's parameters, `check` and `residue` | `18b47f524998ae38` | `hash/crc/vectors/reveng.json` (48: each preset's check, residue, and its model as Custom) |

- **The CAVP subset:** each `ShortMsg.rsp`'s messages at the block edges (0, 1, 3, 55, 56, 63, 64,
  65, 71, 72, 73, 103, 104, 111, 112, 127, 128, 129, 135, 136, 137, 143, 144, 167, 168, 169 bytes,
  those the file has), each `LongMsg.rsp`'s first two, and SHAKE's `VariableOut.rsp` first six:
  about 210 KB of vectors, under the 1 MB the repo takes for generated vectors.
- **Adler-32** has no standard's vectors (RFC 1950 gives none): its cases are made, Python's
  `zlib.adler32` their oracle.
