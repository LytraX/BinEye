#!/usr/bin/env python3
"""The image ops' oracle: an independent model of pictures in Python's standard library, that writes
the vectors of the ops under src-shared/ops/image and their examples.

  python -I -B scripts/bitsmixer/image-oracle.py --check     the hand-made rows, then the files
  python -I -B scripts/bitsmixer/image-oracle.py --write     writes the vectors and examples
  python -B scripts/bitsmixer/image-oracle.py --check --pillow
      compares the model of Channels with numpy's and Pillow's, where they're installed
  python -I -B scripts/bitsmixer/image-oracle.py --outputs <dir>
      reads the PNGs the runner kept (BM_COMPRESS_OUT=<dir>) and compares every pixel, and what kind
      of PNG each one is, with this model
  python -B scripts/bitsmixer/image-oracle.py --outputs <dir> --pillow
      the same with Pillow's reader as well, where it's installed
  python -I -B scripts/bitsmixer/image-oracle.py --outputs <dir> --write
      then writes each PNG's SHA-256 into its vector, once its pixels were the right ones. A new
      picture's vector has only zeros there until then, and fails

Nothing is taken from the engine. The image value's 64 bytes are written from ENGINE.md's table; a
pixel format is one function here that gives a row's pixels as (red, green, blue, alpha), checked
first against rows worked out by hand; a PNG is read as ISO/IEC 15948 says, its CRCs, filters and
zlib stream checked.
"""

import argparse
import hashlib
import json
from fractions import Fraction
from pathlib import Path
import struct
import sys
import zlib

ROOT = Path(__file__).resolve().parents[2]
OPS = ROOT / "src-shared" / "ops"
SOURCE = "scripts/bitsmixer/image-oracle.py"
INLINE_MAX = 1024
MAX_PIXELS = 100_000_000

GREY8, GREY16, GREY16BE, RGBA8, RGBA16, INDEX8 = 1, 2, 3, 4, 5, 6
BGRA8, RGB8, BGR8, RGB565, RGB555, GREY1 = 7, 8, 9, 10, 11, 12
BITS = {GREY8: 8, GREY16: 16, GREY16BE: 16, RGBA8: 32, RGBA16: 64, INDEX8: 8, BGRA8: 32, RGB8: 24,
        BGR8: 24, RGB565: 16, RGB555: 16, GREY1: 1}
BOTTOM_UP, OPAQUE, CLEAR = 1, 2, 4
# Make image's choices
FORMATS = {"bgra": BGRA8, "rgba": RGBA8, "bgr": BGR8, "rgb": RGB8, "rgb565": RGB565,
           "rgb555": RGB555, "grey8": GREY8, "grey16le": GREY16, "grey16be": GREY16BE,
           "grey1": GREY1}


# ---- pixels ----------------------------------------------------------------------------------------

def nearest(value, most, to=255):
    """value / most of `to`, to the nearest whole number"""
    return int(Fraction(value * to, most) + Fraction(1, 2))


def deep(fmt, row, width, palette, opaque):
    """A row's pixels as (r, g, b, a) and the most each channel counts to"""
    out = []
    if fmt == GREY1:
        bits = "".join(f"{b:08b}" for b in row)
        out = [(255 * int(bits[x]),) * 3 + (255,) for x in range(width)]
    elif fmt == GREY8:
        out = [(v, v, v, 255) for v in row[:width]]
    elif fmt in (GREY16, GREY16BE):
        order = "<" if fmt == GREY16 else ">"
        out = [(v, v, v, 65535) for v in struct.unpack(f"{order}{width}H", row[:width * 2])]
    elif fmt == INDEX8:
        out = [tuple(palette[v]) for v in row[:width]]
    elif fmt == RGBA16:
        words = struct.unpack(f"<{width * 4}H", row[:width * 8])
        out = [words[i:i + 3] + (65535 if opaque else words[i + 3],) for i in range(0, width * 4, 4)]
    elif fmt in (RGB565, RGB555):
        for v in struct.unpack(f"<{width}H", row[:width * 2]):
            if fmt == RGB565:
                out.append((nearest(v >> 11, 31), nearest(v >> 5 & 63, 63), nearest(v & 31, 31), 255))
            else:
                out.append((nearest(v >> 10 & 31, 31), nearest(v >> 5 & 31, 31), nearest(v & 31, 31),
                            255))
    else:
        order = {RGBA8: (0, 1, 2, 3), BGRA8: (2, 1, 0, 3), RGB8: (0, 1, 2), BGR8: (2, 1, 0)}[fmt]
        step = len(order)
        for i in range(0, width * step, step):
            px = tuple(row[i + k] for k in order)
            out.append(px[:3] + (px[3] if step == 4 and not opaque else 255,))
    return out, 65535 if fmt in (GREY16, GREY16BE, RGBA16) else 255


def packed(fmt, width):
    return -(-width * BITS[fmt] // 8)


class Image:
    """A picture and its value's bytes"""

    def __init__(self, fmt, width, height, pixels, row_bytes=None, flags=0, palette=(), left_out=0,
                 before=b"", between=b""):
        self.fmt, self.width, self.height, self.flags = fmt, width, height, flags
        self.row_bytes = row_bytes or packed(fmt, width)
        self.palette, self.pixels, self.before = list(palette), pixels, before
        colours = b"".join(bytes(c) for c in self.palette)
        self.first = len(before)
        self.body = before + pixels + between + colours
        self.trailer = self.words(
            palette=len(before) + len(pixels) + len(between) if colours else 0, left_out=left_out)
        self.value = self.body + self.trailer
        self.short = None  # the value as a vector says it, when it's long

    def words(self, magic=b"BMI1", version=1, fmt=None, flags=None, width=None, height=None,
              row_bytes=None, first=None, palette=0, colours=None, zero=0, left_out=0, end=0):
        def of(given, own):
            return own if given is None else given
        return struct.pack("<4sHBBIIQQQIIQQ", magic, version, of(fmt, self.fmt),
                           of(flags, self.flags), of(width, self.width), of(height, self.height),
                           of(row_bytes, self.row_bytes), of(first, self.first), palette,
                           of(colours, len(self.palette)), zero, left_out, end)

    def rows(self):
        """Every row's pixels, the top one first, and the most a channel counts to"""
        out, most = [], 255
        for y in range(self.height):
            line = self.height - 1 - y if self.flags & BOTTOM_UP else y
            row = self.pixels[line * self.row_bytes:][:packed(self.fmt, self.width)]
            px, most = deep(self.fmt, row, self.width, self.palette, self.flags & OPAQUE)
            out.append(px)
        return out, most

    def rgba8(self):
        rows, most = self.rows()
        if most == 255:
            return rows
        return [[tuple(nearest(c, most) for c in px) for px in row] for row in rows]


# ---- rows worked out by hand -----------------------------------------------------------------------

# (format, a row's bytes, width, palette, flags, its pixels as RGBA 8). RGB565's F800 is all red and
# 07E0 all green; 8410 is 16 of 31, 32 of 63 and 16 of 31: 131.6, 129.5 and 131.6 of 255.
BY_HAND = [
    (BGRA8, "030201FF 0A141E28", 2, (), 0, [(1, 2, 3, 255), (30, 20, 10, 40)]),
    (BGRA8, "03020100", 1, (), OPAQUE, [(1, 2, 3, 255)]),
    (RGBA8, "01020300 C0A08060", 2, (), 0, [(1, 2, 3, 0), (192, 160, 128, 96)]),
    (RGB8, "010203 0A0B0C", 2, (), 0, [(1, 2, 3, 255), (10, 11, 12, 255)]),
    (BGR8, "010203 0A0B0C", 2, (), 0, [(3, 2, 1, 255), (12, 11, 10, 255)]),
    (RGB565, "00F8 E007 1F00 1084", 4, (), 0,
     [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255), (132, 130, 132, 255)]),
    (RGB555, "007C E003 1F00 0080 1042", 5, (), 0,
     [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255), (0, 0, 0, 255), (132, 132, 132, 255)]),
    (GREY8, "00 7F FF", 3, (), 0, [(0, 0, 0, 255), (127, 127, 127, 255), (255, 255, 255, 255)]),
    # 0x0080 is 0.498 of 255 in 65535, 0x0081 is 0.502
    (GREY16, "8000 8100 FFFF", 3, (), 0, [(0, 0, 0, 255), (1, 1, 1, 255), (255, 255, 255, 255)]),
    (GREY16BE, "0080 0081 8000", 3, (), 0, [(0, 0, 0, 255), (1, 1, 1, 255), (128, 128, 128, 255)]),
    (GREY1, "A0 80", 9, (), 0, [(v, v, v, 255) for v in (255, 0, 255, 0, 0, 0, 0, 0, 255)]),
    (INDEX8, "01 00", 2, ((9, 8, 7, 6), (1, 2, 3, 255)), 0, [(1, 2, 3, 255), (9, 8, 7, 6)]),
    (RGBA16, "0100 0080 FFFF 8180", 1, (), 0, [(0, 128, 255, 128)]),
]


