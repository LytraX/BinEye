#!/usr/bin/env python3
"""The compression ops' vectors (ENGINE.md, "Compression"), from Python's standard library.

- Decompress: streams made by Python's zlib, gzip, bz2 and lzma (every format, level and check),
  decompressed to their input; RFC 1950's, 1951's and 1952's edge cases made by hand (stored, fixed
  and dynamic Huffman blocks, an empty stream, header flags, a wrong CRC-32, ADLER-32 and ISIZE);
  concatenated members and streams, trailing bytes, truncation at each byte of a short stream,
  another format's header. Every expected output is Python's, and every expected failure is checked
  to be one Python refuses too.
- Zstandard has no oracle here (Python 3.11 has no zstd): its frames are made by hand from RFC 8878
  (raw and RLE blocks, skippable frames, the XXH64 checksum, this file's own XXH64 checked against
  its known values first), and zstd's golden files are read by a reader of raw, RLE and literals-only
  blocks of this file's own; what it can't read isn't a vector.
- Compress: proven by round trips, never by its bytes. Its cases have `back` (our decompressor gives
  the input again) and no expected bytes; with --outputs <dir> (the runner's BM_COMPRESS_OUT) Python
  decompresses each output back to its input, checks gzip's header (no name, MTIME 0, OS 255) and
  xz's check, and prints each compressed size.

    python -I scripts/bitsmixer/compress-oracle.py                 checks the vectors files
    python -I scripts/bitsmixer/compress-oracle.py --write         writes made.json for each op
    python -I scripts/bitsmixer/compress-oracle.py --standards <d> writes standards.json from the
        formats' test files (xz's tests/files, bzip2's sample*.bz2, zstd's golden files), read as data
    python -I scripts/bitsmixer/compress-oracle.py --outputs <d>   checks the compressed outputs
"""
import bz2
import glob
import gzip
import hashlib
import json
import lzma
import os
import struct
import sys
import zlib

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
OPS = os.path.normpath(os.path.join(HERE, "..", "..", "src-shared", "ops"))
COMPRESS = os.path.join(OPS, "compress")
MASK = (1 << 64) - 1
INLINE_MAX = 2048  # an expected output past this is a sha256


# ---- the runner's generated values (op-oracle.py's) ---------------------------------------------

def random_bytes(size, seed):
    """scripts/bitsmixer/lib/generate.mjs's `random`: xorshift64* from the seed"""
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & MASK
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & MASK
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & MASK
        out[i:i + 8] = v.to_bytes(8, "little")[: min(8, size - i)]
    return bytes(out)


def generate(g):
    import base64
    pattern, size, seed = g["pattern"], g["size"], g.get("seed", 0)
    line = g.get("lineLength", 0)
    if pattern == "random":
        return random_bytes(size, seed)
    if pattern == "counter":
        return bytes(i & 0xFF for i in range(size))
    if pattern == "base64":
        text = base64.b64encode(random_bytes(size, seed))
        if line:
            text = b"\n".join(text[i:i + line] for i in range(0, len(text), line))
        return text
    if pattern == "hex":
        text = random_bytes(size, seed).hex().encode("ascii")
        if line:
            text = b"\n".join(text[i:i + line] for i in range(0, len(text), line))
        return text
    if pattern == "words":
        return words(size, seed)
    raise ValueError(pattern)


WORDS = ("the of and to in is was that for on with as by at from it an be this are or which have not had one were all but they their has been more when there can compress decompress stream block window frame member header check deflate data file bytes text value sheet node wire output input entropy strings offset chunk piece run slice").split()


def words(size, seed):
    """lib/generate.mjs's `words`: text-like bytes, words picked by `random`'s bytes two at a time"""
    if not size:
        return b""
    r = random_bytes(size, seed)
    out = bytearray()
    i = 0
    while len(out) < size:
        out += WORDS[r[i % size] % len(WORDS)].encode() + (b"\n" if r[(i + 1) % size] < 20 else b" ")
        i += 2
    return bytes(out[:size])


def value(v, folder):
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "text" in v:
        return v["text"].encode("utf-8")
    if "file" in v:
        with open(os.path.join(folder, v["file"]), "rb") as f:
            return f.read()
    if "generate" in v:
        return generate(v["generate"])
    raise ValueError(v)


def fnv(s):
    h = 1469598103934665603
    for c in s.encode("utf-8"):
        h = ((h ^ c) * 1099511628211) & MASK
    return h


# ---- the formats, as Python reads and writes them ------------------------------------------------

NAMES = {"gzip": "gzip", "zlib": "zlib", "raw": "raw deflate", "bzip2": "bzip2", "xz": "xz",
         "lzma": ".lzma", "zstd": "zstd"}


def deflate(data, fmt, level=6):
    if fmt == "gzip":
        return gzip.compress(data, compresslevel=level, mtime=0)
    wbits = 15 if fmt == "zlib" else -15
    c = zlib.compressobj(level, zlib.DEFLATED, wbits)
    return c.compress(data) + c.flush()


def inflate_all(data, fmt):
    """Python's reading, with codec.h's rules: members one after another (gzip), nothing after"""
    if fmt == "gzip":
        out = b""
        rest = data
        if not rest:
            raise ValueError("empty")
        while rest:
            d = zlib.decompressobj(31)
            out += d.decompress(rest)
            if not d.eof:
                raise ValueError("truncated")
            rest = d.unused_data
        return out
    d = zlib.decompressobj(15 if fmt == "zlib" else -15)
    out = d.decompress(data)
    if not d.eof or d.unused_data:
        raise ValueError("not whole")
    return out


def xz_all(data, fmt):
    if not data:
        raise ValueError("empty")
    if fmt == "lzma":
        d = lzma.LZMADecompressor(lzma.FORMAT_ALONE)
        out = d.decompress(data)
        if not d.eof or d.unused_data:
            raise ValueError("not whole")
        return out
    # The .xz format's chain (its section 2.2): streams, each followed by zero bytes in fours
    out = b""
    rest = data
    while True:
        d = lzma.LZMADecompressor(lzma.FORMAT_XZ)
        out += d.decompress(rest)
        if not d.eof:
            raise ValueError("truncated")
        rest = d.unused_data
        pad = len(rest) - len(rest.lstrip(b"\x00"))
        if pad % 4:
            raise ValueError("padding")
        rest = rest[pad:]
        if not rest:
            return out


def bz2_all(data):
    """Streams one after another, nothing else (bz2.decompress ignores bytes after the first)"""
    if not data:
        raise ValueError("empty")
    out = b""
    rest = data
    while rest:
        d = bz2.BZ2Decompressor()
        out += d.decompress(rest)
        if not d.eof:
            raise ValueError("truncated")
        rest = d.unused_data
    return out


