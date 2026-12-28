#!/usr/bin/env python3
"""Encode animation's oracle: lists of pictures and what their animations have to hold, that writes
src-shared/ops/image/encode-animation/vectors/ and its examples.

  python -B scripts/bitsmixer/animation-oracle.py --check     the files as written, compared
  python -B scripts/bitsmixer/animation-oracle.py --write     writes them
  python -B scripts/bitsmixer/animation-oracle.py --outputs <dir>
      reads the animations the runner kept (BM_COMPRESS_OUT=<dir>): every frame's pixels, how long each
      is shown and how often the animation plays, as Pillow reads them, and as this file's own readers
      do where Pillow gives fewer bits or colours. Each frame's area has to be the smallest there is.
      For an APNG and a WebP it says of each frame whether it replaces what's there (r) or lies over it (o)
  python -B scripts/bitsmixer/animation-oracle.py --outputs <dir> --write
      then writes each file's SHA-256 into its vector. A new one has only zeros there until then, and fails

Nothing is taken from the engine but the files it is asked about. The image value is image-oracle.py's.
"""

import argparse
import functools
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import random
import struct
import sys
import zlib
from fractions import Fraction

from PIL import Image as Pillow

HERE = Path(__file__).resolve().parent


def oracle(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


base, gifs, webps = oracle("png-oracle"), oracle("gif-oracle"), oracle("webp-oracle")
values = base.values
Image = values.Image

SOURCE = "scripts/bitsmixer/animation-oracle.py"
OP = "image.animation.encode"
FOLDER = "image/encode-animation/vectors"


class Case:
    def __init__(self, name, pictures, delay=100, plays=0, wide=False, ways=None, **more):
        self.name, self.pictures, self.delay, self.plays = name, pictures, delay, plays
        self.wide = wide  # a channel has 16 bits
        self.ways = ways  # how each frame has to lie, when the case is about that
        self.found = ""  # and how it does
        self.more = more

    def delays(self):
        return self.delay if isinstance(self.delay, list) else [self.delay] * len(self.pictures)


# ---- the pictures ---------------------------------------------------------------------------------

def rgba(width, height, pixels):
    return Image(values.RGBA8, width, height, b"".join(bytes(p) for p in pixels))


def moving(count, width=11, height=8, seed=1, clear=0.0):
    """A dot that moves over a ground of a few colours; `clear` of the ground doesn't show, and has colours"""
    rng = random.Random(seed)
    ground = [tuple(rng.randrange(4) * 85 for _ in range(3)) + (0 if rng.random() < clear else 255,)
              for _ in range(width * height)]
    out = []
    for k in range(count):
        px = list(ground)
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1)):
            px[(k + 1 + dy) % height * width + (2 * k + dx) % width] = (250, 210, 85, 255)
        out.append(rgba(width, height, px))
    return out


def noise(fmt, count, width=9, height=5, **more):
    return [values.picture(fmt, width, height, seed=k + 1, **more) for k in range(count)]


def with_pixels(image, changed):
    """The picture with some of its RGBA pixels set"""
    px = [p for row in image.rows()[0] for p in row]
    for (x, y), p in changed.items():
        px[y * image.width + x] = p
    return rgba(image.width, image.height, px)


def common():
    red, blue, none = (200, 20, 20, 255), (20, 20, 200, 255), (0, 0, 0, 0)
    still = rgba(4, 3, [red] * 12)
    stops = with_pixels(still, {(1, 1): none, (2, 1): none})
    yield Case("one picture", [moving(1)[0]], 250)
    yield Case("two equal pictures", [still, still], 40)
    yield Case("a dot that moves", moving(6), [40, 50, 70, 1000, 20, 30])
    yield Case("pixels that stop showing", [still, stops, still, stops], 60)
    yield Case("pixels that stop showing where others change",
               [still, with_pixels(still, {(3, 0): blue}), with_pixels(stops, {(3, 0): red}), stops], 60)
    yield Case("nothing shows in the first picture", [rgba(4, 3, [none] * 12), still, rgba(4, 3, [none] * 12)], 60)
    yield Case("nothing ever shows", [rgba(4, 3, [none] * 12)] * 3, 60)
    yield Case("1 × 1", [rgba(1, 1, [red]), rgba(1, 1, [blue]), rgba(1, 1, [none]), rgba(1, 1, [red])], 60)
    yield Case("the last column and the last row", [still, with_pixels(still, {(3, 2): blue}), still], 60)
    yield Case("rows from the bottom up, and pixels in another order",
               [Image(values.BGR8, 5, 3, values.random_bytes(48, 5), 16, flags=values.BOTTOM_UP),
                Image(values.RGB565, 5, 3, values.random_bytes(30, 6))], 60)
    yield Case("a GIF's delay of 0", moving(3), [0, 0, 20])
    for plays in (1, 3, 65535):
        yield Case(f"plays {plays}", moving(3), 50, plays)


def lamp():
    """The example's three pictures: a traffic light, each of its lamps lit in its turn"""
    dark, lit = [(90, 20, 20), (80, 70, 20), (20, 70, 30)], [(250, 60, 50), (255, 210, 60), (60, 220, 90)]
    out = []
    for on in range(3):
        rows = [[(30, 30, 40)] * 8 for _ in range(20)]
        for k in range(3):
            for y in range(4):
                for x in range(1 if y in (0, 3) else 0, 3 if y in (0, 3) else 4):
                    rows[2 + 6 * k + y][2 + x] = (lit if k == on else dark)[k]
        out.append(rgba(8, 20, [px + (255,) for row in rows for px in row]))
    return out


