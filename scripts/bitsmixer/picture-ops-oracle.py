#!/usr/bin/env python3
"""The oracle of the ops that work inside a picture (Bit plane, Lowest bits, Set palette, Split and
Join channels, Crop, Turn): a model of each on the pixels that image-oracle.py's model reads, that
writes their vectors and examples.

  python -B scripts/bitsmixer/picture-ops-oracle.py --check     the vectors as written, compared
  python -B scripts/bitsmixer/picture-ops-oracle.py --write     writes them

Nothing is taken from the engine. Each op's model gives first what was worked out by hand
(BY_HAND), then what numpy and Pillow give for noise in every pixel format. What Turn does for an
Exif orientation is what Pillow's exif_transpose does with a file that states it. The code in the first example is drawn
by qr-read-oracle.py; the photo is written by jpeg-oracle.py and read by Pillow (libjpeg-turbo).
"""

import argparse
import importlib.util
import io
import json
from pathlib import Path
import struct
import zlib

import numpy
from PIL import Image as Pillow, ImageOps

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


v = load("image-oracle")
SOURCE = "scripts/bitsmixer/picture-ops-oracle.py"
v.SOURCE = SOURCE
GREY8, GREY16, GREY16BE, RGBA8, RGBA16, INDEX8 = v.GREY8, v.GREY16, v.GREY16BE, v.RGBA8, v.RGBA16, v.INDEX8
BGRA8, RGB8, BGR8, RGB565, RGB555, GREY1 = v.BGRA8, v.RGB8, v.BGR8, v.RGB565, v.RGB555, v.GREY1
BOTTOM_UP, OPAQUE = v.BOTTOM_UP, v.OPAQUE
NAMES = {GREY8: "Grey 8", GREY16: "Grey 16", GREY16BE: "Grey 16 BE", RGBA8: "RGBA 8", RGBA16: "RGBA 16",
         INDEX8: "Index 8", BGRA8: "BGRA 8", RGB8: "RGB 8", BGR8: "BGR 8", RGB565: "RGB565", RGB555: "RGB555",
         GREY1: "1 bit"}
GREYS = (GREY1, GREY8, GREY16, GREY16BE)


class Refused(Exception):
    """An op's error: its key and its values"""

    def __init__(self, key, **values):
        super().__init__(key)
        self.key, self.values = key, {k: str(x) for k, x in values.items()}


# ---- the models ------------------------------------------------------------------------------------

def alpha_there(image):
    return image.fmt == INDEX8 or image.fmt in (RGBA8, BGRA8, RGBA16) and not image.flags & OPAQUE


def indexes(image):
    """An Index or Grey 8 picture's numbers, the top row first"""
    lines = [image.pixels[y * image.row_bytes:][:image.width] for y in range(image.height)]
    return lines[::-1] if image.flags & BOTTOM_UP else lines


def own(image):
    """The pixels as the ops move them: indexes, grey values or (red, green, blue, alpha)"""
    if image.fmt == INDEX8:
        return [list(row) for row in indexes(image)]
    rows = image.rows()[0]
    return [[px[0] for px in row] for row in rows] if image.fmt in GREYS else rows


def made_like(image, rows):
    """A picture of these pixels: Grey, RGBA or Index at the bits the first one has"""
    h, w = len(rows), len(rows[0])
    wide = image.fmt in (GREY16, GREY16BE, RGBA16)
    word = "H" if wide else "B"
    if image.fmt == INDEX8 or image.fmt in GREYS:
        data = b"".join(struct.pack(f"<{w}{word}", *row) for row in rows)
        fmt = INDEX8 if image.fmt == INDEX8 else GREY16 if wide else GREY8
        return v.Image(fmt, w, h, data, palette=image.palette)
    data = b"".join(struct.pack(f"<{w * 4}{word}", *(c for px in row for c in px)) for row in rows)
    return v.Image(RGBA16 if wide else RGBA8, w, h, data, flags=0 if alpha_there(image) else OPAQUE)