def identify(p):
    """codec.cpp's identify: the format a header proves"""
    if p[:2] == b"\x1f\x8b":
        return "gzip"
    if p[:6] == b"\xfd7zXZ\x00":
        return "xz"
    if p[:4] == b"\x28\xb5\x2f\xfd":
        return "zstd"
    if len(p) >= 4 and p[:3] == b"BZh" and 0x31 <= p[3] <= 0x39:
        return "bzip2"
    if p[:4] in (b"PK\x03\x04", b"PK\x05\x06"):
        return "ZIP"
    if p[:6] == b"7z\xbc\xaf\x27\x1c":
        return "7z"
    if len(p) >= 2 and (p[0] & 0x0F) == 8 and (p[0] >> 4) <= 7 and ((p[0] << 8) | p[1]) % 31 == 0 \
            and not p[1] & 0x20:
        return "zlib"
    return ""


def head_hex(p):
    return " ".join("%02X" % b for b in p[:4])


# ---- Zstandard, by hand (RFC 8878): XXH64, frames of raw and RLE blocks, a reader -------------

P1, P2, P3, P4, P5 = (0x9E3779B185EBCA87, 0xC2B2AE3D27D4EB4F, 0x165667B19E3779F9,
                      0x85EBCA77C2B2AE63, 0x27D4EB2F165667C5)


def _rotl(x, r):
    return ((x << r) | (x >> (64 - r))) & MASK


def _round(acc, v):
    return (_rotl((acc + v * P2) & MASK, 31) * P1) & MASK


def xxh64(data, seed=0):
    n = len(data)
    i = 0
    if n >= 32:
        v = [(seed + P1 + P2) & MASK, (seed + P2) & MASK, seed, (seed - P1) & MASK]
        while i + 32 <= n:
            for k in range(4):
                v[k] = _round(v[k], struct.unpack_from("<Q", data, i + 8 * k)[0])
            i += 32
        h = (_rotl(v[0], 1) + _rotl(v[1], 7) + _rotl(v[2], 12) + _rotl(v[3], 18)) & MASK
        for k in range(4):
            h = ((h ^ _round(0, v[k])) * P1 + P4) & MASK
    else:
        h = (seed + P5) & MASK
    h = (h + n) & MASK
    while i + 8 <= n:
        h = (_rotl(h ^ _round(0, struct.unpack_from("<Q", data, i)[0]), 27) * P1 + P4) & MASK
        i += 8
    if i + 4 <= n:
        h = (_rotl(h ^ (struct.unpack_from("<I", data, i)[0] * P1) & MASK, 23) * P2 + P3) & MASK
        i += 4
    while i < n:
        h = (_rotl(h ^ (data[i] * P5) & MASK, 11) * P1) & MASK
        i += 1
    h ^= h >> 33
    h = (h * P2) & MASK
    h ^= h >> 29
    h = (h * P3) & MASK
    h ^= h >> 32
    return h


# XXH64's own published values (xxhash.c's sanity checks, the 0 and 2654435761 seeds)
def _xxh_self_test():
    assert xxh64(b"") == 0xEF46DB3751D8E999
    assert xxh64(b"a") == 0xD24EC4F1A98C6E5B
    assert xxh64(b"abc") == 0x44BC2CF5AD770999
    assert xxh64(b"Nobody inspects the spammish repetition") == 0xFBCEA83C8A378BF1


def zstd_frame(content, checksum=True, window_log=20, rle=False, block=128 * 1024, fcs=None):
    """A frame of raw blocks (or RLE blocks of one byte), a window descriptor, no content size
    unless `fcs` gives its field's width"""
    fhd = (4 if checksum else 0)
    hdr = b""
    if fcs is not None:
        flag = {1: 0, 2: 1, 4: 2, 8: 3}[fcs]
        single = 1 if fcs == 1 else 0
        fhd |= flag << 6 | single << 5
        if not single:
            hdr += bytes([(window_log - 10) << 3])
        v = len(content) - (256 if fcs == 2 else 0)
        hdr += v.to_bytes(fcs, "little")
    else:
        hdr += bytes([(window_log - 10) << 3])
    out = b"\x28\xb5\x2f\xfd" + bytes([fhd]) + hdr
    blocks = [content[i:i + block] for i in range(0, len(content), block)] or [b""]
    for k, b in enumerate(blocks):
        last = 1 if k == len(blocks) - 1 else 0
        if rle and b:
            assert len(set(b)) == 1
            out += (last | 1 << 1 | len(b) << 3).to_bytes(3, "little") + b[:1]
        else:
            out += (last | 0 << 1 | len(b) << 3).to_bytes(3, "little") + b
    if checksum:
        out += (xxh64(content) & 0xFFFFFFFF).to_bytes(4, "little")
    return out


def zstd_skippable(payload, nibble=0):
    return (0x184D2A50 + nibble).to_bytes(4, "little") + len(payload).to_bytes(4, "little") + payload


class Unreadable(Exception):
    pass


def zstd_read(d):
    try:
        return _zstd_read(d)
    except IndexError:
        raise ValueError("truncated") from None


def _zstd_read(d):
    """This file's reader: frames of raw and RLE blocks, and compressed blocks of raw or RLE
    literals with no sequences; skippable frames; the checksum. Raises ValueError for data that
    isn't valid, Unreadable for what it can't read"""
    out = bytearray()
    i = 0
    if not d:
        raise ValueError("empty")
    while i < len(d):
        if len(d) - i < 4:
            raise ValueError("truncated magic")
        magic = int.from_bytes(d[i:i + 4], "little")
        if 0x184D2A50 <= magic <= 0x184D2A5F:
            n = int.from_bytes(d[i + 4:i + 8], "little")
            if i + 8 + n > len(d):
                raise ValueError("truncated skippable")
            i += 8 + n
            continue
        if magic != 0xFD2FB528:
            raise ValueError("magic")
        fhd = d[i + 4]
        single, did, fcsf, chk = (fhd >> 5) & 1, fhd & 3, fhd >> 6, (fhd >> 2) & 1
        if fhd & 0x08:
            raise ValueError("reserved bit")
        j = i + 5 + (0 if single else 1) + [0, 1, 2, 4][did]
        n = [1 if single else 0, 2, 4, 8][fcsf]
        content = int.from_bytes(d[j:j + n], "little") + (256 if n == 2 else 0) if n else None
        j += n
        start = len(out)
        while True:
            if j + 3 > len(d):
                raise ValueError("truncated block")
            bh = int.from_bytes(d[j:j + 3], "little")
            last, bt, bs = bh & 1, (bh >> 1) & 3, bh >> 3
            j += 3
            if bt == 0:
                if j + bs > len(d):
                    raise ValueError("truncated raw")
                out += d[j:j + bs]
                j += bs
            elif bt == 1:
                if j + 1 > len(d):
                    raise ValueError("truncated rle")
                out += d[j:j + 1] * bs
                j += 1
            elif bt == 2:
                blk = d[j:j + bs]
                if len(blk) < bs:
                    raise ValueError("truncated compressed")
                lt, sf = blk[0] & 3, (blk[0] >> 2) & 3
                if lt > 1:
                    raise Unreadable("Huffman literals")
                if sf in (0, 2):
                    size, h = blk[0] >> 3, 1
                elif sf == 1:
                    size, h = (blk[0] >> 4) + (blk[1] << 4), 2
                else:
                    size, h = (blk[0] >> 4) + (blk[1] << 4) + (blk[2] << 12), 3
                lit = blk[h:h + size] if lt == 0 else blk[h:h + 1] * size
                k = h + (size if lt == 0 else 1)
                if k >= len(blk):
                    raise ValueError("no sequences header")
                b0 = blk[k]
                if b0 == 0:
                    nseq, k = 0, k + 1
                elif b0 < 128:
                    raise Unreadable("sequences")
                elif b0 < 255:
                    nseq, k = ((b0 - 128) << 8) + blk[k + 1], k + 2
                else:
                    nseq, k = blk[k + 1] + (blk[k + 2] << 8) + 0x7F00, k + 3
                if nseq:
                    raise Unreadable("sequences")
                if k != len(blk):
                    raise ValueError("bytes after a block's sequences header")
                out += lit
                j += bs
            else:
                raise ValueError("reserved block type")
            if last:
                break
        if content is not None and len(out) - start != content:
            raise ValueError("content size")
        if chk:
            if j + 4 > len(d):
                raise ValueError("truncated checksum")
            if int.from_bytes(d[j:j + 4], "little") != xxh64(bytes(out[start:])) & 0xFFFFFFFF:
                raise ValueError("checksum")
            j += 4
        i = j
    return bytes(out)


