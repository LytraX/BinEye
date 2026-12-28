#!/usr/bin/env python3
"""Decode image's oracle for WebPs: a writer of its own for simple lossless ones after RFC 9649, so that
where each pixel lies is known, and Pillow, which has a libwebp of its own, for all others.

  python -B scripts/bitsmixer/webp-oracle.py --check     the vectors as written, compared
  python -B scripts/bitsmixer/webp-oracle.py --write     writes them
  python -B scripts/bitsmixer/webp-oracle.py --random <dir> [--count 2000] [--seed 1] [--large 160]
      [--files <folder>]
      writes random cases into <dir>/image/decode/vectors: files by this writer and by Pillow's, and those of
      <folder>. <dir> is a copy of src-shared/ops without its vectors, in a copy of src-shared, for
      bm-engine-tests --ops <dir> --op image.file.decode --vectors
      with --animations: animated ones, whole and cut
  python -B scripts/bitsmixer/webp-oracle.py --pillow [--count 300] [--seed 1]
      how far libwebp's compositor, which draws Pillow's frames, is from the standard's formula
  python -B scripts/bitsmixer/webp-oracle.py --ffmpeg <program> [--count 300] [--seed 1] [--files <folder>]
      has FFmpeg's own decoder read random lossy files, and compares its planes, put together by the
      formulas below, with Pillow's pixels
  python -B scripts/bitsmixer/webp-oracle.py --bench <dir>
      writes pictures of 12 and 50 megapixels by Pillow's writer, for the runner's --bench-pictures

Nothing is taken from the engine. The image value is image-oracle.py's, from ENGINE.md's table. A lossless
file's pixels are those it was made from. A lossy one's are what Pillow reads: the standard gives the samples
(RFC 6386), and leaves open how the halved colours grow; Pillow has libwebp's way, as browsers do. An
animation's frames are pictures like these, put together here by the standard's rules.
"""

import argparse
import base64
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import random
import re
import struct
import subprocess

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("jpeg_oracle", HERE / "jpeg-oracle.py")
jpeg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(jpeg)
base, values = jpeg.base, jpeg.values

SOURCE = "scripts/bitsmixer/webp-oracle.py"
FOLDER = base.FOLDER
file_in, error, offset, facts_out = base.file_in, base.error, base.offset, jpeg.facts_out


# ---- the file --------------------------------------------------------------------------------------

def chunk(name, data):
    return name + struct.pack("<I", len(data)) + data + b"\0" * (len(data) % 2)


def riff(*chunks, more=0):
    body = b"WEBP" + b"".join(chunks)
    return b"RIFF" + struct.pack("<I", len(body) + more) + body


def chunks_of(blob):
    """[name, data] of each chunk"""
    at, out = 12, []
    while at + 8 <= len(blob):
        n = struct.unpack("<I", blob[at + 4:at + 8])[0]
        out.append((blob[at:at + 4], blob[at + 8:at + 8 + n]))
        at += 8 + n + n % 2
    return out


def vp8x(w, h, flags=0):
    return chunk(b"VP8X", bytes((flags, 0, 0, 0)) + (w - 1).to_bytes(3, "little") + (h - 1).to_bytes(3, "little"))


# ---- a lossless picture, section 3 of RFC 9649 ------------------------------------------------------

class Bits:
    """The least significant bit first"""

    def __init__(self):
        self.value = self.count = 0

    def put(self, v, n):
        self.value |= v << self.count
        self.count += n

    def code(self, v, n):
        """A prefix code: its first bit first"""
        for i in range(n - 1, -1, -1):
            self.put(v >> i & 1, 1)

    def bytes(self):
        return self.value.to_bytes((self.count + 7) // 8, "little")


# A prefix code's lengths are coded with lengths themselves, which come in this order
LENGTHS_IN = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]


def put_lengths(b, lengths):
    """A code by its symbols' lengths, of which there are 0, 8 and 9"""
    b.put(0, 1)
    of = {0: 1, 8: 2, 9: 2}
    b.put(13 - 4, 4)  # thirteen of LENGTHS_IN: up to 9
    for n in LENGTHS_IN[:13]:
        b.put(of.get(n, 0), 3)
    b.put(0, 1)
    codes = {0: (0, 1), 8: (2, 2), 9: (3, 2)}
    for n in lengths:
        b.code(*codes[n])


def canonical(lengths):
    out, code = {}, 0
    for n in (8, 9):
        code <<= 1 if n == 9 else 0
        for s, of in enumerate(lengths):
            if of == n:
                out[s] = code, n
                code += 1
    return out


# Greens of 0 to 253 take 8 bits, 254 and 255 and the two shortest copies 9; every other colour 8
GREEN = [8] * 254 + [9] * 4 + [0] * 22
PLAIN = [8] * 256


def lossless(w, h, pixels, copy_at=None, minus_green=False, hint=1):
    """A VP8L chunk's data without any trick: 32 bits a pixel, or 33 with a green of 254 or 255. Returns it
    and the bit where each pixel ends. At `copy_at` it has a copy of a pixel that is before the first"""
    b = Bits()
    b.put(0x2F, 8)
    b.put(w - 1, 14)
    b.put(h - 1, 14)
    b.put(hint, 1)
    b.put(0, 3)
    if minus_green:
        b.put(1, 1)
        b.put(2, 2)
    b.put(0, 1)  # no more transforms
    b.put(0, 1)  # no colour cache
    b.put(0, 1)  # one group of codes
    for lengths in (GREEN, PLAIN, PLAIN, PLAIN):
        put_lengths(b, lengths)
    for v, n in ((1, 1), (0, 1), (1, 1), (39, 8)):  # the distances' code: one symbol, of no bits
        b.put(v, n)
    green, plain = canonical(GREEN), canonical(PLAIN)
    head, ends = b.count, []
    parts = Bits()
    for i in range(w * h):
        r, g, bl, a = pixels[4 * i:4 * i + 4]
        if i == copy_at:
            parts.code(*green[256])
            parts.put(0, 18)  # what the distance 39 has more: 786,433 less the 120 near ones
        if minus_green:
            r, bl = (r - g) & 255, (bl - g) & 255
        parts.code(*green[g])
        for v in (r, bl, a):
            parts.code(*plain[v])
        ends.append(head + parts.count)
    b.put(parts.value, parts.count)
    return b.bytes(), ends


# ---- what a file's pixels are ----------------------------------------------------------------------

def pillow(blob):
    from PIL import Image
    with Image.open(io.BytesIO(blob)) as im:
        im.load()
        return im.mode, im.width, im.height, im.tobytes()


def write(mode, w, h, data, **how):
    """By Pillow's libwebp; `exact` keeps the colours under an alpha of 0"""
    from PIL import Image
    file = io.BytesIO()
    Image.frombytes(mode, (w, h), data).save(file, "WEBP", exact=True, **how)
    return file.getvalue()


def rgba(read, rows=None, left=0):
    mode, w, h, data = read
    h = h if rows is None else rows
    if mode == "RGBA":
        px = data[:w * h * 4]
    else:
        assert mode == "RGB", mode
        px = bytearray(b"\xFF" * (w * h * 4))
        for c in range(3):
            px[c::4] = data[c:w * h * 3:3]
    return values.Image(values.RGBA8, w, h, bytes(px), left_out=left)


def case(name, blob, read=None, facts=None, left=0, rows=None, **params):
    out = jpeg.outputs(rgba(read or pillow(blob), rows, left))
    if facts is not None:
        out.update(facts_out(**facts))
    return {"name": name, "params": params, **file_in(blob), "out": out}


# ---- the pictures ----------------------------------------------------------------------------------