def check_by_hand():
    for fmt, row, width, palette, flags, want in BY_HAND:
        got = Image(fmt, width, 1, bytes.fromhex(row), flags=flags, palette=palette).rgba8()
        assert got == [want], (fmt, got, want)
    return len(BY_HAND)


# ---- made pictures --------------------------------------------------------------------------------

def random_bytes(size, seed):
    """The vectors' `random` pattern: xorshift64* from the seed"""
    out, mask = bytearray(), 2 ** 64 - 1
    x = (seed * 0x9E3779B97F4A7C15 + 1) & mask
    while len(out) < size:
        x ^= x >> 12
        x = (x ^ x << 25) & mask
        x ^= x >> 27
        out += struct.pack("<Q", x * 0x2545F4914F6CDD1D & mask)
    return bytes(out[:size])


def picture(fmt, width, height, row_bytes=None, seed=1, whole=True, **more):
    """Noise in the format; the padding after a row is noise too, so that a reader that takes it for
    pixels is found out"""
    row_bytes = row_bytes or packed(fmt, width)
    n = row_bytes * height
    if not whole:
        n -= row_bytes - packed(fmt, width)
    data = random_bytes(n, seed)
    if fmt == INDEX8:
        data = bytes(b % len(more["palette"]) for b in data)
    image = Image(fmt, width, height, data, row_bytes, **more)
    if n > INLINE_MAX and image.value == data + image.trailer:
        image.short = {"concat": [{"generate": {"pattern": "random", "size": n, "seed": seed}},
                                  {"hex": image.trailer.hex()}]}
    return image


COLOURS = [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 128), (16, 32, 48, 0), (250, 251, 252, 255)]