# ---- the vectors' cases ------------------------------------------------------------------------

def bytes_value(b):
    return {"hex": b.hex()}


def out_value(b):
    if len(b) > INLINE_MAX:
        return {"sha256": hashlib.sha256(b).hexdigest()}
    return {"hex": b.hex()}


class Cases:
    def __init__(self, op):
        self.op = op
        self.cases = []
        self.names = set()

    def add(self, name, params, data, out=None, error=None, values=None, gen=None):
        assert name not in self.names, name
        self.names.add(name)
        c = {"name": name, "params": params,
             "in": {"in": {"generate": gen} if gen else bytes_value(data)}}
        if error:
            key = f"{self.op}.errors.{error}"
            c["error"] = key if values is None else {"key": key, "values": values}
        else:
            c["out"] = {"out": out_value(out)}
        self.cases.append(c)

    def back(self, name, params, back_op, back_params, data=None, gen=None):
        assert name not in self.names, name
        self.names.add(name)
        self.cases.append({"name": name, "params": params,
                           "in": {"in": {"generate": gen} if gen else bytes_value(data)},
                           "back": {"op": back_op, "params": back_params}})


def text_sample(n, seed=7):
    """A text-like input of n bytes: the runner's `words`"""
    return words(n, seed)


def text_gen(n, seed=7):
    return {"pattern": "words", "size": n, "seed": seed}


SENTENCE = b"Compressed data can expand by thousands of times; a decompressor reads it as a stream."
GEN_BIG = {"pattern": "counter", "size": 2 * 1024 * 1024 + 7}
GEN_RANDOM = {"pattern": "random", "size": 1536 * 1024 + 3, "seed": 140}


def cinputs():
    """The compressors' inputs: (name, bytes, generated)"""
    return [
        ("empty", b"", None),
        ("1 byte", b"A", None),
        ("a sentence", SENTENCE, None),
        ("4 KiB and 7 of random", None, {"pattern": "random", "size": 4096 + 7, "seed": 1}),
        ("100,000 bytes of text", None, text_gen(100000)),
    ]


def inputs():
    """The plain inputs every format is made from: (name, bytes)"""
    return [
        ("empty", b""),
        ("1 byte", b"A"),
        ("a sentence", SENTENCE),
        ("4 KiB and 7 of random", random_bytes(4096 + 7, 1)),
        ("30,000 bytes of text", text_sample(30000)),
        ("70,000 zero bytes", bytes(70000)),
    ]


def err(fmt, **kw):
    v = {"format": NAMES[fmt]}
    v.update({k: str(x) for k, x in kw.items()})
    return v


