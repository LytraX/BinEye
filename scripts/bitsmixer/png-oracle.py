#!/usr/bin/env python3
"""Decode image's oracle: PNGs and animated PNGs made from the text of the PNG specification (W3C,
third edition; ISO/IEC 15948) with Python's zlib, and an independent reader and compositor of them,
that write the vectors under src-shared/ops/image/decode, its examples and a graph scenario.

  python -I -B scripts/bitsmixer/png-oracle.py --check     the files as written, compared
  python -I -B scripts/bitsmixer/png-oracle.py --write     writes them
  python -B scripts/bitsmixer/png-oracle.py --pillow       every picture again with Pillow's reader
  python -I -B scripts/bitsmixer/png-oracle.py --suite <dir> --write
      takes PngSuite's files from its unpacked archive; without --suite they're the vector's own
  python -I -B scripts/bitsmixer/png-oracle.py --files <dir>
      writes the animations as files, and what each frame looks like as JSON, for a browser to draw

Nothing is taken from the engine. The image value is image-oracle.py's, from ENGINE.md's table.
"""

import argparse
import base64
import importlib.util
import json
from fractions import Fraction
from pathlib import Path
import struct
import sys
import zlib

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("image_oracle", HERE / "image-oracle.py")
values = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(values)

OPS = values.OPS
SOURCE = "scripts/bitsmixer/png-oracle.py"
OP = "image.file.decode"
FOLDER = "image/decode/vectors/"
SIGNATURE = b"\x89PNG\r\n\x1a\n"
CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}
KINDS = [(0, 1), (0, 2), (0, 4), (0, 8), (0, 16), (2, 8), (2, 16), (3, 1), (3, 2), (3, 4), (3, 8),
         (4, 8), (4, 16), (6, 8), (6, 16)]
# Table of section 8.2: a pass's first column and row, and the steps
PASSES = [(0, 0, 8, 8), (4, 0, 8, 8), (0, 4, 4, 8), (2, 0, 4, 4), (0, 2, 2, 4), (1, 0, 2, 2),
          (0, 1, 1, 2)]
NONE, BACKGROUND, PREVIOUS = 0, 1, 2
OVER = 1


# ---- a PNG made from its samples -------------------------------------------------------------------

def chunk(kind, data, crc=None):
    return struct.pack(">I", len(data)) + kind + data + \
        struct.pack(">I", zlib.crc32(kind + data) if crc is None else crc)


def ihdr(w, h, colour, depth, interlace=0, method=0, filters=0):
    return chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, depth, colour, method, filters, interlace))