LAMP = "a traffic light"


def grey_and_palettes():
    few = [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255), (250, 251, 252, 255)]
    yield Case("grey", noise(values.GREY8, 3))
    yield Case("1 bit", noise(values.GREY1, 3))
    yield Case("1 bit and grey", [*noise(values.GREY1, 2), *noise(values.GREY8, 1)])
    yield Case("one palette", noise(values.INDEX8, 3, palette=few))
    yield Case("palettes that differ", [*noise(values.INDEX8, 2, palette=few),
                                        *noise(values.INDEX8, 1, palette=few[::-1] + [(9, 8, 7, 255)])])
    yield Case("a palette and grey", [*noise(values.INDEX8, 1, palette=few), *noise(values.GREY8, 1)])


def deep_and_hidden():
    """What has more than 8 bits, or colours where nothing shows, or pixels that half show"""
    yield Case("16 bits grey", noise(values.GREY16, 2) + noise(values.GREY16BE, 1), wide=True)
    yield Case("grey, one of them with 16 bits", noise(values.GREY8, 1) + noise(values.GREY16, 1), wide=True)
    yield Case("RGBA, one of them with 16 bits", noise(values.RGBA8, 1) + noise(values.RGBA16, 2), wide=True)
    yield Case("16 bits without alpha", noise(values.RGBA16, 2, flags=values.OPAQUE), wide=True)
    yield Case("16 bits grey beside colours", noise(values.GREY16, 1) + noise(values.RGB8, 1), wide=True)


def hidden():
    yield Case("colours under pixels that don't show", moving(4, seed=3, clear=.4), 60)
    yield Case("only the colour under a pixel changes",
               [rgba(2, 2, [(9, 9, 9, 0)] * 4), rgba(2, 2, [(9, 9, 9, 0)] * 3 + [(8, 9, 9, 0)])], 60)
    yield Case("pixels that half show", noise(values.RGBA8, 3))
    yield Case("a palette with alpha", noise(values.INDEX8, 3, palette=values.COLOURS))


RED, HALF, NONE = (200, 20, 20, 255), (200, 20, 20, 128), (0, 0, 0, 0)


def rough(width=40, height=30, clear=0.0):
    """Pixels of any colour, which cost more than clear ones; `clear` of them don't show, and have colours"""
    rng = random.Random(9)
    return rgba(width, height, [(*rng.randbytes(3), 0 if rng.random() < clear else 255)
                                for _ in range(width * height)])


def film(seed):
    """Smooth ground, and a tenth of its pixels off by a little: these cost more alone than all of them do"""
    rng = random.Random(seed)
    return rgba(60, 40, [(*(v + rng.randrange(4) * off for v in (x * 4, y * 6, x + y)), 255)
                         for y in range(40) for x in range(60) for off in [rng.random() < .1]])


def both_ways():
    corners = {(3, 5): RED, (32, 21): RED}
    ground, veiled = rough(), with_pixels(rough(clear=.3), dict.fromkeys(corners, (7, 200, 9, 255)))
    yield Case("two pixels far apart on rough ground", [ground, with_pixels(ground, corners), ground], ways="roo")
    yield Case("single pixels spread over even ground", [film(k) for k in range(3)], ways="rrr")
    yield Case("one way and the other", [ground, with_pixels(ground, corners), rgba(40, 30, [RED] * 1200),
                                         with_pixels(rgba(40, 30, [RED] * 1200), {(0, 0): HALF, (39, 29): RED})],
               ways="rorr")
    yield Case("a changed pixel that half shows", [ground, with_pixels(ground, {**corners, (9, 9): HALF})], ways="rr")
    yield Case("a changed pixel that stops showing", [ground, with_pixels(ground, {**corners, (9, 9): NONE})],
               ways="rr")
    yield Case("pixels that start to show", [with_pixels(ground, dict.fromkeys(corners, NONE)), ground], ways="ro")
    yield Case("hidden colours under a frame that lies over them", [veiled, with_pixels(veiled, corners), veiled],
               ways="roo")
    yield Case("half shown pixels under a frame that lies over them",
               [with_pixels(ground, {(9, 9): HALF, (10, 9): (1, 2, 3, 1)}),
                with_pixels(ground, {(9, 9): HALF, (10, 9): (1, 2, 3, 1), **corners})], ways="ro")
    yield Case("a hidden colour changes", [veiled, with_pixels(veiled, {**corners, (9, 9): (5, 6, 7, 0)})], ways="rr")


def around_256():
    """Colours that fit into one palette, or just don't; 0, 0, 0, 0 is one of them, or not"""
    for count in (255, 256, 257):
        for clear in (0, 4):
            one = coloured(30, 20, count - bool(clear), clear=clear)
            two = with_pixels(one, {(1, 1): tuple(one.rgba8()[9][9]), (28, 17): tuple(one.rgba8()[3][5])})
            # 256 without a clear one leave no place for it
            yield Case(f"{count} colours, one of them clear" if clear else f"{count} colours in all", [one, two],
                       ways="rr" if (count, clear) == (256, 0) else "ro")
    one = coloured(30, 20, 255)
    yield Case("two clear colours that differ, past 256", [one, with_pixels(one, {(4, 4): (1, 0, 0, 0), (5, 5): NONE})])