def picture(rng, w, h, mode, kind):
    """Noise, slopes, slopes with noise, or a few colours"""
    n = len(mode)
    if kind == "noise":
        return rng.randbytes(w * h * n)
    if kind == "colours":
        some = [rng.randbytes(n) for _ in range(rng.choice((1, 2, 3, 4, 5, 16, 17, 200)))]
        return b"".join(rng.choice(some) for _ in range(w * h))
    a, b, c = (rng.uniform(-8, 8) for _ in range(3))
    most = 30 if kind == "slopes and noise" else 0
    return bytes(int(a * x + b * y + c * z * 9 + rng.random() * most) & 255
                 for y in range(h) for x in range(w) for z in range(n))


KINDS = ("noise", "slopes", "slopes and noise", "colours")


def small_picture():
    """The example's: a leaf's outline on nothing, its edge half there"""
    w, h, out = 16, 12, bytearray()
    for y in range(h):
        for x in range(w):
            d = ((x - 7.5) / 7) ** 2 + ((y - 5.5) / 5) ** 2 + 0.03 * (x - 7.5) * (y - 5.5) / 2
            a = 255 if d < 0.75 else 128 if d < 1.05 else 0
            vein = abs((x - 7.5) + 1.4 * (y - 5.5)) < 0.8
            out += bytes((200, 220, 120, a) if vein and a else (40 + 6 * x, 140 - 5 * y, 60, a) if a else bytes(4))
    return w, h, bytes(out)


# Four parts of the picture's data, which Pillow's writer has no way to ask for: libwebp 1.6.0's own writer
# made it, of 40 × 70 pixels
PARTS = """UklGRkABAABXRUJQVlA4IDQBAAAwCgCdASooAEYAPrVIn0suJKMvMRIMkeAWiWgAnTKEfYyBLY1pQ7Vvfz0en/6f/SJt+G/JAD4MTGiIP4fQnG
JKdW8PF/9IeuqNkoBTeopbKEDyKUCPuQZWaMAA/tc1xkYwrsyl9m3kj96mKRV/nHTiQrfa4hPAtJ+ZCWlVuBHVQFsadTNLKbaZSn9REYG3IW6k
JrkaP+jrvXuquzH4yMcnnYblE+ikvnzWXHud4s4eqV3lf4mv2fVc8KMexNorfq8E4ejJS5fpqU+06/dbHXaRl/cfYMtqlhI8dXp5ABOFom0XHu
Jg82UWyd/r+bolAGOxH94dGVwCzFJcZeswWv0NmTIW/TLvi49JbWkFUoP6mz+u6B3dIcYwHKr6Si549midXRWE+JZZLwO1vnFC+YcsIAAAAA=="""


def sound_cases():
    rng, out = random.Random(328), []
    w, h, px = small_picture()
    out.append(case("lossless with alpha", write("RGBA", w, h, px, lossless=True), ("RGBA", w, h, px)))
    for size in ((1, 1), (2, 1), (1, 3), (5, 4), (16, 16), (17, 33)):
        for mode in ("RGB", "RGBA"):
            data = picture(rng, *size, mode, "slopes and noise")
            name = f"{mode}, {size[0]} × {size[1]}"
            out.append(case(f"lossless {name}", write(mode, *size, data, lossless=True), (mode, *size, data)))
            out.append(case(f"lossy {name}", write(mode, *size, data, quality=75)))
    for colours in (1, 2, 4, 16, 200):
        some = [rng.randbytes(4) for _ in range(colours)]
        data = b"".join(rng.choice(some) for _ in range(19 * 10))
        out.append(case(f"lossless of {colours} colours", write("RGBA", 19, 10, data, lossless=True, method=6),
                        ("RGBA", 19, 10, data)))
    for method in (0, 3, 6):
        data = picture(rng, 40, 21, "RGBA", "slopes")
        out.append(case(f"lossless, effort {method}", write("RGBA", 40, 21, data, lossless=True, method=method, quality=100),
                        ("RGBA", 40, 21, data)))
    for quality in (0, 30, 100):
        data = picture(rng, 35, 50, "RGB", "slopes and noise")
        out.append(case(f"lossy, quality {quality}", write("RGB", 35, 50, data, quality=quality)))
    for quality in (0, 60, 100):
        data = picture(rng, 21, 40, "RGBA", "slopes")
        out.append(case(f"lossy, alpha's quality {quality}", write("RGBA", 21, 40, data, quality=60, alpha_quality=quality)))
    hidden = b"".join(bytes((200, 30 + 3 * x, 9 * y, 0 if (x + y) % 3 else 255)) for y in range(20) for x in range(20))
    out.append(case("lossy, colours under an alpha of 0", write("RGBA", 20, 20, hidden, quality=90)))
    # The alpha as it is, its filters in turn: a chunk of its own before a picture without one
    flat = write("RGB", 6, 5, bytes((90, 120, 40)) * 30, quality=80)
    data = dict(chunks_of(flat))[b"VP8 "]
    alphas = rng.randbytes(30)
    _, _, _, colours = pillow(flat)
    for kind in range(4):
        made = with_alpha(6, 5, data, kind, alphas)
        px = b"".join(colours[3 * i:3 * i + 3] + alphas[i:i + 1] for i in range(30))
        out.append(case(f"lossy, its alpha not compressed, filter {kind}", made, ("RGBA", 6, 5, px)))
    if PARTS:
        out.append(case("lossy, its data in four parts", base64.b64decode(PARTS)))
    # This writer's
    for name, how in (("plain", {}), ("green taken off", {"minus_green": True}), ("said to have no alpha", {"hint": 0})):
        px = picture(rng, 7, 5, "RGBA", "noise")
        out.append(case(f"lossless, {name}", riff(chunk(b"VP8L", lossless(7, 5, px, **how)[0])), ("RGBA", 7, 5, px)))
    # The chunks around it
    px = picture(rng, 3, 2, "RGBA", "noise")
    one, read = chunk(b"VP8L", lossless(3, 2, px)[0]), ("RGBA", 3, 2, px)
    out += [
        case("bytes after the file", riff(one) + b"more", read, {}, 4),
        case("chunks nobody knows", riff(vp8x(3, 2), chunk(b"abcd", b"xyz"), one, chunk(b"efgh", b"1")), read, {}),
        case("a second picture", riff(vp8x(3, 2), one, chunk(b"VP8L", lossless(3, 2, bytes(24))[0])), read, {}),
        case("4 bytes said that aren't there", riff(one, more=4), read, {}),
        case("alpha beside a lossless picture", riff(vp8x(3, 2, 16), chunk(b"ALPH", b"\0" + bytes(6)), one), read, {}),
    ]
    extra = lossless(3, 2, px)[0]
    out.append(case("bytes in the picture's chunk after its last row", riff(chunk(b"VP8L", extra + bytes(range(1, 21)))), read, {},
                    20))
    out.append(case("lossy, an alpha after the picture", riff(vp8x(6, 5, 16), chunk(b"VP8 ", data), chunk(b"ALPH", b"\0" + alphas)),
                    ("RGB", 6, 5, colours), {}))
    return out


def with_alpha(w, h, data, kind, alphas):
    """An ALPH chunk, section 2.7.1.2: not compressed, filtered by the one to the left, above or both"""
    def at(x, y):
        return alphas[y * w + x]

    def guess(x, y):
        if not kind or x == y == 0:
            return 0
        if y == 0 or (kind == 1 and x):
            return at(x - 1, y)
        if x == 0 or kind == 2:
            return at(x, y - 1)
        return min(255, max(0, at(x - 1, y) + at(x, y - 1) - at(x - 1, y - 1)))
    kept = bytes((at(x, y) - guess(x, y)) & 255 for y in range(h) for x in range(w))
    return riff(vp8x(w, h, 16), chunk(b"ALPH", bytes((kind << 2,)) + kept), chunk(b"VP8 ", data))


