# The op vectors' standards files

Where the standards' cases of the op vectors come from, and when they were read. The files are
read as data, never run: `scripts/bitsmixer/hash-oracle.py --standards <dir>` reads them from a
folder of the downloads and writes each op's `vectors/<file>.json`, its expected values the
standard's own. The downloads aren't committed; the cases are, and the oracle checks each again
(ENGINE.md, "Hashes, checksums, HMAC and the KDFs").

Structured-data vectors live under `parse/` for readers, `record/` for record operations, and
`format/` for text writers. JSONTestSuite's parser inputs are under `parse/json-parse/vectors/`.

## The hashes, the checksums, HMAC and the KDFs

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

## The protocol ops

Read on **2026-12-24**. The examples are few and short, so `scripts/bitsmixer/protocol-oracle.py` has
them in its own text, and `--write` writes each op's `vectors/standard.json` from there. The oracle
is held to them before it writes or checks anything.

| Op | Its examples |
| --- | --- |
| Checksum (22) | RFC 1071 section 3's worked sum, `ddf2`, and its complement; the Wikipedia articles on Fletcher's checksum (three texts, each in 16, 32 and 64 bits), the Internet checksum (an IPv4 header, `b861`), Intel HEX (its seven records) and NMEA 0183 (three sentences) |
| Luhn (4) | 3GPP TS 23.003 (18.0.0) annex B.3's IMEI and the Wikipedia article's account number, each with and without its check digit |
| CMAC (21, and 96 in `cavp.json`) | NIST's *Examples with Intermediate Values* for SP 800-38B (`AES_CMAC.pdf`, `TDES_CMAC.pdf`: 4 for each of the 5 ciphers) and RFC 4493 section 4's fourth message; the MACs of NIST's CAVP files `CMACGenAES192.rsp` and `CMACGenTDES3.rsp` (`cmactestvectors.zip`, CAVS 11.0) that aren't cut. The oracle is held to all 1,968 of that archive, the cut and the wrong ones too, when it writes them |
| BCD encode and decode (7 each) | the Wikipedia articles on binary-coded decimal (91 packed and unpacked, 12345, `127C`, `127D`, `1234567C`) and on GSM 03.40 (the number +1 555 123 4567 as `51 55 21 43 65 F7`) |
| LEB128 encode (27) and decode (7) | DWARF 5 (13 February 2017) tables 7.7 and 7.8; the Encoding page of Protobuf's documentation (150, -2 as an int64, and ZigZag's table); the Wikipedia article on LEB128 (624485 and -123456) |
| Parse TLV (3) | the Wikipedia article on type-length-value (its phone call, version 2's message); RFC 2865 section 7.1 (the attributes of its Access-Request); the payment card's answer in the README of the bertlv Go library (github.com/moov-io/bertlv), whose tree was worked out by hand. The padding of `FF` is ISO/IEC 7816-4:1995's, annex D.1 (its note, read at cardwerk.com) |

## AES, ChaCha20, ChaCha20-Poly1305, ML-KEM and ML-DSA

Downloaded on **2026-11-24**; read by `scripts/bitsmixer/cipher-oracle.py --standards <dir>` (the
ciphers) and `scripts/bitsmixer/pq-vectors.py --acvp <dir>` (the post-quantum ops). The two PDFs'
text is pulled out first (`fips197-2001.txt`, `sp800-38a.txt`: the strings of their pages' content
streams, in page order), and the oracle reads that. The SHA-256 of each download, its first 16 hex
digits:

| Download | Its source | SHA-256 (start) | Written to |
| --- | --- | --- | --- |
| `fips-197.pdf` | FIPS 197 (26 November 2001), `csrc.nist.gov/files/pubs/fips/197/final/docs/fips-197.pdf`, Appendix C: the example vectors of AES-128, -192, -256 (the 2023 update's text is in a font whose digits can't be read back) | `89c6da9e6cb81ffb` | `cipher/aes-encrypt/vectors/fips197.json`, `cipher/aes-decrypt/vectors/fips197.json` (3 each) |
| `nistspecialpublication800-38a.pdf` | NIST SP 800-38A (December 2001), Appendix F: F.1 ECB, F.2 CBC, F.3.13 to F.3.18 CFB128, F.4 OFB, F.5 CTR, each key size, each Encrypt and Decrypt section | `66821162de1e7130` | `cipher/aes-encrypt/vectors/nist-sp800-38a.json`, `cipher/aes-decrypt/vectors/nist-sp800-38a.json` (15 each) |
| `KAT_AES.zip`, `aesmmt.zip` | NIST CAVP AESAVS, CAVS 11.1, generated 2011-04-22: the KAT files (GFSbox, KeySbox, VarKey, VarTxt) and the MMT files of ECB, CBC, CFB128 and OFB | `a203b16c9246b2eb`, `12d1616f7a713e80` | `cipher/aes-encrypt/vectors/cavp-aesavs.json`, `cipher/aes-decrypt/vectors/cavp-aesavs.json` (424 each: every GFSbox and KeySbox case, the first two VarKey and VarTxt, the MMT cases up to 5 blocks) |
| `gcmtestvectors.zip` | NIST CAVP GCM, CAVS 14.0, generated 2012-08-31: `gcmEncryptExtIV128/192/256.rsp`, `gcmDecrypt128/192/256.rsp` | `f9fc479e134cde29` | `cipher/aes-encrypt/vectors/cavp-gcm.json` (129), `cipher/aes-decrypt/vectors/cavp-gcm.json` (258, the FAIL cases among them) |
| `rfc8439.txt` | RFC 8439 (June 2018): sections 2.4.2 and 2.8.2, Appendices A.1, A.2, A.5 | `25bef70fbf7a07ff` | `cipher/chacha20/vectors/rfc8439.json` (9), `cipher/chacha20-poly1305-encrypt/vectors/rfc8439.json` (2), `cipher/chacha20-poly1305-decrypt/vectors/rfc8439.json` (2) |
| `ML-KEM-keyGen-FIPS203/internalProjection.json` | NIST ACVP-Server, `gen-val/json-files` at `975de31e` (2026-08-12, release v1.1.0.43) | `d7a62a2c3476957f` | `pq/mlkem-keygen/vectors/acvp.json` (12) |
| `ML-KEM-encapDecap-FIPS203/internalProjection.json` | the same | `a556952ce869bb89` | `pq/mlkem-encapsulate/vectors/acvp.json` (12), `pq/mlkem-decapsulate/vectors/acvp.json` (15) |
| `ML-DSA-keyGen-FIPS204/internalProjection.json` | the same | `e67ee6540d40e115` | `pq/mldsa-keygen/vectors/acvp.json` (9) |
| `ML-DSA-sigGen-FIPS204/internalProjection.json` | the same | `72dcaf5f69853ca2` | `pq/mldsa-sign/vectors/acvp.json` (18) |
| `ML-DSA-sigVer-FIPS204/internalProjection.json` | the same | `47cdd6314c7f746d` | `pq/mldsa-verify/vectors/acvp.json` (15) |

- **The GCM subset:** of each key size, the first case of each group whose IV, plaintext and AAD are
  whole bytes and whose tag is 96 to 128 bits, kept when (a) the tag is 128 bits and the AAD 0 or
  128 bits, (b) the tag is 128 bits and the plaintext 128, or (c) the IV is 96 bits and the
  plaintext and AAD 128 (each tag length); in gcmDecrypt, a group's FAIL case too. 290 KB together.
- **The ACVP subset:** ML-KEM's first 4 keyGen and encapsulation cases of each set, its first 5
  decapsulation cases (modified ciphertexts among them); ML-DSA's first 3 keyGen cases of each set,
  and of the external interface's pure groups (FIPS 204's ML-DSA.Sign and Verify with a context,
  the ops' own) the first 3 sigGen cases of each, deterministic and hedged, and 2 valid and 3
  modified sigVer cases of each. The preHash (HashML-DSA) and internal-interface groups are left
  out. Under 1 MB each file, 1.06 MB together. The PQ ops' error cases (`made.json`) are their
  inputs cut or grown (`pq-vectors.py --write`).
- **ML-KEM and ML-DSA have no oracle** here: their cases are ACVP's only (as BLAKE3's are its
  repository's).

## SLH-DSA and X25519

Downloaded on **2026-12-13**; read by `scripts/bitsmixer/pq-vectors.py` (`--acvp <dir>`, `--rfc
<dir>`). The SHA-256 of each download, its first 16 hex digits:

| Download | Its source | SHA-256 (start) | Written to |
| --- | --- | --- | --- |
| `SLH-DSA-keyGen-FIPS205/internalProjection.json` | ACVP-Server, `gen-val/json-files` at `975de31e`, as ML-KEM's and ML-DSA's (above) | `d7c53a1b64500870` | `pq/slhdsa-keygen/vectors/acvp.json` (24) |
| `SLH-DSA-sigGen-FIPS205/internalProjection.json` | the same | `62b42e7c27fda5de` | `pq/slhdsa-sign/vectors/acvp.json` (18) |
| `SLH-DSA-sigVer-FIPS205/internalProjection.json` | the same | `a013fc2104f4ed47` | `pq/slhdsa-verify/vectors/acvp.json` (24) |
| `rfc7748.txt` | RFC 7748 (January 2016), sections 5.2 and 6.1 | `279ca0ecc5e92e29` | `pki/x25519-agree/vectors/rfc7748.json`, `pki/x25519-keygen/vectors/rfc7748.json` |

- **The subset:** of the external interface's pure groups (FIPS 205's slh_sign and slh_verify with a
  context, the ops' own): the first 2 keyGen cases of each of the twelve sets; a deterministic and a
  hedged signature of each f set, and one of the two for each s set (SHA2 deterministic, SHAKE
  hedged), each the shortest message over one byte, the signature kept as its SHA-256; a valid
  signature of each set, and one case of each of the six modifications for the two 128s sets. The
  signatures to verify are in base64; that file is the largest, 681 KB.
- **Left out:** the preHash (HashSLH-DSA) and internal-interface groups, and the rest of the cases
  (a signature is up to 49,856 bytes).
- **They have an oracle** of their own, `scripts/bitsmixer/slhdsa_x25519.py`: plain Python from the
  two standards, which works out every value again and made the other cases (`made.json`).

## The compression formats' own test files

The formats' test files come from the source archives vcpkg downloads for the libraries the engine
builds (the `downloads` folder of a local vcpkg, 2026-11-24), read as data, never run: their files are opened by
`scripts/bitsmixer/compress-oracle.py --standards <dir>` after the archives are unpacked there. The
SHA-256 of each archive, its first 16 hex digits:

| Archive | Its source | SHA-256 (start) | The files | Written to |
| --- | --- | --- | --- | --- |
| `tukaani-project-xz-v5.8.4.tar.gz` | XZ Utils 5.8.4, `github.com/tukaani-project/xz` tag `v5.8.4` (vcpkg's `liblzma` port at the baseline) | `b6b34c52e672e810` | `tests/files/*.xz`, `*.lzma` and `*.lz`: the good, bad and unsupported files (`tests/files/README` says what each is) | `compress/xz-decompress/vectors/standards.json` (94) |
| `bzip2-1.0.8.tar.gz` | bzip2 1.0.8, `sourceware.org/pub/bzip2/` (vcpkg's `bzip2` port) | `ab5a03176ee106d3` | `sample1.bz2` to `sample3.bz2` and their `.ref` | `compress/bzip2-decompress/vectors/standards.json` (3) |
| `facebook-zstd-v1.5.7.tar.gz` | Zstandard 1.5.7, `github.com/facebook/zstd` tag `v1.5.7` (vcpkg's `zstd` port) | `37d7284556b20954` | `tests/golden-decompression/*`, `tests/golden-decompression-errors/*`, `tests/golden-compression/*` | `compress/zstd-decompress/vectors/standards.json` (7), `compress/zstd-compress/vectors/standards.json` (12) and `golden-*.bin` (the golden-compression files, copied as they are) |

Their licenses are in a `LICENSE` beside each op's vectors: xz's test files 0BSD, bzip2's samples
bzip2's own license, zstd's golden files BSD-3-Clause (the one taken of zstd's two).

- **xz:** a good file's expected output is Python's `lzma` reading of it (with the `.xz` format's
  stream padding, section 2.2, read by the oracle itself: `lzma.decompress` doesn't skip it). Three
  good files aren't vectors: Python 3.11's liblzma (xz 5.2) has no ARM64 filter
  (`good-1-arm64-lzma2-1.xz`, `-2.xz`) and refuses `good-known_size-with_eopm.lzma`. Every bad and
  unsupported file, and the `.lz` (lzip) files, must fail with one of the op's errors.
- **bzip2:** each sample's `.ref` is its expected output; Python's `bz2` agrees.
- **zstd:** no oracle in Python 3.11. A golden file's expected output is the oracle's own reader's,
  which reads raw and RLE blocks and compressed blocks of raw or RLE literals with no sequences
  (RFC 8878 3.1.1.2 to 3.1.1.3.1); the four `golden-decompression` files are all of that kind. The
  `golden-decompression-errors` files must fail with one of the op's errors. The
  `golden-compression` files are compressed at levels 1, 3 and 19 and must come back (the round
  trip; no oracle for the bytes).

## The archive formats

No file is taken from these: every archive in the vectors is made by `scripts/bitsmixer/archive-oracle.py`
(Python's zipfile and tarfile, or by hand), and the expected values are Python's reading or these
documents' rules. They're the standards List archive and Extract file follow (ENGINE.md,
"Archives"):

| Standard | Its date | What's used |
| --- | --- | --- |
| PKWARE's APPNOTE.TXT, the .ZIP File Format Specification, version 6.3.10 | 2022-11-01 | 4.3 (the local header, the central directory, the end records, ZIP64's end record and locator), 4.4 (the fields: the general purpose bits 0, 1, 3 and 11, the methods' numbers in 4.4.5, the sizes, the DOS time and date), 4.5 (the extra fields: ZIP64's 0x0001, the extended timestamp 0x5455 and the Info-ZIP Unicode path field 0x7075 of 4.6), 5.8.8 (LZMA's header), appendix D (IBM 437) |
| POSIX.1-2017 (IEEE Std 1003.1-2017, The Open Group Base Specifications Issue 7, 2018 edition), the `pax` utility: "ustar Interchange Format" and "pax Interchange Format" (its extended and global headers) | 2018-01-31 | the 512-byte header, its checksum, the typeflags (an unknown one is a regular file), the prefix and name, the octal numbers, the two zero blocks at the end; the `x` and `g` headers' records and their keywords `path`, `linkpath`, `size`, `mtime` |
| GNU tar's manual, "Basic Tar Format" (GNU tar 1.35) | 2023-07-18 | the `L` and `K` long name and link headers, the base-256 numbers, the old GNU header's magic (`ustar  `) |

## Encrypted ZIP entries

| Standard | Its date | What's used |
| --- | --- | --- |
| PKWARE's APPNOTE.TXT 6.3.10, section 6.1, "Traditional PKWARE Encryption" | 2022-11-01 | 6.1.5 (the keys and their update by CRC-32), 6.1.6 (decrypting, the 12-byte header and its check byte: the CRC-32's high byte, or the time's with bit 3); 4.4.4 (bit 6, strong encryption; bit 13, the masked header of an encrypted central directory); 4.5.2's 0x0017 field |
| WinZip, "AES Encryption Information: Encryption Specification AE-1 and AE-2" | 2009-01-30 (document version 1.04, its last modification, as its copies in libzip and minizip give it; AE-1 since WinZip 9.0 Beta 1, May 2003, AE-2 since Beta 3, January 2004) | the 0x9901 extra field (vendor version, "AE", strength, the actual method), method 99, the salt's lengths, PBKDF2-HMAC-SHA1 at 1,000 iterations and the key, HMAC key and verifier from it, AES-CTR with the little-endian counter from 1, the 10-byte HMAC-SHA1 code, AE-2's CRC of 0 |
| Unicode's CaseFolding.txt (the UCD's version the tables are from) | as `src-shared/unicode/ucd` | the C and S rows (the simple folding) for Compare text's *Ignore case*; the F rows (the full folding) aren't used |

The real tools' archives in `scripts/bitsmixer/archive-tools/` were made for these vectors: Info-ZIP's
`zip` 3.0 (Apple's) on macOS 26 and 7-Zip 24.09 on Windows, each with its password in `tools.json`.

## 7z and RAR

The formats' documents, read on **2026-11-26**, and the archives taken (`scripts/bitsmixer/archive-7z-rar-oracle.py`,
ENGINE.md, "7z and RAR"):

| Document or source | Its date or version | What's used |
| --- | --- | --- |
| Igor Pavlov, `7zFormat.txt`, "7z Format description (18.06)", in the LZMA SDK 26.06 (`DOC/7zFormat.txt` of `lzma2606.7z`, from 7-zip.org's SDK page) | 18.06 (the SDK 26.06, 2026) | the signature header and its CRCs, the property IDs, the 7z UINT64, PackInfo, the folders (coders, bind pairs, packed streams), CodersInfo, SubStreamsInfo, FilesInfo (empty streams and files, anti-items, names, times, attributes), the encoded header; the methods' IDs as the SDK's `Methods.txt` and 7-Zip name them; 7zAES's key (SHA-256 over 2^NumCyclesPower rounds of the salt, the UTF-16LE password and a counter) and its properties |
| RARLAB, "RAR 5.0 archive format" (`rarlab.com/technote.htm`) | as served on 2026-11-26 | the signature, vint, the general block (CRC-32, size, type, flags, extra and data areas), the main archive header's flags and volume number, file and service headers (flags, sizes, mtime, CRC-32, compression information, host OS, name), their extra records (encryption, hash, time, version, redirection, owner), the archive comment's `CMT` (stored, UTF-8), `RR`, the archive encryption header, the end of archive header |
| RAR 1.5 to 4.x: RARLAB's `technote.txt` shipped with RAR 4 and isn't online any more; its blocks as libarchive 3.8.9's reader reads them (`archive_read_support_format_rar.c`, BSD-2-Clause) | libarchive 3.8.9 | the marker, main, file, `NEWSUB`, comment, recovery and end blocks; the header CRC (CRC-32's low 16 bits); the flags (volume, first volume, comment, lock, solid, recovery, password; a file's split, password, solid, large, Unicode, salt, extended time); RAR 3's Unicode name encoding; the extended time. unRAR's source isn't read |
| libarchive 3.8.9 (`github.com/libarchive/libarchive/archive/v3.8.9.tar.gz`, SHA-512 `c5d85564b70e3af2…`, vcpkg's port at the baseline) | 3.8.9 | its 7z, RAR and RAR5 readers, built from 17 of its files (`src-shared/cpp/libarchive`); 42 of its test archives (`libarchive/test/*.rar.uu`) in `archive-extract/vectors/sevenzip-rar/` as it ships them, their LICENSE its `COPYING`; its tests' words for two of them (`test_read_format_rar_encryption_partially.c`, `test_read_format_rar5_bad_tables.c`) |
| The LZMA SDK 26.06 (`lzma2606.7z`, public domain) | 26.06 | the measurement only (its 7z reader linked into the worker): not in the engine |

The 7z archives were made for these vectors by 7-Zip 24.09 (x64) on Windows; its listings and
extractions are in `scripts/bitsmixer/archive-tools/7z-rar.json`, with the password of the
encrypted ones and the local time offset its listing used.

## MD4, RIPEMD-160, Whirlpool, HMAC-RIPEMD-160, DES and 3DES, Blowfish

Downloaded on **2026-11-26**; read by `scripts/bitsmixer/legacy-oracle.py --standards <dir>`. The
two PDFs' text is pulled out first (the strings of their content streams; FIPS 81's aren't in page
order, so its three tables are found by what their rows hold). The SHA-256 of each download, its
first 16 hex digits:

| Download | Its source | SHA-256 (start) | Written to |
| --- | --- | --- | --- |
| `rfc1320.txt` | RFC 1320 (April 1992), section A.5's test suite | `f727b15e19ab8ac5` | `hash/md4/vectors/rfc1320.json` (7) |
| `ripemd160.html` | The RIPEMD-160 page (Bosselaers, `homes.esat.kuleuven.be/~bosselae/ripemd160.html`, last updated 5 February 2025): its table of hash results (the authors' test set, the million "a"s generated) and its HMAC-RIPEMD-160 table (two keys, the same messages) | `2c93056656682146` | `hash/ripemd160/vectors/authors.json` (9), `hash/hmac/vectors/ripemd160-page.json` (18) |
| `whirlpool.zip` | Whirlpool's reference package (Barreto's page, `larc.usp.br/~pbarreto/whirlpool.zip`, its archived copy of 2017-03-04; its files dated 2003-03-13): `iso-test-vectors.txt` (ISO/IEC 10118-3:2004's nine examples, the million "a"s generated) and `nessie-test-vectors.txt` (the NESSIE set) | `542ade50d7ff3ccc` | `hash/whirlpool/vectors/iso-10118-3.json` (9), `hash/whirlpool/vectors/nessie.json` (640) |
| `rfc2286.txt` | RFC 2286 (February 1998), section 2: HMAC-RIPEMD160's seven test cases | `8e1c7d9d8834e824` | `hash/hmac/vectors/rfc2286.json` (7) |
| `fips81.pdf` | FIPS 81 (2 December 1980), DES Modes of Operation, `csrc.nist.gov/files/pubs/fips/81/final/docs/fips81.pdf`: Tables B1 (ECB), C1 (CBC) and D3 (64-bit CFB), encrypt state (it has no 64-bit OFB example: OFB's are CAVP's and Eric Young's) | `e97389dd209a3a5e` | `cipher/des-encrypt/vectors/fips81.json`, `cipher/des-decrypt/vectors/fips81.json` (3 each) |
| `nbsspecialpublication500-20e1980.pdf` | NBS SP 500-20 (1980), Validating the Correctness of Hardware Implementations of the NBS Data Encryption Standard, `nvlpubs.nist.gov`: its known-answer tables, read to confirm CAVP's KAT values (227 of the 235 ECB answers are in its text as they are; the other 8 are the scan's misreadings, such as `2F22E49BAB^CA1AC`) | `8bb5c6b0f1a118ca` | (the check of the next row) |
| `KAT_TDES.zip` | NIST CAVP, CAVS 11.1, generated 2011-04-21 (TOFBI's files 2016-07-06): SP 800-20's known-answer tests (NBS SP 500-20's variable plaintext, inverse permutation, variable key, permutation operation and substitution table tests with K1 = K2 = K3, so single DES) in ECB, CBC, CFB64 and OFB | `19d8841f84ae3415` | `cipher/des-encrypt/vectors/cavp-tdes-kat.json`, `cipher/des-decrypt/vectors/cavp-tdes-kat.json` (940 each) |
| `tdesmmt.zip` | NIST CAVP, CAVS 18.0, generated 2016-01-04: the TDES multi-block message tests, two keys (MMT2, K3 = K1) and three (MMT3), in ECB, CBC, CFB64 and OFB | `04db93728ebf9943` | `cipher/des-encrypt/vectors/cavp-tdes-mmt.json` (40), `cipher/des-decrypt/vectors/cavp-tdes-mmt.json` (80) |
| `vectors-2.txt` | Eric Young's Blowfish test vectors, `schneier.com/wp-content/uploads/2015/12/vectors-2.txt`: the ECB set, set_key with keys of 1 to 24 bytes, and the CBC, CFB64 and OFB64 chaining examples | `d61b2748f239e136` | `cipher/blowfish-encrypt/vectors/eric-young.json` (61), `cipher/blowfish-decrypt/vectors/eric-young.json` (58) |

- **The NESSIE subset:** the strings of zero bits whose length is whole bytes (0 to 1,016 bits, 128
  of them) and every 512-bit string with one bit set (512); the strings of other bit lengths can't
  be bytes, and the iterated test (10⁸ times) is left out.
- **Blowfish's short keys:** set_key's 1- to 3-byte keys are under the ops' 4 bytes: their cases
  expect the engine's refusal, and the oracle checks the set's values for them all the same.
- **Blowfish's CBC example** is the 29 bytes and three zeros, with no padding, as the set gives its
  32-byte ciphertext.
- **PBKDF2 on MD4, RIPEMD-160 and Whirlpool** has no published vectors: its cases are made, the
  oracle's and the system's openssl's (`openssl kdf … PBKDF2`).
- **Blowfish's initial table** (`src-shared/cpp/bineye/cipher/blowfish_pi.inc`) is computed, not
  downloaded (`scripts/bitsmixer/gen-blowfish-pi.py`, pi by Machin's formula), and equals the
  published table (`--check` against OpenSSL 3.6.5's `crypto/bf/bf_pi.h`, read as data).

## xxHash, MurmurHash3, FNV

Downloaded on **2026-11-26**, read as data (never run): the vector files by
`scripts/bitsmixer/fast-hash-oracle.py --standards <dir>`, the references to write that oracle's
own algorithms from. The SHA-256 of each download, its first 16 hex digits:

| Download | Its source | SHA-256 (start) | Written to |
| --- | --- | --- | --- |
| `sanity_test_vectors.h` | xxHash's `tests/sanity_test_vectors.h` (Yann Collet, BSD-2-Clause), tag v0.8.4 of `github.com/Cyan4973/xxHash` (the same file as v0.8.3's; its last change 2023-03-11): `XSUM_XXH32_testdata`, `XSUM_XXH64_testdata`, `XSUM_XXH3_testdata` and `XSUM_XXH128_testdata`, every length 0 to 4,160 of the sanity buffer (`sanity_test_vectors_generator.c`'s `fillTestBuffer`, the `xxhsanity` pattern) at each seed listed; the custom-secret tables left out | `e81b5f3074471429` | `hash/xxhash/vectors/sanity.json` (37,449, as a series) |
| `xxhash.h` | xxHash 0.8.4's header, vcpkg's (BSD-2-Clause): read as the description of XXH32, XXH64 and XXH3 (their rounds, paths, secret and seeding) for the oracle's own xxHash | (vcpkg's port at the baseline) | (the oracle) |
| `MurmurHash3.cpp` | Austin Appleby's reference, SMHasher (`github.com/aappleby/smhasher`, `src/MurmurHash3.cpp`, public domain; its last change 2016-01-09): x86_32, x86_128 and x64_128; the engine's `bineye/hash/murmur3.h` and the oracle's own are written from it | `30f121ed155ebf33` | (the code and the oracle) |
| `main.cpp` | SMHasher's `src/main.cpp` (2016-01-09): its table's verification values, Murmur3A `0xB0F57EE3`, Murmur3C `0xB3ECE62A`, Murmur3F `0x6384BA69`, and `VerificationTest`'s procedure | `3a5600eec96aae1b` | `cpp/bitsmixer/tests/fast_hash_tests.cpp` (3) |
| `draft-eastlake-fnv-35.txt` | The FNV Non-Cryptographic Hash Algorithm (Fowler, Noll, Vo, Eastlake, Hansen), IETF draft revision 35, 2026-02-27: section 2's algorithm and section 5's constants; section 8.3's test driver values, `FNV32svalues`, `FNV32bvalues`, `FNV64svalues`, `FNV64bvalues` (FNV-1a of "", "a", "foobar", "Hello!\x01\xFF\xED", without and with their NUL) | `84d42c878212411a` | `hash/fnv/vectors/draft-eastlake.json` (16) |
| `test_fnv.c` | Landon Curt Noll's FNV test suite (`github.com/lcn2/fnv`, public domain; its last change 2025-11-19): `fnv_test_str[]`'s 203 strings and the FNV-1 and FNV-1a 32- and 64-bit tables | `d9efe03265e0cda0` | `hash/fnv/vectors/test-fnv.json` (812) |

- **xxHash's sanity values are a `series`** (ENGINE.md, "How to add an op"): the input is generated
  (`xxhsanity`), so only the 37,449 digests are committed (1.18 MB).
- **MurmurHash3's published single values** are few: SMHasher has none but its verification
  values (the runner proves those through the op), so the three examples of Python mmh3's README
  (`github.com/hajimes/mmh3`, read 2026-11-26: `mmh3.hash(b"foo")` −156908512, with seed 42
  −1322301282, `mmh3.hash(b"quux", 4294967295)` 258499980) are `hash/murmur3/vectors/mmh3-readme.json`
  (3), their expected bytes the numbers' 32 bits little-endian. mmh3 isn't in Python's standard
  library and isn't run; the made cases are the oracle's, which reproduces all of these first.
- **FNV's 128-bit and wider** variants are in the draft and `test_fnv.c` too; they aren't ops here.

## Generate QR's published examples

Nothing was downloaded: the examples are typed into `scripts/bitsmixer/qr-oracle.py` by hand, each
with its source named beside it, and `--check` tests the oracle against them before it writes a
vector.

| Source | What was typed in |
| --- | --- |
| ISO/IEC 18004:2015, Annex I (the worked example) | `01234567` at version 1-M: the data codewords and the 10 error correction codewords |
| ISO/IEC 18004:2015, Annex C | the format information of level M with mask pattern 5, after its mask: `100000011001110` |
| ISO/IEC 18004:2015, Annex D | the version information of version 7: `000111110010010100` |
| ISO/IEC 18004:2015, Table 7 | the capacities of versions 1 and 40 at each level, in each mode |
| Thonky's QR Code Tutorial (thonky.com/qr-code-tutorial) | `HELLO WORLD` at version 1-Q: its data and error correction codewords |

- **Thonky's final matrix** for HELLO WORLD isn't typed in (its picture can't be checked by hand
  module by module); the codewords are, and the matrix the oracle places from them is the
  engine's vector `Thonky: HELLO WORLD at 1-Q`, compared module by module.

## Parse media (ASF, WMV, WMA)

**Written without Microsoft's ASF specification** (its licence: "The Text encoding; ASF not read",
below), in any revision or excerpt: it wasn't opened for this reader. No other project's source was
read (ffmpeg, Audio::WMA, wmainfo...), and no library is used. These four sources, and nothing else:

| Source | Its version and date | What's used |
| --- | --- | --- |
| VLC's ASF demuxer and muxer: `modules/demux/asf/libasf.h`, `libasf.c`, `libasf_guid.h`, `asf.c`, and `modules/mux/asf.c` (LGPL-2.1) | commit `a75e766d82` | **read for the layout, no code copied**: which objects, which fields, their sizes and order (below). `media/asf.cpp` is our own module, its shape, names and error handling ours. The GUIDs are facts, written as values in our own table |
| Microsoft, Windows Media Format 11 SDK documentation (learn.microsoft.com): "Attribute List", "WM/Picture", "WM_PICTURE structure" | as published (the attribute list as served 2026-11-27; WM/Picture's page updated 2023-06-20) | the `WM/` attributes' names and types (the common names; `WM/EncodingTime` a FILETIME; `WM/MediaClassPrimaryID` a GUID), WM_PICTURE's members and its picture types (0 to 20, ID3v2's APIC table: "compatible with the ID3 frame, APIC") |
| Library of Congress, Sustainability of Digital Formats: ASF (fdd000067), WMV (fdd000091), WMA (fdd000027) | ASF 2023-03-23, WMV 2023-04-21, WMA 2023-04-20 | the signature (the Header Object's GUID at 0), the audio and video media GUIDs, the media types `video/x-ms-wmv`, `audio/x-ms-wma`, `application/vnd.ms-asf` |
| Our own files: Windows' own writers (MediaTranscoder; the Shell's property system through StorageItemContentProperties; the Windows Media Format SDK's metadata editor, WMCreateEditor and IWMHeaderInfo3) on a movie of ours, with values we set | Windows 11 (26300), 2026-11-27 | WM/Picture's value as stored, the Metadata Library's records (the language index first), type 6 (a GUID), the Metadata Object's 2-byte BOOL beside the Extended Content Description's 4, the marker's presentation time counting the preroll, and the duration's rule (play duration less preroll), checked against the Shell's `System.Media.Duration` |

**Each object and its source:**

| Object | Source |
| --- | --- |
| The object header (GUID, 64-bit size); the Header Object (count, two reserved bytes, its objects) | VLC (libasf.c's object reader and Header reader; mux/asf.c's header) |
| Data Object (its header only: skipped by its size) | VLC (libasf.c, mux/asf.c) |
| Simple Index, Index (their headers only: skipped by their sizes) | VLC (libasf_guid.h, libasf.c) |
| File Properties (file ID, file size, creation date, data packets, play and send durations in 100 ns, preroll in ms, flags 1 broadcast and 2 seekable, packet sizes, max bitrate) | VLC (libasf.h, libasf.c, mux/asf.c's comments for the units) |
| Stream Properties (type, error correction, time offset, the two data sizes, flags with the number in the low 7 bits and 0x8000 encrypted, reserved, the type-specific data) | VLC (libasf.h, libasf.c) |
| Its audio data: WAVEFORMATEX | VLC (asf.c, mux/asf.c); WAVEFORMATEX's fields as 157 and 158 read them (Microsoft's documentation) |
| Its video data: 11 bytes (encoded width and height, a flags byte, the format data's size), then BITMAPINFOHEADER | VLC (mux/asf.c's writer, asf.c); BITMAPINFOHEADER as 158 reads it |
| Its binary data: major type, subtype, three numbers (not read), format type, format data size, format data (WAVEFORMATEX for the extended audio type) | VLC (asf.c) |
| Header Extension (reserved GUID, reserved word, data size, its objects) | VLC (libasf.c, mux/asf.c) |
| Extended Stream Properties (its 64 bytes of fields, stream names, payload extension systems, a Stream Properties Object after them) | VLC (libasf.h, libasf.c, mux/asf.c) |
| Language List (count, each a byte length and UTF-16) | VLC (libasf.c) |
| Metadata (records: reserved word, stream, name length, type, data length, name, data; a BOOL of 2 bytes) | VLC (libasf.c, mux/asf.c); the BOOL's size also Windows' files |
| Metadata Library (the same records, the first word the Language List's index; type 6, a GUID of 16 bytes) | Windows' own files (the SDK's editor wrote a GUID attribute, a 70,000-byte attribute and one in a second language there) |
| Stream Bitrate Properties (count, each the stream number in 7 bits and an average bitrate) | VLC (libasf.c) |
| Content Description (five lengths in bytes, then title, author, copyright, description, rating) | VLC (libasf.c, mux/asf.c) |
| Extended Content Description (count, each a name length and name, a type, a value length and value; types 0 to 5, a BOOL of 4 bytes) | VLC (libasf.h, libasf.c); the BOOL's size also Windows' files |
| WM/Picture's value (type byte, data size, MIME and description each UTF-16 with a NUL, data) | Windows' own files (the SDK's editor wrote our PNG, type 3, "Front cover"), and WM_PICTURE's documentation for its members' meanings |
| Codec List (reserved GUID, count, each a type, a name and a description with their lengths in characters, information) | VLC (libasf.c, mux/asf.c) |
| Marker (reserved GUID, count, reserved word, a name; each an offset, a presentation time, an entry length, a send time, flags, a description in characters) | VLC (libasf.c); the times counting the preroll, Windows' own files |
| Content Encryption, Extended Content Encryption, Advanced Content Encryption (only that they're there) | VLC (libasf_guid.h, asf.c) |
| The other objects, named only (Script Command, the mutual exclusions, Error Correction, Content Branding, Digital Signature, Padding, Stream Prioritization, Bandwidth Sharing, the index parameters, Compatibility, Media Object Index, Timecode Index) | VLC (libasf_guid.h's GUIDs) |
| The streams' types (audio, video, command, binary, the extended audio type) and error corrections (none, audio spread) | VLC (libasf_guid.h); audio's and video's also LoC |
| The duration: play duration less preroll | Windows' own files and the Shell's System.Media.Duration; VLC's asf.c agrees |

## The Text encoding; ASF not read

| Specification | Its version and date | What's used |
| --- | --- | --- |
| The engine's encoding tables (WHATWG's Encoding Standard, as Decode text uses them: `src-shared/encodings`) | as in `src-shared/encodings/SOURCES.md` | the Text encoding's decoders; no new table |
| Microsoft, Advanced Systems Format (ASF) Specification | Revision 01.20.06, January 2012 (the Download Center's version 1.20.06, published 2012-05-08) | **Only its End User License Agreement and its table of contents were read.** Its term ended on 2012-01-01, and after that "you must cease creating any new Implementations". So nothing of it is used; the ASF reader is written without it (above). Revisions 01.20.05 (June 2010) and 01.20.03 (December 2004) carry the same terms |

## Parse media (video)

No library, and no library's source read (ffmpeg, MediaInfo, libmatroska, libebml, mp4v2, Bento4,
GPAC): the readers are written from these documents, as the author knows them (none was fetched for
them; "as published" means the version publicly served). Where a document is silent, the
record says so (ENGINE.md, "Video").

| Specification | Its version and date | What's used |
| --- | --- | --- |
| ISO/IEC 14496-12, ISO base media file format | 2022 (free from ISO's Publicly Available Standards) | tkhd's matrix, width and height, edts and elst, stts, the VisualSampleEntry, pasp, colr, clap, btrt, mvex, mehd, trex, moof, sidx, a box of size 0 |
| Apple, QuickTime File Format Specification | 2016 | the movie's boxes as QuickTime writes them (no ftyp, wide, the plain meta), the video and sound sample descriptions (v1, v2 and its 64-bit rate, wave), the timecode sample description, hdlr's Pascal name, the metadata's keys and ilst by key index, the data types 23 and 24, the "QuickTime Metadata Keys" (com.apple.quicktime.*), the user data's text atoms and ©xyz, colr's nclc |
| 3GPP TS 26.244, Transparent end-to-end packet switched streaming service; 3GPP file format (3GP) | Release 17 (V17.0.0), 2022-03 | the 3GPP brands, the user data: titl, dscp, cprt, perf, auth, gnre, rtng, clsf, kywd, loci, albm, yrrc |
| ISO 6709, Standard representation of geographic point location by coordinates | 2008 (its Annex H's string, as QuickTime and Apple's ©xyz use it) | ±DD.D, ±DDMM.M, ±DDMMSS.S, ±DDD.D and their minutes and seconds, the altitude, the CRS, the terminating / |
| The codec configuration records: ISO/IEC 14496-15 (AVCDecoderConfigurationRecord, HEVCDecoderConfigurationRecord) isn't free, so their public descriptions (Wikipedia's "Advanced Video Coding" and "High Efficiency Video Coding", the MP4RA's registrations) | as published | avcC's version, profile, compatibility, level, NAL length size, SPS and PPS; hvcC's fields to its NAL arrays |
| AOMedia, "AV1 Codec ISO Media File Format Binding" | v1.2.0, 2019-12 | av1C's fields, the codecs parameter (av01.P.LLT.DD) |
| "VP Codec ISO Media File Format Binding" (webmproject.org) | v1.0, 2017-03 | vpcC (version 1), the codecs parameter (vp09.PP.LL.DD) |
| RFC 6381, The 'Codecs' and 'Profiles' Parameters for "Bucket" Media Types | 2011-08 | avc1.PPCCLL |
| ITU-T H.273, Coding-independent code points for video signal type identification | 2021-07 (free from ITU) | colour primaries, transfer characteristics and matrix coefficients' names |
| H.264 (Annex A) and H.265 (Annex A) profile names (ITU-T, free) | 2021-08; 2023-09 | profile_idc's names |
| RFC 8794, Extensible Binary Meta Language | 2020-07 | the element ID and size VINTs, unknown sizes, the EBML header's elements |
| RFC 9559, Matroska Media Container Format Specification | 2024-10 | the Segment, SeekHead, Info (its defaults, Duration, DateUTC from 2001), Tracks and TrackEntry's elements, Video, Colour, Audio, Cues, Chapters (EditionEntry, ChapterAtom, ChapterDisplay), Attachments |
| IETF CELLAR, "Matroska Media Container Tagging Specification" (the tags document) | draft-ietf-cellar-tags, as published 2024 | Tags, Targets (TargetTypeValue 50's default), SimpleTag, the tag names |
| IETF CELLAR, "Matroska Media Container Codec Specifications" (the codec mappings) | draft-ietf-cellar-codec, as published 2024 | the CodecIDs' names, CodecPrivate for V_MS/VFW/FOURCC (BITMAPINFOHEADER) and A_MS/ACM (WAVEFORMATEX) |
| Microsoft, "AVI RIFF File Reference" (learn.microsoft.com) | as published | RIFF AVI, hdrl, avih (MainAVIHeader), strl, strh (AVIStreamHeader), strf (BITMAPINFOHEADER, WAVEFORMATEX), strn, movi, idx1 |
| OpenDML AVI File Format Extensions | 1.02, 1997-02-28 | odml, dmlh's total frames, indx (AVISUPERINDEX's header), the AVIX RIFFs, vprp (VideoPropHeader) |
| Adobe, "Video File Format Specification, Version 10.1" (FLV and F4V) | 2010-06 | Annex E: the FLV header, the tags, AUDIODATA's and VIDEODATA's first bytes, AACAUDIODATA, AVCVIDEOPACKET, SCRIPTDATA, onMetaData's properties |
| Adobe, "Action Message Format -- AMF 0" | 2007-12 | the AMF 0 types: number, boolean, string, object, null, undefined, reference, ECMA array, object end, strict array, date, long string, XML document, typed object |
| Microsoft's registered WAVE format tags (mmreg.h's list, as RFC 2361 and learn.microsoft.com give them) | as published | AVI's audio format tags beyond WAV's (AAC, WMA, AC-3, DTS) |

## Parse media (audio)

No library, and no library's source read (TagLib, ffmpeg, MediaInfo, mutagen, libFLAC, libvorbis,
libopus, id3lib): the readers are written from these documents, as the author knows them (none was
fetched for them; "as published" means the version publicly served). Where a document is
silent, the record says so (ENGINE.md, "Audio").

| Specification | Its version and date | What's used |
| --- | --- | --- |
| id3.org, "ID3 tag version 2" (2.2) | 1998-03-26 | the header, 3-letter frames and 3-byte sizes, unsynchronisation, PIC's image format, the text encodings 0 and 1 |
| id3.org, "ID3 tag version 2.3.0" | 1999-02-03 | the header, the extended header, frame flags (compression with its size, encryption, grouping), the text frames, TXXX, W frames, WXXX, COMM, USLT, APIC and its picture types, PRIV, UFID, GEOB, TCON's references, appendix A's genres |
| id3.org, "ID3 tag version 2.4.0 – Main Structure" and "– Native Frames" | 2000-11-01 | syncsafe sizes, the extended header's flags (CRC, restrictions), the footer and an appended tag's place, frame flags (grouping, compression, encryption, unsynchronisation, data length indicator), encodings 2 and 3, NUL-separated values, TDRC, TCON's numbers |
| id3.org, "ID3v2 Chapter Frame Addendum" | 1.0, 2005-12-02 | CHAP (element id, times, offsets, sub-frames) and CTOC (flags, children) |
| ID3v1 and v1.1 (id3.org's ID3v1 page, and ID3v2.3's appendix A for the genres) | 1996; 1999 | the 128 bytes, v1.1's track |
| The MPEG audio frame header: ISO/IEC 11172-3 and 13818-3 aren't free, so the public descriptions of their header (the sync, version, layer, bitrate and sample rate tables, padding, the side information's size, samples per frame and the frame's length) as mp3-tech.org and Wikipedia's "MP3" give them | as published, 2026 | the header's fields, the tables, the frame's size |
| Xing's VBR header (Xing Technology's, as mp3-tech.org documents it) | as published | "Xing" and "Info", flags, frames, bytes, TOC, quality |
| Fraunhofer's VBRI header (as mp3-tech.org documents it) | as published | version, delay, quality, bytes, frames, the TOC's fields |
| Gabriel Bouvigne, "Mp3 info tag (LAME tag) specifications", rev. 1 | as published (lame.sourceforge.io) | the fields after Xing's, the replay gain words, encoder delay and padding, the tag's CRC-16 over the frame's first 190 bytes |
| APE tag v2 (the Monkey's Audio wiki's "APEv2 specification", and "APE Tags Header") | as published | the header and footer, flags, items' size, flags, key and value, the standard keys |
| RFC 9639, Free Lossless Audio Codec (FLAC) | 2024-12 | the metadata blocks (STREAMINFO, PADDING, APPLICATION, SEEKTABLE, VORBIS_COMMENT, CUESHEET, PICTURE), the frame's sync code, FLAC in Ogg (10.1) |
| RFC 3533, The Ogg Encapsulation Format | 2003-05 | the page header, lacing, packets over pages, the CRC, grouping and chaining |
| Xiph.Org, Vorbis I specification | 2020-07-04 | the identification header (section 4.2.2), the comment header (5.2) and its field names |
| RFC 7845, Ogg Encapsulation for the Opus Audio Codec | 2016-04 | OpusHead (pre-skip, the input rate, gain, the mapping), OpusTags, the granule position at 48 kHz |
| Microsoft and IBM, "Multimedia Programming Interface and Data Specifications 1.0" (RIFF, WAVE, LIST, INFO, cue, adtl, smpl, fact) | 1991-08 | chunks, padding, LIST, WAVEFORMATEX, INFO's ids |
| Microsoft, "Multiple Channel Audio Data and WAVE Files" (WAVEFORMATEXTENSIBLE) | 2007 (learn.microsoft.com) | the valid bits, the channel mask, the subformat GUID |
| RFC 2361, WAVE and AVI Codec Registries | 1998-06 | the format tags' names |
| EBU Tech 3285, BWF (bext), version 2 | 2011-05 | bext's fields, the loudness values |
| EBU Tech 3306, MBWF / RF64 | 2009-07 | RF64, ds64, the 0xFFFFFFFF sizes; ITU-R BS.2088's BW64 is the same layout |
| Apple, "Audio Interchange File Format: AIFF, Version 1.3" | 1989-01-04 | FORM, COMM, SSND, MARK, INST, COMT, NAME, AUTH, (c), ANNO, the 80-bit extended rate |
| Apple, AIFF-C (draft) | 1991-08-26 | AIFC, FVER, COMM's compression type and name |
| ISO/IEC 14496-12, ISO base media file format | 2022 (free from ISO's Publicly Available Standards) | ftyp, moov, mvhd, trak, tkhd, mdia, mdhd and its language, hdlr, minf, stbl, stsd, the audio sample entry, btrt, meta, udta |
| ISO/IEC 14496-1's descriptors and 14496-14's esds, and 14496-3's AudioSpecificConfig: not free, so their public summaries (the MP4RA's object types, Wikipedia's "MPEG-4 Part 3" for the audio object types and the sampling frequency index) | as published | ES_Descriptor's flags, DecoderConfigDescriptor, DecoderSpecificInfo, the expandable size, the object type, frequency and channel configuration |
| Apple, ALAC's "ALACMagicCookieDescription" (its open-source release's document, not its code) | 2011 | the alac box's 24 bytes |
| "Encapsulation of Opus in ISO Base Media File Format" (dOps) and "Encapsulation of FLAC in ISO Base Media File Format" (dfLa) | 0.6.8 (2018); 0.0.4 (2017) | dOps's fields, dfLa's metadata blocks |
| Apple, QuickTime File Format Specification, "Metadata" and the user data ©-types | 2016 | meta (QuickTime's plain box), ilst, data's type indicator and locale, the well-known types (UTF-8, UTF-16, JPEG, PNG, BMP, signed and unsigned integers), ©nam, ©ART, ©alb, ©day, ©cmt, ©wrt, ©too, ©gen, ©lyr, cprt, `----` with mean and name |
| Not in a public specification: iTunes' aART, trkn, disk, gnre and covr's type 0; Nero's chpl | — | read as real files lay them out (ENGINE.md says how); our writer's files and AVFoundation's are their check |

## Parse media (images)

No library, and no library's source read (exiv2, ExifTool, TagLib, ffmpeg, MediaInfo): the
readers are written from these documents, as the author knows them. Nothing was downloaded for
them.

| Specification | Its version and date | What's used |
| --- | --- | --- |
| Adobe, TIFF Revision 6.0 | Final, 1992-06-03 | the header, IFDs, field types 1 to 12, baseline and extension tags, strips and tiles, the enumerated values' words |
| Adobe, TIFF Supplement 1, and TIFF Technical Note 2 | 1995-07; 2006 (TN2, JPEG in TIFF) | SubIFDs (330), the IFD type (13), JPEGTables (347) |
| BigTIFF's design (Aware Systems' "BigTIFF" proposal, as libtiff 4 implements it) | 2007 | the header (43, offset size 8), 64-bit counts and offsets, LONG8, SLONG8, IFD8 (16 to 18) |
| CIPA DC-008-2023, Exif 3.0 | 2023 | the Exif, GPS and Interoperability IFDs' tags and their words, the UTF-8 type (129), UserComment's character codes, the thumbnail (IFD1), Exif in JPEG's APP1 |
| Adobe, DNG Specification | 1.7.1.0, 2023-09 | DNGVersion, DNGBackwardVersion, UniqueCameraModel, LocalizedCameraModel |
| Microsoft, "Photo Metadata Policies" (Windows imaging) | as documented by Microsoft | the XP tags (40091 to 40095), UTF-16LE text in BYTEs |
| Adobe, XMP Specification parts 1 and 3 | Part 1 2012; Part 3 2020 | RDF's forms (properties as attributes or elements, Alt, Seq, Bag, x-default); XMP in JPEG (APP1, its extended parts, their GUID and offsets), TIFF (700), PNG (iTXt `XML:com.adobe.xmp`), WebP, HEIF (a `mime` item) |
| IPTC-NAA, Information Interchange Model | 4.2, 2014 | datasets' markers and lengths (extended too), records 1 and 2's names, 1:90's UTF-8 escape |
| Adobe, Photoshop File Formats Specification | 2016 | image resource blocks (8BIM, the Pascal name, sizes, padding), resource 0x0404 (IPTC) |
| ICC.1:2022 (profile version 4.4) and ICC.1:2001-04 (version 2) | 2022; 2001 | the header's size and `acsp`, the tag table, `mluc` (v4) and `desc` (v2) |
| ITU-T T.81 (JPEG), with JFIF 1.02 (ITU-T T.871) | 1992; 2011 | markers, segments, SOFn's fields, SOS, the entropy-coded data's stuffing and restarts, EOI; JFIF's APP0 and JFXX |
| Adobe, Technical Note 5116 | 2002 | APP14's transform (YCbCr, YCCK, RGB, CMYK) |
| W3C, Portable Network Graphics (PNG) Specification (Third Edition) | 2025 (Recommendation) | every chunk read here, their order, CRC-32, Latin-1 keywords, zTXt, iTXt, eXIf, cICP, acTL, fcTL, fdAT (APNG) |
| CompuServe, Graphics Interchange Format Version 89a | 1990 | the header, logical screen descriptor, colour tables, image descriptor, sub-blocks, graphic control, comment, plain text and application extensions |
| NETSCAPE2.0's application extension (Netscape Navigator 2.0's looping) | as GIF89a readers know it | its sub-block 1 and loop count |
| RFC 9649, WebP Image Format | 2024-11 | RIFF, VP8, VP8L, VP8X's flags and canvas, ANIM, ANMF, ICCP, EXIF, XMP |
| Microsoft, BITMAPFILEHEADER, BITMAPCOREHEADER, BITMAPINFOHEADER, BITMAPV4HEADER, BITMAPV5HEADER (learn.microsoft.com, Win32 GDI) | as served | every field, compression values, CSType, intents, the embedded and linked profile |
| ISO/IEC 14496-12, ISO base media file format | 2022 (seventh edition; free from ISO's Publicly Available Standards) | boxes (sizes, `uuid`, full boxes), `ftyp`, `meta`, `hdlr`, `pitm`, `iloc`, `iinf`, `infe`, `iref`, `idat`, the containers |
| HEIF and AVIF: ISO/IEC 23008-12 isn't free, so the public documents: the Alliance for Open Media's AVIF specification (v1.1.0, 2022) and MIAF's (ISO/IEC 23000-22's) published brands | 2022 | the brands, `iprp`, `ipco`, `ipma`, `ispe`, `pixi`, `colr` (nclx, prof, rICC), `irot`, `imir`, the `thmb`, `cdsc` and `auxl` references, the Exif item's 4-byte offset, a hidden image's flag. Where these were silent, nothing was taken from a real file's behaviour |