def pack_row(row, depth):
    """A row's pixels, each a tuple of samples, as the format packs them: the leftmost in the high
    bits"""
    samples = [s for px in row for s in px]
    if depth == 16:
        return b"".join(struct.pack(">H", s) for s in samples)
    bits = "".join(f"{s:0{depth}b}" for s in samples)
    bits = bits.ljust(-(-len(bits) // 8) * 8, "0")
    return bytes(int(bits[i:i + 8], 2) for i in range(0, len(bits), 8))


def guess(kind, a, b, c):
    """What a filter predicts from the byte before, the one above and the one before that"""
    if kind == 4:
        p = a + b - c
        return min((abs(p - a), 0, a), (abs(p - b), 1, b), (abs(p - c), 2, c))[2]
    return (0, a, b, (a + b) // 2)[kind]


def filtered(rows, colour, depth, kinds, count):
    """The rows each behind its filter's number; `kinds` is taken in turn from row `count` on"""
    step = max(1, CHANNELS[colour] * depth // 8)
    out, above = b"", None
    for row in rows:
        line = pack_row(row, depth)
        above = above or bytes(len(line))
        kind = kinds[count[0] % len(kinds)]
        count[0] += 1
        out += bytes([kind]) + bytes(
            (v - guess(kind, line[i - step] if i >= step else 0, above[i],
                       above[i - step] if i >= step else 0)) & 255 for i, v in enumerate(line))
        above = line
    return out


def raw_data(rows, colour, depth, interlace=0, kinds=(0, 1, 2, 3, 4)):
    count = [0]
    if not interlace:
        return filtered(rows, colour, depth, kinds, count)
    out = b""
    for x, y, dx, dy in PASSES:
        part = [row[x::dx] for row in rows[y::dy]]
        if part and part[0]:
            out += filtered(part, colour, depth, kinds, count)
    return out


def samples(w, h, colour, depth, seed=1, most=None):
    """Noise, `most` + 1 values of it, mixed with runs, so that a wrong neighbour shows"""
    n = CHANNELS[colour]
    data = values.random_bytes(w * h * n * 2, seed)
    top = most if most is not None else 2 ** depth - 1
    flat = [struct.unpack(">H", data[i:i + 2])[0] % (top + 1) for i in range(0, len(data), 2)]
    px = [tuple(flat[i:i + n]) for i in range(0, len(flat), n)]
    for i in range(1, len(px)):
        if px[i][0] % 3 == 0:
            px[i] = px[i - 1]
    return [px[y * w:(y + 1) * w] for y in range(h)]


def colours(n, seed=7, alphas=()):
    data = values.random_bytes(n * 3, seed)
    return [tuple(data[i * 3:i * 3 + 3]) + ((alphas[i] if i < len(alphas) else 255),)
            for i in range(n)]


def plte(palette):
    return chunk(b"PLTE", b"".join(bytes(c[:3]) for c in palette))


def pieces(data, size):
    """IDAT in pieces; size None: in one"""
    if size is None:
        return chunk(b"IDAT", data)
    return b"".join(chunk(b"IDAT", data[i:i + size]) for i in range(0, len(data), size))


IEND = chunk(b"IEND", b"")


def png(rows, colour, depth, interlace=0, kinds=(0, 1, 2, 3, 4), palette=None, before=b"", idat=None,
        level=6, after=b""):
    head = SIGNATURE + ihdr(len(rows[0]), len(rows), colour, depth, interlace)
    if palette:
        head += plte(palette)
    data = zlib.compress(raw_data(rows, colour, depth, interlace, kinds), level)
    return head + before + (idat(data) if callable(idat) else pieces(data, idat)) + after + IEND


# ---- a PNG read ------------------------------------------------------------------------------------

def chunks_of(blob):
    assert blob[:8] == SIGNATURE
    at, out = 8, []
    while at < len(blob):
        n, kind = struct.unpack(">I4s", blob[at:at + 8])
        data = blob[at + 8:at + 8 + n]
        assert struct.unpack(">I", blob[at + 8 + n:at + 12 + n])[0] == zlib.crc32(kind + data), kind
        out.append((kind, data))
        at += 12 + n
        if kind == b"IEND":
            break
    return out, len(blob) - at


def unfiltered(raw, at, w, h, colour, depth):
    bits = CHANNELS[colour] * depth
    line, step = -(-w * bits // 8), max(1, bits // 8)
    rows, above = [], bytes(line)
    for _ in range(h):
        kind, cur = raw[at], bytearray(raw[at + 1:at + 1 + line])
        assert kind < 5 and len(cur) == line
        at += 1 + line
        for i in range(line):
            cur[i] = (cur[i] + guess(kind, cur[i - step] if i >= step else 0, above[i],
                                     above[i - step] if i >= step else 0)) & 255
        above = bytes(cur)
        number = int.from_bytes(above, "big")
        flat = [number >> (line * 8 - depth * (k + 1)) & (2 ** depth - 1)
                for k in range(w * CHANNELS[colour])]
        rows.append([tuple(flat[k:k + CHANNELS[colour]]) for k in range(0, len(flat), CHANNELS[colour])])
    return rows, at


def picture_of(data, w, h, colour, depth, interlace):
    """The samples of a picture's data, and the bytes after its last row"""
    stream = zlib.decompressobj()
    raw = stream.decompress(data) + stream.flush()
    assert stream.eof
    if not interlace:
        rows, at = unfiltered(raw, 0, w, h, colour, depth)
    else:
        rows, at = [[None] * w for _ in range(h)], 0
        for x, y, dx, dy in PASSES:
            pw, ph = len(range(x, w, dx)), len(range(y, h, dy))
            if not pw or not ph:
                continue
            part, at = unfiltered(raw, at, pw, ph, colour, depth)
            for j, row in enumerate(part):
                rows[y + j * dy][x::dx] = row
    return rows, len(raw) - at + len(stream.unused_data)


class Png:
    """What a whole file has, read from its chunks"""

    def __init__(self, blob):
        chunks, self.after = chunks_of(blob)
        by = {k: d for k, d in reversed(chunks)}
        self.width, self.height, self.depth, self.colour, _, _, self.interlace = \
            struct.unpack(">IIBBBBB", by[b"IHDR"])
        self.clear, self.palette = None, None
        trns = by.get(b"tRNS")
        if self.colour == 3:
            p, a = by[b"PLTE"], trns or b""
            self.palette = [tuple(p[i:i + 3]) + (a[i // 3] if i // 3 < len(a) else 255,)
                            for i in range(0, len(p), 3)]
        elif trns and self.colour in (0, 2):
            self.clear = tuple(v & (2 ** self.depth - 1)
                               for v in struct.unpack(f">{len(trns) // 2}H", trns))
        self.frames, self.still, self.stream = [], None, b""
        animated = False
        for kind, data in chunks:
            if kind == b"acTL":
                animated = True
            elif kind == b"fcTL" and animated:
                _, w, h, x, y, num, den, dispose, blend = struct.unpack(">IIIIIHHBB", data)
                self.frames.append({"w": w, "h": h, "x": x, "y": y, "num": num, "den": den,
                                    "dispose": dispose, "blend": blend, "data": b""})
            elif kind == b"IDAT":
                if self.frames:
                    self.frames[0]["data"] += data
                self.stream += data
                self.still = not self.frames
            elif kind == b"fdAT" and animated:
                self.frames[-1]["data"] += data[4:]

    def rows(self, frame=None):
        if frame is None:
            return picture_of(self.stream, self.width, self.height, self.colour, self.depth,
                              self.interlace)
        return picture_of(frame["data"], frame["w"], frame["h"], self.colour, self.depth,
                          self.interlace)

    def stored(self, frame=None, more=0):
        """The image value of a picture as the file has it"""
        rows, extra = self.rows(frame)
        w, h = len(rows[0]), len(rows)
        d, left = self.depth, extra + self.after + more
        if self.colour == 3:
            return values.Image(values.INDEX8, w, h, bytes(px[0] for r in rows for px in r),
                                palette=self.palette, left_out=left)
        if self.colour == 0 and not self.clear:
            if d == 16:
                return values.Image(values.GREY16, w, h, b"".join(
                    struct.pack("<H", px[0]) for r in rows for px in r), left_out=left)
            return values.Image(values.GREY8, w, h, bytes(
                px[0] * 255 // (2 ** d - 1) for r in rows for px in r), left_out=left)
        return self.rgba_image([[self.rgba(px) for px in r] for r in rows], left)

    def rgba(self, px):
        """A pixel's samples as red, green, blue and alpha at 8 or 16 bits"""
        most, scale = (65535, 1) if self.depth == 16 else (255, 255 // (2 ** self.depth - 1))
        if self.colour == 3:
            return self.palette[px[0]]
        if self.colour in (4, 6):
            return px[:1] * 3 + px[1:] if self.colour == 4 else px
        alpha = 0 if px == self.clear else most
        return tuple(v * scale for v in (px * 3 if self.colour == 0 else px)) + (alpha,)

    def rgba_image(self, rows, left=0):
        fmt, code = (values.RGBA16, "<4H") if self.depth == 16 else (values.RGBA8, "4B")
        return values.Image(fmt, len(rows[0]), len(rows),
                            b"".join(struct.pack(code, *px) for r in rows for px in r), left_out=left)

    def drawn(self, n):
        """The canvas as frame n (from 1) shows it: every frame before it drawn and disposed of"""
        most = 65535 if self.depth == 16 else 255
        canvas = [[(0, 0, 0, 0)] * self.width for _ in range(self.height)]
        for k, f in enumerate(self.frames[:n]):
            before = [row[:] for row in canvas]
            rows, extra = self.rows(f)
            for j, row in enumerate(rows):
                for i, px in enumerate(row):
                    x, y = f["x"] + i, f["y"] + j
                    px = self.rgba(px)
                    canvas[y][x] = over(px, canvas[y][x], most) if f["blend"] == OVER else px
            if k == n - 1:
                return self.rgba_image(canvas, extra + self.after)
            dispose = f["dispose"]
            if dispose == PREVIOUS and k == 0:
                dispose = BACKGROUND
            if dispose == PREVIOUS:
                canvas = before
            elif dispose == BACKGROUND:
                for y in range(f["y"], f["y"] + f["h"]):
                    canvas[y][f["x"]:f["x"] + f["w"]] = [(0, 0, 0, 0)] * f["w"]
        raise AssertionError(n)


def over(a, b, most):
    """Section 13.16, for colours that aren't multiplied by their alpha: exact, then the nearest"""
    if a[3] == 0:
        return b
    fa, ba = Fraction(a[3], most), Fraction(b[3], most)
    alpha = fa + ba * (1 - fa)
    half = Fraction(1, 2)
    return tuple(int((a[i] * fa + b[i] * ba * (1 - fa)) / alpha + half) for i in range(3)) + (
        int(alpha * most + half),)


# ---- cases -----------------------------------------------------------------------------------------

def file_in(blob, short=None):
    return {"in": {"in": short or ({"hex": blob.hex()} if len(blob) <= 256 else
                                   {"base64": base64.b64encode(blob).decode()})}}


def err(key, **more):
    return {"key": f"{OP}.errors.{key}", "values": {k: str(v) for k, v in more.items()}}


def number(v):
    if isinstance(v, float):
        return {"hex": struct.pack("<BBHd", 1, 1, 64, v).hex()}
    width = next(w for w in (8, 16, 32, 64) if v < 2 ** w)
    return {"hex": (struct.pack("<BBH", 0, 0, width) + v.to_bytes(width // 8, "little")).hex()}


def outputs(p, image, frame=None):
    out = {"image": values.out_of(image.value)}
    if p.palette:
        row = values.Image(values.RGBA8, len(p.palette), 1, b"".join(bytes(c) for c in p.palette))
        out["palette"] = values.out_of(row.value)
    else:
        out["palette"] = {"error": err("noPalette")}
    out["frames"] = number(max(1, len(p.frames)))
    if frame is None:
        out["delay"] = {"error": err("noDelay")}
    else:
        ms = Fraction(frame["num"] * 1000, frame["den"] or 100)
        out["delay"] = number(int(ms) if ms.denominator == 1 else float(ms))
    return out


def case(name, blob, **params):
    p = Png(blob)
    return {"name": name, "params": params, **file_in(blob), "out": outputs(p, p.stored())}


def frame_case(name, blob, n, take="drawn"):
    p = Png(blob)
    frame = p.frames[n - 1] if n else None
    image = p.stored(frame) if take == "stored" or not n else p.drawn(n)
    return {"name": f"{name}, frame {n}" + (" as stored" if take == "stored" else ""),
            "params": {"frame": n, "take": take}, **file_in(blob), "out": outputs(p, image, frame)}


def error(name, blob, key, params=None, **more):
    return {"name": name, "params": params or {}, **file_in(blob), "error": err(key, **more)}


def words(colour, depth):
    return {0: "grey", 2: "RGB", 3: "indexed", 4: "grey and alpha", 6: "RGBA"}[colour] + f" {depth}"


def of_kind(w, h, colour, depth, interlace=0, seed=1, **more):
    palette = None
    most = None
    if colour == 3:
        n = min(2 ** depth, 200)
        palette, most = colours(n, alphas=(0, 128) if depth > 1 else ()), n - 1
        if depth > 1:
            more["before"] = chunk(b"tRNS", bytes([0, 128])) + more.get("before", b"")
    return png(samples(w, h, colour, depth, seed, most), colour, depth, interlace, palette=palette,
               **more)


def made_cases():
    out = []
    for colour, depth in KINDS:
        for lace in (0, 1):
            name = words(colour, depth) + (", interlaced" if lace else "")
            out.append(case(f"{name}, 11 × 9, the filters in turn", of_kind(11, 9, colour, depth, lace)))
            for kind in range(5):
                out.append(case(f"{name}, 5 × 4, filter {kind}",
                                of_kind(5, 4, colour, depth, lace, kind + 2, kinds=(kind,))))
            out.append(case(f"{name}, one pixel", of_kind(1, 1, colour, depth, lace, 3, kinds=(4,))))
    # Passes without a pixel, and rows that end inside a byte
    for colour, depth in ((0, 1), (0, 2), (2, 8)):
        for w in range(1, 10):
            for h in ((1, 2, 5) if w < 4 else (3,)):
                out.append(case(f"{words(colour, depth)}, interlaced, {w} × {h}",
                                of_kind(w, h, colour, depth, 1, w)))
    grey, rgb = samples(6, 5, 0, 8, 4), samples(6, 5, 2, 8, 5)
    for size in (1, 7):
        out.append(case(f"IDAT in pieces of {size}", png(rgb, 2, 8, idat=size)))
        out.append(case(f"interlaced, IDAT in pieces of {size}", png(rgb, 2, 8, 1, idat=size)))
    empty = chunk(b"IDAT", b"")
    out.append(case("empty IDATs before, between and after", png(
        rgb, 2, 8, idat=lambda d: empty * 2 + chunk(b"IDAT", d[:9]) + empty + chunk(b"IDAT", d[9:]) + empty)))
    out.append(case("rows not compressed", png(rgb, 2, 8, level=0)))
    big = of_kind(500, 300, 6, 8, seed=9)
    assert len(big) < 1_000_000
    # Pieces of the store and slices of a run end inside its rows
    wide = samples(3000, 2, 0, 1, 6)
    out.append(case("3,000 pixels of a bit", png(wide, 0, 1)))
    # tRNS
    for depth in (1, 2, 4, 8, 16):
        rows = samples(8, 4, 0, depth, depth)
        key = rows[1][2][0]
        for high, says in ((0, ""), (0xFFFF << depth & 0xFFFF, ", with bits the depth has none of")):
            if depth == 16 and high:
                continue
            out.append(case(f"{words(0, depth)} with a transparent grey{says}", png(
                rows, 0, depth, before=chunk(b"tRNS", struct.pack(">H", key | high)))))
    for depth in (8, 16):
        rows = samples(8, 4, 2, depth, depth)
        out.append(case(f"{words(2, depth)} with a transparent colour", png(
            rows, 2, depth, before=chunk(b"tRNS", struct.pack(">3H", *rows[2][3])))))
    index = samples(4, 3, 3, 8, 3, 4)
    out.append(case("a palette with an alpha for each colour", png(
        index, 3, 8, palette=colours(5, alphas=(0, 1, 2, 3, 4)), before=chunk(b"tRNS", bytes(range(5))))))
    out.append(case("256 colours", png([[(y * 16 + x,) for x in range(16)] for y in range(16)], 3, 8,
                                       palette=colours(256))))
    # What's there and changes no pixel
    out.append(case("a suggested palette in an RGB picture", png(rgb, 2, 8, palette=colours(3))))
    out.append(case("a transparent colour where there's an alpha", png(
        samples(3, 3, 6, 8), 6, 8, before=chunk(b"tRNS", bytes(6)))))
    out.append(case("a profile, a gamma, a text and a chunk nobody knows", png(
        grey, 0, 8, before=chunk(b"gAMA", struct.pack(">I", 100000)) + chunk(b"tEXt", b"Title\0x") +
        chunk(b"teSt", b"12"))))
    out.append(case("frames without an animation", png(
        grey, 0, 8, after=chunk(b"fcTL", bytes(26)) + chunk(b"fdAT", bytes(9)))))
    out.append(case("an animation said after the picture", png(
        grey, 0, 8, after=chunk(b"acTL", struct.pack(">II", 2, 0)))))
    # What's left over
    raw = raw_data(grey, 0, 8)
    out.append(case("12 bytes after the last row", png(
        grey, 0, 8, idat=lambda _: chunk(b"IDAT", zlib.compress(raw + bytes(12))))))
    out.append(case("5 bytes after the data's end", png(
        grey, 0, 8, idat=lambda d: chunk(b"IDAT", d + bytes(3)) + chunk(b"IDAT", bytes(2)))))
    out.append(case("9 bytes after the file's end", png(grey, 0, 8) + bytes(9)))
    return out


# ---- damage ----------------------------------------------------------------------------------------

def offset(v):
    return f"0x{v:X}"


def shorter(image, rows):
    return values.Image(image.fmt, image.width, rows, image.pixels[:rows * image.row_bytes],
                        palette=image.palette)


def kept(name, blob, whole, rows):
    """keepRows: the rows of `whole`'s picture before the damage"""
    p = Png(whole)
    return {"name": f"{name}, its rows kept", "params": {"keepRows": True}, **file_in(blob),
            "out": outputs(p, shorter(p.stored(), rows))}


def damaged_cases():
    out = []
    # Rows not compressed: a byte's row is known from the format alone. The data begins after the
    # signature (8), IHDR (25), IDAT's length and type (8), zlib's two bytes and a block's five
    rgb = samples(6, 5, 2, 8, 5)
    line = 6 * 3 + 1
    first = 8 + 25 + 8 + 2 + 5
    good = png(rgb, 2, 8, level=0)

    def both(name, blob, whole, rows, key, /, **more):
        out.append(error(name, blob, key, **more))
        if rows:
            out.append(kept(name, blob, whole, rows))
        else:
            out.append(error(f"{name}, no row to keep", blob, key, {"keepRows": True}, **more))
    for cut, row in ((first + line, 1), (first + 2 * line + 7, 2), (first + 3, 0), (first - 4, 0)):
        both(f"cut in row {row + 1}, at {cut}", good[:cut], good, row, "endsInRow", row=row + 1, rows=5,
             offset=offset(cut))
    both("cut after the last row", good[:first + 5 * line], good, 5, "noSum",
         offset=offset(first + 5 * line))
    both("cut before the end chunk", good[:-12], good, 5, "fileEnds", offset=offset(len(good) - 12))
    both("cut in the end chunk", good[:-5], good, 5, "fileEnds", offset=offset(len(good) - 5))
    out.append(error("cut before the data", good[:33], "fileEnds", offset=offset(33)))
    out.append(error("cut before the data, and nothing to keep", good[:33], "fileEnds",
                     {"keepRows": True}, offset=offset(33)))
    out.append(error("cut in the header", good[:20], "fileEnds", offset=offset(20)))
    # The whole of a chunk that ends the rows
    raw = raw_data(rgb, 2, 8)
    data = zlib.compress(raw, 0)
    missing = png(rgb, 2, 8, idat=lambda _: chunk(b"IDAT", data[:7 + 2 * line]))
    both("a data chunk missing", missing, good, 2, "endsInRow", row=3, rows=5,
         offset=offset(8 + 25 + 8 + 7 + 2 * line))
    # A row's filter, and the length of a block that isn't compressed
    bad = bytearray(raw)
    bad[3 * line] = 5
    both("filter 5", png(rgb, 2, 8, idat=lambda _: chunk(b"IDAT", zlib.compress(bytes(bad), 0))), good, 3,
         "damagedRow", row=4, rows=5, offset=offset(first + 5 * line + 4))
    blocks = b"".join(b"\0" + struct.pack("<HH", 2 * line, 65535 - 2 * line) + raw[i:i + 2 * line]
                      for i in (0, 2 * line))
    wrong = data[:2] + blocks[:5 + 2 * line] + b"\0\1\2\3\4" + bytes(9)
    both("a block that isn't one", png(rgb, 2, 8, idat=lambda _: chunk(b"IDAT", wrong)), good, 2,
         "damagedRow", row=3, rows=5, offset=offset(first + 2 * line + 5))
    # Wrong checksums
    parts = [data[:7 + 2 * line], data[7 + 2 * line:]]
    flipped = bytearray(parts[1])
    flipped[line + 3] ^= 1
    second = 8 + 25 + 12 + len(parts[0])
    crc = zlib.crc32(b"IDAT" + parts[1])
    both("a byte changed in the second data chunk", png(
        rgb, 2, 8, idat=lambda _: chunk(b"IDAT", parts[0]) + chunk(b"IDAT", bytes(flipped), crc)), good, 2,
        "checksum", chunk="IDAT", offset=offset(second))
    both("the first data chunk's checksum", png(
        rgb, 2, 8, idat=lambda _: chunk(b"IDAT", parts[0], 1) + chunk(b"IDAT", parts[1])), good, 0,
        "checksum", chunk="IDAT", offset=offset(33))
    flipped = bytearray(data)
    flipped[-1] ^= 1
    both("the pixels' own checksum", png(rgb, 2, 8, idat=lambda _: chunk(b"IDAT", bytes(flipped))), good,
         5, "dataSum", offset=offset(33 + 8 + len(data)))
    both("a text's checksum", png(rgb, 2, 8, level=0, before=chunk(b"tEXt", b"a\0b", 7)), good, 5,
         "checksum", chunk="tEXt", offset=offset(33))
    both("something else after the picture", good[:-12] + bytes(40), good, 5, "notChunk",
         offset=offset(len(good) - 12))
    index = samples(5, 4, 3, 8, 3, 3)
    index[2][3] = (4,)
    blob = png(index, 3, 8, palette=colours(4), level=0, kinds=(0,))
    whole = png(index[:2] + [[(0,) * 1] * 5] * 2, 3, 8, palette=colours(4), kinds=(0,))
    out.append(error("a colour the palette doesn't have", blob, "badIndex", row=3, rows=4, index=4))
    out.append(kept("a colour the palette doesn't have", blob, whole, 2))
    # Interlaced: the rows from the top that every pass has reached. 9 × 9 has 2 + 2 + 3 + 6 + 10 +
    # 20 + 36 bytes a pixel in passes of 2, 1, 1... rows; the seventh gives rows 2, 4, 6 and 8
    lace = samples(9, 9, 0, 8, 8)
    whole = png(lace, 0, 8, 1, level=0)
    start = 0
    ends = []
    for x, y, dx, dy in PASSES:
        for r in range(len(range(y, 9, dy))):
            start += 1 + len(range(x, 9, dx))
            ends.append((start, x, y + r * dy))
    for i, (at, _, y) in enumerate(ends[:-1]):
        done = {(a, b) for _, a, b in ends[:i + 1]}
        rows = 0
        while rows < 9 and all((x, rows) in done for x, first_y, _, dy in PASSES
                               if rows >= first_y and (rows - first_y) % dy == 0):
            rows += 1
        if rows == 0 and i % 5:
            continue
        cut = first + at + (1 if i % 2 else 0)
        both(f"interlaced, cut at {cut}", whole[:cut], whole, rows, "endsInRow", row=ends[i + 1][2] + 1,
             rows=9, offset=offset(cut))
    return out


def refused_cases():
    out = []
    grey = samples(3, 2, 0, 8)
    good = png(grey, 0, 8)
    data = zlib.compress(raw_data(grey, 0, 8))

    def made(*parts):
        return SIGNATURE + b"".join(parts)
    head, idat = ihdr(3, 2, 0, 8), chunk(b"IDAT", data)
    out.append(error("no bytes", b"", "notPicture"))
    out.append(error("a text", b"A text, not a picture", "notPicture"))
    out.append(error("half a signature", good[:5], "notPicture"))
    webp = b"RIFF" + struct.pack("<I", 26) + b"WEBPVP8L" + bytes(18)
    out.append(error("a WebP", webp, "otherKind", kind="WebP"))
    out.append(error("a JPEG", bytes.fromhex("FFD8FFE000104A46494600010100000100010000FFD9"), "otherKind",
                     kind="JPEG"))
    out.append(error("a TIFF", b"II*\0\x08\0\0\0\0\0\0\0\0\0", "otherKind", kind="TIFF"))
    out.append(error("only a signature", SIGNATURE, "fileEnds", offset="0x8"))
    out.append(error("the data first", made(idat, IEND), "misplaced", chunk="IDAT", offset="0x8"))
    out.append(error("two headers", made(head, head, idat, IEND), "misplaced", chunk="IHDR", offset="0x21"))
    out.append(error("a header of 12 bytes", made(chunk(b"IHDR", bytes(12)), idat, IEND), "badLength",
                     chunk="IHDR", offset="0x8", length=12))
    for w, h in ((0, 5), (5, 0), (2 ** 31, 1), (2 ** 32 - 1, 2 ** 32 - 1)):
        out.append(error(f"{w} × {h}", made(ihdr(w, h, 0, 8), idat, IEND), "badSize", width=w, height=h))
    for w, h in ((10001, 10000), (100_000_001, 1), (2 ** 31 - 1, 2 ** 31 - 1)):
        out.append(error(f"{w} × {h}, over 100 megapixels", made(ihdr(w, h, 0, 8), idat, IEND),
                         "tooLarge", width=w, height=h, max=100))
    for colour, depth in ((1, 8), (5, 8), (7, 8), (0, 3), (0, 0), (2, 4), (3, 16), (4, 4), (6, 1), (6, 32)):
        out.append(error(f"colour type {colour} at {depth} bits", made(ihdr(3, 2, colour, depth), idat, IEND),
                         "badColour", colour=colour, depth=depth))
    for method, filters, lace in ((1, 0, 0), (0, 1, 0), (0, 0, 2)):
        out.append(error(f"methods {method}, {filters}, {lace}",
                         made(ihdr(3, 2, 0, 8, lace, method, filters), idat, IEND), "badMethod",
                         compression=method, filter=filters, interlace=lace))
    out.append(error("no data", made(head, IEND), "noData"))
    out.append(error("a header's checksum", made(chunk(b"IHDR", head[8:21], 5), idat, IEND), "checksum",
                     {"keepRows": True}, chunk="IHDR", offset="0x8"))
    out.append(error("data in two places", made(head, chunk(b"IDAT", data[:6]), chunk(b"tEXt", b"a\0b"),
                                                chunk(b"IDAT", data[6:]), IEND), "misplaced", chunk="IDAT",
                     offset=offset(33 + 18 + 15)))
    out.append(error("a chunk it needs and nobody knows", made(head, chunk(b"ABCD", b"1"), idat, IEND),
                     "unknownChunk", chunk="ABCD", offset="0x21"))
    index = ihdr(3, 2, 3, 8)
    colour = plte(colours(4))
    out.append(error("indexes without a palette", made(index, idat, IEND), "noColours"))
    out.append(error("a palette after the data", made(ihdr(3, 2, 2, 8), idat, colour, IEND), "misplaced",
                     chunk="PLTE", offset=offset(33 + len(idat))))
    for n in (0, 5, 771):
        out.append(error(f"a palette of {n} bytes", made(index, chunk(b"PLTE", bytes(n)), idat, IEND),
                         "badLength", chunk="PLTE", offset="0x21", length=n))
    out.append(error("a palette's checksum", made(index, chunk(b"PLTE", bytes(6), 5), idat, IEND), "checksum",
                     {"keepRows": True}, chunk="PLTE", offset="0x21"))
    out.append(error("alphas before the palette", made(index, chunk(b"tRNS", b"\0"), colour, idat, IEND),
                     "misplaced", chunk="tRNS", offset="0x21"))
    out.append(error("more alphas than colours", made(index, colour, chunk(b"tRNS", bytes(5)), idat, IEND),
                     "badLength", chunk="tRNS", offset=offset(33 + 24), length=5))
    out.append(error("a transparent grey of 3 bytes", made(head, chunk(b"tRNS", bytes(3)), idat, IEND),
                     "badLength", chunk="tRNS", offset="0x21", length=3))
    for n in (0, 2):
        out.append(error(f"frame {n} of a still picture", good, "onePicture", {"frame": n}))
    return out


# ---- animations ------------------------------------------------------------------------------------

class Animation:
    """Frames one after another: each its rows, where it goes and how"""

    def __init__(self, w, h, colour, depth, interlace=0, palette=None, before=b"", hidden=None, plays=0):
        self.w, self.h, self.colour, self.depth, self.lace = w, h, colour, depth, interlace
        self.palette, self.before, self.hidden, self.plays = palette, before, hidden, plays
        self.frames = []

    def add(self, rows, x=0, y=0, dispose=NONE, blend=0, num=1, den=10):
        self.frames.append((rows, x, y, dispose, blend, num, den))
        return self

    def png(self, count=None, pieces=None, swap=None, end=IEND):
        out = SIGNATURE + ihdr(self.w, self.h, self.colour, self.depth, self.lace)
        if self.palette:
            out += plte(self.palette)
        out += self.before
        out += chunk(b"acTL", struct.pack(">II", len(self.frames) if count is None else count, self.plays))

        def data(rows):
            return zlib.compress(raw_data(rows, self.colour, self.depth, self.lace))
        if self.hidden:
            out += chunk(b"IDAT", data(self.hidden))
        n = 0

        def sequence():
            nonlocal n
            n += 1
            return struct.pack(">I", swap.get(n - 1, n - 1) if swap else n - 1)
        for k, (rows, x, y, dispose, blend, num, den) in enumerate(self.frames):
            out += chunk(b"fcTL", sequence() + struct.pack(">IIIIHHBB", len(rows[0]), len(rows), x, y, num,
                                                           den, dispose, blend))
            d = data(rows)
            size = pieces or len(d)
            for i in range(0, len(d), size):
                if k == 0 and not self.hidden:
                    out += chunk(b"IDAT", d[i:i + size])
                else:
                    out += chunk(b"fdAT", sequence() + d[i:i + size])
        return out + end


def flat(w, h, px):
    return [[px] * w for _ in range(h)]


def animations():
    """Every rule, on a small canvas: (name, file)"""
    out = {}
    # Every way to go on, twice over: 9 disposals and blends after another, at the canvas's edges
    places = [(0, 0), (5, 0), (0, 3), (5, 3), (2, 1)]
    a = Animation(8, 6, 6, 8)
    a.add(samples(8, 6, 6, 8, 1), num=80, den=1000)
    for k in range(17):
        x, y = places[k % 5]
        a.add(samples(3, 3, 6, 8, k + 2), x, y, dispose=k % 3, blend=(k // 3) % 2, num=k, den=30)
    out["every disposal and blend, RGBA"] = a.png()
    a = Animation(7, 5, 6, 16, interlace=1)
    a.add(samples(7, 5, 6, 16, 1), dispose=BACKGROUND)
    for k in range(6):
        a.add(samples(4, 3, 6, 16, k + 2), k % 4, k % 3, dispose=(k + 1) % 3, blend=1)
    out["RGBA 16, interlaced"] = a.png(pieces=11)
    a = Animation(5, 4, 6, 8)
    a.add(samples(5, 4, 6, 8, 1), dispose=PREVIOUS)
    a.add(samples(2, 2, 6, 8, 2), 1, 1, blend=1)
    a.add(samples(5, 4, 6, 8, 3), blend=1, dispose=PREVIOUS)
    a.add(samples(2, 2, 6, 8, 4), 3, 2, blend=1)
    out["the first frame goes back to nothing"] = a.png()
    a = Animation(5, 4, 3, 2, palette=colours(4, alphas=(0, 128)), before=chunk(b"tRNS", bytes([0, 128])))
    a.add(samples(5, 4, 3, 2, 1))
    a.add(samples(3, 2, 3, 2, 2), 2, 0, blend=1, dispose=PREVIOUS)
    a.add(samples(4, 1, 3, 2, 3), 1, 3, blend=1)
    out["indexed, with alphas"] = a.png()
    hidden = samples(6, 4, 2, 8, 9)
    a = Animation(6, 4, 2, 8, hidden=hidden, plays=3)
    a.add(samples(2, 2, 2, 8, 2), 4, 2, num=1, den=0)
    a.add(samples(6, 1, 2, 8, 3), 0, 1, blend=1, num=0, den=0)
    out["the file's own picture isn't in it"] = a.png(pieces=5)
    a = Animation(4, 3, 0, 4, hidden=samples(4, 3, 0, 4, 1))
    a.add(samples(4, 3, 0, 4, 2))
    out["one frame and a picture that isn't it"] = a.png()
    a = Animation(4, 3, 0, 8, before=chunk(b"tRNS", b"\0\7"))
    a.add([[(7,) if (x + y) % 2 else (200,) for x in range(4)] for y in range(3)])
    a.add([[(7,) if x % 2 else (90,) for x in range(4)] for y in range(3)], blend=1)
    out["grey with a transparent grey"] = a.png()
    a = Animation(40, 30, 2, 8)
    a.add(samples(40, 30, 2, 8, 1))
    for k in range(30):
        a.add(flat(8, 8, (k * 8, 255 - k * 8, 60)), k, k % 23, num=1, den=30)
    out["31 frames, opaque"] = a.png()
    # A whole frame that is taken away again leaves what was there before it to the next ones: the
    # first, in the middle, two in a row and the last
    for colour in (2, 6):
        for lace in (0, 1):
            for blend in (0, 1):
                a = Animation(5, 4, colour, 8, lace)
                for k, (whole, dispose) in enumerate((
                        (True, PREVIOUS), (False, NONE), (True, NONE), (True, PREVIOUS), (False, NONE),
                        (False, PREVIOUS), (True, PREVIOUS), (True, PREVIOUS), (False, BACKGROUND),
                        (False, NONE), (True, PREVIOUS))):
                    w, h = (5, 4) if whole else (2, 2)
                    a.add(samples(w, h, colour, 8, k + 1), *((0, 0) if whole else (k % 4, k % 3)),
                          dispose=dispose, blend=blend if whole else k // 2 % 2)
                out[f"{words(colour, 8)}, whole frames that go back, {'over' if blend else 'instead of'} "
                    f"what's there{', interlaced' if lace else ''}"] = a.png()
    return out


def wrong_sum(blob, n):
    """The file with frame n's own checksum wrong (n over 1, its data in one chunk)"""
    at = -4
    for _ in range(n - 1):
        at = blob.index(b"fdAT", at + 4)
    size, = struct.unpack(">I", blob[at - 4:at])
    data = bytearray(blob[at + 4:at + 4 + size])
    data[-1] ^= 1
    return blob[:at - 4] + chunk(b"fdAT", bytes(data)) + blob[at + 8 + size:], at + 4 + size


def animation_cases():
    out = []
    for name, blob in animations().items():
        p = Png(blob)
        every = range(1, len(p.frames) + 1)
        for n in every if len(p.frames) < 20 else (1, 2, 17, 31):
            out.append(frame_case(name, blob, n))
        if "go back" in name:
            continue
        for n in sorted({1, 2, len(p.frames)}):
            if n <= len(p.frames):
                out.append(frame_case(name, blob, n, "stored"))
        if p.still:
            out.append(frame_case(name, blob, 0))
            out.append(frame_case(name, blob, 0, "stored"))
        else:
            out.append(error(f"{name}: no frame 0", blob, "noFrame", {"frame": 0}, first=1,
                             last=len(p.frames)))
        out.append(error(f"{name}: a frame past the last", blob, "noFrame", {"frame": 99},
                         first=0 if p.still else 1, last=len(p.frames)))
        out.append(error(f"{name}: a frame below 0", blob, "noFrame", {"frame": -3},
                         first=0 if p.still else 1, last=len(p.frames)))
    one = Animation(4, 3, 0, 4)
    one.add(samples(4, 3, 0, 4, 2))
    out.append(case("an animation of one picture is a still one", one.png()))
    out.append(error("no frame 0 of an animation of one picture", one.png(), "onePicture", {"frame": 0}))

    a = Animation(4, 3, 2, 8)
    for k in range(4):
        a.add(samples(4, 3, 2, 8, k + 1))
    good = a.png()
    # Its numbers: fcTL 0, then fcTL 1 and fdAT 2, fcTL 3 and fdAT 4, fcTL 5 and fdAT 6
    at = [i - 4 for i in range(len(good)) if good[i:i + 4] in (b"fcTL", b"fdAT")]
    for name, swap, frame, chunk_at in (("two frames' numbers swapped", {1: 3, 3: 1}, 2, 1),
                                        ("a frame's data out of order", {4: 5, 5: 4}, 3, 4),
                                        ("a number twice", {6: 5}, 4, 6)):
        out.append(error(name, a.png(swap=swap), "frameOrder", frame=frame, offset=offset(at[chunk_at])))
    for said in (0, 3, 5):
        out.append(error(f"{said} frames said and 4 there", a.png(count=said), "frameCount", said=said,
                         count=4))
    p = Png(good)
    out.append({"name": "5 frames said and 4 there: what's there, kept",
                "params": {"keepRows": True, "frame": 4}, **file_in(a.png(count=5)),
                "out": outputs(p, p.drawn(4), p.frames[3])})
    for name, w, h, x, y in (("past the right", 2, 2, 3, 0), ("past the bottom", 2, 2, 0, 2),
                             ("far away", 1, 1, 2 ** 31, 2 ** 31)):
        b = Animation(4, 3, 2, 8).add(samples(4, 3, 2, 8)).add(samples(w, h, 2, 8), x, y)
        out.append(error(f"a frame {name}", b.png(), "frameOutside", frame=2, width=w, height=h, x=x, y=y))
    b = Animation(4, 3, 2, 8).add(samples(2, 3, 2, 8))
    out.append(error("the picture is the first frame, and smaller", b.png(), "frameOutside", frame=1, width=2,
                     height=3, x=0, y=0))
    for dispose, blend in ((3, 0), (0, 2)):
        b = Animation(4, 3, 2, 8).add(samples(4, 3, 2, 8), dispose=dispose, blend=blend)
        out.append(error(f"disposal {dispose}, blend {blend}", b.png(), "frameRules", frame=1,
                         offset=offset(33 + 20)))
    b = Animation(4, 3, 2, 8).add(samples(4, 3, 2, 8))
    more = chunk(b"fcTL", struct.pack(">IIIIIHHBB", 1, 4, 3, 0, 0, 1, 1, 0, 0))
    out.append(error("a frame without data", b.png(count=2, end=more + IEND), "noFrameData", frame=2))
    # Cut in the third frame's data: the frames before it are there, and its rows up to there
    third = at[4]
    cut = good[:third + 12 + 9]
    got = len(zlib.decompressobj().decompress(cut[third + 12:]))
    out.append(error("cut in the frame's data", cut, "endsInRow", {"frame": 3}, row=got // 13 + 1, rows=3,
                     offset=offset(len(cut))))
    out.append(error("cut after the frame", cut, "fileEnds", {"frame": 2}, offset=offset(len(cut))))
    out.append({"name": "cut after the frame, kept", "params": {"keepRows": True, "frame": 2}, **file_in(cut),
                "out": {**outputs(p, p.drawn(2), p.frames[1]), "frames": number(3)}})
    out.append(error("cut before the frame", cut, "fileEnds", {"frame": 4}, offset=offset(len(cut))))
    out.append(error("cut before the frame, kept", cut, "noFrame", {"frame": 4, "keepRows": True}, first=1,
                     last=3))
    # The last frame, 3 rows at y 1, cut after its first: the canvas to there is whole
    c = Animation(4, 5, 2, 8)
    c.add(samples(4, 5, 2, 8, 1)).add(samples(4, 3, 2, 8, 2), 0, 1)
    raw = zlib.compress(raw_data(samples(4, 3, 2, 8, 2), 2, 8), 0)
    whole = Png(c.png())
    start = c.png().rindex(b"fdAT") - 4
    cut = c.png()[:start] + struct.pack(">I", len(raw) + 4) + b"fdAT" + struct.pack(">I", 2) + raw[:7 + 13]
    out.append({"name": "a frame's rows kept: the canvas down to them",
                "params": {"keepRows": True, "frame": 2}, **file_in(cut),
                "out": outputs(whole, shorter(whole.drawn(2), 2), whole.frames[1])})
    out.append({"name": "a frame's rows kept, as stored",
                "params": {"keepRows": True, "frame": 2, "take": "stored"}, **file_in(cut),
                "out": outputs(whole, shorter(whole.stored(whole.frames[1]), 1), whole.frames[1])})
    # A frame whose pixels are all there, and only their checksum is wrong: no row is lost, in a
    # frame inside the canvas and in one that reaches its last row
    for name, h, x, y in (("inside", 10, 1, 1), ("at the bottom", 4, 2, 2)):
        d = Animation(4, h, 6, 8).add(samples(4, h, 6, 8, 1)).add(samples(2, 2, 6, 8, 2), x, y)
        d.add(samples(1, 1, 6, 8, 3))
        good = Png(d.png())
        bad, end = wrong_sum(d.png(), 2)
        for n in (2, 3):
            out.append(error(f"a frame's own checksum, {name}, frame {n}", bad, "dataSum", {"frame": n},
                             offset=offset(end)))
            out.append({"name": f"a frame's own checksum, {name}, frame {n} kept",
                        "params": {"keepRows": True, "frame": n}, **file_in(bad),
                        "out": {**outputs(good, good.drawn(n), good.frames[n - 1]), "facts": {"text": json.dumps({
                            "frames": 3, "first": 1, "frame": n, "x": x if n == 2 else 0, "y": y if n == 2 else 0,
                            "width": 2 if n == 2 else 1, "height": 2 if n == 2 else 1, "delay": 1, "delayOf": 10,
                            "rows": h, "of": h, "damage": {"key": f"{OP}.errors.dataSum",
                                                           "values": {"offset": offset(end)}}},
                            separators=(",", ":"))}}})
    return out


# ---- what the node says ----------------------------------------------------------------------------

def facts_cases():
    out = []

    def says(name, blob, facts, **params):
        out.append({"name": f"says: {name}", "params": params, **file_in(blob),
                    "out": {"facts": {"text": json.dumps(facts, separators=(",", ":"), ensure_ascii=False)}}})
    grey = samples(3, 2, 0, 8)

    def with_(*before):
        return png(grey, 0, 8, before=b"".join(before))
    still = {"frames": 1, "first": 1}
    profile = chunk(b"iCCP", b"Display P3\0\0" + zlib.compress(b"a profile"))
    gamma = chunk(b"gAMA", struct.pack(">I", 45455))
    says("nothing", with_(), still)
    says("a gamma", with_(gamma), {**still, "gamma": "0.45455"})
    says("a gamma with sRGB", with_(gamma, chunk(b"sRGB", b"\0")), still)
    says("a profile, and its gamma", with_(gamma, profile), {**still, "profile": "Display P3"})
    says("a profile's name in Latin-1", with_(chunk(b"iCCP", "é \"x\"".encode("latin-1") + b"\0\0x")),
         {**still, "profile": "é \"x\""})
    says("HDR", with_(chunk(b"cICP", bytes([9, 16, 0, 1]))), {**still, "profile": "cICP 9/16/0", "hdr": "PQ"})
    says("HLG", with_(chunk(b"cICP", bytes([9, 18, 0, 1]))), {**still, "profile": "cICP 9/18/0", "hdr": "HLG"})
    for name, order, mark in (("little-endian", "<", b"II"), ("big-endian", ">", b"MM")):
        exif = mark + struct.pack(order + "HIHHHIHHI", 42, 8, 1, 0x0112, 3, 1, 6, 0, 0)
        says(f"a rotation, {name}", with_(chunk(b"eXIf", exif)), {**still, "orientation": 6})
    says("a chunk that isn't used", png(samples(2, 2, 6, 8), 6, 8, before=chunk(b"tRNS", bytes(6))),
         {**still, "unused": "tRNS"})
    says("a palette", png(samples(4, 3, 3, 8, 3, 4), 3, 8, palette=colours(5)), {**still, "colours": 5})
    cut = png(grey, 0, 8, level=0)[:8 + 25 + 8 + 7 + 4 + 2]
    says("a damaged picture", cut, {**still, "rows": 1, "of": 2, "damage": {
        "key": f"{OP}.errors.endsInRow", "values": {"row": "2", "rows": "2", "offset": offset(len(cut))}}},
         keepRows=True)
    blob = animations()["the file's own picture isn't in it"]
    says("a frame", blob, {"frames": 2, "first": 0, "frame": 1, "x": 4, "y": 2, "width": 2, "height": 2,
                           "delay": 1, "delayOf": 0})
    says("the picture that isn't in the animation", blob, {
        "frames": 2, "first": 0, "frame": 0, "x": 0, "y": 0, "width": 6, "height": 4}, frame=0)
    return out


# ---- PngSuite --------------------------------------------------------------------------------------

SUITE = FOLDER + "pngsuite.json"
# What each damaged file has wrong, from the suite's own README
SUITE_ERRORS = {
    "xs1n0g01": ("notPicture", {}), "xs2n0g01": ("notPicture", {}), "xs4n0g01": ("notPicture", {}),
    "xs7n0g01": ("notPicture", {}), "xcrn0g04": ("notPicture", {}), "xlfn0g04": ("notPicture", {}),
    "xhdn0g08": ("checksum", {"chunk": "IHDR", "offset": "0x8"}),
    "xc1n0g08": ("badColour", {"colour": 1, "depth": 8}), "xc9n2c08": ("badColour", {"colour": 9, "depth": 8}),
    "xd0n2c08": ("badColour", {"colour": 2, "depth": 0}), "xd3n2c08": ("badColour", {"colour": 2, "depth": 3}),
    "xd9n2c08": ("badColour", {"colour": 2, "depth": 99}), "xdtn0g01": ("noData", {}),
    "xcsn0g01": ("checksum", {"chunk": "IDAT", "offset": None}),
}


def suite_files(folder):
    if folder:
        return {f.stem: f.read_bytes() for f in sorted(Path(folder).glob("*.png")) if len(f.stem) == 8 and
                f.stem != "PngSuite"}
    doc = json.loads((OPS / SUITE).read_text(encoding="utf-8"))
    return {c["name"]: base64.b64decode(c["in"]["in"]["base64"]) for c in doc["cases"]}


def suite_cases(files):
    out = []
    for name, blob in files.items():
        given = {"in": {"in": {"base64": base64.b64encode(blob).decode()}}}
        if name in SUITE_ERRORS:
            key, more = SUITE_ERRORS[name]
            if more.get("offset", "") is None:
                more = {**more, "offset": offset(blob.index(b"IDAT") - 4)}
            out.append({"name": name, **given, "error": err(key, **more)})
        else:
            p = Png(blob)
            out.append({"name": name, **given, "out": outputs(p, p.stored())})
    return out


# ---- the examples ----------------------------------------------------------------------------------

# A square that goes over a checkered ground: 3 frames of 12 × 8, 80 ms each
def square():
    ground = [[((x // 2 + y // 2) % 2,) for x in range(12)] for y in range(8)]
    a = Animation(12, 8, 3, 2, palette=[(235, 238, 242, 255), (208, 214, 222, 255), (214, 72, 60, 255)])
    a.add(ground, num=80, den=1000)
    for x in (1, 5, 8):
        a.add(flat(3, 4, (2,)), x, 2, dispose=PREVIOUS, num=80, den=1000)
    return a.png()


def small_icon():
    rows = [[(1,) if x in (0, 7) or y in (0, 7) or (x in (3, 4) and y in (3, 4)) else (0,)
             for x in range(8)] for y in range(8)]
    return png(rows, 3, 1, palette=[(255, 255, 255, 255), (31, 78, 140, 255)], kinds=(0,))


def examples():
    icon, moving = small_icon(), square()

    def one(name, blob, port, value, **params):
        return values.example(name, {"file": values.input_node(blob.hex()),
                                     "decode": values.op_node(OP, **params)},
                              [("file.out", "decode.in")], "decode", port, value)
    p, m = Png(icon), Png(moving)
    out = [one("icon", icon, "image", p.stored().value),
           one("animation-frame", moving, "image", m.drawn(3).value, frame=3),
           one("palette", icon, "palette", values.Image(
               values.RGBA8, 2, 1, b"".join(bytes(c) for c in p.palette)).value)]
    # 24 bits: blue, green, red, the bottom row first, each row up to 4 bytes
    red, green, blue = (214, 72, 60), (46, 160, 90), (31, 78, 140)
    rows = [[red, red, green], [red, blue, green]]
    data = b"".join(b"".join(bytes(px[::-1]) for px in row).ljust(12, b"\0") for row in reversed(rows))
    bitmap = b"BM" + struct.pack("<IIIIiiHHIIiiII", 54 + len(data), 0, 54, 40, 3, 2, 1, 24, 0, len(data), 0, 0, 0,
                                 0) + data
    out.append(one("bitmap", bitmap, "image", values.Image(
        values.RGBA8, 3, 2, b"".join(bytes((*px, 255)) for row in rows for px in row)).value))
    for e in out:
        e["source"] = SOURCE
    spec = importlib.util.spec_from_file_location("gif_oracle", HERE / "gif-oracle.py")
    gifs = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gifs)
    moving = gifs.square()
    out.insert(2, {**one("gif-frame", moving, "image", gifs.Gif(moving).drawn(2).value, frame=2),
                   "source": gifs.SOURCE})
    return out


# ---- the graph scenario ----------------------------------------------------------------------------

def scenario():
    """An animation's frames one after another on one node, as a person steps through them: a frame can
    start from what the run before it left, and must give the same"""
    moving = animations()["every disposal and blend, RGBA"]
    deep = animations()["RGBA 16, interlaced"]
    back = {lace: animations()["RGBA 8, whole frames that go back, instead of what's there" + lace]
            for lace in ("", ", interlaced")}

    def frame(node, blob, n, edit):
        image = Png(blob).drawn(n)
        return [{"name": f"{node}, to frame {n}", "edit": edit},
                {"name": f"{node}, frame {n}", "request": {"node": node, "port": "image"},
                 "expect": {"outcome": "value", "out": values.out_of(image.value)}}]

    def param(node, n):
        return {"setParam": {"node": node, "param": "frame", "value": n}}
    steps = []
    for n in [*range(1, 19), 7, 8, 3, 18]:
        steps.extend(frame("decode", moving, n, param("decode", n)))
    for n in (2, 3, 4, 7, 5):
        steps.extend(frame("deep", deep, n, {"setInput": {"node": "n", "value": {
            **number(n), "valueType": "number"}}}))
    for node, lace in (("back", ""), ("backLaced", ", interlaced")):
        for n in [*range(1, 12), 8, 9, 4, 5]:
            steps.extend(frame(node, back[lace], n, param(node, n)))
    steps.append({"name": "a list of files", "edit": {"connect": {"from": "list.out", "to": "each.in"}},
                  "expect": {"refused": "engine.errors.listOfImages"}})

    def given(blob):
        return {"type": "input", "value": {"hex": blob.hex(), "valueType": "bytes"}}
    return {
        "source": "made: frames of two animations in the order a person goes through them, by hand and "
                  "from a wire, and a list of files, refused. The pictures are " + SOURCE + "'s",
        "graph": {
            "nodes": {"moving": given(moving), "deepFile": given(deep),
                      "backFile": given(back[""]),
                      "backLacedFile": given(back[", interlaced"]),
                      "n": {"type": "input", "value": {**number(1), "valueType": "number"}},
                      "list": {"type": "input", "value": {"list": {"type": "bytes", "items": [
                          {"hex": "00"}, {"hex": "01"}]}}},
                      "decode": values.op_node(OP), "deep": values.op_node(OP), "back": values.op_node(OP),
                      "backLaced": values.op_node(OP), "each": values.op_node(OP)},
            "wires": [{"from": a, "to": b} for a, b in (("moving.out", "decode.in"), ("deepFile.out", "deep.in"),
                                                        ("backFile.out", "back.in"),
                                                        ("backLacedFile.out", "backLaced.in"),
                                                        ("n.out", "deep.frame"))],
        },
        "steps": steps,
    }


# ---- the files -------------------------------------------------------------------------------------

def files(suite):
    def doc(cases, source):
        names = [c["name"] for c in cases]
        assert len(set(names)) == len(names), sorted(n for n in names if names.count(n) > 1)
        return {"source": source, "made": f"python -I -B {SOURCE} --write", "cases": cases}
    own = ("PNGs made from the text of ISO/IEC 15948 and the PNG specification's third edition with "
           "Python's zlib, read back and composed by the independent model in " + SOURCE)
    return {
        FOLDER + "made.json": doc(made_cases(), own),
        FOLDER + "damaged.json": doc(damaged_cases() + refused_cases(), own +
                                     "; where each is damaged is worked out from the format"),
        FOLDER + "animation.json": doc(animation_cases(), own),
        FOLDER + "facts.json": doc(facts_cases(), own),
        SUITE: doc(suite_cases(suite),
                   "PngSuite (2017-07-19, http://www.schaik.com/pngsuite/), its files as they are; the "
                   "pixels by the independent reader in " + SOURCE + ". Permission to use, copy, modify "
                   "and distribute these images for any purpose and without fee is hereby granted. (c) "
                   "Willem van Schaik, 1996, 2011"),
        "image/decode/examples.json": {"$schema": "../../examples.schema.json", "examples": examples()},
        "graphs/image-frames.json": scenario(),
    }


def check_or_write(docs, write):
    for name, want in docs.items():
        path = OPS / name
        if write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(want, ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
                            newline="\n")
        else:
            assert json.loads(path.read_text(encoding="utf-8")) == want, name
    print("vectors:", ", ".join(f"{Path(n).stem} {len(d['cases'])}" for n, d in docs.items() if "cases" in d))


def check_pillow(suite):
    """Every still picture, and every frame as it's drawn, read by Pillow too"""
    from io import BytesIO
    from PIL import Image as Pillow
    checked = skipped = 0
    blobs = {c["name"]: base64.b64decode(c["in"]["in"]["base64"]) if "base64" in c["in"]["in"]
             else bytes.fromhex(c["in"]["in"]["hex"]) for c in made_cases()}
    del blobs["frames without an animation"]  # it takes them for one
    blobs |= {n: b for n, b in suite.items() if n not in SUITE_ERRORS}
    for name, blob in blobs.items():
        p = Png(blob)
        image = Pillow.open(BytesIO(blob))
        want = p.stored()
        if p.depth == 16 and p.colour != 0 or p.clear:
            skipped += 1  # it reads 16-bit colour as 8 and tRNS its own way
            continue
        image.load()
        if want.fmt == values.GREY16:
            assert list(image.getdata()) == [px[0] for r in want.rows()[0] for px in r], name
        elif want.fmt == values.INDEX8:
            assert bytes(image.getdata()) == want.pixels, name
        else:
            assert list(image.convert("RGBA").getdata()) == [px for r in want.rgba8() for px in r], name
        checked += 1
    drawn = 0
    for name, blob in animations().items():
        # It has no reader for an interlaced frame, and clears an RGB picture to black
        if name != "31 frames, opaque" and not (name.startswith("RGB 8, whole frames that go back") and
                                                "interlaced" not in name):
            continue
        image, p = Pillow.open(BytesIO(blob)), Png(blob)
        for n in range(len(p.frames)):
            image.seek(n)
            assert list(image.convert("RGB").getdata()) == [
                px[:3] for r in p.drawn(n + 1).rgba8() for px in r], (name, n + 1)
            drawn += 1
    print(f"Pillow: {checked} pictures the same, {drawn} frames too; {skipped} it reads by its own rules")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--pillow", action="store_true")
    parser.add_argument("--suite")
    parser.add_argument("--files")
    args = parser.parse_args()
    if not (args.check or args.write or args.pillow or args.files):
        parser.error("one of --check, --write, --pillow and --files")
    suite = suite_files(args.suite)
    if args.pillow:
        check_pillow(suite)
    if args.files:
        folder = Path(args.files)
        folder.mkdir(parents=True, exist_ok=True)
        said = {}
        for k, (name, blob) in enumerate(animations().items()):
            (folder / f"a{k}.png").write_bytes(blob)
            p = Png(blob)
            said[f"a{k}.png"] = {"name": name, "width": p.width, "height": p.height, "frames": [
                {"ms": float(Fraction(f["num"] * 1000, f["den"] or 100)),
                 "rgba": [list(px) for r in p.drawn(n + 1).rgba8() for px in r]}
                for n, f in enumerate(p.frames)]}
        (folder / "frames.json").write_text(json.dumps(said), encoding="utf-8")
    if not (args.check or args.write):
        return
    check_or_write(files(suite), args.write)


if __name__ == "__main__":
    main()