def made_deflate_decompress():
    op = "compress.deflate.decompress"
    c = Cases(op)
    big = generate(GEN_BIG)
    for fmt in ("gzip", "zlib", "raw"):
        p = {"format": fmt}
        for name, data in inputs():
            s = deflate(data, fmt)
            assert inflate_all(s, fmt) == data
            c.add(f"{fmt}: {name}", p, s, out=data)
        for level in range(10):
            data = text_sample(8000, seed=level)
            s = deflate(data, fmt, level)
            assert inflate_all(s, fmt) == data
            c.add(f"{fmt}: level {level}", p, s, out=data)
        s = deflate(big, fmt, 6)
        assert inflate_all(s, fmt) == big
        c.add(f"{fmt}: 2 MiB and 7 of a counter (past 1 MiB)", p, s, out=big)
        # Truncated at each byte of a short stream
        s = deflate(SENTENCE, fmt)
        for k in range(1, len(s)):
            cut = s[:k]
            try:
                inflate_all(cut, fmt)
                raise AssertionError("Python read a cut stream")
            except (ValueError, zlib.error, EOFError):
                pass
            other = identify(cut[:8])
            if fmt == "raw" and k < 8 and other:
                continue  # a raw stream's first bytes that happen to look like a header
            c.add(f"{fmt}: cut to {k} of {len(s)} bytes", p, cut, error="truncated",
                  values=err(fmt, offset=k))
        c.add(f"{fmt}: empty input", p, b"", error="empty", values=err(fmt))
        # Bytes after the stream
        for tail_name, tail in (("4 bytes of text", b"junk"), ("512 zero bytes", bytes(512)),
                                ("a newline", b"\n")):
            if fmt == "gzip" and tail[:1] == b"\x1f":
                continue
            data = s + tail
            try:
                inflate_all(data, fmt)
                raise AssertionError("Python read trailing bytes")
            except (ValueError, zlib.error, EOFError, OSError):
                pass
            c.add(f"{fmt}: then {tail_name}", p, data, error="trailing",
                  values=err(fmt, count=len(tail), offset=len(s)))
        # Most output
        z = deflate(bytes(1 << 20), fmt, 9)
        c.add(f"{fmt}: 1 MiB of zeros with Most output 1,000", {"format": fmt, "maxOutput": 1000},
              z, error="mostOutput", values=err(fmt, limit=1000))
        c.add(f"{fmt}: 1 MiB of zeros with Most output exactly 1 MiB",
              {"format": fmt, "maxOutput": 1 << 20}, z, out=bytes(1 << 20))
    # gzip: members one after another, an empty member, a member's header fields
    a, b = deflate(b"first member\n", "gzip"), deflate(b"second member\n", "gzip")
    e = deflate(b"", "gzip")
    for name, data, want in (("two members", a + b, b"first member\nsecond member\n"),
                             ("an empty member between two", a + e + b,
                              b"first member\nsecond member\n"),
                             ("three empty members", e + e + e, b""),
                             ("a member at levels 1 and 9", deflate(b"x" * 999, "gzip", 1)
                              + deflate(b"y" * 999, "gzip", 9), b"x" * 999 + b"y" * 999)):
        assert gzip.decompress(data) == want
        c.add(f"gzip: {name}", {"format": "gzip"}, data, out=want)
    # RFC 1952's optional fields: FTEXT, FHCRC, FEXTRA, FNAME, FCOMMENT
    body = zlib.compressobj(6, zlib.DEFLATED, -15)
    raw = body.compress(SENTENCE) + body.flush()
    trailer = struct.pack("<II", zlib.crc32(SENTENCE), len(SENTENCE))
    hdr = bytearray(b"\x1f\x8b\x08\x1f\x00\x00\x00\x00\x00\xff")  # FTEXT|FHCRC|FEXTRA|FNAME|FCOMMENT
    hdr += struct.pack("<H", 6) + b"AB\x02\x00hi"
    hdr += b"name.txt\x00" + b"a comment\x00"
    hdr += struct.pack("<H", zlib.crc32(bytes(hdr)) & 0xFFFF)
    member = bytes(hdr) + raw + trailer
    assert gzip.decompress(member) == SENTENCE
    c.add("gzip: every header field (FTEXT, FHCRC, FEXTRA, FNAME, FCOMMENT)", {"format": "gzip"},
          member, out=SENTENCE)
    bad = bytearray(member)
    bad[len(hdr) - 1] ^= 0xFF
    c.add("gzip: a wrong header CRC", {"format": "gzip"}, bytes(bad), error="damaged")
    # RFC 1951's blocks: stored, fixed and dynamic Huffman, and an empty stream
    stored = b"\x01" + struct.pack("<HH", 5, 0xFFFA) + b"hello"
    assert inflate_all(stored, "raw") == b"hello"
    c.add("raw: one stored block (RFC 1951 3.2.4)", {"format": "raw"}, stored, out=b"hello")
    two = b"\x00" + struct.pack("<HH", 3, 0xFFFC) + b"abc" + b"\x01" + struct.pack("<HH", 0, 0xFFFF)
    assert inflate_all(two, "raw") == b"abc"
    c.add("raw: a stored block and an empty final one", {"format": "raw"}, two, out=b"abc")
    fixed = zlib.compressobj(6, zlib.DEFLATED, -15, 9, zlib.Z_FIXED)
    fx = fixed.compress(SENTENCE * 3) + fixed.flush()
    assert inflate_all(fx, "raw") == SENTENCE * 3
    c.add("raw: fixed Huffman (Z_FIXED)", {"format": "raw"}, fx, out=SENTENCE * 3)
    dyn = deflate(text_sample(5000, 3), "raw", 9)
    assert dyn[0] & 6 == 4, "a dynamic block"
    c.add("raw: dynamic Huffman", {"format": "raw"}, dyn, out=text_sample(5000, 3))
    empty_fixed = b"\x03\x00"
    assert inflate_all(empty_fixed, "raw") == b""
    c.add("raw: an empty stream (one empty fixed block)", {"format": "raw"}, empty_fixed, out=b"")
    c.add("raw: a reserved block type (BTYPE 11)", {"format": "raw"}, b"\x07\x00\x00\x00",
          error="damaged")
    c.add("raw: a stored block whose NLEN isn't LEN's complement", {"format": "raw"},
          b"\x01" + struct.pack("<HH", 5, 0x1234) + b"hello", error="damaged")
    # The checks
    g = deflate(SENTENCE, "gzip")
    for name, at, check, end in (("CRC-32", len(g) - 8, "CRC-32", len(g) - 4),
                                 ("ISIZE", len(g) - 4, "ISIZE", len(g))):
        bad = bytearray(g)
        bad[at] ^= 0x01
        try:
            gzip.decompress(bytes(bad))
            raise AssertionError("Python read a wrong " + name)
        except (OSError, zlib.error, EOFError):
            pass
        c.add(f"gzip: a wrong {name}", {"format": "gzip"}, bytes(bad), error="badCheck",
              values=err("gzip", check=check, offset=end))
    zs = deflate(SENTENCE, "zlib")
    bad = bytearray(zs)
    bad[-1] ^= 0x01
    c.add("zlib: a wrong ADLER-32", {"format": "zlib"}, bytes(bad), error="badCheck",
          values=err("zlib", check="ADLER-32", offset=len(zs)))
    # A preset dictionary (FDICT): the op has no way to give one, so the stream is damaged at the
    # header's FLG byte, the one whose FDICT bit asks for it
    co = zlib.compressobj(9, zlib.DEFLATED, 15, zdict=b"the quick brown fox jumps over the lazy dog")
    zd = co.compress(SENTENCE) + co.flush()
    assert zd[1] & 0x20, "FDICT isn't set"
    try:
        zlib.decompress(zd)
        raise AssertionError("Python read a stream that needs a dictionary")
    except zlib.error:
        pass
    c.add("zlib: a preset dictionary (FDICT)", {"format": "zlib"}, zd, error="damaged",
          values=err("zlib", offset=1))
    # A damaged middle: a flipped byte inside the data (some damage is only found by the check)
    d = bytearray(deflate(text_sample(3000, 5), "gzip"))
    d[40] ^= 0x55
    try:
        gzip.decompress(bytes(d))
        raise AssertionError("Python read damage")
    except (OSError, zlib.error, EOFError):
        pass
    c.add("gzip: a byte flipped inside the data", {"format": "gzip"}, bytes(d), error="*")
    # Another format's header
    others = (("zlib", deflate(SENTENCE, "zlib")), ("xz", lzma.compress(SENTENCE)),
              ("bzip2", bz2.compress(SENTENCE)), ("gzip", deflate(SENTENCE, "gzip")),
              ("zstd", zstd_frame(SENTENCE)), ("ZIP", b"PK\x03\x04\x14\x00\x00\x00"))
    for fmt in ("gzip", "zlib", "raw"):
        for other, data in others:
            if other == fmt:
                continue
            if fmt == "raw":
                # Raw deflate has no header: the data fails in its first bytes, which name it
                try:
                    inflate_all(data, "raw")
                    continue
                except (ValueError, zlib.error):
                    pass
                c.add(f"{fmt}: {other} data", {"format": fmt}, data, error="*")
                continue
            c.add(f"{fmt}: {other} data", {"format": fmt}, data, error="notFormatIs",
                  values=err(fmt, head=head_hex(data), other=other))
        c.add(f"{fmt}: text", {"format": fmt}, b"hello, world", error="*" if fmt == "raw" else
              "notFormat", values=None if fmt == "raw" else err(fmt, head="68 65 6C 6C"))
    return c