def deep_ways():
    ground = Image(values.RGBA16, 30, 20, b"".join(random.Random(4).randbytes(6) + b"\xff\xff" for _ in range(600)))

    def changed(alpha):
        px = bytearray(ground.pixels)
        for at in (31, 560):
            px[at * 8:at * 8 + 8] = b"\1\2\3\4\5\6" + alpha
        return Image(values.RGBA16, 30, 20, bytes(px))
    yield Case("16 bits, two pixels far apart", [ground, changed(b"\xff\xff")], wide=True, ways="ro")
    yield Case("16 bits, all but opaque", [ground, changed(b"\xfe\xff")], wide=True, ways="rr")
    plain = Image(values.RGB8, 40, 30, random.Random(5).randbytes(3600))
    yield Case("no alpha, two pixels far apart",
               [plain, Image(values.RGB8, 40, 30, b"\1\2\3" + plain.pixels[3:-3] + b"\4\5\6")], ways="rr")


def apng_cases():
    yield Case(LAMP, lamp(), 500)
    yield from common()
    yield from grey_and_palettes()
    yield from hidden()
    yield from deep_and_hidden()
    yield from both_ways()
    yield from around_256()
    yield from deep_ways()
    yield Case("delays that are no whole number", moving(6), [16.67, 33.333, 1000 / 30, 1000 / 60, 0.5, 1e-9])
    yield Case("the longest delay", moving(2), [65535000, 65534999.9])