def bit_plane(image, channel="red", bit=0):
    grey, index = image.fmt in GREYS, image.fmt == INDEX8
    has = ["grey"] if grey else ["red", "green", "blue"] + ["alpha"] * alpha_there(image) + ["index"] * index
    if channel not in has and not (grey and channel in ("red", "green", "blue")):
        raise Refused("noChannel", channel=channel.capitalize(), has=", ".join(c.capitalize() for c in has))
    rows, most = image.rows()
    if most >> bit == 0:
        raise Refused("noBit", last=most.bit_length() - 1)
    if channel == "index":
        rows = [[(x,) for x in row] for row in indexes(image)]
    at = 0 if grey else {"green": 1, "blue": 2, "alpha": 3}.get(channel, 0)
    return v.Image(GREY8, image.width, image.height,
                   bytes(255 if px[at] // 2 ** bit % 2 else 0 for row in rows for px in row))


def lowest_bits(image, channels="rgb", bits=1, order="rows", colours="rgb", firstBit="highest"):
    if channels == "none":
        raise Refused("noChannels")
    if "a" in channels and not alpha_there(image):
        raise Refused("noAlpha")
    rows = image.rows()[0]
    if order == "columns":
        rows = [list(column) for column in zip(*rows)]
    taken = [c for c in colours + "a" if c in channels]
    if image.fmt in GREYS:
        taken = "r"
    said = []
    for row in rows:
        for px in row:
            for c in taken:
                group = f"{px['rgba'.index(c)]:016b}"[-bits:]
                said.append(group if firstBit == "highest" else group[::-1])
    said = "".join(said)
    whole = [said[i:i + 8] for i in range(0, len(said) - 7, 8)]
    return bytes(int(b if firstBit == "highest" else b[::-1], 2) for b in whole)


def set_palette(image, palette, colours="rgba"):
    if image.fmt not in (INDEX8, GREY8):
        raise Refused("notIndex", format=NAMES[image.fmt])
    each = len(colours)
    if not palette or len(palette) % each or len(palette) // each > 256:
        raise Refused("paletteSize", bytes=each, size=len(palette))
    table = [tuple(palette[i:i + each]) + (255,) * (4 - each) for i in range(0, len(palette), each)]
    for y, row in enumerate(indexes(image)):
        for x, i in enumerate(row):
            if i >= len(table):
                raise Refused("imageIndex", x=x, y=y, index=i, colours=len(table), last=len(table) - 1)
    # The rows stay where they lie, whatever comes before them
    return v.Image(INDEX8, image.width, image.height, image.pixels, image.row_bytes, image.flags, table)


CHANNELS = ("red", "green", "blue", "alpha")


def split_channels(image):
    rows, most = image.rows()
    out = {}
    for i, name in enumerate(CHANNELS):
        if image.fmt in GREYS and i < 3:
            # Its own bytes, whichever way they lie, without a word on what was left over when it was made
            out[name] = v.Image(image.fmt, image.width, image.height, image.pixels, image.row_bytes, image.flags,
                                before=image.before)
            continue
        flat = [px[i] for row in rows for px in row]
        out[name] = v.Image(GREY8 if most == 255 else GREY16, image.width, image.height,
                            struct.pack(f"<{len(flat)}{'B' if most == 255 else 'H'}", *flat))
    return out


def join_channels(given):
    """`given`: by name, the pictures that are wired"""
    there = [(name, given[name]) for name in CHANNELS if name in given]
    if not there:
        raise Refused("noPicture")
    first, one = there[0]
    for name, image in there:
        if image.fmt not in GREYS:
            raise Refused("notGrey", channel=name.capitalize(), format=NAMES[image.fmt])
        if (image.width, image.height) != (one.width, one.height):
            raise Refused("otherSize", first=first.capitalize(), firstWidth=one.width, firstHeight=one.height,
                          second=name.capitalize(), secondWidth=image.width, secondHeight=image.height)
        deep = [i.fmt in (GREY16, GREY16BE) for i in (one, image)]
        if deep[0] != deep[1]:
            raise Refused("otherDepth", first=first.capitalize(), firstBits=16 if deep[0] else 8,
                          second=name.capitalize(), secondBits=16 if deep[1] else 8)
    rows = {name: image.rows()[0] for name, image in there}
    most = one.rows()[1]
    data = [rows[name][y][x][0] if name in rows else most if name == "alpha" else 0
            for y in range(one.height) for x in range(one.width) for name in CHANNELS]
    return v.Image(RGBA8 if most == 255 else RGBA16, one.width, one.height,
                   struct.pack(f"<{len(data)}{'B' if most == 255 else 'H'}", *data),
                   flags=0 if "alpha" in rows else OPAQUE)


def crop(image, left=0, top=0, width=0, height=0):
    size = {"pictureWidth": image.width, "pictureHeight": image.height}
    w, h = width or image.width - left, height or image.height - top
    if w < 1 or h < 1:
        raise Refused("startsOutside", left=left, top=top, **size)
    if left + w > image.width or top + h > image.height:
        raise Refused("outside", width=w, height=h, left=left, top=top, **size)
    if (w, h) == (image.width, image.height):
        return image
    return made_like(image, [row[left:left + w] for row in own(image)[top:top + h]])


def turn(image, turn="right", mirror=False):
    if turn == "none" and not mirror:
        return image
    rows = own(image)
    if mirror:
        rows = [row[::-1] for row in rows]
    for _ in range(("none", "right", "half", "left").index(turn)):
        # A quarter with the clock: the first column, from its lowest pixel up, is the first row
        rows = [[rows[y][x] for y in range(len(rows) - 1, -1, -1)] for x in range(len(rows[0]))]
    return made_like(image, rows)


# ---- by hand ---------------------------------------------------------------------------------------

def hand(fmt, width, height, data, row_bytes=None, flags=0, palette=()):
    return v.Image(fmt, width, height, bytes.fromhex(data), row_bytes, flags, palette)


TWO = ((9, 8, 7, 6), (5, 4, 3, 2))
LETTERS = hand(GREY8, 3, 2, "61 62 63 64 65 66")  # abc over def
BY_HAND = {
    "bit-plane": [
        ("1 is white", hand(RGBA8, 2, 1, "01000000 FE000000"), {}, hand(GREY8, 2, 1, "FF 00")),
        ("green, bit 7", hand(BGRA8, 2, 1, "FF7FFFFF 0080 0000"), {"channel": "green", "bit": 7},
         hand(GREY8, 2, 1, "00 FF")),
        ("alpha, bit 1", hand(RGBA8, 1, 2, "00000002 FFFFFFFD"), {"channel": "alpha", "bit": 1},
         hand(GREY8, 1, 2, "FF 00")),
        ("bit 8 of 16 is the high byte's lowest", hand(GREY16, 2, 1, "FF00 0001"), {"channel": "grey", "bit": 8},
         hand(GREY8, 2, 1, "00 FF")),
        ("a grey picture's blue is its grey", hand(GREY8, 3, 1, "04 FB 0C"), {"channel": "blue", "bit": 2},
         hand(GREY8, 3, 1, "FF 00 FF")),
        ("16 bits of grey as red", hand(GREY16BE, 2, 1, "0100 00FF"), {"bit": 8}, hand(GREY8, 2, 1, "FF 00")),
        ("bit 15 of blue", hand(RGBA16, 1, 1, "0000 0000 0080 0000"), {"channel": "blue", "bit": 15},
         hand(GREY8, 1, 1, "FF")),
        # Red 1 and red 4 of 31: 00001 is 00001 000 in 8 bits, and 00100 is 00100 001
        ("the lowest bit of RGB565's red", hand(RGB565, 2, 1, "0008 0020"), {"bit": 3}, hand(GREY8, 2, 1, "FF 00")),
        ("below the lowest bit of RGB565's red", hand(RGB565, 2, 1, "0008 0020"), {}, hand(GREY8, 2, 1, "00 FF")),
        ("a colour of a palette", hand(INDEX8, 2, 1, "01 00", palette=TWO), {"channel": "blue", "bit": 2},
         hand(GREY8, 2, 1, "00 FF")),
        ("a palette's numbers", hand(INDEX8, 2, 1, "01 00", palette=TWO), {"channel": "index"},
         hand(GREY8, 2, 1, "FF 00")),
    ],
    "lowest-bits": [
        # The bits in their order are 1 0 0, 0 1 0 and 0 1 1: 10001001 is 0x89, and one is left out
        ("red, green, blue of three pixels", hand(RGB8, 3, 1, "010000 000100 000101"), {}, bytes.fromhex("89")),
        ("the same into a byte's lowest bit first", hand(RGB8, 3, 1, "010000 000100 000101"),
         {"firstBit": "lowest"}, bytes.fromhex("91")),
        # Blue first: 0 0 1, 0 1 0, 1 1 0
        ("blue first", hand(RGB8, 3, 1, "010000 000100 000101"), {"colours": "bgr"}, bytes.fromhex("2B")),
        # The byte 0xB4 is 10 11 01 00: put into two bits of four values from its top, and from its low end
        ("two bits, the byte's top first", hand(GREY8, 4, 1, "02 F3 11 40"), {"bits": 2}, bytes.fromhex("B4")),
        ("two bits, the byte's low end first", hand(GREY8, 4, 1, "40 11 F3 02"),
         {"bits": 2, "firstBit": "lowest"}, bytes.fromhex("B4")),
        ("eight bits are the values", hand(RGBA8, 1, 1, "01020304"), {"bits": 8, "channels": "rgba"},
         bytes.fromhex("01020304")),
        ("eight bits, blue first and alpha last", hand(RGBA8, 1, 1, "01020304"),
         {"bits": 8, "channels": "rgba", "colours": "bgr"}, bytes.fromhex("03020104")),
        ("eight bits by columns", LETTERS, {"bits": 8, "order": "columns"}, b"adbecf"),
        ("the lowest of 16 bits", hand(GREY16, 1, 1, "3412"), {"bits": 8}, bytes.fromhex("34")),
        ("five bits of three values: 15 bits are one byte", hand(RGB8, 1, 1, "1F 00 FF"), {"bits": 5},
         bytes.fromhex("F8")),
        # Red 1 of 31 is 00001 000 in 8 bits: its own bit is the first of the four taken
        ("RGB565's red, four bits", hand(RGB565, 2, 1, "0008 0008"), {"channels": "r", "bits": 4},
         bytes.fromhex("88")),
        ("too few bits for a byte", hand(RGB8, 2, 1, "010101 010101"), {}, b""),
    ],
    "set-palette": [
        ("three bytes a colour", hand(INDEX8, 2, 1, "01 00", palette=TWO), {"colours": "rgb"},
         hand(INDEX8, 2, 1, "01 00", palette=((1, 2, 3, 255), (4, 5, 6, 255))), "010203 040506"),
        ("a grey picture's values, padded, bottom row first", hand(GREY8, 1, 2, "01 AA 00", 2, BOTTOM_UP), {},
         hand(INDEX8, 1, 2, "01 AA 00", 2, BOTTOM_UP, ((1, 2, 3, 4), (5, 6, 7, 8))), "01020304 05060708"),
        ("more colours than before", hand(INDEX8, 1, 1, "02", palette=TWO), {},
         hand(INDEX8, 1, 1, "02", palette=((0, 0, 0, 0), (1, 1, 1, 1), (2, 2, 2, 2))),
         "00000000 01010101 02020202"),
    ],
    "crop": [
        ("one pixel", LETTERS, {"left": 1, "top": 1, "width": 1, "height": 1}, hand(GREY8, 1, 1, "65")),
        ("up to the right edge", LETTERS, {"left": 2}, hand(GREY8, 1, 2, "63 66")),
        ("down to the bottom", LETTERS, {"top": 1, "width": 2}, hand(GREY8, 2, 1, "64 65")),
        ("from the bottom row up", hand(GREY8, 2, 2, "61 62 63 64", flags=BOTTOM_UP), {"height": 1},
         hand(GREY8, 2, 1, "63 64")),
        ("a palette", hand(INDEX8, 2, 1, "01 00", palette=TWO), {"width": 1}, hand(INDEX8, 1, 1, "01", palette=TWO)),
        ("bits from inside a byte", hand(GREY1, 9, 1, "0100"), {"left": 6, "width": 3},
         hand(GREY8, 3, 1, "00 FF 00")),
    ],
    "turn": [
        ("a quarter to the right", LETTERS, {}, hand(GREY8, 2, 3, "64 61 65 62 66 63")),
        ("a quarter to the left", LETTERS, {"turn": "left"}, hand(GREY8, 2, 3, "63 66 62 65 61 64")),
        ("half", LETTERS, {"turn": "half"}, hand(GREY8, 3, 2, "66 65 64 63 62 61")),
        ("mirrored", LETTERS, {"turn": "none", "mirror": True}, hand(GREY8, 3, 2, "63 62 61 66 65 64")),
        ("mirrored, then to the right", LETTERS, {"mirror": True}, hand(GREY8, 2, 3, "66 63 65 62 64 61")),
        ("mirrored, then to the left", LETTERS, {"turn": "left", "mirror": True},
         hand(GREY8, 2, 3, "61 64 62 65 63 66")),
        ("upside down as in a mirror", LETTERS, {"turn": "half", "mirror": True},
         hand(GREY8, 3, 2, "64 65 66 61 62 63")),
        ("neither", LETTERS, {"turn": "none"}, LETTERS),
    ],
}
MODELS = {"bit-plane": bit_plane, "lowest-bits": lowest_bits, "crop": crop, "turn": turn}


# ---- numpy and Pillow ------------------------------------------------------------------------------

def array_of(image):
    """(height, width, channels) of the values, and their count's most"""
    rows, most = image.rows()
    return numpy.array(rows, dtype="<u2" if most == 65535 else "u1"), most


def check_others(pictures):
    n = 0
    for name, image in pictures:
        px, most = array_of(image)
        for i, c in enumerate(CHANNELS):
            if c == "alpha" and not alpha_there(image):
                continue
            for bit in range(most.bit_length()):
                want = numpy.where(px[:, :, 0 if image.fmt in GREYS else i] & (1 << bit), 255, 0).astype("u1").tobytes()
                assert bit_plane(image, c, bit).pixels == want, (name, c, bit)
                n += 1
        for bits in range(1, 9):
            for order in ("rows", "columns"):
                for first in ("highest", "lowest"):
                    for colours, at in (("rgb", [0, 1, 2]), ("bgr", [2, 1, 0])):
                        a = px[:, :, [0] if image.fmt in GREYS else at].astype("u2")
                        a = (a if order == "rows" else a.transpose(1, 0, 2)).reshape(-1)
                        shifts = range(bits - 1, -1, -1) if first == "highest" else range(bits)
                        b = numpy.stack([a >> s & 1 for s in shifts], 1).reshape(-1).astype("u1")
                        b = b[:len(b) // 8 * 8]
                        want = numpy.packbits(b, bitorder="big" if first == "highest" else "little").tobytes()
                        got = lowest_bits(image, bits=bits, order=order, colours=colours, firstBit=first)
                        assert got == want, (name, bits, order, first, colours)
                        n += 1
        mine = numpy.array(own(image))
        for k, way in enumerate(("none", "right", "half", "left")):
            for mirror in (False, True):
                want = numpy.rot90(mine[:, ::-1] if mirror else mine, -k)
                assert (numpy.array(own(turn(image, way, mirror))) == want).all(), (name, way, mirror)
                n += 1
    # The orientations of Exif by a program that sets photos upright
    image = v.picture(RGB8, 5, 3, seed=8)
    for orientation, (way, mirror) in UPRIGHT.items():
        photo = Pillow.frombytes("RGB", (5, 3), image.pixels)
        photo.getexif()[0x112] = orientation
        want = ImageOps.exif_transpose(photo).convert("RGBA")
        assert numpy.array_equal(own(turn(image, way, mirror)), numpy.array(want)), orientation
        n += 1
    grey = [v.picture(GREY8, 4, 3, seed=i) for i in range(4)]
    bands = [Pillow.frombytes("L", (4, 3), g.pixels) for g in grey]
    joined = join_channels(dict(zip(CHANNELS, grey)))
    assert joined.pixels == Pillow.merge("RGBA", bands).tobytes()
    for band, one in zip(Pillow.frombytes("RGBA", (4, 3), joined.pixels).split(), split_channels(joined).values()):
        assert band.tobytes() == one.pixels
    part = Pillow.frombytes("RGBA", (4, 3), joined.pixels).crop((1, 1, 4, 3))
    assert crop(joined, 1, 1, 3, 2).pixels == part.tobytes()
    return n + 6


# ---- the vectors -----------------------------------------------------------------------------------

def value_of(out):
    return out if isinstance(out, bytes) else out.value


def said(name, image, params, work, op, port="out", more=None, types=None):
    """A case: `work` gives the output or refuses"""
    case = {"name": name, "params": params, **v.image_in(image)}
    case["in"] = {**case["in"], **(more or {})}
    case["types"] = {**case["types"], **(types or {})}
    try:
        return {**case, "out": {port: v.out_of(value_of(work()))}}
    except Refused as e:
        return {**case, "error": refusal(e, op)}


def refusal(e, op):
    where = "engine.errors" if e.key == "imageIndex" else f"{op}.errors"
    return {"key": f"{where}.{e.key}", **({"values": e.values} if e.values else {})}


def by_hand(folder, op, port="out"):
    out = []
    for name, image, params, want, *palette in BY_HAND[folder]:
        if folder == "set-palette":
            colours = bytes.fromhex(palette[0])
            got, more = set_palette(image, colours, **params), {"palette": {"hex": colours.hex()}}
        else:
            got, more = MODELS[folder](image, **params), None
        assert value_of(got) == value_of(want), (folder, name)
        out.append(said(f"by hand: {name}", image, params, lambda w=want: w, op, port, more,
                        {"palette": "bytes"} if more else None))
    return out


def lying(op, params=None, more=None, types=None):
    """Trailers that don't say the truth, a few: every reader's checks are one function"""
    out = []
    for case in v.refusals(("no bytes", "a byte missing", "format 13", "rows past the end", "257 colours")):
        out.append({**case, "params": params or {}, "in": {**case["in"], **(more or {})},
                    "types": {**case["types"], **(types or {})}})
    return out


# Two bands of columns: over the 16 MiB that Turn and Lowest bits hold at once
def large(fmt, width, height):
    return v.picture(fmt, width, height, seed=77)


def turned_large(image, way):
    """Turn of a large RGBA 8 picture, by numpy"""
    px = numpy.frombuffer(image.pixels, "<u4").reshape(image.height, image.width)
    px = numpy.rot90(px, {"right": -1, "left": 1}[way])
    return v.Image(RGBA8, px.shape[1], px.shape[0], px.tobytes())


def bit_plane_cases(op):
    out = by_hand("bit-plane", op)
    for i, (name, image) in enumerate(v.switched()):
        for channel in (*CHANNELS, "grey", "index"):
            for bit in ((0, 7, 8, 15) if i % 2 else (3,)):
                params = {"channel": channel, "bit": bit}
                out.append(said(f"{name}: {channel}, bit {bit}", image, params,
                                lambda: bit_plane(image, **params), op))
    for name, image in v.pictures():
        params = {"channel": "index" if image.fmt == INDEX8 else "grey" if image.fmt in GREYS else "green", "bit": 2}
        out.append(said(name, image, params, lambda: bit_plane(image, **params), op))
    out.append({**said(v.SPILLED, v.spilled(), {}, lambda: bit_plane(v.spilled()), op), "budget": v.BUDGET})
    return out + [{**v.index_error(), "params": {"channel": "index"}}] + lying(op)


def lowest_cases(op):
    out = by_hand("lowest-bits", op)
    ways = [(bits, order, colours, first) for bits in range(1, 9) for order in ("rows", "columns")
            for colours in ("rgb", "bgr") for first in ("highest", "lowest")]
    for i, (name, image) in enumerate(v.switched()):
        for k in range(5):
            bits, order, colours, first = ways[(i * 5 + k * 13) % len(ways)]
            channels = v.SWITCHES[(i * 3 + k) % 16]
            params = {"channels": channels, "bits": bits, "order": order, "colours": colours, "firstBit": first}
            out.append(said(f"{name}: {channels}, {bits} of each, {order}, {colours}, {first} first", image, params,
                            lambda: lowest_bits(image, **params), op))
    image = v.picture(RGBA16, 7, 5, seed=4)
    for bits, order, colours, first in ways:
        params = {"channels": "rgba", "bits": bits, "order": order, "colours": colours, "firstBit": first}
        out.append(said(f"16 bits, {bits} of each, {order}, {colours}, {first} first", image, params,
                        lambda: lowest_bits(image, **params), op))
    for i, (name, image) in enumerate(v.pictures()):
        params = {"bits": 1 + i % 8, "order": ("rows", "columns")[i % 2]}
        out.append(said(name, image, params, lambda: lowest_bits(image, **params), op))
    out.append({**said(v.SPILLED, v.spilled(), {}, lambda: lowest_bits(v.spilled()), op), "budget": v.BUDGET})
    image = large(GREY8, 2300, 2100)
    px = numpy.frombuffer(image.pixels, "u1").reshape(2100, 2300)
    want = numpy.packbits((px.T.reshape(-1) & 1)[:2300 * 2100 // 8 * 8]).tobytes()
    out.append(said("columns that don't fit into the memory at once", image, {"order": "columns"}, lambda: want, op))
    return out + [{**v.index_error(), "params": {}}] + lying(op)


def palette_cases(op):
    def one(name, image, palette, **params):
        return said(name, image, params, lambda: set_palette(image, palette, **params), op, "image",
                    {"palette": {"hex": palette.hex()}}, {"palette": "bytes"})
    out = by_hand("set-palette", op, "image")
    noise = v.random_bytes(1028, 12)
    for name, image in v.pictures():
        if image.fmt in (INDEX8, GREY8):
            out.append(one(f"{name}: 256 colours", image, noise[:1024]))
            out.append(one(f"{name}: 256 colours without alpha", image, noise[:768], colours="rgb"))
        elif image.width == 1 and image.height == 1:
            out.append(one(f"refused: {name}", image, noise[:1024]))
    image = v.Image(INDEX8, 3, 2, bytes(6), palette=v.COLOURS)
    out.append(one("one colour", image, noise[:4]))
    for size, colours in ((0, "rgba"), (3, "rgba"), (1023, "rgba"), (1028, "rgba"), (4, "rgb"), (771, "rgb"), (0, "rgb")):
        out.append(one(f"refused: a palette of {size} bytes as {colours}", image, noise[:size], colours=colours))
    for flags in (0, BOTTOM_UP):
        image = v.Image(GREY8, 3, 3, bytes([0, 1, 2, 3, 0, 0, 0, 0, 9]), flags=flags)
        out.append(one("refused: the first index past the end" + ", bottom row first" * bool(flags), image, noise[:12]))
    more, types = {"palette": {"hex": "00000000"}}, {"palette": "bytes"}
    return out + lying(op, {}, more, types)


def split_cases(op):
    out = []
    for name, image in [*v.switched(), *v.pictures()]:
        out.append({"name": name, "params": {}, **v.image_in(image),
                    "out": {c: v.out_of(i.value) for c, i in split_channels(image).items()}})
    image = v.spilled()
    # Four pictures are written at once, each into a chunk of 1 MiB
    out.append({"name": v.SPILLED, "params": {}, **v.image_in(image), "budget": 2 * v.BUDGET,
                "out": {c: v.out_of(i.value) for c, i in split_channels(image).items()}})
    # By hand: 01 02 03 04 and 05 06 07 08 are two pixels
    two = hand(RGBA8, 2, 1, "01020304 05060708")
    want = {"red": "01 05", "green": "02 06", "blue": "03 07", "alpha": "04 08"}
    assert all(split_channels(two)[c].value == hand(GREY8, 2, 1, h).value for c, h in want.items())
    out.insert(0, {"name": "by hand: two pixels", "params": {}, **v.image_in(two),
                   "out": {c: v.out_of(hand(GREY8, 2, 1, h).value) for c, h in want.items()}})
    # A grey picture that says that four bytes were left over: its red, green and blue don't
    left = v.Image(GREY8, 3, 2, bytes.fromhex("010203040506"), left_out=4)
    own_value = hand(GREY8, 3, 2, "01 02 03 04 05 06").value
    assert left.value != own_value
    out.append({"name": "by hand: grey, with bytes left over when it was made", "params": {}, **v.image_in(left),
                "out": {**{c: v.out_of(own_value) for c in CHANNELS[:3]},
                        "alpha": v.out_of(hand(GREY8, 3, 2, "FF FF FF FF FF FF").value)}})
    return out + [{**v.index_error(), "params": {}}] + lying(op)


def join_cases(op):
    def one(name, **given):
        case = {"name": name, "params": {}, "in": {c: v.image_in(i)["in"]["in"] for c, i in given.items()},
                "types": {c: "image" for c in given}}
        try:
            return {**case, "out": {"out": v.out_of(join_channels(given).value)}}
        except Refused as e:
            return {**case, "error": refusal(e, op)}
    red, blue = hand(GREY8, 2, 1, "01 02"), hand(GREY8, 2, 1, "0A 0B")
    assert join_channels({"red": red, "blue": blue}).value == \
        hand(RGBA8, 2, 1, "01000AFF 02000BFF", flags=OPAQUE).value
    assert join_channels({"alpha": hand(GREY16BE, 1, 1, "1234")}).value == hand(RGBA16, 1, 1, "000000000000 3412").value
    out = [one("by hand: red and blue", red=red, blue=blue),
           one("by hand: alpha alone, 16 bits, high byte first", alpha=hand(GREY16BE, 1, 1, "1234"))]
    for wired in range(1, 16):
        names = [c for i, c in enumerate(CHANNELS) if wired >> i & 1]
        for deep in (False, True):
            # Every way a grey picture can lie
            fmts = (GREY16, GREY16BE) if deep else (GREY8, GREY1)
            given = {c: v.picture(fmts[(i + wired) % 2], 9, 4, v.packed(fmts[(i + wired) % 2], 9) + i, 40 + i,
                                  flags=BOTTOM_UP if i % 3 == 1 else 0) for i, c in enumerate(names)}
            out.append(one(f"{', '.join(names)}, {16 if deep else 8} bits", **given))
    big = {c: v.picture(GREY8, 1500, 900, seed=i) for i, c in enumerate(("red", "green", "alpha"))}
    # Four chunks are read or written at once, of 1 MiB each
    out.append({**one("1,500 × 900", **big), "budget": 2 * v.BUDGET})
    out.append(one("refused: nothing is wired"))
    grey, colour = v.picture(GREY8, 3, 2), v.picture(RGBA8, 3, 2)
    out.append(one("refused: a colour picture", red=grey, blue=colour))
    out.append(one("refused: a palette", alpha=v.picture(INDEX8, 3, 2, palette=v.COLOURS)))
    out.append(one("refused: another width", red=grey, green=v.picture(GREY8, 4, 2)))
    out.append(one("refused: another height", green=grey, alpha=v.picture(GREY8, 3, 1)))
    out.append(one("refused: the same number of pixels", red=grey, green=v.picture(GREY8, 2, 3)))
    out.append(one("refused: another depth", green=grey, blue=v.picture(GREY16BE, 3, 2)))
    for case in v.refusals(("no bytes", "a byte missing", "format 13", "rows past the end")):
        out.append({**case, "params": {}, "in": {"green": case["in"]["in"]}, "types": {"green": "image"}})
    return out


def crop_cases(op):
    def one(name, image, **params):
        return said(name, image, params, lambda: crop(image, **params), op)
    out = by_hand("crop", op)
    for i, (name, image) in enumerate(v.pictures()):
        w, h = image.width, image.height
        out.append(one(f"{name}: all of it", image))
        out.append(one(f"{name}: a part", image, left=w // 2, top=h // 3, width=max(1, w // 3), height=max(1, h // 2)))
        out.append(one(f"{name}: the last pixel", image, left=w - 1, top=h - 1))
    image = v.picture(RGB565, 9, 4, 25, seed=6)
    for params in ({"left": 9}, {"top": 4}, {"left": 100_000_000, "top": 100_000_000}, {"left": 9, "width": 1},
                   {"left": 8, "width": 2}, {"width": 10}, {"height": 5}, {"top": 3, "height": 2},
                   {"left": 100_000_000, "width": 100_000_000}):
        out.append(one(f"refused: {', '.join(f'{k} {n}' for k, n in params.items())}", image, **params))
    out.append({**one(v.SPILLED, v.spilled(), left=100, top=50, width=300, height=500), "budget": v.BUDGET})
    wrong = v.Image(INDEX8, 3, 2, bytes([0, 1, 2, 0, 7, 0]), palette=v.COLOURS)
    out.append(one("a colour the palette doesn't have, outside the part", wrong, height=1))
    out.append({"name": "a colour the palette doesn't have, by its place in the whole picture", "params": {"left": 1},
                **v.image_in(wrong),
                "error": {"key": "engine.errors.imageIndex", "values": {"x": "1", "y": "1", "index": "7", "colours": "5", "last": "4"}}})
    return out + lying(op)


# The settings that set a photo of an Exif orientation upright
UPRIGHT = {1: ("none", False), 2: ("none", True), 3: ("half", False), 4: ("half", True), 5: ("left", True),
           6: ("right", False), 7: ("right", True), 8: ("left", False)}


def orientation_cases(op):
    """A number on Orientation: it wins over the settings, or is refused"""
    out, settings = [], {"turn": "half", "mirror": True}
    pictures = [v.picture(RGB8, 5, 3, seed=21), v.picture(GREY8, 4, 6, seed=22), v.picture(RGBA16, 3, 2, seed=23),
                v.Image(INDEX8, 3, 2, bytes([2, 0, 1, 1, 0, 0]), palette=v.COLOURS[:3])]

    def with_number(name, image, value, work):
        out.append(said(name, image, settings, work, op, "out", {"orientation": {"hex": value}}, {"orientation": "number"}))

    def refused(name, value, text):
        def work():
            raise Refused("notOrientation", value=text)
        with_number(f"refused: the orientation {name}", pictures[0], value, work)
    for n, (way, mirror) in UPRIGHT.items():
        for image in pictures:
            with_number(f"orientation {n}, {NAMES[image.fmt]}", image, struct.pack("<BBHB", 0, 0, 8, n).hex(),
                        lambda: turn(image, way, mirror))
    with_number("orientation 6 in 64 bits", pictures[0], v.number(6), lambda: turn(pictures[0], "right"))
    with_number("orientation 6 as a float", pictures[0], struct.pack("<BBHd", 1, 1, 64, 6).hex(),
                lambda: turn(pictures[0], "right"))
    refused("0", struct.pack("<BBHB", 0, 0, 8, 0).hex(), "0")
    refused("9", struct.pack("<BBHB", 0, 0, 8, 9).hex(), "9")
    refused("-1", struct.pack("<BBHb", 0, 1, 8, -1).hex(), "-1")
    refused("2^64 - 1", v.number(2 ** 64 - 1), str(2 ** 64 - 1))
    refused("6.5", struct.pack("<BBHd", 1, 1, 64, 6.5).hex(), "6.5")
    return out


def turn_cases(op):
    ways = [(way, mirror) for way in ("none", "right", "half", "left") for mirror in (False, True)]
    out = by_hand("turn", op)
    for name, image in v.switched():
        for way, mirror in ways:
            params = {"turn": way, "mirror": mirror}
            out.append(said(f"{name}: {way}{', mirrored' * mirror}", image, params, lambda: turn(image, **params), op))
    for i, (name, image) in enumerate(v.pictures()):
        params = dict(zip(("turn", "mirror"), ways[1 + i % 7]))
        out.append(said(name, image, params, lambda: turn(image, **params), op))
    # The store makes no room under 16 MiB for what an op holds itself, as a quarter turn does
    for way, mirror, budget in (("half", False, {"budget": v.BUDGET}), ("left", True, {})):
        params = {"turn": way, "mirror": mirror}
        out.append({**said(f"{v.SPILLED}: {way}", v.spilled(), params, lambda: turn(v.spilled(), **params), op), **budget})
    for way in ("right", "left"):
        image = large(RGBA8, 2300, 2100)
        out.append(said(f"columns that don't fit into the memory at once: {way}", image, {"turn": way},
                        lambda: turned_large(image, way), op))
    return out + orientation_cases(op) + [{**v.index_error(), "params": {}}] + lying(op)


# ---- the examples ----------------------------------------------------------------------------------

def png(width, height, depth, colour, rows, palette=b""):
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, depth, colour, 0, 0, 0))
            + (chunk(b"PLTE", palette) if palette else b"")
            + chunk(b"IDAT", zlib.compress(b"".join(b"\0" + r for r in rows), 9)) + chunk(b"IEND", b""))


# How a camera stores an upright view for each orientation: what sets it upright, the other way round
STORED = {2: Pillow.Transpose.FLIP_LEFT_RIGHT, 3: Pillow.Transpose.ROTATE_180, 4: Pillow.Transpose.FLIP_TOP_BOTTOM,
          5: Pillow.Transpose.TRANSPOSE, 6: Pillow.Transpose.ROTATE_90, 7: Pillow.Transpose.TRANSVERSE,
          8: Pillow.Transpose.ROTATE_270}


def held_photo(orientation):
    """The example photo of Decode image as a camera held another way saves it (6: a phone held upright).
    The file, its pixels by libjpeg-turbo, and those set upright"""
    jpeg = load("jpeg-oracle")
    with Pillow.open(io.BytesIO(jpeg.small_photo())) as photo:
        lying = (photo.transpose(STORED[orientation]) if orientation in STORED else photo).convert("YCbCr")
    w, h = lying.size
    flat = lying.tobytes()
    planes = [[list(flat[c + y * w * 3:c + (y + 1) * w * 3:3]) for y in range(h)] for c in range(3)]
    quants = {0: jpeg.quant_table(75), 1: jpeg.quant_table(75, True)}
    frame = jpeg.frame_of(w, h, [(2, 2), (1, 1), (1, 1)], quants=quants, planes=planes)
    blob = jpeg.jpeg(frame, before=jpeg.segment(0xE1, b"Exif\0\0" + jpeg.tiff([(0x112, 3, orientation)])))
    with Pillow.open(io.BytesIO(blob)) as im:
        assert im.getexif()[0x112] == orientation
    stored, up = transposed(blob)
    assert (up.width, up.height) == (24, 16)
    return blob, stored, up


def transposed(blob):
    """A file's pixels as they're stored, and set upright by Pillow"""
    with Pillow.open(io.BytesIO(blob)) as im:
        im.load()
        pictures = [im.convert("RGBA"), ImageOps.exif_transpose(im).convert("RGBA")]
    return [v.Image(RGBA8, *p.size, p.tobytes()) for p in pictures]


def sunrise(heights):
    """An animation of 16 × 10 pixels, a sun at each of these heights over a hill, and its frames"""
    gif = load("gif-oracle")
    colours = [(24, 32, 72, 255), (250, 200, 70, 255), (30, 80, 60, 255), (226, 110, 90, 255)]
    frames = []
    for height in heights:
        rows = [[3 if y > 5 else 0] * 16 for y in range(10)]
        for y in range(10):
            for x in range(16):
                if (x - 5) ** 2 + (y - 9 + height) ** 2 < 6:
                    rows[y][x] = 1
                if y >= 9 - min(x, 15 - x) // 4:
                    rows[y][x] = 2
        frames.append(rows)
    file = gif.gif(16, 10, *(gif.control(delay=20) + gif.frame(rows) for rows in frames), palette=colours)
    return file, [v.Image(RGBA8, 16, 10, bytes(c for row in rows for n in row for c in colours[n])) for rows in frames]


def examples():
    make, decode = "image.raw.make", "image.file.decode"

    def ex(name, nodes, wires, node, port, value, **more):
        out = v.example(name, nodes, wires, node, port, b"")
        out["steps"][0]["expect"]["out"] = {"text": value} if isinstance(value, str) else {"hex": value.hex()}
        return {**out, **more}

    # A code in the lowest bit of blue: every other bit is a slope of blue
    qr = load("qr-read-oracle")
    code = qr.flat(qr.Code("BinEye").m, 2)
    side = len(code)
    rows = [b"".join(bytes((30, 90, (120 + y // 8 * 8) & 0xFE | (px == 255))) for px in row) for y, row in enumerate(code)]
    secret = png(side, side, 8, 2, rows)
    index = [[0, 1, 2, 3], [3, 2, 1, 0]]
    striped = v.Image(INDEX8, 4, 2, bytes(sum(index, [])), palette=[(20, 20, 60, 255), (60, 20, 20, 255), (240, 240, 250, 255), (250, 240, 240, 255)])
    striped_png = png(4, 2, 8, 3, [bytes(r) for r in index], bytes(c for px in striped.palette for c in px[:3]))

    def hide(text, bits, order, first):
        """The pixels of a slope with a text in the lowest bits, three channels a pixel"""
        s = "".join(f"{b:08b}" if first == "highest" else f"{b:08b}"[::-1] for b in text)
        s += "0" * (-len(s) % (3 * bits))
        groups = [s[i:i + bits] if first == "highest" else s[i:i + bits][::-1] for i in range(0, len(s), bits)]
        px = []
        for i in range(0, len(groups), 3):
            base = [200 - 4 * (i // 3), 120, 40 + 4 * (i // 3)]
            low = dict(zip(order, (int(g, 2) for g in groups[i:i + 3])))
            px.append(bytes(b >> bits << bits | low[c] for b, c in zip(base, "rgb")))
        return px
    word, note = b"BinEye", b"low bits"
    pixels = hide(word, 1, "rgb", "highest")
    assert lowest_bits(v.Image(RGB8, 8, 2, b"".join(pixels))) == word
    two = hide(note, 2, "bgr", "lowest")
    assert lowest_bits(v.Image(RGB8, len(two), 1, b"".join(two)), bits=2, colours="bgr", firstBit="lowest")[:8] == note

    sprite = "00111100 01222210 12322321 12222221 12322321 12233221 01222210 00111100"
    numbers = bytes(int(c) for c in sprite.replace(" ", ""))
    ink = "00000000 402000FF FFC83CFF 201000FF"
    grey = v.Image(GREY8, 8, 8, numbers)
    red, blue = hand(GREY8, 3, 1, "FF 80 00"), hand(GREY8, 3, 1, "00 80 FF")
    joined = join_channels({"red": red, "blue": blue})
    assert joined.pixels.hex() == "ff0000ff800080ff0000ffff"
    icon = v.Image(GREY1, 8, 8, bytes.fromhex(v.ICON))
    four = hand(BGRA8, 2, 2, "0000FFFF 00FF00FF FF0000FF FFFFFFFF")
    assert split_channels(four)["green"].pixels.hex() == "00ff00ff"
    photo, _, up = held_photo(6)
    animation, frames = sunrise(range(2, 8))
    # Its red corner is at the top left when it's upright: L, then its column as a row
    letter = [[1, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0]]
    swapped = bytes(255 * c for column in zip(*letter) for c in column)
    upright = bytes(255 * c for row in letter for c in row)
    op, node = v.op_node, v.input_node
    asText = op("text.encoding.decode")
    return {
        "bit-plane": [
            ex("code-in-blue", {"file": node(secret.hex()), "decode": op(decode),
                                "plane": op("image.bits.plane", channel="blue"), "read": op("image.qr.read")},
               [("file.out", "decode.in"), ("decode.image", "plane.in"), ("plane.out", "read.in")], "read", "text", "BinEye"),
            ex("palette-index", {"file": node(striped_png.hex()), "decode": op(decode),
                                 "plane": op("image.bits.plane", channel="index", bit=1)},
               [("file.out", "decode.in"), ("decode.image", "plane.in")], "plane", "out",
               hand(GREY8, 4, 2, "0000FFFF FFFF0000").value),
        ],
        "lowest-bits": [
            ex("text-in-picture", {"data": node(b"".join(pixels).hex()), "image": op(make, format="rgb", width=8),
                                   "bits": op("image.bits.lowest"), "text": asText},
               [("data.out", "image.in"), ("image.image", "bits.in"), ("bits.out", "text.in")], "text", "out", "BinEye"),
            ex("two-bits", {"data": node(b"".join(two).hex()), "image": op(make, format="rgb", width=len(two)),
                            "bits": op("image.bits.lowest", bits=2, colours="bgr", firstBit="lowest"), "text": asText},
               [("data.out", "image.in"), ("image.image", "bits.in"), ("bits.out", "text.in")], "text", "out",
               "low bits"),
        ],
        "set-palette": [
            ex("grey-to-colours", {"data": node(numbers.hex()), "image": op(make, format="grey8", width=8),
                                   "colours": node(ink), "set": op("image.palette.set")},
               [("data.out", "image.in"), ("image.image", "set.in"), ("colours.out", "set.palette")], "set", "image",
               set_palette(grey, bytes.fromhex(ink)).value),
        ],
        "split-channels": [
            ex("four-pixels", {"data": node(four.pixels.hex()), "image": op(make, width=2),
                               "split": op("image.channels.split")},
               [("data.out", "image.in"), ("image.image", "split.in")], "split", "green", hand(GREY8, 2, 2, "00FF 00FF").value),
        ],
        "join-channels": [
            ex("two-pictures", {"left": node(red.pixels.hex()), "right": node(blue.pixels.hex()),
                                "red": op(make, format="grey8", width=3), "blue": op(make, format="grey8", width=3),
                                "join": op("image.channels.join")},
               [("left.out", "red.in"), ("right.out", "blue.in"), ("red.image", "join.red"), ("blue.image", "join.blue")],
               "join", "out", joined.value),
        ],
        "crop": [
            ex("middle", {"data": node(v.ICON), "image": op(make, format="grey1", width=8),
                          "crop": op("image.area.crop", left=2, top=2, width=4, height=4)},
               [("data.out", "image.in"), ("image.image", "crop.in")], "crop", "out",
               hand(GREY8, 4, 4, "00000000 00FFFF00 00FFFF00 00000000").value),
        ],
        "turn": [
            ex("photo-upright", {"file": node(photo.hex()), "decode": op(decode), "turn": op("image.area.turn")},
               [("file.out", "decode.in"), ("decode.image", "turn.in"), ("decode.orientation", "turn.orientation")],
               "turn", "out", up.value),
            ex("mirrored", {"data": node(swapped.hex()), "image": op(make, format="grey8", width=4),
                            "turn": op("image.area.turn", mirror=True, turn="left")},
               [("data.out", "image.in"), ("image.image", "turn.in")], "turn", "out",
               v.Image(GREY8, 3, 4, upright).value),
            ex("every-frame", {"file": node(animation.hex()), "decode": op(decode), "turn": op("image.area.turn"),
                               "last": op("list.shape.last")},
               [("file.out", "decode.in"), ("decode.all", "turn.in"), ("turn.out", "last.in")], "last", "out",
               turn(frames[-1], "right").value),
        ],
    }


# ---- the files -------------------------------------------------------------------------------------

def scenario():
    """The ops on the wires: split and joined again, a palette from another picture, a setting from a
    wire, and what isn't wired"""
    px = v.picture(RGBA8, 5, 3, seed=31)
    index = v.Image(INDEX8, 3, 1, bytes([2, 0, 1]), palette=v.COLOURS[:3])
    file = png(3, 1, 8, 3, [index.pixels], bytes(c for p in index.palette for c in p[:3]))
    grey = v.Image(GREY8, 3, 1, bytes([1, 1, 2]))
    op, node = v.op_node, v.input_node

    def value(name, at, want):
        return {"name": name, "request": {"node": at}, "expect": {"outcome": "value", "out": {"hex": want.hex()}}}

    def fails(name, at, key):
        return {"name": name, "request": {"node": at},
                "expect": {"outcome": "error", "error": key, "errorNode": at}}
    wire = [("data.out", "make.in"), ("make.image", "split.in"), *((f"split.{c}", f"join.{c}") for c in CHANNELS),
            ("join.out", "crop.in"), ("left.out", "crop.left"), ("file.out", "decode.in"), ("greys.out", "grey.in"),
            ("grey.image", "set.in"), ("decode.palette", "rows.in"), ("rows.out", "set.palette"),
            ("make.image", "low.in"), ("make.image", "turn.in"), ("turn.out", "back.in")]
    without = v.Image(RGBA8, 5, 3, bytes(b if i % 4 != 2 else 0 for i, b in enumerate(px.pixels)))
    return {
        "source": "made: a picture split and joined again; the palette of a PNG on another picture; Crop's left from a "
                  "wire; a channel's wire taken away; no wire at all. The values are " + SOURCE + "'s",
        "graph": {"nodes": {
            "data": node(px.pixels.hex()), "make": op("image.raw.make", format="rgba", width=5),
            "split": op("image.channels.split"), "join": op("image.channels.join"),
            "left": {"type": "input", "value": {"hex": v.number(2), "valueType": "number"}},
            "crop": op("image.area.crop", left=4, width=1, height=1),
            "file": node(file.hex()), "decode": op("image.file.decode"), "rows": op("image.raw.to-bytes"),
            "greys": node(grey.pixels.hex()), "grey": op("image.raw.make", format="grey8", width=3),
            "set": op("image.palette.set"), "low": op("image.bits.lowest", channels="rgba", bits=8),
            "turn": op("image.area.turn"), "back": op("image.area.turn", turn="left"),
            "alone": op("image.channels.join"),
        }, "wires": [{"from": a, "to": b} for a, b in wire]},
        "steps": [
            value("split and joined again", "join", px.value),
            value("the left from the wire wins over the field", "crop", crop(px, 2, 0, 1, 1).value),
            value("a PNG's palette on a grey picture", "set",
                  v.Image(INDEX8, 3, 1, grey.pixels, palette=[(*c[:3], 255) for c in v.COLOURS[:3]]).value),
            value("eight bits of all four are the bytes", "low", px.pixels),
            value("turned and turned back", "back", px.value),
            {"name": "blue's wire taken away", "edit": {"disconnect": {"to": "join.blue"}}},
            value("blue is 0", "join", without.value),
            fails("nothing wired", "alone", "image.channels.join.errors.noPicture"),
        ],
    }


def orientations():
    """Files that state how their picture is turned, set upright by the wire; the wire taken away"""
    jpeg, webp = load("jpeg-oracle"), load("webp-oracle")
    exif = {n: jpeg.tiff([(0x112, 3, n)]) for n in UPRIGHT}
    px = v.picture(RGBA8, 5, 3, seed=41).pixels
    still = png(5, 3, 8, 6, [px[y * 20:][:20] for y in range(3)])
    said = struct.pack(">I", len(exif[5])) + b"eXIf" + exif[5] + struct.pack(">I", zlib.crc32(b"eXIf" + exif[5]))
    files = [(f"a JPEG of the orientation {n}", n, held_photo(n)[0]) for n in UPRIGHT]
    files += [("a PNG of the orientation 5", 5, still[:33] + said + still[33:]),
              ("a WebP of the orientation 7", 7, webp.riff(webp.vp8x(5, 3, 8), webp.chunk(
                  b"VP8L", webp.lossless(5, 3, px)[0]), webp.chunk(b"EXIF", exif[7]))),
              ("a PNG that states none", 1, still)]
    op, node = v.op_node, v.input_node

    def number(n):
        return {"hex": struct.pack("<BBHB", 0, 0, 8, n).hex(), "valueType": "number"}

    def value(name, want, at="turn", port="out"):
        return {"name": name, "request": {"node": at, "port": port}, "expect": {"outcome": "value", "out": {"hex": want}}}
    steps = []
    for name, n, blob in files:
        stored, up = transposed(blob)
        steps += [{"name": f"{name}: the file", "edit": {"setInput": {"node": "file", "value": node(blob.hex())["value"]}}},
                  value(name, up.value.hex()), value(f"{name}: its number", number(n)["hex"], "decode", "orientation")]
    return {
        "source": "made: one photo saved by a camera held in each of the eight ways, a PNG and a WebP that state an "
                  "orientation, and a PNG that states none; set upright by Pillow's exif_transpose, in " + SOURCE,
        "graph": {"nodes": {
            "file": node(files[0][2].hex()), "decode": op("image.file.decode"), "nine": {"type": "input", "value": number(9)},
            "turn": op("image.area.turn", turn="half", mirror=True),
        }, "wires": [{"from": a, "to": b} for a, b in (("file.out", "decode.in"), ("decode.image", "turn.in"),
                                                       ("decode.orientation", "turn.orientation"))]},
        "steps": [
            *steps,
            {"name": "another number's wire", "edits": [{"disconnect": {"to": "turn.orientation"}},
                                                         {"connect": {"from": "nine.out", "to": "turn.orientation"}}]},
            {"name": "9 is refused", "request": {"node": "turn"}, "expect": {
                "outcome": "error", "error": "image.area.turn.errors.notOrientation", "errorNode": "turn"}},
            {"name": "bypassed", "edit": {"setBypass": {"node": "turn", "bypass": True}}},
            value("the picture goes through", stored.value.hex()),
            {"name": "no bypass and no wire", "edits": [{"setBypass": {"node": "turn", "bypass": False}},
                                                         {"disconnect": {"to": "turn.orientation"}}]},
            value("the node's own settings", turn(stored, "half", True).value.hex()),
        ],
    }


OPS = {"bit-plane": ("image.bits.plane", bit_plane_cases), "lowest-bits": ("image.bits.lowest", lowest_cases),
       "set-palette": ("image.palette.set", palette_cases), "split-channels": ("image.channels.split", split_cases),
       "join-channels": ("image.channels.join", join_cases), "crop": ("image.area.crop", crop_cases),
       "turn": ("image.area.turn", turn_cases)}


def files():
    made = f"python -B {SOURCE} --write"
    out = {}
    for folder, (op, cases) in OPS.items():
        out[f"image/{folder}/vectors/{folder}.json"] = {
            "source": f"pixels worked out by hand, and the independent model in {SOURCE}, which gives what numpy and "
                      "Pillow give", "made": made, "cases": cases(op)}
    for folder, items in examples().items():
        out[f"image/{folder}/examples.json"] = {"$schema": "../../examples.schema.json", "examples": items}
    out["graphs/picture-ops.json"] = scenario()
    out["graphs/orientation.json"] = orientations()
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    args = parser.parse_args()
    v.check_by_hand()
    compared = check_others([*v.switched(), *v.pictures()])
    docs = files()
    for name, want in docs.items():
        path = v.OPS / name
        if args.write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(want, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        else:
            assert json.loads(path.read_text(encoding="utf-8")) == want, name
    counts = [f"{name.split('/')[1]} {len(d['cases'])}" for name, d in docs.items() if "cases" in d]
    print(f"{compared} results the same with numpy and Pillow; vectors: {', '.join(counts)}")


if __name__ == "__main__":
    main()