def pictures():
    """Every format, at the sizes where a reader goes wrong"""
    out = []
    for name, fmt in [*FORMATS.items(), ("rgba16", RGBA16), ("index8", INDEX8)]:
        more = {"palette": COLOURS} if fmt == INDEX8 else {}
        for w, h, pad, flags in ((1, 1, 0, 0), (1, 5, 3, 0), (7, 3, 0, BOTTOM_UP), (9, 4, 5, 0),
                                 (16, 1, 0, 0), (13, 6, 7, BOTTOM_UP)):
            words = [f"{name}, {w} × {h}"]
            if pad:
                words.append(f"{pad} bytes after each row")
            if flags:
                words.append("bottom row first")
            out.append((", ".join(words), picture(fmt, w, h, packed(fmt, w) + pad, w * h, flags=flags,
                                                  **more)))
        if fmt in (RGBA8, BGRA8, RGBA16):
            out.append((f"{name}, 6 × 5, alpha ignored", picture(fmt, 6, 5, seed=3, flags=OPAQUE)))
    out.append(("a last row without its padding", picture(BGR8, 3, 3, 12, 9, whole=False)))
    out.append(("a last row without its padding, bottom row first",
                picture(BGR8, 3, 3, 12, 9, whole=False, flags=BOTTOM_UP)))
    out.append(("rows that begin after other bytes", picture(RGB565, 5, 4, 12, 4, before=b"header!")))
    out.append(("rows after other bytes and a palette after more",
                picture(INDEX8, 5, 4, 6, 4, palette=COLOURS, before=b"GIF", between=b"\0\1\2")))
    out.append(("256 colours", Image(INDEX8, 16, 16, bytes(range(256)),
                                     palette=[(i, 255 - i, i // 2, 255) for i in range(256)])))
    out.append(("one colour, transparent", Image(INDEX8, 3, 2, bytes(6), palette=[(1, 2, 3, 0)])))
    return out


# ---- PNG (ISO/IEC 15948) --------------------------------------------------------------------------

def read_png(blob):
    """The facts and the pixels of a PNG that isn't interlaced: (width, height, depth, colour, rows,
    palette), a pixel its samples as stored"""
    assert blob[:8] == b"\x89PNG\r\n\x1a\n", "the signature"
    at, chunks = 8, []
    while at < len(blob):
        n, kind = struct.unpack(">I4s", blob[at:at + 8])
        data = blob[at + 8:at + 8 + n]
        assert len(data) == n, "a chunk cut short"
        assert struct.unpack(">I", blob[at + 8 + n:at + 12 + n])[0] == zlib.crc32(kind + data), kind
        chunks.append((kind.decode(), data))
        at += 12 + n
    kinds = [k for k, _ in chunks]
    order = [k for i, k in enumerate(kinds) if i == 0 or kinds[i - 1] != k]
    assert order in (["IHDR", "IDAT", "IEND"], ["IHDR", "PLTE", "IDAT", "IEND"],
                     ["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]), order
    by = dict(chunks)
    width, height, depth, colour, method, filters, interlace = struct.unpack(">IIBBBBB", by["IHDR"])
    assert (method, filters, interlace) == (0, 0, 0)
    channels = {0: 1, 2: 3, 3: 1, 6: 4}[colour]
    line = -(-width * channels * depth // 8)
    step = max(1, channels * depth // 8)
    unpacked = zlib.decompressobj()
    raw = unpacked.decompress(b"".join(d for k, d in chunks if k == "IDAT")) + unpacked.flush()
    assert unpacked.eof and not unpacked.unused_data and len(raw) == height * (line + 1)
    palette = None
    if colour == 3:
        plte, trns = by["PLTE"], by.get("tRNS", b"")
        palette = [tuple(plte[i:i + 3]) + (trns[i // 3] if i // 3 < len(trns) else 255,)
                   for i in range(0, len(plte), 3)]
    rows, above = [], bytes(line)
    for y in range(height):
        kind, cur = raw[y * (line + 1)], bytearray(raw[y * (line + 1) + 1:(y + 1) * (line + 1)])
        for i in range(line):
            a = cur[i - step] if i >= step else 0
            b = above[i]
            c = above[i - step] if i >= step else 0
            if kind == 1:
                cur[i] = (cur[i] + a) & 255
            elif kind == 2:
                cur[i] = (cur[i] + b) & 255
            elif kind == 3:
                cur[i] = (cur[i] + (a + b) // 2) & 255
            elif kind == 4:
                p = a + b - c
                cur[i] = (cur[i] + min((a, b, c), key=lambda v: abs(p - v))) & 255
            else:
                assert kind == 0
        above = bytes(cur)
        if depth == 16:
            samples = struct.unpack(f">{line // 2}H", above)
        elif depth == 8:
            samples = tuple(above)
        else:
            assert depth == 1 and channels == 1
            samples = tuple(int(b) for b in "".join(f"{v:08b}" for v in above)[:width])
        rows.append([samples[i:i + channels] for i in range(0, width * channels, channels)])
    return width, height, depth, colour, rows, palette


def write_png(image):
    """A small picture's PNG as the op writes it: each row by the filter with the least sum of signed
    bytes (section 12.7), Python's zlib at level 4"""
    rows = image.rows()[0]
    if image.fmt == GREY1:
        depth, colour = 1, 0
        lines = [int("".join(str(px[0] // 255) for px in row).ljust(-(-len(row) // 8) * 8, "0"),
                     2).to_bytes(-(-len(row) // 8), "big") for row in rows]
        raw = b"".join(b"\0" + line for line in lines)
    else:
        depth, colour, raw, above = 8, 2, b"", bytes(image.width * 3)
        for row in rows:
            line, tried = bytes(c for px in row for c in px[:3]), []
            for kind in range(5):
                cur = bytearray()
                for i, v in enumerate(line):
                    a, b, c = (line[i - 3], above[i], above[i - 3]) if i > 2 else (0, above[i], 0)
                    p = a + b - c
                    guess = (0, a, b, (a + b) // 2, min((a, b, c), key=lambda q: abs(p - q)))[kind]
                    cur.append((v - guess) & 255)
                tried.append((sum(v if v < 128 else 256 - v for v in cur), kind, bytes(cur)))
            _, kind, cur = min(tried)
            raw, above = raw + bytes([kind]) + cur, line
    out = b"\x89PNG\r\n\x1a\n"
    for kind, data in ((b"IHDR", struct.pack(">IIBBBBB", image.width, image.height, depth, colour, 0,
                                             0, 0)), (b"IDAT", zlib.compress(raw, 4)), (b"IEND", b"")):
        out += struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return out


# The least PNG that holds a format: (bit depth, colour type)
PNG_KIND = {GREY1: (1, 0), GREY8: (8, 0), GREY16: (16, 0), GREY16BE: (16, 0), INDEX8: (8, 3),
            RGB8: (8, 2), BGR8: (8, 2), RGB565: (8, 2), RGB555: (8, 2)}


def check_png(name, image, blob):
    width, height, depth, colour, rows, palette = read_png(blob)
    want = PNG_KIND.get(image.fmt)
    if not want:
        want = (16 if image.fmt == RGBA16 else 8, 2 if image.flags & OPAQUE else 6)
    if (width, height, depth, colour) != (image.width, image.height, *want):
        sys.exit(f"DIFFERENT {name}: {(width, height, depth, colour)}, not {want}")
    if palette is not None and palette != [tuple(c) for c in image.palette]:
        sys.exit(f"DIFFERENT {name}: the palette")
    full = 2 ** depth - 1
    expected, most = image.rows()
    for y, row in enumerate(rows):
        for x, px in enumerate(row):
            if colour == 3:
                got = palette[px[0]]
            else:
                got = (px * 3 if len(px) == 1 else px[:3]) + ((px[3],) if len(px) == 4 else (full,))
                got = tuple(v * most // full for v in got)
            if got != tuple(expected[y][x]):
                sys.exit(f"DIFFERENT {name}: pixel {x}, {y}: {got}, not {expected[y][x]}")


def check_pillow(name, image, blob):
    from io import BytesIO
    from PIL import Image as Pillow
    png = Pillow.open(BytesIO(blob))
    png.load()
    assert png.size == (image.width, image.height), name
    if png.mode in ("I", "I;16"):
        got = list(png.getdata())
        want = [px[0] for row in image.rows()[0] for px in row]
    elif image.fmt == RGBA16:
        return False  # Pillow reads 16-bit colour as 8, by its own rule
    else:
        got = list(png.convert("RGBA").getdata())
        want = [tuple(px) for row in image.rgba8() for px in row]
    if got != want:
        sys.exit(f"DIFFERENT {name}: Pillow's pixels")
    return True


# ---- the vectors ----------------------------------------------------------------------------------

def out_of(data):
    return {"hex": data.hex()} if len(data) <= INLINE_MAX else \
        {"sha256": hashlib.sha256(data).hexdigest()}


def make_case(name, data, image, params):
    return {"name": name, "params": params, "in": {"in": {"hex": data.hex()}},
            "out": {"image": out_of(image.value)}}


def make_error(name, data, params, key, **values):
    return {"name": name, "params": params, "in": {"in": data if isinstance(data, dict)
                                                   else {"hex": data.hex()}},
            "error": {"key": f"image.raw.make.errors.{key}",
                      "values": {k: str(v) for k, v in values.items()}}}


def make_cases():
    out = []
    for fmt_name, fmt in FORMATS.items():
        for w, h, pad, flags in ((1, 1, 0, 0), (7, 3, 0, BOTTOM_UP), (9, 4, 5, 0)):
            image = picture(fmt, w, h, packed(fmt, w) + pad, w, flags=flags)
            params = {"format": fmt_name, "width": w}
            if pad:
                params |= {"stride": "fixed", "rowBytes": image.row_bytes}
            if flags:
                params["bottomUp"] = True
            out.append(make_case(f"{fmt_name}, {w} pixels a row, {h} rows from the length",
                                 image.pixels, image, params))
    # Bitmap rows are padded to 4 bytes: 5 pixels of 3 bytes are 15, and 9 of 1 bit are 2
    for fmt_name, w, row in (("bgr", 5, 16), ("bgr", 4, 12), ("grey1", 9, 4), ("grey8", 1, 4),
                             ("rgb565", 3, 8), ("rgba", 3, 12)):
        image = picture(FORMATS[fmt_name], w, 3, row, 5)
        out.append(make_case(f"{fmt_name}, {w} pixels in rows padded to 4 bytes", image.pixels, image,
                             {"format": fmt_name, "width": w, "stride": "four"}))
    data = random_bytes(24, 6)
    for fmt_name in ("bgra", "rgba"):
        image = Image(FORMATS[fmt_name], 2, 3, data, flags=OPAQUE)
        out.append(make_case(f"{fmt_name}, alpha ignored", data, image,
                             {"format": fmt_name, "width": 2, "alpha": False}))
    image = Image(RGB8, 2, 4, data)
    out.append(make_case("alpha off says nothing about a format without a fourth byte", data, image,
                         {"format": "rgb", "width": 2, "alpha": False}))
    image = Image(BGRA8, 2, 2, data[:16], left_out=8)
    out.append(make_case("fewer rows than the bytes hold: the bytes after them", data, image,
                         {"width": 2, "height": "fixed", "rows": 2}))
    image = Image(BGRA8, 4, 1, data[:16], left_out=8)
    out.append(make_case("half a row after the last whole one", data, image, {"width": 4}))
    short = picture(BGR8, 3, 3, 12, 9, whole=False)
    for height in ({}, {"height": "fixed", "rows": 3}):
        out.append(make_case("the last row without its padding" + (", 3 rows given" if height else ""),
                             short.pixels, short,
                             {"format": "bgr", "width": 3, "stride": "four", **height}))
    image = Image(BGR8, 3, 2, short.pixels[:24], 12, left_out=8)
    out.append(make_case("a last row one byte too short is left out", short.pixels[:32], image,
                         {"format": "bgr", "width": 3, "stride": "four"}))
    big = {"generate": {"pattern": "counter", "size": 1_000_000}}
    out.append(make_error("too few bytes for the height", big,
                          {"width": 640, "height": "fixed", "rows": 480}, "tooFew", needed=1228800, size=1000000))
    out.append(make_error("one byte too few", data[:23], {"width": 2, "height": "fixed", "rows": 3},
                          "tooFew", needed=24, size=23))
    out.append(make_error("less than a row", data, {"width": 7}, "noRow", needed=28, size=24))
    out.append(make_error("no bytes", b"", {}, "noRow", needed=1024, size=0))
    out.append(make_error("a row size under a row's pixels", data,
                          {"width": 3, "stride": "fixed", "rowBytes": 11}, "shortRow", needed=12, rowBytes=11))
    out.append(make_error("one row more than 100 megapixels", data,
                          {"width": 10_000, "height": "fixed", "rows": 10_001}, "tooLarge",
                          width=10000, height=10001, max=100))
    out.append(make_error("the widest and the tallest", data,
                          {"width": MAX_PIXELS, "height": "fixed", "rows": MAX_PIXELS}, "tooLarge",
                          width=MAX_PIXELS, height=MAX_PIXELS, max=100))
    out.append(make_error("100 megapixels, and the bytes aren't there", data,
                          {"width": 10_000, "height": "fixed", "rows": 10_000}, "tooFew", needed=400_000_000, size=24))
    return out


def lying():
    """Trailers that don't say the truth: each is refused by every op that reads an image"""
    good = Image(RGB565, 4, 3, random_bytes(24, 1))
    index = Image(INDEX8, 4, 3, bytes(12), palette=COLOURS)
    top = 2 ** 64 - 1
    out = [("no bytes", b""), ("63 bytes", good.value[-63:]), ("a list's trailer", None),
           ("a byte missing", good.value[1:])]
    for name, more in (("another magic", {"magic": b"BML1"}), ("a later version", {"version": 2}),
                       ("version 0", {"version": 0}), ("format 0", {"fmt": 0}),
                       ("format 13", {"fmt": 13}), ("a flag of a later version", {"flags": 8}),
                       ("no width", {"width": 0}), ("no height", {"height": 0}),
                       ("a pixel too wide", {"width": 5}), ("a row too many", {"height": 4}),
                       ("the most of everything", {"width": 2 ** 32 - 1, "height": 2 ** 32 - 1}),
                       ("no bytes a row", {"row_bytes": 0}),
                       ("rows that overlap", {"row_bytes": 7}), ("rows past the end", {"row_bytes": 9}),
                       ("the most bytes a row", {"row_bytes": top}),
                       ("rows that begin past the end", {"first": 25}),
                       ("the last offset there is", {"first": top}),
                       ("a palette without indexes", {"palette": 1, "colours": 1}),
                       ("a word that is always 0", {"zero": 1}), ("the last word", {"end": 1})):
        out.append((name, good.body + good.words(**more)))
    for name, more in (("no palette", {"colours": 0}), ("257 colours", {"colours": 257}),
                       ("the most colours", {"colours": 2 ** 32 - 1}),
                       ("a colour past the end", {"colours": 6}), ("a palette past the end", {}),
                       ("the last palette offset", {})):
        at = {"a palette past the end": 33, "the last palette offset": top}.get(name, 12)
        out.append((name, index.body + index.words(palette=at, **more)))
    out[2] = (out[2][0], good.body + b"BML1" + bytes(60))
    return out


INVALID = {"key": "engine.errors.imageInvalid"}


def image_in(image):
    """An image, or bytes that say they're one"""
    value = image if isinstance(image, bytes) else image.value
    short = None if isinstance(image, bytes) else image.short
    return {"in": {"in": short or {"hex": value.hex()}}, "types": {"in": "image"}}


def refusals(some=None):
    return [{"name": f"refused: {name}", **image_in(value), "error": INVALID}
            for name, value in lying() if some is None or name in some]


def index_error():
    data = bytes([0, 1, 2, 3, 4, 0, 1, 5, 2])
    return {"name": "a colour the palette doesn't have",
            **image_in(Image(INDEX8, 3, 3, data, palette=COLOURS)),
            "error": {"key": "engine.errors.imageIndex", "values": {"x": "1", "y": "2", "index": "5",
                                                      "colours": "5", "last": "4"}}}


def bytes_cases():
    out = []
    for name, image in pictures():
        out.append({"name": name, **image_in(image), "out": {"out": out_of(image.pixels)}})
    return out + refusals()


def spilled():
    """9.6 MB of rows, most of it padding: with BUDGET they're read back from the disk"""
    return picture(BGRA8, 500, 600, 16001, flags=BOTTOM_UP)


BUDGET = 4 << 20


SPILLED = "9.6 MB on the disk"
PNG_VECTORS = "image/encode/vectors/png.json"


def png_hashes():
    """Each picture's PNG as its vector has it: written by --outputs --write"""
    path = OPS / PNG_VECTORS
    cases = json.loads(path.read_text(encoding="utf-8"))["cases"] if path.exists() else []
    return {c["name"]: c["out"]["out"]["sha256"] for c in cases if "out" in c}


def encode_cases(hashes):
    out = []
    for name, image in [*pictures(), (SPILLED, spilled())]:
        out.append({"name": name, **image_in(image), **({"budget": BUDGET} if name == SPILLED else {}),
                    "keep": True, "out": {"out": {"sha256": hashes.get(name, "0" * 64)}}})
    return out + [index_error()] + refusals()


def fit(image, side=2048):
    k = -(-max(image.width, image.height) // side)
    rows, out = image.rgba8(), []
    flags = 0 if any(px[3] for row in image.rows()[0] for px in row) else CLEAR
    if k == 1:  # as it is, the colour of a pixel nobody sees too
        return Image(RGBA8, image.width, image.height, bytes(c for r in rows for p in r for c in p),
                     flags=flags).value
    for top in range(0, image.height, k):
        for left in range(0, image.width, k):
            block = [px for row in rows[top:top + k] for px in row[left:left + k]]
            alpha = sum(px[3] for px in block)
            for c in range(3):
                out.append(nearest(sum(px[c] * px[3] for px in block), alpha, 1) if alpha else 0)
            out.append(nearest(alpha, len(block), 1))
    return Image(RGBA8, -(-image.width // k), -(-image.height // k), bytes(out), flags=flags).value


def plain(image, side=2048):
    """Fit's second output: the means of the colours without their alpha, where the first weighs them"""
    k = -(-max(image.width, image.height) // side)
    if k == 1 or not (image.fmt == INDEX8 or
                      image.fmt in (RGBA8, BGRA8, RGBA16) and not image.flags & OPAQUE):
        return b""
    rows, out = image.rgba8(), []
    for top in range(0, image.height, k):
        for left in range(0, image.width, k):
            block = [px for row in rows[top:top + k] for px in row[left:left + k]]
            out += [nearest(sum(px[c] for px in block), len(block), 1) for c in range(3)]
    return bytes(out)


# ---- Channels --------------------------------------------------------------------------------------

SWITCHES = ["".join(c for i, c in enumerate("rgba") if on >> (3 - i) & 1) or "none"
            for on in range(15, -1, -1)]


def channels(image, on, as_grey=True):
    """The picture with these channels on ("rgba" to "none"), as its value"""
    on = "" if on == "none" else on
    one = len(on) == 1 and as_grey
    grey = image.fmt in (GREY1, GREY8, GREY16, GREY16BE)
    can_hide = image.fmt == INDEX8 or image.fmt in (RGBA8, BGRA8, RGBA16) and not image.flags & OPAQUE
    if on == "rgba" or on == "rgb" and not can_hide or one and grey and on != "a":
        return image.value
    rows, most = image.rows()
    word = "<%dH" if most == 65535 else "%dB"

    def packed_as(fmt, rows):
        return Image(fmt, image.width, image.height,
                     b"".join(struct.pack(word % len(row), *row) for row in rows)).value
    if one:
        return packed_as(GREY16 if most == 65535 else GREY8,
                         [[px["rgba".index(on)] for px in row] for row in rows])
    off = (0, 0, 0, most)
    return packed_as(RGBA16 if most == 65535 else RGBA8,
                     [[v if c in on else off[i] for px in row for i, (c, v) in enumerate(zip("rgba", px))]
                      for row in rows])


# (what, format, the rows' bytes, width, height, bytes a row, palette, flags, the channels on,
# As grey, the result's format and its bytes)
CHANNELS_BY_HAND = [
    ("what alpha 0 hides", RGBA8, "11223300 445566FF", 2, 1, 8, (), 0, "rgb", True,
     RGBA8, "112233FF 445566FF"),
    ("no green", BGRA8, "03020180", 1, 1, 4, (), 0, "rba", True, RGBA8, "01000380"),
    ("blue as grey", BGRA8, "03020180 0A0B0C00", 2, 1, 8, (), 0, "b", True, GREY8, "03 0A"),
    ("blue in its colour, its alpha off", BGRA8, "03020180", 1, 1, 4, (), 0, "b", False,
     RGBA8, "000003FF"),
    ("alpha as grey", RGBA8, "01020304 05060708", 1, 2, 4, (), 0, "a", True, GREY8, "04 08"),
    ("alpha alone is black", RGBA8, "01020304", 1, 1, 4, (), 0, "a", False, RGBA8, "00000004"),
    ("none on", RGBA8, "01020304", 1, 1, 4, (), 0, "none", True, RGBA8, "000000FF"),
    ("16 bits, only the low byte differs", RGBA16, "0100 0200 0300 0400", 1, 1, 8, (), 0, "gba", True,
     RGBA16, "0000 0200 0300 0400"),
    ("16 bits, alpha off", RGBA16, "0100 0200 0300 0400", 1, 1, 8, (), 0, "rgb", True,
     RGBA16, "0100 0200 0300 FFFF"),
    ("16 bits, green as grey", RGBA16, "0100 0201 0300 0400", 1, 1, 8, (), 0, "g", True,
     GREY16, "0201"),
    ("grey without green", GREY8, "07 F0", 2, 1, 2, (), 0, "rba", True, RGBA8, "070007FF F000F0FF"),
    ("grey of 16 bits, high byte first, without red", GREY16BE, "1234", 1, 1, 2, (), 0, "gba", True,
     RGBA16, "0000 3412 3412 FFFF"),
    ("a grey picture's alpha", GREY8, "07 F0", 2, 1, 2, (), 0, "a", True, GREY8, "FF FF"),
    ("a palette's alpha", INDEX8, "01 00 01", 3, 1, 3, ((9, 8, 7, 6), (5, 4, 3, 2)), 0, "a", True,
     GREY8, "02 06 02"),
    ("a palette without alpha", INDEX8, "01 00", 1, 2, 1, ((9, 8, 7, 6), (5, 4, 3, 2)), 0, "rgb", True,
     RGBA8, "050403FF 090807FF"),
    ("bottom row first, padded", BGRA8, "01020304 AAAAAAAA 05060708", 1, 2, 8, (), BOTTOM_UP, "ra",
     True, RGBA8, "07000008 03000004"),
]


def channels_by_hand():
    out = []
    for name, fmt, data, w, h, row_bytes, palette, flags, on, as_grey, got_fmt, got in CHANNELS_BY_HAND:
        image = Image(fmt, w, h, bytes.fromhex(data), row_bytes, flags, palette)
        want = Image(got_fmt, w, h, bytes.fromhex(got)).value
        assert channels(image, on, as_grey) == want, name
        out.append((name, image, on, as_grey, want))
    return out


def channels_case(name, image, on, as_grey, want=None):
    return {"name": name, "params": {"channels": on, "asGrey": as_grey}, **image_in(image),
            "out": {"out": out_of(want or channels(image, on, as_grey))}}


def low_bytes():
    """RGBA of 16 bits whose values differ in the low byte only"""
    return Image(RGBA16, 5, 2, b"".join(struct.pack("<4H", *(0x8000 + 4 * i + c for c in range(4)))
                                        for i in range(10)))


def switched():
    """The pictures every one of the switches is tried on: each format, 1 pixel wide and 3"""
    out = []
    for fmt_name, fmt in [*FORMATS.items(), ("rgba16", RGBA16), ("index8", INDEX8)]:
        more = {"palette": COLOURS} if fmt == INDEX8 else {}
        out.append((f"{fmt_name}, 1 × 3", picture(fmt, 1, 3, seed=fmt, **more)))
        out.append((f"{fmt_name}, 3 × 2 padded, bottom row first",
                    picture(fmt, 3, 2, packed(fmt, 3) + 5, fmt + 20, flags=BOTTOM_UP, **more)))
    for fmt_name, fmt in (("bgra", BGRA8), ("rgba", RGBA8), ("rgba16", RGBA16)):
        out.append((f"{fmt_name}, 3 × 1, the fourth channel ignored",
                    picture(fmt, 3, 1, seed=5, flags=OPAQUE)))
    out.append(("16 bits that differ in the low byte", low_bytes()))
    return out


def channels_cases():
    out = [channels_case(f"by hand: {name}", image, on, as_grey, want)
           for name, image, on, as_grey, want in channels_by_hand()]
    for name, image in switched():
        for on in SWITCHES:
            for as_grey in (True, False):
                words = f"{name}, {on}" + ("" if as_grey else ", not as grey")
                out.append(channels_case(words, image, on, as_grey))
    for i, (name, image) in enumerate(pictures()):
        out.append(channels_case(name, image, SWITCHES[1 + i % 15], i % 4 != 3))
    for on, budget in (("gb", BUDGET), ("a", BUDGET), ("rgba", None)):
        case = channels_case(f"{SPILLED}, {on}", spilled(), on, True)
        out.append({**case, **({"budget": budget} if budget else {})})
    wrong = index_error()
    out.append({**wrong, "params": {"channels": "rgb"}})
    out.append({**wrong, "name": "a colour the palette doesn't have, as grey",
                "params": {"channels": "a"}})
    return out + refusals() + [{**r, "name": f"{r['name']}, red off", "params": {"channels": "gba"}}
                               for r in refusals()]


def check_others():
    """The model of Channels against numpy (16 bits, and the layouts it can name) and Pillow"""
    import numpy
    from PIL import Image as Pillow
    by_numpy = by_pillow = 0
    for name, image in [*switched(), *pictures()]:
        opaque = image.flags & OPAQUE
        h, w, fmt = image.height, image.width, image.fmt
        way = -1 if image.flags & BOTTOM_UP else 1
        kinds = {RGBA16: ("<u2", 4, (0, 1, 2, 3)), GREY16: ("<u2", 1, (0, 0, 0)),
                 GREY16BE: (">u2", 1, (0, 0, 0)), RGBA8: ("u1", 4, (0, 1, 2, 3)),
                 BGRA8: ("u1", 4, (2, 1, 0, 3)), RGB8: ("u1", 3, (0, 1, 2)), BGR8: ("u1", 3, (2, 1, 0)),
                 GREY8: ("u1", 1, (0, 0, 0)), INDEX8: ("u1", 1, (0,))}
        rows = numpy.frombuffer(image.pixels + bytes(image.row_bytes), "u1")[:image.row_bytes * h]
        rows = rows.reshape(h, image.row_bytes)[::way]
        arrays = {}
        if fmt in kinds:
            kind, each, order = kinds[fmt]
            px = rows[:, :packed(fmt, w)].copy().view(kind).reshape(h, w, each)[:, :, order]
            if fmt == INDEX8:
                px = numpy.array(image.palette, "u1")[px[:, :, 0]]
            most = 65535 if kind[1:] == "u2" else 255
            if px.shape[2] == 3 or opaque:
                px = numpy.dstack([px[:, :, :3], numpy.full((h, w), most, px.dtype)])
            arrays["numpy"] = px.astype("<u2" if most == 65535 else "u1")
        raw = {RGBA8: ("RGBA", "RGBA"), BGRA8: ("RGBA", "BGRA"), RGB8: ("RGB", "RGB"),
               BGR8: ("RGB", "BGR"), GREY8: ("L", "L"), GREY1: ("1", "1")}
        if fmt in raw and not opaque and not image.before:
            whole = image.pixels + bytes(image.row_bytes * h - len(image.pixels))
            arrays["Pillow"] = Pillow.frombytes(raw[fmt][0], (w, h), whole, "raw", raw[fmt][1],
                                                image.row_bytes, way).convert("RGBA")
        for who, px in arrays.items():
            for on in SWITCHES:
                for as_grey in (True, False):
                    value = channels(image, on, as_grey)
                    if value == image.value:
                        continue
                    got = value[:-64]
                    kept = "" if on == "none" else on
                    if who == "numpy":
                        made = numpy.zeros_like(px)
                        made[:, :, 3] = numpy.iinfo(px.dtype).max
                        for i, c in enumerate("rgba"):
                            if c in kept:
                                made[:, :, i] = px[:, :, i]
                        want = made
                        if len(kept) == 1 and as_grey:
                            want = px[:, :, "rgba".index(kept)]
                        want = want.tobytes()
                        by_numpy += 1
                    else:
                        bands = px.split()
                        if len(kept) == 1 and as_grey:
                            want = px.getchannel(kept.upper()).tobytes()
                        else:
                            want = Pillow.merge("RGBA", [
                                band if c in kept else Pillow.new("L", (w, h), 255 if c == "a" else 0)
                                for c, band in zip("rgba", bands)]).tobytes()
                        by_pillow += 1
                    assert got == want, (who, name, on, as_grey)
    print(f"Channels: {by_numpy} results the same with numpy, {by_pillow} with Pillow")


def tiles(image, side=256):
    rows, out = image.rgba8(), bytearray()
    for top in range(0, image.height, side):
        for left in range(0, image.width, side):
            for y in range(top, top + side):
                line = [c for px in rows[y][left:left + side] for c in px] if y < image.height else []
                out += bytes(line) + bytes(side * 4 - len(line))
    return bytes(out)


# One, two and more pixels in one, and what's left at the right and at the bottom
LARGE = [("2,048 pixels: as it is", GREY1, 2048, 2, 0), ("2,049 pixels: halved", GREY1, 2049, 3, 0),
         ("4,097 pixels: a third", RGB8, 4097, 4, 0), ("tall, bottom row first", GREY1, 2, 5000, 1),
         ("alpha weighs the colours", RGBA8, 2050, 5, 0),
         ("alpha ignored", BGRA8, 2050, 3, OPAQUE), ("16 bits", RGBA16, 2100, 3, 0)]


def fit_out(image):
    return {"out": out_of(fit(image)), "plain": out_of(plain(image))}


def fit_cases():
    out = []
    for name, image in pictures():
        out.append({"name": name, **image_in(image), "out": fit_out(image)})
    for name, fmt, w, h, flags in LARGE:
        image = picture(fmt, w, h, seed=h, flags=flags)
        out.append({"name": name, **image_in(image), "out": fit_out(image)})
    clear = Image(RGBA8, 2050, 2, (b"\xff\x00\x00\x00" + b"\x00\x00\xff\x02") * 2050)
    out.append({"name": "a hidden colour doesn't tint its neighbour", **image_in(clear),
                "out": fit_out(clear)})
    hidden = Image(INDEX8, 2050, 2, bytes([1, 2, 0]) * 1366 + b"\1\2",
                   palette=[(200, 100, 50, 255), (10, 20, 30, 0), (40, 60, 80, 0)])
    out.append({"name": "a palette's hidden colours", **image_in(hidden), "out": fit_out(hidden)})
    def clear_but(fmt, width, height, last=b"", flags=0):
        """A colour everywhere, alpha 0, but for the last pixel's bytes"""
        size = BITS[fmt] // 8
        data = (b"\x3c\x5a\x28\x00" * (size // 4) if size == 4 else b"\x3c" * 6 + b"\0\0")
        data *= width * height
        return Image(fmt, width, height, data[:len(data) - len(last)] + last, flags=flags)
    for name, image in (
            ("no pixel shows", clear_but(BGRA8, 5, 3)),
            ("no pixel shows, 2,049 wide", clear_but(RGBA8, 2049, 2)),
            ("no pixel shows, 16 bits", clear_but(RGBA16, 4, 2)),
            ("no pixel shows, a palette of two", Image(INDEX8, 3, 2, bytes([0, 1, 0, 1, 1, 0]),
                                                       palette=[(1, 2, 3, 0), (9, 9, 9, 0)])),
            ("one pixel shows, the last", clear_but(BGRA8, 5, 3, b"\1\2\3\1")),
            ("the alpha of 16 bits that shows rounds to 0", clear_but(RGBA16, 4, 2, b"\x01\0")),
            ("one pixel of 6,150 shows, and its mean rounds to 0",
             clear_but(RGBA8, 2050, 3, b"\1\2\3\1")),
            ("alpha ignored: every pixel shows", clear_but(BGRA8, 5, 3, flags=OPAQUE))):
        out.append({"name": name, **image_in(image), "out": fit_out(image)})
    return out + [index_error()] + refusals()


def tiles_cases():
    some = [p for i, p in enumerate(pictures()) if i % 6 in (1, 3, 5)]
    some += [("one tile", picture(GREY8, 256, 256)), ("one pixel more", picture(GREY1, 257, 257)),
             ("wide, bottom row first", picture(RGB565, 700, 300, 1403, flags=BOTTOM_UP))]
    out = [{"name": name, **image_in(image), "out": {"out": out_of(tiles(image))}}
           for name, image in some]
    out.append({"name": SPILLED, **image_in(spilled()), "budget": BUDGET,
                "out": {"out": out_of(tiles(spilled()))}})
    return out + [index_error()] + refusals()


# ---- the examples ---------------------------------------------------------------------------------

def input_node(hexes):
    return {"type": "input", "value": {"hex": hexes.replace(" ", "").lower(), "valueType": "bytes"}}


def op_node(op, **params):
    return {"type": "op", "op": op, "opVersion": 1, **({"params": params} if params else {})}


def example(name, nodes, wires, node, port, value):
    return {"id": name, "source": SOURCE,
            "graph": {"nodes": nodes, "wires": [{"from": a, "to": b} for a, b in wires]},
            "steps": [{"name": "The result", "request": {"node": node, "port": port},
                       "expect": {"outcome": "value", "out": {"hex": value.hex()}}}]}


# An icon of 8 × 8 pixels in 1 bit: a frame with a dot
ICON = "FF 81 81 99 99 81 81 FF"
# 3 × 2 pixels as a Windows bitmap keeps them: blue, green, red, and rows padded to 12 bytes
BITMAP = "FF0000 00FF00 0000FF 000000 000000 808080 FFFFFF 000000"
SCREEN565 = "00F8 E007 1F00 FFFF"
# The two pictures written as PNGs repeat nothing, so that every deflate writes them the same way:
# each byte as itself, by the format's fixed codes
COLOURS565 = "9F1C 20FD 6A2C A7D8 F0B4 3A6E"
# The same picture as a BMP: its header, the masks of red, green and blue, and the two rows from the
# bottom up, each with two zeros after it
COLOURS565_BMP = ("424D 52000000 00000000 42000000 28000000 03000000 02000000 0100 1000 03000000 10000000"
                  " 00000000 00000000 00000000 00000000 00F80000 E0070000 1F000000"
                  " A7D8 F0B4 3A6E 0000 9F1C 20FD 6A2C 0000")
STAIRS = "80 C0 E0 F0 F8 FC FE FF"


# Three pixels, RGBA: a colour nobody sees, one that shows and another hidden one
HIDDEN = "C8323200 1E1E1EFF 3264C800"
HIDDEN_SHOWN = "C83232FF 1E1E1EFF 3264C8FF"
# 2 × 2 pixels of BGRA: blue, red, a grey and white
BITMAP4 = "FF0000FF 0000FFFF 808080FF FFFFFFFF"


def examples():
    def b(s):
        return bytes.fromhex(s)
    bitmap = Image(BGR8, 3, 2, b(BITMAP), 12, flags=BOTTOM_UP)
    icon = Image(GREY1, 8, 8, b(ICON))
    screen = Image(RGB565, 2, 2, b(SCREEN565))
    colours = Image(RGB565, 3, 2, b(COLOURS565))
    stairs = Image(GREY1, 8, 8, b(STAIRS))
    bitmap_params = {"format": "bgr", "width": 3, "stride": "four", "bottomUp": True}

    def made(name, data, image, **params):
        return example(name, {"data": input_node(data), "image": op_node("image.raw.make", **params)},
                       [("data.out", "image.in")], "image", "image", image.value)

    def through(name, op, data, value, settings=None, **params):
        return example(name, {"data": input_node(data), "image": op_node("image.raw.make", **params),
                              "last": op_node(op, **(settings or {}))},
                       [("data.out", "image.in"), ("image.image", "last.in")], "last", "out", value)

    def with_switches(name, data, image, make, shown, fmt, **params):
        want = Image(fmt, image.width, image.height, b(shown)).value
        assert channels(image, params["channels"]) == want, name
        return example(name, {"data": input_node(data), "image": op_node("image.raw.make", **make),
                              "channels": op_node("image.channels.select", **params)},
                       [("data.out", "image.in"), ("image.image", "channels.in")], "channels", "out",
                       want)
    return {
        "image/make/examples.json": [
            made("one-bit", ICON, icon, format="grey1", width=8),
            made("windows-bitmap", BITMAP, bitmap, **bitmap_params),
            made("rgb565", SCREEN565, screen, format="rgb565", width=2),
        ],
        "image/to-bytes/examples.json": [
            through("rows", "image.raw.to-bytes", BITMAP, bitmap.pixels, **bitmap_params),
            through("rgb565", "image.raw.to-bytes", "C86432 FFFFFF", b("26C3 FFFF"), {"format": "rgb565"},
                    format="rgb", width=2),
            through("windows-bitmap", "image.raw.to-bytes", "000000FF 808080FF FFFFFFFF 0000FFFF 00FF00FF FF0000FF",
                    b("FF0000 00FF00 0000FF 000000 000000 808080 FFFFFF 000000"),
                    {"format": "bgr", "stride": "four", "bottomUp": True}, format="rgba", width=3),
        ],
        "image/channels/examples.json": [
            with_switches("hidden-colours", HIDDEN, Image(RGBA8, 3, 1, b(HIDDEN)), {"format": "rgba", "width": 3},
                     HIDDEN_SHOWN, RGBA8, channels="rgb"),
            with_switches("blue-as-grey", BITMAP4, Image(BGRA8, 2, 2, b(BITMAP4)), {"width": 2},
                     "FF 00 80 FF", GREY8, channels="b"),
            with_switches("without-green", SCREEN565, screen, {"format": "rgb565", "width": 2},
                     "FF0000FF 000000FF 0000FFFF FF00FFFF", RGBA8, channels="rba"),
        ],
        "image/encode/examples.json": [
            through("colours", "image.file.encode", COLOURS565, write_png(colours), format="rgb565",
                    width=3),
            through("one-bit", "image.file.encode", STAIRS, write_png(stairs), format="grey1", width=8),
            through("bmp", "image.file.encode", COLOURS565, b(COLOURS565_BMP), {"format": "bmp"},
                    format="rgb565", width=3),
        ],
    }


# ---- the graph scenario ----------------------------------------------------------------------------

def number(value):
    """A number value: an unsigned integer of 64 bits"""
    return struct.pack("<BBHQ", 0, 0, 64, value).hex()


def scenario(hashes):
    """An image on the wires: what takes one, and what is refused where it would be wired; then every
    op on a picture larger than the memory budget"""
    row = b"\x00\xf8\xe0\x07"
    image = Image(RGB565, 2, 2, row + b"\x1f\x00\xff\xff")
    taller = Image(RGB565, 1, 4, image.pixels)
    large = spilled()

    def value(node, want, port=None, **expect):
        return {"request": {"node": node, **({"port": port} if port else {})},
                "expect": {"outcome": "value", "out": {"hex": want.hex()}, **expect}}

    def wire(a, b):
        return {"from": a, "to": b}

    def refused(name, a, b, key):
        return {"name": name, "edit": {"connect": wire(a, b)},
                "expect": {"refused": f"engine.errors.{key}"}}
    port = {"type": "chainInput", "port": "i1"}
    pictures = {"type": "image", "items": [
        out_of(Image(GREY8, 1, 1, bytes([v])).value) for v in (0, 1)]}
    return {
        "source": "made: an image from Make image to Pixels to bytes, through a chain and with its width "
                  "wired; bytes, text and a list where an image goes, and an image where they go, "
                  "refused; then each op on 9.6 MB under a budget of 4 MiB. The values are " + SOURCE + "'s",
        "budget": BUDGET,
        "graph": {
            "chains": {
                "makes": {
                    "nodes": {"i1": {**port, "valueType": "bytes"},
                              "make": op_node("image.raw.make", format="grey8", width=1)},
                    "wires": [wire("i1.out", "make.in")],
                    "outputs": [{"port": "o1", "from": "make.image", "valueType": "image"}],
                },
                "reads": {
                    "nodes": {"i1": {**port, "valueType": "image"},
                              "rows": op_node("image.raw.to-bytes")},
                    "wires": [wire("i1.out", "rows.in")],
                    "outputs": [{"port": "o1", "from": "rows.out", "valueType": "bytes"}],
                },
            },
            "nodes": {
                "data": input_node(image.pixels.hex()),
                "width": {"type": "input", "value": {"hex": number(2), "valueType": "number"}},
                "make": op_node("image.raw.make", format="rgb565", width=7),
                "rows": op_node("image.raw.to-bytes"),
                "chain": {"type": "chain", "chain": "reads"},
                "list": {"type": "input", "value": {"list": {"type": "bytes", "items": [
                    {"hex": "00"}, {"hex": "01"}]}}},
                "eachOp": op_node("image.raw.make", format="grey8", width=1),
                "eachRows": op_node("image.raw.to-bytes"),
                "eachChain": {"type": "chain", "chain": "makes"},
                "reverse": op_node("bytes.order.reverse"),
                "encode": op_node("text.encoding.encode"),
                "png": op_node("image.file.encode"),
                "large": {"type": "input", "value": large.short["concat"][0]},
                "largeImage": op_node("image.raw.make", width=500, stride="fixed", rowBytes=16001,
                                      bottomUp=True),
                "largeRows": op_node("image.raw.to-bytes"),
                "largePng": op_node("image.file.encode"),
                "largeFit": op_node("image.view.fit"),
                "largeTiles": op_node("image.view.tiles"),
                "largeChannels": op_node("image.channels.select", channels="rgb"),
            },
            "wires": [wire("data.out", "make.in"), wire("width.out", "make.width"),
                      wire("make.image", "rows.in"), wire("make.image", "chain.i1"),
                      wire("large.out", "largeImage.in"),
                      *(wire("largeImage.image", f"large{n}.in") for n in ("Rows", "Png", "Fit", "Tiles", "Channels"))],
        },
        "steps": [
            {"name": "the width from the wire wins over the field", **value("make", image.value)},
            {"name": "the rows as they lay", **value("rows", image.pixels)},
            {"name": "an image into a chain", **value("chain", image.pixels, "o1")},
            {"name": "another width: another picture of the same bytes",
             "edit": {"setInput": {"node": "width", "value": {"hex": number(1), "valueType": "number"}}}},
            {"name": "four rows of one pixel", **value("make", taller.value)},
            {"name": "the rows are the same bytes", **value("rows", image.pixels)},
            refused("an image isn't bytes", "make.image", "reverse.in", "graphTypeMismatch"),
            refused("an image isn't text", "make.image", "encode.in", "graphTypeMismatch"),
            refused("bytes aren't an image", "data.out", "png.in", "graphTypeMismatch"),
            refused("a list isn't an image", "list.out", "png.in", "graphTypeMismatch"),
            {"name": "a picture for each item", "edit": {"connect": wire("list.out", "eachOp.in")}},
            {"name": "the list of them", "request": {"node": "eachOp", "port": "image"},
             "expect": {"outcome": "value", "list": pictures}},
            {"name": "a chain's picture for each item",
             "edit": {"connect": wire("list.out", "eachChain.i1")}},
            {"name": "the list of a chain's", "request": {"node": "eachChain", "port": "o1"},
             "expect": {"outcome": "value", "list": pictures}},
            {"name": "the rows of each", "edit": {"connect": wire("eachOp.image", "eachRows.in")}},
            {"name": "a list of bytes again", "request": {"node": "eachRows"},
             "expect": {"outcome": "value", "list": {"type": "bytes", "items": [
                 {"hex": "00"}, {"hex": "01"}]}}},
            {"name": "the large picture's PNG", "request": {"node": "largePng"},
             "expect": {"outcome": "value", "out": {"sha256": hashes.get(SPILLED, "0" * 64)}}},
            {"name": "its tiles", "request": {"node": "largeTiles"},
             "expect": {"outcome": "value", "out": out_of(tiles(large))}},
            {"name": "its picture for Fit", "request": {"node": "largeFit"},
             "expect": {"outcome": "value", "out": out_of(fit(large))}},
            {"name": "it without its alpha", "request": {"node": "largeChannels"},
             "expect": {"outcome": "value", "out": out_of(channels(large, "rgb"))}},
            {"name": "its rows", "request": {"node": "largeRows"},
             "expect": {"outcome": "value", "out": out_of(large.pixels)}},
        ],
    }


def list_scenario():
    """Lists of images: made per item, taken whole by the ops that name them, and what has no value"""
    def wire(a, b):
        return {"from": a, "to": b}

    def refused(name, a, b, key):
        return {"name": name, "edit": {"connect": wire(a, b)}, "expect": {"refused": f"engine.errors.{key}"}}

    def pictures(*greys):
        return {"type": "image", "items": [out_of(Image(GREY8, 1, 1, bytes([v])).value) for v in greys]}

    def gives(name, node, port="out", **expect):
        return {"name": name, "request": {"node": node, "port": port}, "expect": {"outcome": "value", **expect}}

    def one(grey):
        return {"out": out_of(Image(GREY8, 1, 1, bytes([grey])).value)}
    greys = (7, 9, 7, 200)
    ops = {"at": ("list.shape.item-at", {"index": -2}), "first": ("list.shape.first", {}),
           "last": ("list.shape.last", {}), "slice": ("list.shape.slice", {"start": 1}),
           "reverse": ("list.shape.reverse", {}), "count": ("list.shape.count", {}),
           "unique": ("list.choose.unique", {})}
    return {
        "source": "made: four pictures of one pixel, from a list of bytes; the ops that take such a list and "
                  "what they give, by hand, and those that don't take it, refused. The values are "
                  + SOURCE + "'s",
        "graph": {
            "nodes": {
                "list": {"type": "input", "value": {"list": {"type": "bytes", "items": [
                    {"hex": f"{v:02x}"} for v in greys]}}},
                "keep": {"type": "input", "value": {"list": {"type": "bool", "items": [
                    {"hex": v} for v in ("01", "00", "00", "01")]}}},
                "make": op_node("image.raw.make", format="grey8", width=1),
                **{name: op_node(op, **params) for name, (op, params) in ops.items()},
                "filter": op_node("list.choose.filter"),
                "compare": op_node("image.compare.images"),
                "sort": op_node("list.choose.sort"),
                "join": op_node("list.join.join"),
                "json": op_node("format.json.format"),
                "leb": op_node("bridge.leb128.encode"),
            },
            "wires": [wire("list.out", "make.in"), wire("keep.out", "filter.keep"),
                      *(wire("make.image", f"{name}.in") for name in (*ops, "filter")),
                      wire("make.image", "compare.a"), wire("reverse.out", "compare.b")],
        },
        "steps": [
            gives("each picture", "make", "image", list=pictures(*greys), lift={"items": 4}),
            gives("the one before the last", "at", **one(7)),
            gives("the first", "first", **one(7)),
            gives("the last", "last", **one(200)),
            gives("all but the first", "slice", list=pictures(9, 7, 200)),
            gives("the other way round", "reverse", list=pictures(200, 7, 9, 7)),
            gives("how many", "count", out={"hex": "0000080004"}),
            gives("each once", "unique", list=pictures(7, 9, 200)),
            gives("the ones a list of bools keeps", "filter", list=pictures(7, 200)),
            gives("how many pixels differ in each pair", "compare", "different",
                  list={"type": "number", "items": [{"hex": "0000080001"}] * 4}),
            {"name": "where they differ, of each", "request": {"node": "compare", "port": "where"},
             "expect": {"outcome": "error", "error": "engine.errors.listOfRecords"}},
            refused("nor does a wire bring it", "compare.where", "json.in", "listOfRecords"),
            *(refused(f"{name} takes none", "make.image", f"{name}.in", "graphTypeMismatch")
              for name in ("sort", "join", "json", "leb")),
            {"name": "one picture becomes another", "edit": {"setInput": {"node": "list", "value": {"list": {
                "type": "bytes", "items": [{"hex": f"{v:02x}"} for v in (7, 80, 7, 200)]}}}}},
            gives("only that one is made", "make", "image", list=pictures(7, 80, 7, 200),
                  lift={"items": 4, "reused": 3}),
            gives("only its pair is compared, and the one it's in the other way round", "compare", "different",
                  list={"type": "number", "items": [{"hex": "0000080001"}] * 4}, lift={"items": 4, "reused": 2}),
        ],
    }


# ---- the files ------------------------------------------------------------------------------------

def files(hashes):
    for args in ((GREY1, 9, 2, b"\xaa\x80\x55\0"), (BGR8, 3, 2, bytes(range(18)))):
        image = Image(*args)
        check_png("this file's own PNG", image, write_png(image))
    said = ("rows worked out by hand per pixel format, the image value's table in ENGINE.md and the "
            "independent model in " + SOURCE)

    def doc(cases, more=""):
        return {"source": said + more, "made": f"python -I -B {SOURCE} --write", "cases": cases}
    out = {
        "image/make/vectors/make.json": doc(make_cases()),
        "image/to-bytes/vectors/bytes.json": doc(bytes_cases()),
        PNG_VECTORS: doc(
            encode_cases(hashes), "; each PNG's SHA-256 is written by its --outputs --write, once that "
                                  "has decoded the PNG as ISO/IEC 15948 says and found every pixel"),
        "image/channels/vectors/channels.json": doc(channels_cases()),
        "image/view-fit/vectors/fit.json": doc(fit_cases()),
        "image/view-tiles/vectors/tiles.json": doc(tiles_cases()),
    }
    for name, items in examples().items():
        out[name] = {"$schema": "../../examples.schema.json", "examples": items}
    out["graphs/image.json"] = scenario(hashes)
    out["graphs/image-lists.json"] = list_scenario()
    return out


def fnv(s):
    h = 1469598103934665603
    for c in s.encode("utf-8"):
        h = ((h ^ c) * 1099511628211) & 0xFFFFFFFFFFFFFFFF
    return h


def check_outputs(outdir, pillow):
    """The SHA-256 of each PNG, by its picture's name, once it's the right picture"""
    vectors, op, hashes = PNG_VECTORS, "image.file.encode", {}
    checked = again = 0
    for name, image in [*pictures(), (SPILLED, spilled())]:
        label = f"{op} / {vectors} / {name}"
        path = Path(outdir) / ("%016x.bin" % fnv(label))
        if not path.exists():
            sys.exit(f"MISSING {label}")
        check_png(name, image, path.read_bytes())
        hashes[name] = hashlib.sha256(path.read_bytes()).hexdigest()
        checked += 1
        if pillow:
            again += check_pillow(name, image, path.read_bytes())
    print(f"{checked} PNGs read with zlib and struct: every pixel, the kind of PNG and its chunks"
          + (f"; {again} of them with Pillow too" if pillow else ""))
    return hashes


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--outputs")
    parser.add_argument("--pillow", action="store_true")
    args = parser.parse_args()
    if not (args.check or args.write or args.outputs):
        parser.error("one of --check, --write and --outputs")
    by_hand = check_by_hand()
    if args.pillow and not args.outputs:
        check_others()
    hashes = png_hashes()
    if args.outputs:
        found = check_outputs(args.outputs, args.pillow)
        if not args.write:
            assert found == hashes, "a PNG's SHA-256 isn't its vector's"
            return
        hashes = found
    docs = files(hashes)
    for name, want in docs.items():
        path = OPS / name
        if args.write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(want, ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
                            newline="\n")
        else:
            assert json.loads(path.read_text(encoding="utf-8")) == want, name
    counts = [f"{name.split('/')[1]} {len(d['cases'])}" for name, d in docs.items() if "cases" in d]
    print(f"{by_hand} rows by hand; vectors: {', '.join(counts)}")


if __name__ == "__main__":
    main()