def coloured(width, height, count, seed=1, clear=0):
    """`count` colours, every one there, in an order by chance; the last `clear` pixels don't show"""
    rng = random.Random(seed)
    shown = width * height - clear
    colours = [((i * 7) % 256, i // 256 * 50 + 3, (i * 31) % 251, 255) for i in range(count)]
    px = [*colours, *(rng.choice(colours) for _ in range(shown - count))]
    rng.shuffle(px)
    return rgba(width, height, px + [(0, 0, 0, 0)] * clear)


def turned(pictures):
    """Each by 90 degrees to the right"""
    out = []
    for p in pictures:
        rows = p.rgba8()
        out.append(rgba(p.height, p.width, [rows[p.height - 1 - x][y] for y in range(p.width)
                                            for x in range(p.height)]))
    return out


def as_index8(picture):
    colours = list(dict.fromkeys(tuple(px) for row in picture.rgba8() for px in row))
    return Image(values.INDEX8, picture.width, picture.height,
                 bytes(colours.index(tuple(px)) for row in picture.rgba8() for px in row), palette=colours)


def smooth(width, height, step):
    return rgba(width, height, [(x * 255 // width, y * 255 // height, (x + y + step) % 256,
                                 (x * 9 + y * 5) % 256 if x < width // 4 else 255)
                                for y in range(height) for x in range(width)])


def shallow():
    return Case("16 bits that say no more than 8",
                [Image(values.GREY16, 4, 2, bytes(b for v in p for b in (v, v)))
                 for p in (range(0, 240, 30), range(5, 245, 30))])


TURNED = "a traffic light on its side"


def gif_cases():
    yield Case(TURNED, turned(lamp()), [500, 200, 500])
    yield from common()
    yield from grey_and_palettes()
    yield Case("colours under pixels that don't show", moving(4, seed=3, clear=.4), 60)
    yield shallow()
    dot = {(3, 2): (1, 1, 1, 255)}
    for count, clear in ((255, 0), (255, 5), (256, 0)):
        said = f"{count} colours" + (" and pixels that don't show" if clear else "")
        one = coloured(20, 15, count, clear=clear)
        yield Case(said, [one], 60)
        yield Case(f"{said}, then others", [one, coloured(20, 15, count, seed=2, clear=clear),
                                            with_pixels(one, {(4, 4): (0, 0, 0, 0)})], 60)
        yield Case(f"{said}, then one more", [one, with_pixels(one, dot), one], 60)
    yield Case("257 colours in two pictures", [coloured(20, 15, 129), with_pixels(coloured(20, 15, 129), {
                   (x, y): (x * 9, y * 16, 200, 255) for x in range(16) for y in range(8)})], 60)
    yield Case("codes of 12 bits and a table that's full", [as_index8(coloured(90, 80, 256, seed=s)) for s in (1, 2)])
    yield Case("long strings of two colours", [Image(values.GREY1, 256, 160, values.random_bytes(32 * 160, s))
                                               for s in (3, 4)])
    yield Case("one colour in strings that grow", [Image(values.GREY1, 640, 400, b"\0" * 80 * 400)])
    yield Case("delays between two steps", moving(6), 16.67)
    yield Case("a third of a tenth", moving(6), 33.333)
    yield Case("delays shorter than a step", moving(6), [1, 1, 1, 4, 1, 5])
    yield Case("the longest delay", moving(2), [655350, 655349.9])
    yield Case("too many colours", [smooth(40, 30, k) for k in range(3)], colours="reduce")
    yield Case("no more colours than there may be, and Reduce", moving(3), colours="reduce")
    yield Case("16 bits, and Reduce", noise(values.RGBA16, 2), colours="reduce")


def hills(width, height):
    """Smooth ground with some noise, 5, 6 and 5 bits of a colour"""
    rng = random.Random(7)
    return Image(values.RGB565, width, height, b"".join(struct.pack(
        "<H", (x * 31 // width) << 11 | (y * 63 // height) << 5 | (x + y + rng.randrange(6)) // 5 % 32)
        for y in range(height) for x in range(width)))


def webp_cases():
    yield Case("the traffic light", lamp(), 500)
    yield from common()
    yield from grey_and_palettes()
    yield from hidden()
    yield shallow()
    yield from both_ways()
    still = coloured(9, 7, 20)
    for x, y in ((3, 4), (4, 3), (8, 6), (0, 1)):
        yield Case(f"one pixel changes, at {x}, {y}", [still, with_pixels(still, {(x, y): (1, 2, 3, 255)})])
    yield Case("noise", noise(values.RGBA8, 3, 40, 30))
    yield Case("a pixel more than 65,536 of them", [hills(263, 250)])  # where the encoder's logarithm is another
    for width, height in ((16384, 1), (1, 16384)):
        yield Case(f"{width} × {height}", [values.picture(values.GREY1, width, height, seed=5)] * 2)
    yield Case("delays between two steps", moving(6), 16.67)
    yield Case("a third", moving(6), 33.333)
    yield Case("delays shorter than a step", moving(6), [0.1, 0.1, 0.1, 0.4, 0.1, 0.5])
    yield Case("the longest delay", moving(2), [16777215, 16777214.9])


# ---- the files, read ------------------------------------------------------------------------------

def fail(name, what):
    sys.exit(f"DIFFERENT {name}: {what}")


def smallest(before, now, even=False):
    """The smallest area that holds every pixel that changed, one pixel when none did"""
    places = [(x, y) for y, (a, b) in enumerate(zip(before, now)) for x in range(len(a)) if a[x] != b[x]]
    if not places:
        return 0, 0, 1, 1
    left, top = (min(p[i] for p in places) & (~1 if even else ~0) for i in (0, 1))
    return left, top, max(p[0] for p in places) + 1 - left, max(p[1] for p in places) + 1 - top


@functools.lru_cache(None)
def nearest_fraction(ms):
    """The fraction of a second of two 16-bit numbers that is nearest to it: every one tried"""
    above, below = (Fraction(ms) / 1000).as_integer_ratio()
    best, off = (0, 1), above
    for d in range(1, 65536):
        for n in (above * d // below, above * d // below + 1):
            now = abs(n * below - above * d)
            if n < 65536 and now * best[1] < off * d:
                best, off = (n, d), now
    return Fraction(*best)


def all_colours(case):
    return {px for p in case.pictures for px in all_pixels(p)}


def check_palette(case, palette):
    """Each colour once, and a clear one where a frame can use it"""
    want = all_colours(case)
    if len(case.pictures) > 1 and len(want) < 256:
        want |= {NONE}
    if len(palette) != len(want) or {tuple(c) for c in palette} != want:
        fail(case.name, f"a palette of {len(palette)} colours, not {len(want)}")


def lies(case, k, over, changed, area):
    """Whether a frame may lie over the last one: what changed is opaque, and something in its area didn't change"""
    if over and (not k or any(px[3] != (65535 if case.wide else 255) for px in changed)
                 or len(changed) == area[2] * area[3]):
        fail(case.name, f"frame {k + 1} lies over the last one")
    case.found += "o" if over else "r"
    if k + 1 == len(case.pictures) and case.ways not in (None, case.found):
        fail(case.name, f"its frames lie as {case.found}, not {case.ways}")


def png_kind(case):
    formats = {p.fmt for p in case.pictures}
    if formats == {values.GREY1}:
        return 1, 0
    if formats <= {values.GREY1, values.GREY8, values.GREY16, values.GREY16BE}:
        return 16 if case.wide else 8, 0
    if not case.wide and len(all_colours(case)) <= 256:
        return 8, 3
    alpha = any(p.fmt in (values.RGBA8, values.RGBA16, values.BGRA8) and not p.flags & values.OPAQUE
                or any(c[3] != 255 for c in p.palette) for p in case.pictures)
    return 16 if case.wide else 8, 6 if alpha else 2


def canvases(case):
    """Each picture's pixels, with 16 bits a channel when one of them has them"""
    out = []
    for p in case.pictures:
        rows, most = p.rows()
        scale = (65535 if case.wide else 255) // most
        out.append([[tuple(c * scale for c in px) for px in row] for row in rows])
    return out


def read_apng(case, blob):
    """By ISO/IEC 15948's third edition: each frame as a PNG of its own, put in its place"""
    at, head, before, frames, number, order = 8, None, b"", [], 0, []
    while at < len(blob):
        n, kind = struct.unpack(">I4s", blob[at:at + 8])
        data = blob[at + 8:at + 8 + n]
        if struct.unpack(">I", blob[at + 8 + n:at + 12 + n])[0] != zlib.crc32(kind + data):
            fail(case.name, "a checksum")
        at += 12 + n
        order.append(kind)
        if kind == b"IHDR":
            head = data
        elif kind in (b"PLTE", b"tRNS"):
            before += blob[at - 12 - n:at]
        elif kind == b"acTL":
            if struct.unpack(">II", data) != (len(case.pictures), case.plays):
                fail(case.name, "the number of frames or of plays")
        elif kind in (b"fcTL", b"fdAT"):
            if struct.unpack(">I", data[:4])[0] != number:
                fail(case.name, "a chunk's number")
            number += 1
            if kind == b"fcTL":
                frames.append([struct.unpack(">IIIIHHBB", data[4:]), b""])
            else:
                frames[-1][1] += data[4:]
        elif kind == b"IDAT":
            frames[-1][1] += data
    if order[1] != b"acTL" or order[-1] != b"IEND" or b"IDAT" not in order or len(frames) != len(case.pictures):
        fail(case.name, order)

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    if (head[8], head[9]) != png_kind(case):
        fail(case.name, f"depth and colour type {head[8]}, {head[9]}, not {png_kind(case)}")
    wants, canvas = canvases(case), None
    for k, ((w, h, x, y, above, below, dispose, blend), data) in enumerate(frames):
        area = (0, 0, *struct.unpack(">II", head[:8])) if canvas is None else smallest(canvas, wants[k])
        if (x, y, w, h) != area or dispose or blend > 1:
            fail(case.name, f"frame {k + 1} at {(x, y, w, h)}, not {area}")
        lies(case, k, blend, [q for a, b in zip(canvas or [], wants[k]) for p, q in zip(a, b) if p != q], area)
        if Fraction(above, below) != nearest_fraction(case.delays()[k]):
            fail(case.name, f"frame {k + 1} is shown for {above} / {below}")
        *_, depth, colour, rows, palette = values.read_png(
            blob[:8] + chunk(b"IHDR", struct.pack(">II", w, h) + head[8:]) + before + chunk(b"IDAT", data)
            + chunk(b"IEND", b""))
        if colour == 3 and not k:
            check_palette(case, palette)
        full, most = 2 ** depth - 1, 65535 if case.wide else 255
        canvas = [list(row) for row in canvas or [[None] * w] * h]
        for j, row in enumerate(rows):
            for i, px in enumerate(row):
                px = palette[px[0]] if colour == 3 else (px * 3 if len(px) == 1 else px[:3]) + (
                    (px[3],) if len(px) == 4 else (full,))
                if not blend or any(px):
                    canvas[y + j][x + i] = tuple(v if colour == 3 else v * most // full for v in px)
        if canvas != wants[k]:
            fail(case.name, f"frame {k + 1}'s pixels")


def read_pillow(case, blob, kind, plays, delays, pixels, leave=()):
    """`pixels` of a picture: what Pillow has to give for it; `leave`: the frames whose pixels it isn't asked for"""
    image = Pillow.open(io.BytesIO(blob))
    if image.format != kind or getattr(image, "n_frames", 1) != len(case.pictures):
        fail(case.name, f"Pillow finds {image.format}, {getattr(image, 'n_frames', 1)} frames")
    if image.info.get("loop") != plays:
        fail(case.name, f"Pillow says it plays {image.info.get('loop')}, not {plays}")
    for k, picture in enumerate(case.pictures):
        image.seek(k)
        image.load()
        lasts = image.info.get("duration", 0)
        if abs(lasts - delays[k]) > 1e-6:
            fail(case.name, f"Pillow shows frame {k + 1} for {lasts}, not {delays[k]}")
        if case.wide or k in leave:
            continue  # Pillow reads 16 bits as 8, by its own rule
        got = list(image.convert("RGBA").getdata())
        if kind != "PNG":
            got = [shown_only(px) for px in got]
        if got != pixels(picture):
            fail(case.name, f"Pillow's pixels of frame {k + 1}")


def all_pixels(picture):
    return [tuple(px) for row in picture.rgba8() for px in row]


def check_apng(case, blob):
    read_apng(case, blob)
    delays = [float(nearest_fraction(ms) * 1000) for ms in case.delays()]
    read_pillow(case, blob, "PNG", case.plays, delays, all_pixels)


def steps(delays, ms):
    """The delays in whole steps, so that every frame starts at the step nearest to its time"""
    starts = [Fraction(0)]
    for v in delays:
        starts.append(starts[-1] + Fraction(v))
    at = [int(v / ms + Fraction(1, 2)) for v in starts]
    return [(b - a) * ms for a, b in zip(at, at[1:])]


def shown_only(px):
    return tuple(px) if px[3] else (0, 0, 0, 0)


def gif_pixels(picture):
    rows, most = picture.rows()
    return [shown_only(tuple(c * 255 // most for c in px)) for row in rows for px in row]


def places(width, pixels):
    """The smallest area with these pixels, by their places in the picture"""
    if not pixels:
        return None
    xs, ys = [p % width for p in pixels], [p // width for p in pixels]
    return min(xs), min(ys), max(xs) + 1, max(ys) + 1


def nearly(case, k, got, picture):
    """A frame that was reduced: what shows, how many colours, and as near to the picture as Pillow's own
    median cut comes, or nearly so"""
    want = [tuple(px) for row in picture.rgba8() for px in row]
    if [p[3] for p in got] != [255 if p[3] >= 128 else 0 for p in want]:
        fail(case.name, f"what shows in frame {k + 1}")

    def off(pixels):
        return sum((a - b) ** 2 for p, q in zip(pixels, want) if q[3] >= 128 for a, b in zip(p[:3], q[:3]))
    rgb = Pillow.new("RGB", (picture.width, picture.height))
    rgb.putdata([p[:3] for p in want])
    other = off(list(rgb.quantize(255, Pillow.Quantize.MEDIANCUT, dither=Pillow.Dither.NONE).convert("RGB").getdata()))
    if off(got) > 1.2 * other:
        fail(case.name, f"frame {k + 1} is off by {off(got)}, Pillow's by {other}")


def check_gif(case, blob):
    delays, reduced = steps(case.delays(), 10), case.more.get("colours") == "reduce"
    read = gifs.Gif(blob)
    if len(read.frames) != len(case.pictures) or read.after:
        fail(case.name, f"{len(read.frames)} frames, {read.after} bytes after them")
    loop = blob.find(b"\x21\xFF\x0BNETSCAPE2.0\3\1")
    said = struct.unpack("<H", blob[loop + 16:loop + 18])[0] if loop >= 0 else None
    if said != (None if case.plays == 1 else max(case.plays - 1, 0)):
        fail(case.name, f"the file says to play {said} times more")
    now = [[shown_only(px) for px in read.drawn(k + 1).rgba8() for px in px] for k in range(len(read.frames))]
    wants = now if reduced else [gif_pixels(p) for p in case.pictures]
    canvas, width = [(0, 0, 0, 0)] * len(now[0]), case.pictures[0].width
    for k, f in enumerate(read.frames):
        if f["num"] * 10 != delays[k]:
            fail(case.name, f"frame {k + 1} is shown for {f['num']}, not {delays[k]} ms")
        if now[k] != wants[k]:
            fail(case.name, f"frame {k + 1}'s pixels")
        if reduced:
            nearly(case, k, now[k], case.pictures[k])
        after = wants[k + 1] if k + 1 < len(wants) else wants[k]
        stops = [i for i, (a, b) in enumerate(zip(wants[k], after)) if a[3] and not b[3]]
        changed = [i for i, (a, b) in enumerate(zip(canvas, wants[k])) if a != b]
        area = places(width, changed + stops) or (0, 0, 1, 1)
        place = f["x"], f["y"], f["x"] + f["w"], f["y"] + f["h"]
        if place != area and not reduced or f["dispose"] != (2 if stops else 1):
            fail(case.name, f"frame {k + 1} at {place}, disposal {f['dispose']}, not {area}")
        canvas = list(wants[k])
        if stops:
            for i in range(len(canvas)):
                if place[0] <= i % width < place[2] and place[1] <= i // width < place[3]:
                    canvas[i] = (0, 0, 0, 0)
    colours = {p for w in wants for p in w if p[3]}
    one = len(colours) < 256 or len(colours) == 256 and all(p[3] for w in wants for p in w)
    if not reduced and any(f["own"] == one for f in read.frames):
        fail(case.name, f"{len(colours)} colours, and the frames' own palettes: {[f['own'] for f in read.frames]}")
    # Pillow gives an area that a frame clears the background's colour, not none, when that frame has no
    # index for pixels that don't show. Browsers clear it, as this file's reader does
    leave = {k + 1 for k, f in enumerate(read.frames) if f["dispose"] == 2 and f["clear"] is None}
    read_pillow(case, blob, "GIF", said, delays, lambda p: now[case.pictures.index(p)], leave)


def le24(data, at):
    return int.from_bytes(data[at:at + 3], "little")


def check_webp(case, blob):
    """By RFC 9649: each frame's picture as a file of its own, which Pillow reads, put in its place"""
    delays, first = steps(case.delays(), 1), case.pictures[0]
    chunks = webps.chunks_of(blob)
    wants = [[tuple(px) for row in (p.rows()[0] if p.rows()[1] == 255 else [
        [tuple(c // 257 for c in px) for px in row] for row in p.rows()[0]]) for px in row] for p in case.pictures]
    clear = any(px[3] != 255 for want in wants for px in want)
    if [n for n, _ in chunks] != [b"VP8X", b"ANIM"] + [b"ANMF"] * len(wants) or blob != webps.riff(
            *(webps.chunk(n, d) for n, d in chunks)):
        fail(case.name, f"the chunks: {[n for n, _ in chunks]}")
    if chunks[1][1] != struct.pack("<IH", 0, case.plays):
        fail(case.name, "how often it plays")
    width, canvas = first.width, None
    for k, (_, data) in enumerate(chunks[2:]):
        x, y, w, h = 2 * le24(data, 0), 2 * le24(data, 3), le24(data, 6) + 1, le24(data, 9) + 1
        rows = [[want[i:i + width] for i in range(0, len(want), width)] for want in (canvas or wants[k], wants[k])]
        area = smallest(*rows, even=True) if canvas else (0, 0, width, first.height)
        over = data[15] == 0
        clear |= over
        if (x, y, w, h) != area or data[15] not in (0, 2):
            fail(case.name, f"frame {k + 1} at {(x, y, w, h)}, flags {data[15]}, not {area}")
        lies(case, k, over, [q for p, q in zip(canvas or [], wants[k]) if p != q], area)
        if le24(data, 12) != delays[k]:
            fail(case.name, f"frame {k + 1} is shown for {le24(data, 12)}, not {delays[k]} ms")
        if [n for n, _ in webps.chunks_of(bytes(12) + data[16:])] != [b"VP8L"]:
            fail(case.name, f"frame {k + 1} isn't one lossless picture")
        got = list(Pillow.open(io.BytesIO(webps.riff(data[16:]))).convert("RGBA").getdata())
        canvas = list(canvas or wants[k])
        for j in range(h):
            for i in range(w):
                if not over or got[j * w + i] != NONE:
                    canvas[(y + j) * width + x + i] = got[j * w + i]
        if len(got) != w * h or canvas != wants[k]:
            fail(case.name, f"frame {k + 1}'s pixels")
    if chunks[0][1] != webps.vp8x(first.width, first.height, 2 | 16 * clear)[8:]:
        fail(case.name, "the flags or the size")
    read_pillow(case, blob, "WEBP", case.plays, delays, lambda p: [
        shown_only(px) for px in wants[case.pictures.index(p)]])


# ---- the vectors ----------------------------------------------------------------------------------

def inputs(case):
    out = {"in": {"list": {"type": "image", "items": [{"hex": p.value.hex()} for p in case.pictures]}}}
    if isinstance(case.delay, list):
        out["delay"] = {"list": {"type": "number", "items": [base.number(v) for v in case.delay]}}
    return out


def text(v):
    return repr(v) if isinstance(v, float) else str(v)


def vector(case, kind, sha):
    params = {"format": kind, **case.more}
    if not isinstance(case.delay, list):
        params["delay"] = text(case.delay)
    if case.plays:
        params["plays"] = case.plays
    return {"name": case.name, "params": params, "in": inputs(case), "keep": True,
            "out": {"out": {"sha256": sha}, "facts": {"text": facts(case, kind)}}}


def facts(case, kind):
    first = case.pictures[0]
    said = {"frames": len(case.pictures), "width": first.width, "height": first.height,
            "ms": int(sum(Fraction(v) for v in case.delays()) + Fraction(1, 2))}
    if kind != "apng" and rounded(case, kind):
        said["rounded"] = True
    return json.dumps(said, separators=(",", ":"))


def rounded(case, kind):
    return any(Fraction(v) % (10 if kind == "gif" else 1) for v in case.delays())


def refused(name, given, key, params=None, delay=None, **more):
    case = Case(name, given, delay if isinstance(delay, list) else 100)
    out = {"name": name, "params": dict(params or {}), "in": inputs(case),
           "error": {"key": f"{OP}.errors.{key}", "values": {k: str(v) for k, v in more.items()}}}
    if delay is not None and not isinstance(delay, list):
        out["params"]["delay"] = delay
    return out


def refusals():
    two, other = moving(2), rgba(3, 4, [(1, 2, 3, 255)] * 12)
    yield refused("no pictures", [], "noPictures")
    yield refused("a picture of another size", [*two, other], "sizes", width=11, height=8, picture=3,
                  otherWidth=3, otherHeight=4)
    yield refused("a delay that's no number", two, "delayNotNumber", delay="fast", text="fast")
    yield refused("a delay below 0", two, "delayBelow", delay="-1", value="-1")
    yield refused("a delay below 0 in a list", two, "delayBelowOf", delay=[10, -0.5], value="-0.5", picture=2)
    yield refused("a delay that's not a number in a list", two, "delayBelowOf", delay=[float("nan"), 1],
                  value="nan", picture=1)
    yield refused("a delay too long for an APNG", two, "delayLong", delay="65535001", value="65535001",
                  format="APNG", max=65535000)
    yield refused("a delay too long in a list", two, "delayLongOf", delay=[1, 65535000.5],
                  value="65535000.5", picture=2, format="APNG", max=65535000)
    yield refused("another number of delays", two, "delayCount", delay=[1, 2, 3], pictures=2, delays=3)
    wrong = refused("delays that are texts", two, "delayType", type="text")
    wrong["in"]["delay"] = {"list": {"type": "text", "items": [{"text": "1"}, {"text": "2"}]}}
    yield wrong
    red, half = (200, 20, 20, 255), (200, 20, 20, 128)
    gif = {"format": "gif"}
    yield refused("a delay too long for a GIF", two, "delayLong", gif, "655351", value="655351", format="GIF",
                  max=655350)
    for name, width, height in (("wide", 65536, 1), ("high", 1, 65536)):
        yield refused(f"too {name} for a GIF", [Image(values.GREY1, width, height, b"\0" * 65536
                                                     if width == 1 else b"\0" * 8192)], "side", gif,
                      width=width, height=height, format="GIF", max=65535)
    yield refused("257 colours in a GIF", [coloured(20, 15, 256), coloured(20, 15, 257), coloured(20, 15, 300)],
                  "manyColours", gif, picture=2, colours=257)
    yield refused("256 colours and pixels that don't show in a GIF", [coloured(20, 15, 256, clear=3)],
                  "manyAndClear", gif, picture=1, colours=256)
    yield refused("a half transparent pixel in a GIF", [rgba(2, 1, [red, red]), rgba(2, 1, [red, half])],
                  "halfClear", gif, picture=2)
    webp = {"format": "webp"}
    for named, params, picture in (("GIF", gif, 1), ("WebP", webp, 2)):
        deep = [Image(values.GREY16, 2, 1, b"\1\1\2\2")] * (picture - 1)
        yield refused(f"16 bits in a {named}", [*deep, Image(values.GREY16, 2, 1, b"\1\1\1\2")], "deep", params,
                      picture=picture, format=named)
    yield refused("a delay too long for a WebP", two, "delayLong", webp, "16777216", value="16777216",
                  format="WebP", max=16777215)
    yield refused("too wide for a WebP", [Image(values.GREY1, 16385, 1, bytes(2049))], "side", webp,
                  width=16385, height=1, format="WebP", max=16384)


def example(name, nodes, wires, blob):
    return {"id": name, "source": SOURCE, "graph": {"nodes": nodes, "wires": [{"from": a, "to": b} for a, b in wires]},
            "steps": [{"name": "The file", "request": {"node": "last", "port": "out"},
                       "expect": {"outcome": "value", "out": {"hex": blob}}}]}


def examples(files):
    """`files`: the animations that were read, as hex"""
    return {"$schema": "../../examples.schema.json", "examples": [
        example("files", {
            "files": {"type": "input", "value": {"list": {"type": "bytes", "items": [
                {"hex": values.write_png(p).hex()} for p in lamp()]}}},
            "pictures": values.op_node("image.file.decode"),
            "last": values.op_node(OP, delay="500")},
            [("files.out", "pictures.in"), ("pictures.image", "last.in")], files[LAMP]),
        example("turned", {
            "file": {"type": "input", "value": {"hex": lamp_gif().hex()}},
            "frames": values.op_node("image.file.decode"),
            "turn": values.op_node("image.area.turn", turn="right"),
            "last": values.op_node(OP, format="gif")},
            [("file.out", "frames.in"), ("frames.all", "turn.in"), ("turn.out", "last.in"),
             ("frames.delays", "last.delay")], files[TURNED])]}


def lamp_gif():
    """The traffic light as a GIF of whole frames, made by gif-oracle.py's own writer"""
    parts = [gifs.LOOP]
    for picture, delay in zip(lamp(), (50, 20, 50)):
        drawn = as_index8(picture)
        rows = [list(drawn.pixels[y * 8:y * 8 + 8]) for y in range(20)]
        parts += [gifs.control(1, delay), gifs.frame(rows, palette=drawn.palette)]
    return gifs.gif(8, 20, *parts)


EXAMPLES = "image/encode-animation/examples.json"
# The case that each example is
CASES = {"files": LAMP, "turned": TURNED}
KINDS = {"apng": (apng_cases, check_apng), "gif": (gif_cases, check_gif),
         "webp": (webp_cases, check_webp)}


def written(kind):
    """Each file's SHA-256 as its vector has it"""
    path = values.OPS / FOLDER / f"{kind}.json"
    cases = json.loads(path.read_text(encoding="utf-8"))["cases"] if path.exists() else []
    return {c["name"]: c["out"]["out"]["sha256"] for c in cases}


def shown():
    """The examples' files as they are written, by the case each one is"""
    path = values.OPS / EXAMPLES
    known = json.loads(path.read_text(encoding="utf-8"))["examples"] if path.exists() else []
    return {CASES[e["id"]]: e["steps"][0]["expect"]["out"]["hex"] for e in known}


def check_outputs(outdir, kind, files):
    make, check = KINDS[kind]
    found = {}
    for case in make():
        path = Path(outdir) / ("%016x.bin" % values.fnv(f"{OP} / {FOLDER}/{kind}.json / {case.name}"))
        if not path.exists():
            sys.exit(f"MISSING {kind}, {case.name}")
        blob = path.read_bytes()
        check(case, blob)
        if case.found:
            print(f"  {kind}, {case.name}: {case.found}")
        found[case.name] = hashlib.sha256(blob).hexdigest()
        if case.name in files:
            files[case.name] = blob.hex()
    print(f"{kind}: {len(found)} animations read, every frame, delay and number of plays")
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--outputs")
    args = parser.parse_args()
    if not (args.check or args.write or args.outputs):
        parser.error("one of --check, --write and --outputs")
    docs, files = {}, {name: "" for name in CASES.values()} | shown()
    for kind, (make, _) in KINDS.items():
        hashes = written(kind)
        if args.outputs:
            found = check_outputs(args.outputs, kind, files)
            assert args.write or found == hashes, "a file's SHA-256 isn't its vector's"
            hashes = found
        docs[f"{FOLDER}/{kind}.json"] = {
            "source": f"made: pictures, and what Pillow and the readers in {SOURCE} find in their animation; each "
                      "file's SHA-256 is written by its --outputs --write, once they found every pixel, every delay "
                      "and how often it plays",
            "made": f"python -B {SOURCE} --write",
            "cases": [vector(c, kind, hashes.get(c.name, "0" * 64)) for c in make()]}
    docs[f"{FOLDER}/refusals.json"] = {"source": f"made: what can't be an animation, and why ({SOURCE})",
                                       "made": f"python -B {SOURCE} --write", "cases": list(refusals())}
    docs[EXAMPLES] = examples(files)
    base.check_or_write(docs, args.write)


if __name__ == "__main__":
    main()