def facts_cases():
    out = []
    px = bytes(range(24))
    one, read = chunk(b"VP8L", lossless(3, 2, px)[0]), ("RGBA", 3, 2, px)
    icc = chunk(b"ICCP", jpeg.profile("Display P3"))
    turned = jpeg.tiff([(0x112, 3, 6)])
    for name, blob, facts in (
            ("nothing", riff(one), {}),
            ("a profile's name", riff(vp8x(3, 2, 32), icc, one), {"profile": "Display P3"}),
            ("a profile without a name", riff(vp8x(3, 2, 32), chunk(b"ICCP", b"something"), one), {"profile": "ICC"}),
            ("turned", riff(vp8x(3, 2, 8), one, chunk(b"EXIF", turned)), {"orientation": 6}),
            ("turned, little end first", riff(vp8x(3, 2, 8), one, chunk(b"EXIF", jpeg.tiff([(0x112, 3, 8)], False))),
             {"orientation": 8}),
            ("turned, with a JPEG's name before it", riff(vp8x(3, 2, 8), one, chunk(b"EXIF", b"Exif\0\0" + turned)),
             {"orientation": 6}),
            ("upright", riff(vp8x(3, 2, 8), one, chunk(b"EXIF", jpeg.tiff([(0x112, 3, 1)]))), {"orientation": 1}),
            ("both", riff(vp8x(3, 2, 40), icc, one, chunk(b"EXIF", turned)), {"profile": "Display P3", "orientation": 6})):
        out.append(case(f"says: {name}", blob, read, facts))
    for name, *how in (("the end is zeros", 60, 0, False, 272, 9), ("the end is zeros, 15 of them read", 125, 40, True, 15, 40),
                       ("the end is zeros, 16 of them read", 124, 40, False, 16, 41), ("3 zeros not read", 124, 2, False, 16, 3),
                       ("4 zeros not read", 124, 3, False, 16, 4)):
        out.append(emptied(f"says: {name}", *how))
    return out


def emptied(name, whole, after, green, read, unread):
    """A lossless picture of 16 × 8 pixels, whose data is zeros after `whole` of them, with `after` bytes of
    zeros more. A zero green takes 8 bits, those that were there 9: some of the zeros are no pixel's.
    `green`: the last pixel that isn't lost has zeros too, after its green. `read` and `unread` are how many of
    the zeros are pixels' and how many aren't"""
    w, h, rng = 16, 8, random.Random(8)
    px = b"".join(bytes((rng.randrange(1, 255), 255, rng.randrange(1, 255), rng.randrange(1, 255))) for _ in range(whole))
    if green:
        px = px[:-4] + b"\0\xFF\0\0"
    px += bytes(4 * w * h - len(px))
    lost = b"".join(bytes((9, 255, 9, 9)) for _ in range(w * h - whole))
    data, ends = lossless(w, h, px[:4 * whole] + lost)
    kept = int.from_bytes(data, "little") & (1 << ends[whole - 1]) - 1
    data = kept.to_bytes(len(data), "little") + bytes(after)
    end = (ends[whole - 1] + 32 * (w * h - whole) + 7) // 8
    assert (end - len(data.rstrip(b"\0")), len(data) - end) == (read, unread), (name, end - len(data.rstrip(b"\0")), len(data) - end)
    facts = {"emptyEnd": True} if read >= 16 and unread > 3 else {}
    return case(name, riff(chunk(b"VP8L", data)), ("RGBA", w, h, px), facts, unread)


# ---- what is refused, and what is kept -------------------------------------------------------------

DATA = 20  # where the only chunk's data begins


def cut_case(name, w, h, px, data, ends, at, zeros=0, after=b""):
    """The file of one plain lossless chunk cut at `at`. The bits there say which rows have come"""
    blob = riff(chunk(b"VP8L", data), after)
    file = blob[:at] + bytes(zeros)
    # Zeros at the end are none of the data
    at = max(len(file.rstrip(b"\0")), DATA)
    there = (at - DATA) * 8
    whole = sum(1 for n in ends if n <= there) // w
    if whole == h:
        refused = error(name, file, "fileEnds", offset=offset(at))
    else:
        refused = error(name, file, "endsInRow", row=whole + 1, rows=h, offset=offset(at))
    if not whole:
        return [refused, {**refused, "name": f"{name}, no row to keep", "params": {"keepRows": True}}]
    return [refused, {"name": f"{name}, kept", "params": {"keepRows": True}, **file_in(file),
                      "out": jpeg.outputs(rgba(("RGBA", w, h, px), whole))}]