def made_deflate_compress():
    op = "compress.deflate.compress"
    c = Cases(op)
    back = "compress.deflate.decompress"
    for fmt in ("gzip", "zlib", "raw"):
        for name, data, g in cinputs():
            c.back(f"{fmt}: {name}", {"format": fmt}, back, {"format": fmt}, data, gen=g)
        for level in range(10):
            c.back(f"{fmt}: level {level}, 100,000 bytes of text", {"format": fmt, "level": level},
                   back, {"format": fmt}, gen=text_gen(100000))
        for level in (0, 1, 6, 9):
            c.back(f"{fmt}: level {level}, 2 MiB and 7 of a counter", {"format": fmt, "level": level},
                   back, {"format": fmt}, gen=GEN_BIG)
            c.back(f"{fmt}: level {level}, 1.5 MiB of random", {"format": fmt, "level": level},
                   back, {"format": fmt}, gen=GEN_RANDOM)
    return c


def made_bzip2():
    dop, cop = "compress.bzip2.decompress", "compress.bzip2.compress"
    d, c = Cases(dop), Cases(cop)
    big = generate(GEN_BIG)
    for name, data in inputs():
        s = bz2.compress(data)
        assert bz2_all(s) == data
        d.add(name, {}, s, out=data)
    for name, data, g in cinputs():
        c.back(name, {}, dop, {}, data, gen=g)
    for bs in range(1, 10):
        data = text_sample(250000, bs)
        s = bz2.compress(data, bs)
        if bs in (1, 5, 9):
            d.add(f"block size {bs}, 250,000 bytes of text", {}, s, out=data)
        c.back(f"block size {bs}, 250,000 bytes of text", {"blockSize": bs}, dop, {},
               gen=text_gen(250000, bs))
    for bs in (1, 9):
        c.back(f"block size {bs}, 2 MiB and 7 of a counter", {"blockSize": bs}, dop, {}, gen=GEN_BIG)
        c.back(f"block size {bs}, 1.5 MiB of random", {"blockSize": bs}, dop, {}, gen=GEN_RANDOM)
    s = bz2.compress(big)
    d.add("2 MiB and 7 of a counter (past 1 MiB)", {}, s, out=big)
    two = bz2.compress(b"first stream\n") + bz2.compress(b"second stream\n")
    assert bz2.decompress(two) == b"first stream\nsecond stream\n"
    d.add("two streams", {}, two, out=b"first stream\nsecond stream\n")
    d.add("three empty streams", {}, bz2.compress(b"") * 3, out=b"")
    s = bz2.compress(SENTENCE)
    for k in range(1, len(s)):
        d.add(f"cut to {k} of {len(s)} bytes", {}, s[:k], error="truncated",
              values=err("bzip2", offset=k))
    d.add("empty input", {}, b"", error="empty", values=err("bzip2"))
    for tail_name, tail in (("4 bytes of text", b"junk"), ("512 zero bytes", bytes(512)),
                            ("BZ alone", b"BZ\x00")):
        d.add(f"then {tail_name}", {}, s + tail, error="trailing",
              values=err("bzip2", count=len(tail), offset=len(s)))
    d.add("then BZh, cut", {}, s + b"BZh", error="truncated",
          values=err("bzip2", offset=len(s) + 3))
    bad = bytearray(bz2.compress(text_sample(5000, 9)))
    bad[30] ^= 0x10
    try:
        bz2.decompress(bytes(bad))
        raise AssertionError("Python read damage")
    except (OSError, ValueError, EOFError):
        pass
    d.add("a byte flipped inside a block", {}, bytes(bad), error="*")
    crc = bytearray(s)
    crc[-6] ^= 0x01  # the stream's combined CRC
    try:
        bz2.decompress(bytes(crc))
        raise AssertionError("Python read a wrong CRC")
    except (OSError, ValueError, EOFError):
        pass
    d.add("a wrong combined CRC", {}, bytes(crc), error="damaged")
    d.add("1 MiB of zeros with Most output 1,000", {"maxOutput": 1000}, bz2.compress(bytes(1 << 20)),
          error="mostOutput", values=err("bzip2", limit=1000))
    for other, data in (("gzip", deflate(SENTENCE, "gzip")), ("xz", lzma.compress(SENTENCE)),
                        ("zstd", zstd_frame(SENTENCE))):
        d.add(f"{other} data", {}, data, error="notFormatIs",
              values=err("bzip2", head=head_hex(data), other=other))
    d.add("BZh0 (no block size)", {}, b"BZh0" + bytes(20), error="notFormat",
          values=err("bzip2", head="42 5A 68 30"))
    return d, c


def made_xz():
    dop, cop = "compress.xz.decompress", "compress.xz.compress"
    d, c = Cases(dop), Cases(cop)
    big = generate(GEN_BIG)
    checks = {"crc64": lzma.CHECK_CRC64, "crc32": lzma.CHECK_CRC32, "sha256": lzma.CHECK_SHA256,
              "none": lzma.CHECK_NONE}
    for fmt in ("xz", "lzma"):
        pf = lzma.FORMAT_XZ if fmt == "xz" else lzma.FORMAT_ALONE
        p = {"format": fmt}
        for name, data in inputs():
            s = lzma.compress(data, format=pf)
            assert xz_all(s, fmt) == data
            d.add(f"{fmt}: {name}", p, s, out=data)
        for name, data, g in cinputs():
            c.back(f"{fmt}: {name}", p, dop, p, data, gen=g)
        for preset in range(10):
            data = text_sample(8000, preset)
            s = lzma.compress(data, format=pf, preset=preset)
            d.add(f"{fmt}: preset {preset}", p, s, out=data)
            c.back(f"{fmt}: preset {preset}, 100,000 bytes of text", {"format": fmt, "preset": preset},
                   dop, p, gen=text_gen(100000))
        c.back(f"{fmt}: preset 9 extreme, 100,000 bytes of text",
               {"format": fmt, "preset": 9, "extreme": True}, dop, p, gen=text_gen(100000))
        c.back(f"{fmt}: preset 0 extreme", {"format": fmt, "preset": 0, "extreme": True}, dop, p,
               gen=text_gen(20000))
        for preset in (0, 6):
            c.back(f"{fmt}: preset {preset}, 2 MiB and 7 of a counter",
                   {"format": fmt, "preset": preset}, dop, p, gen=GEN_BIG)
            c.back(f"{fmt}: preset {preset}, 1.5 MiB of random", {"format": fmt, "preset": preset},
                   dop, p, gen=GEN_RANDOM)
        s = lzma.compress(big, format=pf)
        d.add(f"{fmt}: 2 MiB and 7 of a counter (past 1 MiB)", p, s, out=big)
        s = lzma.compress(SENTENCE, format=pf)
        for k in range(1, len(s)):
            cut = s[:k]
            try:
                xz_all(cut, fmt)
                raise AssertionError("Python read a cut stream")
            except (ValueError, lzma.LZMAError, EOFError):
                pass
            d.add(f"{fmt}: cut to {k} of {len(s)} bytes", p, cut, error="truncated",
                  values=err(fmt, offset=k))
        d.add(f"{fmt}: empty input", p, b"", error="empty", values=err(fmt))
        for tail_name, tail in (("4 bytes of text", b"junk"),):
            d.add(f"{fmt}: then {tail_name}", p, s + tail, error="trailing",
                  values=err(fmt, count=len(tail), offset=len(s)))
        d.add(f"{fmt}: 1 MiB of zeros with Most output 1,000", {"format": fmt, "maxOutput": 1000},
              lzma.compress(bytes(1 << 20), format=pf), error="mostOutput",
              values=err(fmt, limit=1000))
    for check, cid in checks.items():
        s = lzma.compress(SENTENCE, format=lzma.FORMAT_XZ, check=cid)
        d.add(f"xz: check {check}", {"format": "xz"}, s, out=SENTENCE)
        c.back(f"xz: check {check}", {"format": "xz", "check": check}, dop, {"format": "xz"},
               gen=text_gen(5000))
        if cid != lzma.CHECK_NONE:
            bad = bytearray(s)
            n = {"crc64": 8, "crc32": 4, "sha256": 32}[check]
            # The check sits before the index; the footer is 12 bytes, the index 12 or more
            at = s.rfind(b"YZ") - 12  # find nothing clever: flip the check's first byte below
            del at
            body_end = len(s) - 12 - 12  # one block: index 12 bytes, footer 12 bytes
            bad[body_end - n] ^= 0x01
            try:
                lzma.decompress(bytes(bad))
                raise AssertionError("Python read a wrong check")
            except lzma.LZMAError:
                pass
            d.add(f"xz: a wrong {check}", {"format": "xz"}, bytes(bad), error="damaged")
    # xz's streams and their padding
    a, b = lzma.compress(b"first stream\n"), lzma.compress(b"second stream\n")
    for name, data, want in (("two streams", a + b, b"first stream\nsecond stream\n"),
                             ("two streams, 4 zero bytes between", a + bytes(4) + b,
                              b"first stream\nsecond stream\n"),
                             ("a stream and 8 zero bytes of padding", a + bytes(8),
                              b"first stream\n")):
        assert xz_all(data, "xz") == want
        d.add(f"xz: {name}", {"format": "xz"}, data, out=want)
    for name, data, at in (("3 zero bytes of padding", a + bytes(3), len(a)),
                           ("5 zero bytes, then a stream", a + bytes(5) + b, len(a))):
        try:
            xz_all(data, "xz")
            raise AssertionError("Python read padding not in fours")
        except (ValueError, lzma.LZMAError):
            pass
        d.add(f"xz: {name}", {"format": "xz"}, data, error="damaged", values=err("xz", offset=at))
    d.add("xz: 4 zero bytes, then text", {"format": "xz"}, a + bytes(4) + b"junk", error="trailing",
          values=err("xz", count=4, offset=len(a) + 4))
    al = lzma.compress(SENTENCE, format=lzma.FORMAT_ALONE)
    d.add("lzma: two .lzma streams (one stream only)", {"format": "lzma"}, al + al, error="trailing",
          values=err("lzma", count=len(al), offset=len(al)))
    for other, data in (("gzip", deflate(SENTENCE, "gzip")), ("bzip2", bz2.compress(SENTENCE)),
                        ("zstd", zstd_frame(SENTENCE))):
        d.add(f"xz: {other} data", {"format": "xz"}, data, error="notFormatIs",
              values=err("xz", head=head_hex(data), other=other))
    d.add("xz: .lzma data", {"format": "xz"}, al, error="notFormat",
          values=err("xz", head=head_hex(al)))
    d.add("lzma: xz data", {"format": "lzma"}, a, error="*")
    return d, c


def made_zstd():
    dop, cop = "compress.zstd.decompress", "compress.zstd.compress"
    d, c = Cases(dop), Cases(cop)
    for name, data in inputs():
        if len(data) > 8192:
            continue  # raw blocks hold their bytes as they are
        f = zstd_frame(data)
        assert zstd_read(f) == data
        d.add(f"raw blocks: {name}", {}, f, out=data)
    for name, data, g in cinputs():
        c.back(name, {}, dop, {}, data, gen=g)
    for level in range(1, 20):
        c.back(f"level {level}, 100,000 bytes of text", {"level": level}, dop, {},
               gen=text_gen(100000))
    for level in (1, 3, 19):
        c.back(f"level {level}, 2 MiB and 7 of a counter", {"level": level}, dop, {}, gen=GEN_BIG)
        c.back(f"level {level}, 1.5 MiB of random", {"level": level}, dop, {}, gen=GEN_RANDOM)
    c.back("no checksum", {"checksum": False}, dop, {}, gen=text_gen(50000))
    rle = zstd_frame(bytes(300000), rle=True)
    assert zstd_read(rle) == bytes(300000)
    d.add("RLE blocks: 300,000 zero bytes", {}, rle, out=bytes(300000))
    huge = zstd_frame(bytes(3 << 20), rle=True)
    d.add("RLE blocks: 3 MiB of zero bytes (past 1 MiB)", {}, huge, out=bytes(3 << 20))
    for fcs in (1, 2, 4, 8):
        data = SENTENCE if fcs != 2 else SENTENCE * 4
        fr = zstd_frame(data, fcs=fcs)
        assert zstd_read(fr) == data
        d.add(f"a content size of {fcs} bytes", {}, fr, out=data)
    nock = zstd_frame(SENTENCE, checksum=False)
    d.add("no checksum", {}, nock, out=SENTENCE)
    two = zstd_frame(b"first frame\n") + zstd_frame(b"second frame\n", checksum=False)
    d.add("two frames", {}, two, out=b"first frame\nsecond frame\n")
    sk = zstd_skippable(b"skipped") + zstd_frame(b"after\n") + zstd_skippable(b"", 15)
    assert zstd_read(sk) == b"after\n"
    d.add("skippable frames around a frame", {}, sk, out=b"after\n")
    d.add("only a skippable frame", {}, zstd_skippable(b"x" * 10), out=b"")
    s = zstd_frame(SENTENCE)
    for k in range(1, len(s)):
        cut = s[:k]
        try:
            zstd_read(cut)
            raise AssertionError("read a cut frame")
        except ValueError:
            pass
        d.add(f"cut to {k} of {len(s)} bytes", {}, cut, error="truncated",
              values=err("zstd", offset=k))
    d.add("empty input", {}, b"", error="empty", values=err("zstd"))
    d.add("then 4 bytes of text", {}, s + b"junk", error="trailing",
          values=err("zstd", count=4, offset=len(s)))
    bad = bytearray(s)
    bad[-1] ^= 0x01
    d.add("a wrong checksum", {}, bytes(bad), error="badCheck",
          values=err("zstd", check="XXH64", offset=len(s)))
    for wl, want in ((28, 1 << 28), (31, 1 << 31)):
        fr = zstd_frame(SENTENCE, window_log=wl)
        d.add(f"a {want:,}-byte window (windowLog {wl})", {}, fr, error="window",
              values=err("zstd", window=want, max=1 << 27))
    ok27 = zstd_frame(SENTENCE, window_log=27)
    d.add("a 128 MiB window (windowLog 27): read", {}, ok27, out=SENTENCE)
    d.add("1 MiB of zeros with Most output 1,000", {"maxOutput": 1000},
          zstd_frame(bytes(1 << 20), rle=True), error="mostOutput", values=err("zstd", limit=1000))
    for other, data in (("gzip", deflate(SENTENCE, "gzip")), ("xz", lzma.compress(SENTENCE)),
                        ("bzip2", bz2.compress(SENTENCE))):
        d.add(f"{other} data", {}, data, error="notFormatIs",
              values=err("zstd", head=head_hex(data), other=other))
    d.add("a reserved block type", {}, b"\x28\xb5\x2f\xfd\x00\x50" + (1 | 3 << 1).to_bytes(3, "little"),
          error="damaged")
    # One segment of 20 bytes: 15 from an RLE block, then a raw block of 15 more. The raw block is
    # what doesn't fit, and its bytes start at 13: magic 4, header 2, the RLE block 4, its own header 3
    over = (b"\x28\xb5\x2f\xfd\x20\x14" + (15 << 3 | 1 << 1).to_bytes(3, "little") + b"A" +
            (15 << 3 | 1).to_bytes(3, "little") + b"B" * 15)
    d.add("a raw block past the frame's content size", {}, over, error="damaged",
          values=err("zstd", offset=13))
    return d, c