def damaged_cases():
    rng, out = random.Random(6386), []
    w, h = 5, 40
    px = picture(rng, w, h, "RGBA", "noise")
    data, ends = lossless(w, h, px)
    size = DATA + len(data)
    first = DATA + ends[0] // 8
    for at in (first - 3, first, DATA + ends[w - 1] // 8, DATA + ends[w - 1] // 8 + 1, *sorted(rng.sample(range(first, size), 6)),
               size - 2, size - 1):
        out += cut_case(f"cut at {at} of {size}", w, h, px, data, ends, at)
    out += cut_case("cut, and zeros after it", w, h, px, data, ends, size * 2 // 3, 50)
    out += cut_case("cut, and zeros past the picture's end", w, h, px, data, ends, size - 30, 40, chunk(b"XMP ", b"<x/>" * 9))
    more = chunk(b"EXIF", jpeg.tiff([(0x112, 3, 6)])) + chunk(b"XMP ", b"<x/>" * 9)
    out += cut_case("cut, and zeros as two empty chunks past the picture's end", w, h, px, data, ends, size - 30,
                    30 + len(data) % 2 + 16, more)
    # The whole picture is there, and the file isn't
    text = chunk(b"XMP ", b"<x/>" * 9)
    file = riff(vp8x(w, h, 4), chunk(b"VP8L", data), text)
    after = len(file) - 20
    out.append(error("cut after the picture", file[:after], "fileEnds", offset=offset(after)))
    out.append(case("cut after the picture, kept", file[:after], ("RGBA", w, h, px), keepRows=True))
    # Its last pixels are zeros, and they are its own
    dark = px[:4 * w * (h - 2)] + bytes(8 * w)
    file = riff(vp8x(w, h, 8), chunk(b"VP8L", lossless(w, h, dark)[0]), chunk(b"EXIF", jpeg.tiff([(0x112, 3, 1)])))[:-5]
    out.append(error("cut after a picture that ends in zeros", file, "fileEnds", offset=offset(len(file))))
    out.append(case("cut after a picture that ends in zeros, kept", file, ("RGBA", w, h, dark), keepRows=True))
    # A lossy one, up to its first row
    lossy = write("RGB", 30, 30, picture(rng, 30, 30, "RGB", "slopes and noise"), quality=80)
    body = dict(chunks_of(lossy))[b"VP8 "]
    # A coder's last byte is more than its bits need: every row is there
    file = lossy[:DATA + len(body) - 1]
    assert file[-1]
    out.append(error("lossy, cut by its last byte", file, "fileEnds", offset=offset(len(file))))
    out.append(case("lossy, cut by its last byte, kept", file, pillow(lossy), keepRows=True))
    part = int.from_bytes(body[:3], "little") >> 5
    begins = DATA + 10 + part
    for name, at in (("in its first part", DATA + 10 + part // 2), ("a little after its samples begin", begins + 8)):
        file = lossy[:at]
        assert file[-1], name
        out.append(error(f"lossy, cut {name}", file, "endsInRow", row=1, rows=30, offset=offset(at)))
    big = Bits()
    for v, n in ((0x2F, 8), (16382, 14), (16382, 14), (0, 4)):
        big.put(v, n)
    small = chunk(b"VP8L", lossless(1, 1, b"\1\2\3\4")[0])
    broken = bytearray(body)
    broken[3] ^= 1
    out += [
        error("the largest there can be", riff(chunk(b"VP8L", big.bytes() + bytes(40))), "tooLarge", width=16383, height=16383,
              max=100),
        error("only the header", riff(), "noData"),
        error("no picture", riff(vp8x(1, 1), chunk(b"XMP ", b"<x/>")), "noData"),
        error("cut in the header", riff(small)[:12], "fileEnds", offset="0xC"),
        error("cut in the picture's first bytes", riff(small)[:DATA + 3], "fileEnds", offset=offset(DATA + 3)),
        error("a lossless one without its mark", riff(chunk(b"VP8L", b"\x2E" + data[1:])), "badSegment", chunk="VP8L", offset="0xC"),
        error("a lossless one of a later version", riff(chunk(b"VP8L", data[:4] + bytes((data[4] | 0x20,)) + data[5:])), "badSegment",
              chunk="VP8L", offset="0xC"),
        error("a lossy one without its mark", riff(chunk(b"VP8 ", bytes(broken))), "badSegment", chunk="VP8", offset="0xC"),
        error("a canvas of another size", riff(vp8x(w + 1, h), chunk(b"VP8L", data)), "badSegment", chunk="VP8X", offset="0xC"),
        error("a chunk past the file's end by its length", riff(b"VP8L" + struct.pack("<I", 9000) + data) + bytes(9000), "badLength",
              chunk="VP8L", offset="0xC", length=9000),
    ]
    return out


# ---- animations ------------------------------------------------------------------------------------

def over(a, b):
    """RFC 9649, 2.7.1.1, "Alpha-Blending": exact, then the nearest. Of the colour space it asks for, light in
    proportion, no reader known takes notice. Two pixels that don't show: the one below stays, as with
    libwebp, where the standard has the colour 0"""
    if not a[3]:
        return b
    top, rest = a[3] * 255, b[3] * (255 - a[3])
    most = top + rest
    return tuple((2 * (a[i] * top + b[i] * rest) + most) // (2 * most) for i in range(3)) + ((2 * most + 255) // 510,)


def alone(w, h, inside):
    """A frame's chunks as a file of their own"""
    return riff(vp8x(w, h, 16 if any(n == b"ALPH" for n, _ in inside) else 0), *(chunk(n, d) for n, d in inside))


class Frame:
    """A picture on the canvas. `inside` is its chunks, and `px` the pixels it was made from, where they are
    known; the others are those that Pillow reads in a file of them alone"""

    def __init__(self, x, y, w, h, inside, px=None, ms=100, blend=True, clear=False, ends=None, reserved=0):
        assert not x % 2 and not y % 2 and not reserved & 3
        self.reserved = reserved
        self.x, self.y, self.w, self.h, self.ms = x, y, w, h, ms
        self.inside, self.blend, self.clear, self.ends = inside, blend, clear, ends
        self.px = px or rgba(pillow(alone(w, h, inside))).pixels

    def chunk(self):
        sizes = (self.x // 2, self.y // 2, self.w - 1, self.h - 1, self.ms)
        return chunk(b"ANMF", b"".join(n.to_bytes(3, "little") for n in sizes) +
                     bytes((self.reserved | self.clear + 2 * (not self.blend),)) + b"".join(chunk(n, d) for n, d in self.inside))


def framed(rng, x, y, w, h, how, kind="noise", hint=None, **more):
    """A frame by this writer or by Pillow's. `hint`: whether a lossless one says that it has an alpha, which
    it always has"""
    if how == "plain":
        px = picture(rng, w, h, "RGBA", kind)
        if rng.random() < 0.5:  # some of it doesn't show at all, some of it all
            px = b"".join(px[i:i + 3] + rng.choice((b"\0", px[i + 3:i + 4], b"\xFF")) for i in range(0, len(px), 4))
        data, ends = lossless(w, h, px, hint=rng.randint(0, 1) if hint is None else hint)
        return Frame(x, y, w, h, [(b"VP8L", data)], px, ends=ends, **more)
    mode = "RGBA" if "alpha" in how else "RGB"
    px = picture(rng, w, h, mode, kind)
    blob = write(mode, w, h, px, **({"lossless": True} if "lossless" in how else {"quality": rng.randint(0, 100)}))
    inside = [(n, d) for n, d in chunks_of(blob) if n in (b"ALPH", b"VP8 ", b"VP8L")]
    return Frame(x, y, w, h, inside, rgba((mode, w, h, px)).pixels if "lossless" in how else None, **more)


HOWS = ("plain", "lossless", "lossless, alpha", "lossy", "lossy, alpha")
ANIM = chunk(b"ANIM", bytes((10, 200, 30, 255, 0, 0)))  # a background, which is only a hint


class Animation:
    def __init__(self, w, h, frames):
        self.w, self.h, self.frames = w, h, frames

    def webp(self, before=(ANIM,), after=(), flags=18, more=0):
        return riff(vp8x(self.w, self.h, flags), *before, *(f.chunk() for f in self.frames), *after, more=more)

    def drawn(self, n):
        """The canvas as frame n (from 1) shows it, from nothing on"""
        canvas = [(0, 0, 0, 0)] * (self.w * self.h)
        for k, f in enumerate(self.frames[:n], 1):
            place = [(f.y + j) * self.w + f.x + i for j in range(f.h) for i in range(f.w)]
            for m, at in enumerate(place):
                px = tuple(f.px[4 * m:4 * m + 4])
                canvas[at] = over(px, canvas[at]) if f.blend else px
            if f.clear and k < n:
                for at in place:
                    canvas[at] = (0, 0, 0, 0)
        return b"".join(map(bytes, canvas))

    def picks(self, n, take="drawn"):
        """Width, height and pixels"""
        f = self.frames[n - 1]
        return (f.w, f.h, f.px) if take == "stored" else (self.w, self.h, self.drawn(n))

    def outputs(self, n, take="drawn", rows=None, count=None, left=0):
        w, h, px = self.picks(n, take)
        h = h if rows is None else rows
        return {**jpeg.outputs(values.Image(values.RGBA8, w, h, px[:4 * w * h], left_out=left)),
                "frames": base.number(count or len(self.frames)), "delay": base.number(self.frames[n - 1].ms)}

    def case(self, name, n, take="drawn", blob=None, facts=None, params=None, **more):
        out = self.outputs(n, take, **more)
        if facts is not None:
            f = self.frames[n - 1]
            out["orientation"] = base.number(facts.get("orientation", 1))
            out["facts"] = {"text": json.dumps({
                "frames": more.get("count") or len(self.frames), "first": 1, "frame": n, "x": f.x, "y": f.y, "width": f.w,
                "height": f.h, "delay": f.ms, "delayOf": 1000, **facts}, separators=(",", ":"))}
        return {"name": f"{name}, frame {n}{' as stored' if take == 'stored' else ''}",
                "params": {"frame": n, "take": take, **(params or {})}, **file_in(blob or self.webp()), "out": out}


def animations():
    """Every rule, on small canvases"""
    rng, out = random.Random(9649), {}
    places = [(0, 0), (6, 0), (0, 4), (6, 4), (2, 2)]
    # Each blend and disposal after each other one, at the canvas's edges
    ways = [0, 0, 1, 0, 2, 0, 3, 1, 1, 2, 1, 3, 2, 2, 3, 3, 0]
    assert len(set(zip(ways, ways[1:]))) == 16
    for how in HOWS:
        frames = [framed(rng, 0, 0, 9, 7, how, ms=80)]
        for k, way in enumerate(ways):
            frames.append(framed(rng, *places[k % 5], 3, 3, how, ms=k, blend=way < 2, clear=way % 2 == 1))
        out[f"every blend and disposal, {how}"] = Animation(9, 7, frames)
    out["lossy and lossless in turn"] = Animation(20, 18, [
        framed(rng, 2 * (k % 3), 2 * (k % 4), 20 - 2 * (k % 3) - k % 2, 18 - 2 * (k % 4), HOWS[k * 2 % 5],
               "slopes and noise", clear=k % 3 == 1) for k in range(8)])
    out["whole frames"] = Animation(5, 4, [
        framed(rng, 0, 0, *((5, 4) if whole else (2, 2)), "plain", blend=blend, clear=clear)
        for whole, blend, clear in ((1, 1, 0), (0, 1, 0), (1, 0, 0), (0, 1, 1), (1, 1, 1), (0, 1, 0), (1, 1, 1), (1, 0, 1),
                                    (0, 1, 0), (1, 1, 0))])
    out["the first frame isn't all of the canvas"] = Animation(7, 5, [
        framed(rng, 2, 2, 3, 2, "plain"), framed(rng, 4, 0, 3, 5, "lossy")])
    out["one frame, smaller than the canvas"] = Animation(6, 5, [framed(rng, 2, 0, 3, 4, "plain", ms=0xFFFFFF)])
    out["30 small frames"] = Animation(40, 30, [framed(rng, 0, 0, 40, 30, "lossy", "slopes")] + [
        framed(rng, k, 2 * (k % 11), 8, 8, "lossless", "colours", ms=33) for k in range(0, 32, 2)] + [
        framed(rng, 30 - 2 * k, k // 2 * 2, 6, 5, "plain", "colours", ms=33) for k in range(13)])
    return out


def by_pillow(rng, mode, lossless_, count=6, **how):
    """An animation by Pillow's writer, which looks for what changed, and the pictures it was given"""
    from PIL import Image
    w, h = 24, 17
    px = bytearray(rgba((mode, w, h, picture(rng, w, h, mode, "slopes and noise"))).pixels)
    if mode == "RGBA":  # what doesn't show has no colour, and the rest shows
        px = bytearray(b"".join(bytes(px[i:i + 3]) + b"\xFF" if px[i + 3] > 90 else bytes(4) for i in range(0, len(px), 4)))
    given = []
    for k in range(count):
        for y in range(k, k + 7):
            for x in range(3 * k, 3 * k + 6):
                i = 4 * (y * w + x)
                px[i:i + 4] = bytes(4) if mode == "RGBA" and (x + y + k) % 4 == 0 else bytes((40 * k, 9 * x, 9 * y, 255))
        given.append(bytes(px))
    ims = [Image.frombytes("RGBA", (w, h), g).convert(mode) for g in given]
    file = io.BytesIO()
    ims[0].save(file, "WEBP", save_all=True, append_images=ims[1:], duration=[10 * k + 5 for k in range(count)],
                lossless=lossless_, exact=True, **how)
    return file.getvalue(), given


def read_animation(blob):
    """What the file's own chunks say, each frame's pixels by Pillow"""
    chunks = chunks_of(blob)
    head = dict(chunks)[b"VP8X"]
    assert head[0] & 2

    def le24(data, at):
        return int.from_bytes(data[at:at + 3], "little")
    frames = []
    for name, data in chunks:
        if name == b"ANMF":
            inside = [(n, d) for n, d in chunks_of(bytes(12) + data[16:]) if n in (b"ALPH", b"VP8 ", b"VP8L")]
            frames.append(Frame(2 * le24(data, 0), 2 * le24(data, 3), le24(data, 6) + 1, le24(data, 9) + 1, inside,
                                ms=le24(data, 12), blend=not data[15] & 2, clear=bool(data[15] & 1)))
    return Animation(le24(head, 4) + 1, le24(head, 7) + 1, frames)


def animation_cases():
    out = []
    for name, a in animations().items():
        blob, count = a.webp(), len(a.frames)
        for n in range(1, count + 1) if count < 20 else (1, 2, 17, count):
            out.append(a.case(name, n, facts={}))
        for n in sorted({1, min(2, count), count}):
            out.append(a.case(name, n, "stored", facts={}))
        says = {"first": 1, "last": count} if count > 1 else {}
        for n in (0, count + 1):
            out.append(error(f"{name}: no frame {n}", blob, "noFrame" if says else "oneFrame", {"frame": n}, **says))
    rng = random.Random(27)
    for mode in ("RGB", "RGBA"):
        for lossless_ in (True, False):
            blob, given = by_pillow(rng, mode, lossless_)
            a = read_animation(blob)
            assert len(a.frames) == len(given) and any(f.w < a.w for f in a.frames)
            for n, px in enumerate(given, 1):
                assert not lossless_ or a.drawn(n) == px, (mode, n)
                out.append(a.case(f"Pillow's, {mode}{', lossless' if lossless_ else ''}", n, blob=blob, facts={}))
    # An animation of one picture that is all of its canvas is a still one
    one = Animation(4, 3, [framed(rng, 0, 0, 4, 3, "plain")])
    read = ("RGBA", 4, 3, one.frames[0].px)
    out.append(case("an animation of one picture", one.webp(), read, {}))
    out.append(error("no frame 0 of an animation of one picture", one.webp(), "onePicture", {"frame": 0}))
    two = Animation(6, 4, [framed(rng, 0, 0, 6, 4, "plain"), framed(rng, 2, 2, 3, 2, "plain", clear=True)])
    # Chunks around the frames and inside them
    icc, turned = chunk(b"ICCP", jpeg.profile("Display P3")), chunk(b"EXIF", jpeg.tiff([(0x112, 3, 6)]))
    out.append(two.case("a profile, and how it's turned", 2, blob=two.webp((icc, ANIM), (turned, chunk(b"XMP ", b"<x/>"))),
                        facts={"profile": "Display P3", "orientation": 6}))
    out.append(two.case("no ANIM chunk", 2, blob=two.webp(()), facts={}))
    out.append(two.case("a chunk nobody knows between the frames", 2, facts={}, blob=riff(
        vp8x(6, 4, 18), ANIM, two.frames[0].chunk(), chunk(b"abcd", b"xyz"), two.frames[1].chunk())))
    out.append(two.case("bytes after the file", 2, blob=two.webp() + b"more", facts={}, left=4))
    out.append(two.case("4 bytes said that aren't there", 2, blob=two.webp(more=4), facts={}))
    bits = random.Random(249)
    # The last frame's data ends in no zero, which in a cut file is none of it
    pairs = (Animation(6, 4, [framed(bits, 0, 0, 6, 4, "plain"), framed(bits, 2, 2, 3, 2, "plain")]) for _ in range(99))
    pair = next(a for a in pairs if a.frames[1].inside[0][1][-1])
    out.append(pair.case("8 bytes said that aren't there", 2, blob=pair.webp(more=8), facts={}))
    nine, said = pair.webp(more=9), "9 bytes said that aren't there"
    out.append(error(f"{said}, frame 2", nine, "fileEnds", {"frame": 2}, offset=offset(len(nine))))
    out.append(pair.case(f"{said}, kept", 2, blob=nine, params={"keepRows": True}))
    noted = Animation(6, 4, [framed(bits, 0, 0, 6, 4, "plain", reserved=0xF8)] + [
        framed(bits, 2 * k, 0, 2, 4, "plain", blend=k != 1, clear=k < 2, reserved=0xF8) for k in range(3)])
    out += [noted.case("the flags' reserved bits", n, facts={}) for n in (2, 3, 4)]
    # A lossless picture has its alpha itself
    f = two.frames[1]
    with_alpha = Frame(2, 2, 3, 2, [(b"ALPH", bytes((0, *range(6)))), *f.inside], f.px, clear=True)
    out.append(Animation(6, 4, [two.frames[0], with_alpha]).case("an alpha before a lossless picture", 2, facts={}))
    more = Frame(2, 2, 3, 2, [(b"abcd", b"xyz"), *f.inside, (b"efgh", b"1"), (b"VP8L", lossless(3, 2, bytes(24))[0])], f.px, clear=True)
    out.append(two.case("chunks nobody knows and a second picture inside a frame", 2, facts={},
                        blob=Animation(6, 4, [two.frames[0], more]).webp()))
    # A picture beside the frames, which the standard doesn't have
    px = picture(rng, 6, 4, "RGBA", "noise")
    still = chunk(b"VP8L", lossless(6, 4, px)[0])
    beside = two.webp((still, ANIM))
    kept = case("a picture beside the frames, frame 0", beside, ("RGBA", 6, 4, px), frame=0)
    kept["out"]["frames"] = base.number(2)
    out += [kept, two.case("a picture beside the frames", 2, blob=beside)]
    out.append(case("an animation by its flag alone", riff(vp8x(6, 4, 18), ANIM, still), ("RGBA", 6, 4, px), {}))
    out.append(case("frames in a file that says it's a picture", riff(vp8x(6, 4, 16), still, *(f.chunk() for f in two.frames)),
                    ("RGBA", 6, 4, px), {"unused": "ANMF"}))
    # A canvas over the limit, and a frame of it
    large = Animation(20000, 20000, two.frames)
    out.append(error("a canvas over the limit", large.webp(), "tooLarge", width=20000, height=20000, max=100))
    out.append(large.case("a canvas over the limit", 1, "stored"))
    return out


def cut_animation(name, a, at, zeros=0):
    """An animation of plain frames cut at `at`: the frame it's cut in and the one before. The zeros are left
    out where they would be read as a frame's or a picture's header"""
    begins, k = 12 + 18 + len(ANIM), 0
    while begins + len(a.frames[k].chunk()) <= at:
        begins += len(a.frames[k].chunk())
        k += 1
    f, data = a.frames[k], begins + 8 + 16 + 8
    file = a.webp()[:at] + bytes(zeros if at >= data + 5 else 0)
    there = k + (at >= data + 5)  # with what says a picture's size, there's a picture
    keep, out = {"keepRows": True}, []
    if k:
        out.append(error(f"{name}, frame {k}", file, "fileEnds", {"frame": k}, offset=offset(len(file))))
        still = there == 1 and (a.frames[0].w, a.frames[0].h) == (a.w, a.h)
        out.append(case(f"{name}, kept", file, ("RGBA", a.w, a.h, a.frames[0].px), **keep) if still else
                   a.case(f"{name}, kept", k, blob=file, count=there, params=keep))
    if there == k:
        if not k:
            out.append(error(f"{name}, frame 1, kept", file, "fileEnds", keep, offset=offset(len(file))))
        elif k > 1:
            out.append(error(f"{name}, frame {k + 1}, kept", file, "noFrame", {"frame": k + 1, **keep}, first=1, last=k))
        else:
            out.append(error(f"{name}, frame 2, kept", file, "onePicture" if still else "oneFrame", {"frame": 2, **keep}))
        return out
    end = max(len(file.rstrip(b"\0")), data + 5)
    whole = sum(1 for n in f.ends if n <= (end - data) * 8) // f.w
    says = ("fileEnds", {}) if whole == f.h else ("endsInRow", {"row": whole + 1, "rows": f.h})
    for take in ("drawn", "stored"):
        refused = error(f"{name}, frame {k + 1}, {take}", file, says[0], {"frame": k + 1, "take": take}, offset=offset(end), **says[1])
        out.append(refused)
        top, high = (f.y, a.h) if take == "drawn" else (0, f.h)
        rows = high if whole == f.h else top + whole
        if rows:
            out.append(a.case(f"{name}, kept, {take}", k + 1, take, file, rows=rows, count=there, params=keep))
        else:
            out.append({**refused, "name": refused["name"] + ", no row to keep", "params": {**refused["params"], **keep}})
    return out


def damaged_animations():
    rng, out = random.Random(2711), []
    a = Animation(8, 9, [framed(rng, 0, 0, 8, 9, "plain"), framed(rng, 2, 2, 5, 6, "plain"), framed(rng, 0, 4, 7, 5, "plain", blend=False)])
    size = len(a.webp())
    starts, at = [], 12 + 18 + len(ANIM)
    for f in a.frames:
        starts.append(at)
        at += len(f.chunk())
    second, third = starts[1:]
    for at in (starts[0] + 20, starts[0] + 200, second + 4, second + 20, second + 30, second + 34, second + 36, second + 37, second + 38, second + 110,
               third - 30, third - 1, third + 33, third + 90, size - 1):
        out += cut_animation(f"cut at {at} of {size}", a, at)
    out += cut_animation("cut in frame 2, and zeros after it", a, second + 100, 25)
    # What a download that broke off leaves: zeros to the end
    zeroed = a.webp()[:second + 100] + bytes(size - second - 100)
    whole = sum(1 for n in a.frames[1].ends if n <= (second + 100 - second - 32) * 8) // 5
    keep = {"keepRows": True}
    out.append(error("zeros from frame 2 on, frame 1", zeroed, "notChunk", {"frame": 1}, offset=offset(third)))
    out.append(a.case("zeros from frame 2 on, kept", 1, blob=zeroed, count=2, params=keep))
    out.append(error("zeros from frame 2 on, frame 2", zeroed, "endsInRow", {"frame": 2}, row=whole + 1, rows=6,
                     offset=offset(len(zeroed.rstrip(b"\0")))))
    out.append(a.case("zeros from frame 2 on, kept", 2, blob=zeroed, count=2, rows=2 + whole, params=keep))
    blob = a.webp()
    hole = blob[:third] + bytes(len(a.frames[2].chunk())) + chunk(b"XMP ", b"<x/>")
    hole = blob[:4] + struct.pack("<I", len(hole) - 8) + hole[8:]
    out.append(error("zeros where a frame was", hole, "notChunk", {"frame": 2}, offset=offset(third)))
    out.append(a.case("zeros where a frame was, kept", 2, blob=hole, count=2, params=keep))
    # Cut between two frames: only the file's length says that some are missing
    out.append(error("cut between two frames", blob[:third], "fileEnds", {"frame": 2}, offset=offset(third)))
    out.append(a.case("cut between two frames, kept", 2, blob=blob[:third], count=2, params=keep))
    # Its chunks' rules, at the third frame
    f = a.frames[2]
    good = f.chunk()

    def ends(name, chunk_, key, **says):
        file = riff(vp8x(8, 9, 18), ANIM, a.frames[0].chunk(), a.frames[1].chunk(), chunk_)
        out.append(error(name, file, key, {"frame": 3}, **says))
        out.append(a.case(f"{name}, kept", 2, blob=file, count=2, params=keep))
        out.append(error(f"{name}, not there to keep", file, "noFrame", {"frame": 3, **keep}, first=1, last=2))
    ends("a frame without a picture", Frame(0, 4, 7, 5, [], f.px).chunk(), "noFrameData", frame=3)
    ends("a frame with an alpha and no picture", Frame(0, 4, 7, 5, [(b"ALPH", bytes(36))], f.px).chunk(), "noFrameData", frame=3)
    for name, x, y in (("right", 2, 4), ("bottom", 0, 6), ("right, far", 2 ** 25 - 2, 0)):
        ends(f"a frame past the {name}", Frame(x, y, 7, 5, f.inside, f.px).chunk(), "frameOutside", frame=3, width=7, height=5, x=x, y=y)
    for w, h in ((6, 5), (7, 4), (8, 5)):
        ends(f"a picture of 7 × 5 in a frame of {w} × {h}", Frame(0, 4, w, h, f.inside, f.px).chunk(), "badSegment", chunk="ANMF",
             offset=offset(third))
    ends("a frame's chunk of 12 bytes", chunk(b"ANMF", good[8:20]), "badLength", chunk="ANMF", offset=offset(third), length=12)
    wrong = bytearray(good)
    wrong[28:32] = struct.pack("<I", len(good))
    ends("a picture past its frame's end", bytes(wrong), "badLength", chunk="VP8L", offset=offset(third + 24), length=len(good))
    ends("a picture without its mark", good[:32] + b"\x2E" + good[33:], "badSegment", chunk="VP8L", offset=offset(third + 24))
    out += [
        error("an animation of nothing", riff(vp8x(8, 9, 18), ANIM), "noData"),
        error("an animation of nothing, nothing to keep", riff(vp8x(8, 9, 18), ANIM), "noData", keep),
        error("frames without the flag", a.webp(flags=16), "noData"),
        error("a first frame without a picture", riff(vp8x(8, 9, 18), ANIM, Frame(0, 0, 8, 9, [], f.px).chunk()), "noFrameData", keep,
              frame=1),
    ]
    return out


# ---- random cases ----------------------------------------------------------------------------------

def random_animation(rng, large, hows=HOWS, hint=None):
    w, h = (rng.randint(1, large if rng.random() < 0.2 else 40) for _ in range(2))
    frames = []
    for _ in range(rng.choice((1, 2, 3, rng.randint(1, 12), rng.randint(1, 40)))):
        whole = rng.random() < 0.25
        x, y = (0, 0) if whole else (rng.randrange(0, n, 2) for n in (w, h))
        fw, fh = (w, h) if whole else (rng.randint(1, w - x), rng.randint(1, h - y))
        frames.append(framed(rng, x, y, fw, fh, rng.choice(hows), rng.choice(KINDS), ms=rng.choice((0, 40, rng.randrange(2 ** 24))),
                             blend=rng.random() < 0.6, clear=rng.random() < 0.4, hint=hint))
    return Animation(w, h, frames)


def random_animations(count, seed, large):
    rng, cases = random.Random(f"animations {seed}"), []
    while len(cases) < count:
        name = f"animation {len(cases)}"
        if rng.random() < 0.7:
            a = random_animation(rng, large)
            blob = a.webp()
            if len(a.frames) == 1 and (a.frames[0].w, a.frames[0].h) == (a.w, a.h):
                cases.append(case(name, blob, ("RGBA", a.w, a.h, a.frames[0].px)))
                continue
            for n in sorted({1, len(a.frames), rng.randint(1, len(a.frames))}):
                cases.append(a.case(name, n, blob=blob, facts={}))
                cases.append(a.case(name, n, "stored", blob=blob, facts={}))
            continue
        while True:
            a = random_animation(rng, 40, ("plain",))
            if len(a.frames) > 1:
                break
        for i in range(3):
            # In a cut file the frame that it's cut in is followed by none, and one alone is a still picture
            first = 12 + 18 + len(ANIM) + len(a.frames[0].chunk())
            at = rng.randrange(first, len(a.webp()) - 8)
            cases += cut_animation(f"{name}, {i}: cut at {at}", a, at, rng.choice((0, 0, rng.randrange(len(a.webp()) - 8 - at + 1))))
    return cases


def random_file(rng, large, lossy=None):
    """(name, file, what it was made from) by Pillow's writer"""
    w, h = (rng.randint(1, large if rng.random() < 0.3 else 40) for _ in range(2))
    mode, kind = rng.choice(("RGB", "RGBA")), rng.choice(KINDS)
    data = picture(rng, w, h, mode, kind)
    how = {"quality": rng.choice((0, 100, rng.randint(0, 100), rng.randint(0, 100))), "method": rng.randint(0, 6)}
    if lossy is None:
        lossy = rng.random() < 0.6
    if lossy:
        how["alpha_quality"] = rng.choice((0, 100, rng.randint(0, 100)))
    else:
        how["lossless"] = True
    name = f"{mode} {w} × {h}, {kind}, " + ", ".join(f"{k} {v}" for k, v in how.items())
    return name, write(mode, w, h, data, **how), (mode, w, h, data)


def random_cases(count, seed, large, folder):
    rng, cases = random.Random(seed), []
    for file in sorted(Path(folder).glob("*.webp")) if folder else ():
        cases.append(case(file.stem, file.read_bytes()))
    while len(cases) < count:
        n = len(cases)
        if rng.random() < 0.7:
            name, blob, made = random_file(rng, large)
            cases.append(case(f"{n}: Pillow's, {name}", blob, made if "lossless" in name else None))
            if "lossless" in name:
                assert rgba(pillow(blob)).value == rgba(made).value, name
            continue
        w, h = rng.randint(1, 40), rng.randint(1, 60)
        px = picture(rng, w, h, "RGBA", rng.choice(KINDS))
        data, ends = lossless(w, h, px, minus_green=rng.random() < 0.5, hint=rng.randint(0, 1))
        name = f"{n}: plain, {w} × {h}"
        cases.append(case(name, riff(chunk(b"VP8L", data)), ("RGBA", w, h, px)))
        for i in range(3):
            at = rng.randrange(DATA + ends[0] // 8, DATA + len(data))
            zeros = rng.choice((0, 0, rng.randrange(DATA + len(data) - at)))  # still shorter than it says
            cases += cut_case(f"{name}, {i}: cut at {at}, {zeros} zeros", w, h, px, data, ends, at, zeros)
    return cases


# ---- Pillow's own animations -----------------------------------------------------------------------

def check_pillow(count, seed):
    """Its frames as drawn by libwebp's compositor, against the standard's formula above. The compositor counts
    in 24 bits and rounds down, so that a pixel over one that shows through can be a little darker"""
    from PIL import Image
    rng = random.Random(seed)
    made = [random_animation(rng, 60, hint=1) for _ in range(count)]
    frames = pixels = through = apart = 0
    most = [0] * 4
    for a in made:
        with Image.open(io.BytesIO(a.webp())) as im:
            assert getattr(im, "n_frames", 1) == len(a.frames) and im.size == (a.w, a.h)
            for n in range(1, len(a.frames) + 1):
                im.seek(n - 1)
                want, got = a.drawn(n), im.convert("RGBA").tobytes()
                frames += 1
                for i in range(0, len(want), 4):
                    pixels += 1
                    if not want[i + 3] and not got[i + 3]:
                        continue
                    through += want[i + 3] < 255
                    if want[i:i + 4] != got[i:i + 4]:
                        apart += 1
                        most = [max(m, abs(p - q)) for m, p, q in zip(most, want[i:i + 4], got[i:i + 4])]
    print(f"{len(made)} animations, {frames} frames, {pixels} pixels, {through} that show through: {apart} differ, "
          f"by {most} at the most (red, green, blue, alpha)")


# ---- another decoder -------------------------------------------------------------------------------

def grown(plane, w, h):
    """A plane of half the size at the size of the picture: 9, 3, 3 and 1 sixteenths of the four samples around
    each pixel, as libwebp rounds them; at the edges 3 and 1 quarters"""
    cw, ch = (w + 1) // 2, (h + 1) // 2
    rows = [plane[y * cw:(y + 1) * cw] for y in range(ch)]
    out = []
    for y in range(h):
        near = rows[y // 2]
        far = rows[min(ch - 1, max(0, y // 2 + (1 if y % 2 else -1)))]
        line = []
        for x in range(w):
            here = x // 2
            there = here + (1 if x % 2 else -1)
            if not 0 <= there < cw:
                line.append((3 * near[here] + far[here] + 2) >> 2)
                continue
            a, b, c, d = near[here], near[there], far[here], far[there]
            line.append((((a + b + c + d + 8 + 2 * (b + c)) >> 3) + a) >> 1)
        out.append(line)
    return out


def colours_of(y, u, v):
    """BT.601's colours from samples of 16 to 235, in 14 bits"""
    luma = 19077 * y >> 8
    return tuple(min(255, max(0, n >> 6)) for n in (
        luma + (26149 * v >> 8) - 14234, luma - (6419 * u >> 8) - (13320 * v >> 8) + 8708, luma + (33050 * u >> 8) - 17685))


def check_ffmpeg(program, count, seed, folder):
    rng = random.Random(seed)
    files = [(f.stem, f.read_bytes()) for f in sorted(Path(folder).glob("*.webp"))] if folder else []
    files = [(n, b) for n, b in files if any(name == b"VP8 " for name, _ in chunks_of(b))]
    while len(files) < count:
        files.append(random_file(rng, 90, True)[:2])
    pixels = apart = most = 0
    for name, blob in files:
        mode, w, h, data = pillow(blob)
        has_alpha = any(n == b"ALPH" for n, _ in chunks_of(blob))

        def planes(fmt):
            return subprocess.run([program, "-v", "error", "-f", "webp_pipe", "-i", "-", "-f", "rawvideo", "-pix_fmt", fmt, "-"],
                                  input=blob, capture_output=True, check=True).stdout
        raw = planes("yuva420p" if has_alpha else "yuv420p")
        half = (w + 1) // 2 * ((h + 1) // 2)
        assert len(raw) == w * h * (2 if has_alpha else 1) + 2 * half, (name, len(raw))
        us, vs = grown(raw[w * h:w * h + half], w, h), grown(raw[w * h + half:w * h + 2 * half], w, h)
        alphas = raw[w * h + 2 * half:]
        n = len(mode)
        for y in range(h):
            for x in range(w):
                i = y * w + x
                want = colours_of(raw[i], us[y][x], vs[y][x]) + ((alphas[i],) if has_alpha else (255,))
                got = tuple(data[n * i:n * i + n]) + ((255,) if n == 3 else ())
                pixels += 1
                if want != got:
                    apart += 1
                    most = max(most, *(abs(a - b) for a, b in zip(want, got)))
    print(f"{len(files)} lossy files, {pixels} pixels: {apart} differ, by {most} at the most")
    assert not apart


# ---- the files -------------------------------------------------------------------------------------

def doc(cases, made="--write"):
    names = [c["name"] for c in cases]
    assert len(set(names)) == len(names), sorted(n for n in names if names.count(n) > 1)
    return {"source": "WebPs made after RFC 9649, or by Pillow, whose libwebp reads the lossy ones too, by " + SOURCE +
            "; where each is damaged is worked out from what was written",
            "made": f"python -B {SOURCE} {made}", "cases": cases}


def by_file(cases):
    """The cases with their larger files beside the JSON, each once, and those by name"""
    names, beside, out = {}, {}, []
    for c in cases:
        given = c["in"]["in"]
        if "base64" in given:
            blob = base64.b64decode(given["base64"])
            if blob not in names:
                slug = re.sub("[^a-z0-9]+", "-", re.sub("(, frame [0-9]+.*|: no frame .*|, kept.*)$", "", c["name"].lower())).strip("-")
                names[blob] = f"{slug[:48].strip('-')}-{hashlib.sha256(blob).hexdigest()[:8]}.webp"
                beside[names[blob]] = blob
            c = {**c, "in": {"in": {"file": names[blob]}}}
        out.append(c)
    assert len(beside) == len(names)
    return out, beside


def scenario():
    """One node asked for each kind of frame, back and forth: a frame can start from what the run before it
    left, and must give the same"""
    rng = random.Random(86)
    four = [rng.randbytes(3) + bytes((alpha,)) for alpha in (255, 255, 120, 0)]
    px = b"".join(rng.choice(four) for _ in range(48))
    few = [(n, d) for n, d in chunks_of(write("RGBA", 8, 6, px, lossless=True)) if n == b"VP8L"]
    a = Animation(8, 6, [framed(rng, 0, 0, 8, 6, "lossy, alpha", "slopes"), Frame(0, 0, 8, 6, few, px),
                         framed(rng, 0, 0, 8, 6, "lossy", "slopes")])
    steps = []
    for n, take in ((3, "drawn"), (2, "drawn"), (1, "drawn"), (3, "stored"), (2, "stored"), (2, "drawn")):
        name = f"frame {n} as {take}"
        steps += [{"name": f"to {name}: {param}", "edit": {"setParam": {"node": "decode", "param": param, "value": value}}}
                  for param, value in (("frame", n), ("take", take))]
        w, h, pixels = a.picks(n, take)
        steps.append({"name": name, "request": {"node": "decode", "port": "image"}, "expect": {
            "outcome": "value", "out": values.out_of(values.Image(values.RGBA8, w, h, pixels).value)}})
    return {"source": "made: the frames of an animated WebP, back and forth, by " + SOURCE,
            "graph": {"nodes": {"file": {"type": "input", "value": {"hex": a.webp().hex(), "valueType": "bytes"}},
                                "decode": values.op_node(base.OP)},
                      "wires": [{"from": "file.out", "to": "decode.in"}]}, "steps": steps}


def check_or_write(writes):
    animated, beside = by_file(animation_cases() + damaged_animations())
    base.check_or_write({
        FOLDER + "webp.json": doc(sound_cases() + facts_cases()), FOLDER + "webp-damaged.json": doc(damaged_cases()),
        FOLDER + "webp-animation.json": doc(animated), "graphs/image-frames-webp.json": scenario()}, writes)
    folder = base.OPS / FOLDER
    there = {f.name for f in folder.glob("*.webp")}
    for name in there - set(beside) if writes else ():
        (folder / name).unlink()
    for name, blob in beside.items():
        if writes:
            (folder / name).write_bytes(blob)
        assert (folder / name).read_bytes() == blob, name
    assert writes or there == set(beside), there ^ set(beside)
    print(f"files: {len(beside)} of {sum(map(len, beside.values()))} bytes")


def bench_files(folder):
    """Slopes, edges and noise as a camera's picture has them"""
    from PIL import Image, ImageChops
    folder.mkdir(parents=True, exist_ok=True)
    for name, size in (("12 MP", (4032, 3024)), ("50 MP", (8192, 6144))):
        small = Image.merge("RGB", [Image.effect_noise((size[0] // 64, size[1] // 64), 160 - 30 * i) for i in range(3)])
        noise = Image.effect_noise(size, 12)
        im = ImageChops.add(small.resize(size, Image.Resampling.BICUBIC), Image.merge("RGB", [noise] * 3), 1, -128)
        with_alpha = im.copy()
        with_alpha.putalpha(small.resize(size, Image.Resampling.BICUBIC).convert("L"))
        for kind, of, how in (("lossy", im, {"quality": 85, "method": 2}), ("lossy, alpha", with_alpha, {"quality": 85, "method": 2}),
                              ("lossless", im, {"lossless": True, "quality": 20, "method": 1})):
            blob = io.BytesIO()
            of.save(blob, "WEBP", **how)
            (folder / f"{name} {kind}.webp").write_bytes(blob.getvalue())
            print(name, kind, len(blob.getvalue()))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--random")
    parser.add_argument("--ffmpeg")
    parser.add_argument("--bench")
    parser.add_argument("--files")
    parser.add_argument("--animations", action="store_true")
    parser.add_argument("--pillow", action="store_true")
    parser.add_argument("--count", type=int)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--large", type=int, default=160)
    args = parser.parse_args()
    if not (args.check or args.write or args.random or args.ffmpeg or args.bench or args.pillow):
        parser.error("one of --check, --write, --random, --pillow, --ffmpeg and --bench")
    if args.pillow:
        check_pillow(args.count or 300, args.seed)
    if args.bench:
        bench_files(Path(args.bench))
    if args.ffmpeg:
        check_ffmpeg(args.ffmpeg, args.count or 300, args.seed, args.files)
    if args.random:
        folder = Path(args.random) / "image" / "decode" / "vectors"
        folder.mkdir(parents=True, exist_ok=True)
        count = args.count or 2000
        if args.animations:
            cases = random_animations(count, args.seed, args.large)
        else:
            cases = random_cases(count, args.seed, args.large, args.files)
        made = f"--random <dir>{' --animations' * args.animations} --count {count} --seed {args.seed} --large {args.large}"
        (folder / f"random-webp-{args.seed}.json").write_text(json.dumps(doc(cases, made)), encoding="utf-8")
        print(f"{len(cases)} cases")
    if args.check or args.write:
        check_or_write(args.write)


if __name__ == "__main__":
    main()