SOURCE_MADE = ("Made for task 140 by scripts/bitsmixer/compress-oracle.py: every stream is made by "
               "Python's zlib, gzip, bz2 or lzma (Zstandard's frames by hand from RFC 8878, raw and "
               "RLE blocks and XXH64), and every expected output is Python's reading of it; every "
               "expected failure is one Python refuses too. RFC 1950, 1951 and 1952's edge cases "
               "are made by hand")
SOURCE_BACK = ("Made for task 140 by scripts/bitsmixer/compress-oracle.py. Compression is proven by "
               "round trips, never by its bytes: each case's output goes back through the "
               "decompressor (back), and compress-oracle.py --outputs decompresses it with "
               "Python's zlib, gzip, bz2 and lzma (Zstandard: by the round trip and its own reader "
               "of the frame's header only)")


def write_file(folder, name, source, cases):
    path = os.path.join(COMPRESS, folder, "vectors", name)
    doc = {"source": source, "made": True, "cases": cases.cases}
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(json.dumps(doc, indent=1) + "\n")
    print(f"{os.path.relpath(path, OPS)}: {len(cases.cases)} cases, "
          f"{os.path.getsize(path):,} bytes")


def all_made():
    dd, dc = made_deflate_decompress(), made_deflate_compress()
    bd, bc = made_bzip2()
    xd, xc = made_xz()
    zd, zc = made_zstd()
    return [("deflate-decompress", dd, SOURCE_MADE), ("deflate-compress", dc, SOURCE_BACK),
            ("bzip2-decompress", bd, SOURCE_MADE), ("bzip2-compress", bc, SOURCE_BACK),
            ("xz-decompress", xd, SOURCE_MADE), ("xz-compress", xc, SOURCE_BACK),
            ("zstd-decompress", zd, SOURCE_MADE), ("zstd-compress", zc, SOURCE_BACK)]


# ---- the formats' own test files ---------------------------------------------------------------

SOURCE_STD = ("The formats' own test files, read as data (src-shared/ops/SOURCES.md): xz 5.8.4's "
              "tests/files, bzip2 1.0.8's sample1-3.bz2 and .ref, zstd 1.5.7's "
              "tests/golden-decompression, golden-decompression-errors and golden-compression. "
              "Every good file's expected output is Python's lzma or bz2 reading of it (Zstandard's "
              "this script's reader's); every bad file must fail with one of the op's errors, and "
              "Python refuses it too")


def standards(root):
    xzdir = glob.glob(os.path.join(root, "xz-*", "tests", "files"))[0]
    bzdir = glob.glob(os.path.join(root, "bzip2-*"))[0]
    zsdir = glob.glob(os.path.join(root, "zstd-*", "tests"))[0]
    xd = Cases("compress.xz.decompress")
    for f in sorted(os.listdir(xzdir)):
        if not (f.endswith(".xz") or f.endswith(".lzma") or f.endswith(".lz")):
            continue
        data = open(os.path.join(xzdir, f), "rb").read()
        fmt = "lzma" if f.endswith(".lzma") else "xz"
        try:
            want = xz_all(data, fmt)
        except (ValueError, lzma.LZMAError, EOFError):
            want = None
        if f.startswith("good-") and want is None and not f.endswith(".lz"):
            # Python 3.11's liblzma (xz 5.2) has no ARM64 or RISC-V filter: no oracle for it
            print(f"  xz {f}: Python's lzma can't read it: not a vector")
            continue
        name = f"xz tests/files: {f}"
        if want is None:
            xd.add(name, {"format": fmt}, data, error="*")
        else:
            xd.add(name, {"format": fmt}, data, out=want)
    bd = Cases("compress.bzip2.decompress")
    for k in (1, 2, 3):
        data = open(os.path.join(bzdir, f"sample{k}.bz2"), "rb").read()
        ref = open(os.path.join(bzdir, f"sample{k}.ref"), "rb").read()
        assert bz2.decompress(data) == ref
        bd.add(f"bzip2 sample{k}.bz2 (sample{k}.ref)", {}, data, out=ref)
    zd = Cases("compress.zstd.decompress")
    for f in sorted(glob.glob(os.path.join(zsdir, "golden-decompression", "*"))):
        data = open(f, "rb").read()
        try:
            want = zstd_read(data)
        except Unreadable as e:
            print(f"  zstd golden {os.path.basename(f)}: not read by this script ({e}): not a vector")
            continue
        zd.add(f"zstd golden-decompression: {os.path.basename(f)}", {}, data, out=want)
    for f in sorted(glob.glob(os.path.join(zsdir, "golden-decompression-errors", "*"))):
        data = open(f, "rb").read()
        zd.add(f"zstd golden-decompression-errors: {os.path.basename(f)}", {}, data, error="*")
    zc = Cases("compress.zstd.compress")
    for f in sorted(glob.glob(os.path.join(zsdir, "golden-compression", "*"))):
        name = os.path.basename(f)
        dest = os.path.join(COMPRESS, "zstd-compress", "vectors", "golden-" + name + ".bin")
        with open(f, "rb") as src, open(dest, "wb") as dst:
            dst.write(src.read())
        for level in (1, 3, 19):
            zc.cases.append({"name": f"zstd golden-compression: {name}, level {level}",
                             "params": {"level": level},
                             "in": {"in": {"file": "golden-" + name + ".bin"}},
                             "back": {"op": "compress.zstd.decompress", "params": {}}})
    write_file("xz-decompress", "standards.json", SOURCE_STD, xd)
    write_file("bzip2-decompress", "standards.json", SOURCE_STD, bd)
    write_file("zstd-decompress", "standards.json", SOURCE_STD, zd)
    write_file("zstd-compress", "standards.json", SOURCE_STD, zc)


# ---- the checks ------------------------------------------------------------------------------------

def check_files():
    """Every decompress case again: the expected output is Python's (or this script's reader's)"""
    bad = 0
    n = 0
    for folder in sorted(os.listdir(COMPRESS)):
        if not folder.endswith("-decompress"):
            continue
        vdir = os.path.join(COMPRESS, folder, "vectors")
        for vf in sorted(glob.glob(os.path.join(vdir, "*.json"))):
            doc = json.load(open(vf, encoding="utf-8"))
            for c in doc["cases"]:
                n += 1
                data = value(c["in"]["in"], vdir)
                fmt = c["params"].get("format", folder.split("-")[0])
                if folder.startswith("deflate"):
                    reader = lambda b: inflate_all(b, fmt)  # noqa: E731
                elif folder.startswith("bzip2"):
                    reader = bz2_all
                elif folder.startswith("xz"):
                    reader = lambda b: xz_all(b, fmt)  # noqa: E731
                else:
                    reader = zstd_read
                try:
                    got = reader(data)
                except Unreadable:
                    got = None
                except Exception:  # noqa: BLE001 - any refusal of Python's or this reader's
                    got = "error"
                if "out" in c:
                    want = c["out"]["out"]
                    ok = got != "error" and got is not None and (
                        hashlib.sha256(got).hexdigest() == want["sha256"] if "sha256" in want
                        else got.hex() == want["hex"])
                    # Most output: the expected bytes are Python's, the limit isn't Python's
                else:
                    key = c["error"] if isinstance(c["error"], str) else c["error"]["key"]
                    # Most output and zstd's window are the op's own limits, not the format's;
                    # zstd's own error files are errors its reader here can't always read
                    ok = got == "error" or key.endswith(".mostOutput") or key.endswith(".window") or (
                        got is None and "golden-decompression-errors" in c["name"])
                if not ok:
                    bad += 1
                    print(f"DIFFERENT {folder} / {os.path.basename(vf)} / {c['name']}")
    print(f"{n} decompress cases checked, {bad} different")
    return bad


def check_outputs(outdir):
    """The runner's compressed outputs (BM_COMPRESS_OUT): Python decompresses each to its input"""
    bad = n = 0
    sizes = []
    for folder in sorted(os.listdir(COMPRESS)):
        if not folder.endswith("-compress"):
            continue
        vdir = os.path.join(COMPRESS, folder, "vectors")
        op = json.load(open(os.path.join(COMPRESS, folder, "op.json"), encoding="utf-8"))["id"]
        for vf in sorted(glob.glob(os.path.join(vdir, "*.json"))):
            rel = os.path.relpath(vf, OPS).replace(os.sep, "/")
            doc = json.load(open(vf, encoding="utf-8"))
            for c in doc["cases"]:
                if "back" not in c:
                    continue
                n += 1
                label = f"{op} / {rel} / {c['name']}"
                path = os.path.join(outdir, "%016x.bin" % fnv(label))
                data = value(c["in"]["in"], vdir)
                if not os.path.exists(path):
                    bad += 1
                    print(f"MISSING {label}")
                    continue
                out = open(path, "rb").read()
                p = c["params"]
                why = ""
                try:
                    if folder.startswith("deflate"):
                        fmt = p.get("format", "gzip")
                        got = inflate_all(out, fmt)
                        if fmt == "gzip":
                            flags, mtime, xfl, os_ = out[3], out[4:8], out[8], out[9]
                            if flags != 0 or mtime != bytes(4) or os_ != 255:
                                why = f"gzip header flags {flags} mtime {mtime.hex()} os {os_}"
                    elif folder.startswith("bzip2"):
                        got = bz2.decompress(out)
                        if out[3] != 0x30 + p.get("blockSize", 9):
                            why = "block size"
                    elif folder.startswith("xz"):
                        fmt = p.get("format", "xz")
                        got = xz_all(out, fmt)
                        if fmt == "xz":
                            want_check = {"crc64": 4, "crc32": 1, "sha256": 10, "none": 0}[
                                p.get("check", "crc64")]
                            if out[7] != want_check:
                                why = f"check id {out[7]}"
                    else:
                        # No oracle: the frame's header (the magic, the checksum flag)
                        got = data if out[:4] == b"\x28\xb5\x2f\xfd" else None
                        if bool(out[4] & 4) != p.get("checksum", True):
                            why = "checksum flag"
                except Exception as e:  # noqa: BLE001
                    got, why = None, f"Python can't read it: {e}"
                if got != data or why:
                    bad += 1
                    print(f"DIFFERENT {label}: {why or 'not the input'}")
                sizes.append((op, c["name"], len(data), len(out)))
    for op, name, a, b in sizes:
        print(f"  {op:28} {name[:70]:70} {a:>10,} -> {b:>10,}")
    print(f"{n} compress outputs checked, {bad} different")
    return bad


def main():
    _xxh_self_test()
    args = sys.argv[1:]
    if "--write" in args:
        for folder, cases, source in all_made():
            write_file(folder, "made.json", source, cases)
        return 0
    if "--standards" in args:
        standards(args[args.index("--standards") + 1])
        return 0
    if "--outputs" in args:
        return 1 if check_outputs(args[args.index("--outputs") + 1]) else 0
    # The made files are what --write would write now, and every decompress case is Python's
    bad = 0
    for folder, cases, source in all_made():
        path = os.path.join(COMPRESS, folder, "vectors", "made.json")
        have = json.load(open(path, encoding="utf-8"))
        if have.get("cases") != json.loads(json.dumps(cases.cases)):
            bad += 1
            print(f"{folder}/vectors/made.json isn't what --write writes")
    bad += check_files()
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
