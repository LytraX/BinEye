#!/usr/bin/env python3
"""Decode image's oracle for GIFs: files made from the text of the GIF89a specification (its LZW is
appendix F), and an independent reader and compositor of them, that write the GIF vectors under
src-shared/ops/image/decode and a graph scenario.

  python -I -B scripts/bitsmixer/gif-oracle.py --check     the files as written, compared
  python -I -B scripts/bitsmixer/gif-oracle.py --write     writes them
  python -B scripts/bitsmixer/gif-oracle.py --pillow       the pictures again with Pillow, both ways:
                                                           its reader on these, this on its writer's
  python -I -B scripts/bitsmixer/gif-oracle.py --files <dir>
      writes the animations as files, and what each frame looks like as JSON, for a browser to draw

Nothing is taken from the engine. The image value is image-oracle.py's, from ENGINE.md's table.
"""

import argparse
import base64
import importlib.util
import json
from pathlib import Path
import struct

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("png_oracle", HERE / "png-oracle.py")
base = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(base)
values = base.values

SOURCE = "scripts/bitsmixer/gif-oracle.py"
FOLDER = base.FOLDER
KEEP, LEAVE, BACKGROUND, PREVIOUS = 0, 1, 2, 3
file_in, error, number, offset = base.file_in, base.error, base.number, base.offset


# ---- a GIF made from its indexes -------------------------------------------------------------------

def codes_of(flat, bits, full="clear", first_clear=True, end=True, clears=()):
    """The codes of these indexes, each with its width. `full`: with 4,096 strings the table is made
    new, or kept as it is; `clears`: the pixels before which it's made new all the same"""
    clear = 1 << bits
    out = []

    def fresh():
        return {(i,): i for i in range(clear)}, clear + 2, bits + 1
    table, following, width = fresh()
    if first_clear:
        out.append((clear, width))
    held = ()
    for at, v in enumerate(flat):
        if at in clears:
            if held:
                out.append((table[held], width))
                # The reader adds a string for this code too, and may need a wider one for the next
                if following < 4096 and following == 1 << width and width < 12:
                    width += 1
            out.append((clear, width))
            table, following, width = fresh()
            held = ()
        if held + (v,) in table:
            held += (v,)
            continue
        out.append((table[held], width))
        if following < 4096:
            table[held + (v,)] = following
            # The reader is a string behind: the width grows when the code that needs it can come
            if following == 1 << width and width < 12:
                width += 1
            following += 1
        elif full == "clear":
            out.append((clear, width))
            table, following, width = fresh()
        held = (v,)
    if held:
        out.append((table[held], width))
        if following < 4096 and following == 1 << width and width < 12:
            width += 1
    if end:
        out.append((clear + 1, width))
    return out


def packed(codes):
    value = at = 0
    for code, width in codes:
        value |= code << at
        at += width
    return value.to_bytes(-(-at // 8), "little")


def blocks(data, size=255):
    return b"".join(bytes([len(data[i:i + size])]) + data[i:i + size] for i in range(0, len(data), size)) + b"\0"


def laced(rows):
    return rows[0::8] + rows[4::8] + rows[2::4] + rows[1::2]


def table(palette):
    n = next(k for k in range(8) if 2 << k >= len(palette))
    full = [c[:3] for c in palette] + [(0, 0, 0)] * ((2 << n) - len(palette))
    return n, b"".join(bytes(c) for c in full)


def control(dispose=0, delay=0, clear=None):
    return b"!\xF9\4" + struct.pack("<BHB", dispose << 2 | (clear is not None), delay, clear or 0) + b"\0"


def frame(rows, x=0, y=0, palette=None, interlace=False, bits=None, data=None, size=255, w=None, h=None,
          **how):
    """A frame's description and its data; `data` in place of the packed indexes"""
    flags, colours = 0, b""
    if palette:
        n, colours = table(palette)
        flags = 0x80 | n
    most = max((v for r in rows for v in r), default=0)
    bits = bits if bits is not None else max(2, most.bit_length())
    if data is None:
        flat = [v for r in (laced(rows) if interlace else rows) for v in r]
        data = packed(codes_of(flat, bits, **how))
    w = len(rows[0]) if w is None else w
    h = len(rows) if h is None else h
    return b"," + struct.pack("<HHHHB", x, y, w, h, flags | (0x40 if interlace else 0)) + colours + \
        bytes([bits]) + blocks(data, size)


def gif(w, h, *parts, palette=None, background=0, end=b";", version=b"GIF89a"):
    flags, colours = 0x70, b""
    if palette:
        n, colours = table(palette)
        flags |= 0x80 | n
    return version + struct.pack("<HHBBB", w, h, flags, background, 0) + colours + b"".join(parts) + end


def noise(w, h, n, seed=1):
    return [[px[0] for px in row] for row in base.samples(w, h, 0, 8, seed, n - 1)]


COMMENT = b"!\xFE\5hello\0"
LOOP = b"!\xFF\x0BNETSCAPE2.0\3\1\0\0\0"
# A plain text in a grid of one character
TEXT = b"!\1\x0C" + struct.pack("<HHHHBBBB", 0, 0, 8, 8, 8, 8, 1, 0) + b"\1A\0"


# ---- a GIF read ------------------------------------------------------------------------------------

def unpack(data, at, count):
    """The indexes the sub-blocks from `at` (the code size's byte) on hold, up to `count`: them, the
    offset of the byte each came with, how the data ended, and the offset it's read up to"""
    bits = data[at]
    clear, at = 1 << bits, at + 1
    strings, width, before = [], bits + 1, None
    out, places = [], []
    left = held = have = 0

    while len(out) < count:
        while have < width:
            if left == 0:
                if at >= len(data) or data[at] == 0:
                    return out, places, "over", at, left
                left = data[at]
                at += 1
            if at >= len(data):
                return out, places, "over", at, left
            held |= data[at] << have
            have += 8
            at += 1
            left -= 1
        code = held & (1 << width) - 1
        held >>= width
        have -= width
        if code == clear:
            strings, width, before = [bytes([i]) for i in range(clear)] + [b"", b""], bits + 1, None
            continue
        if code == clear + 1:
            return out, places, "end", at, left
        if not strings:
            strings = [bytes([i]) for i in range(clear)] + [b"", b""]
        if before is None:
            if code >= clear:
                return out, places, "bad", at, left
            now = strings[code]
        else:
            if code > len(strings) or (code == len(strings) and len(strings) == 4096):
                return out, places, "bad", at, left
            now = strings[code] if code < len(strings) else before + before[:1]
            if len(strings) < 4096:
                strings.append(before + now[:1])
                if len(strings) == 1 << width and width < 12:
                    width += 1
        out += now
        places += [at] * len(now)
        before = now
    return out, places, "whole", at, left


class Gif:
    """What a whole file has, read from its blocks"""

    def __init__(self, blob):
        self.blob = blob
        assert blob[:6] in (b"GIF87a", b"GIF89a")
        self.width, self.height, flags, _, _ = struct.unpack("<HHBBB", blob[6:13])
        at = 13
        own = None
        if flags & 0x80:
            own, at = self.colours(at, 2 << (flags & 7))
        self.frames = []
        says = {"dispose": 0, "delay": 0, "clear": None}
        self.after = 0
        while at < len(blob):
            kind = blob[at]
            if kind == 0x3B:
                self.after = len(blob) - at - 1
                break
            if kind == 0x21:
                label, data, end = blob[at + 1], *self.data(at + 2)
                if label == 0xF9:
                    f, delay, clear = struct.unpack("<BHB", data[:4])
                    says = {"dispose": f >> 2 & 7, "delay": delay, "clear": clear if f & 1 else None}
                elif label == 1:
                    says = {"dispose": 0, "delay": 0, "clear": None}
                at = end
                continue
            assert kind == 0x2C, (at, kind)
            x, y, w, h, flags = struct.unpack("<HHHHB", blob[at + 1:at + 10])
            f = {"x": x, "y": y, "w": w, "h": h, "lace": bool(flags & 0x40), "at": at, **says,
                 "palette": own, "own": bool(flags & 0x80)}
            at += 10
            if flags & 0x80:
                f["palette"], at = self.colours(at, 2 << (flags & 7))
            f["from"] = at
            at = self.data(at + 1)[1]
            f["num"], f["den"] = says["delay"], 100
            self.frames.append(f)
            says = {"dispose": 0, "delay": 0, "clear": None}

    def colours(self, at, n):
        rgb = self.blob[at:at + 3 * n]
        return [tuple(rgb[i:i + 3]) for i in range(0, 3 * n, 3)], at + 3 * n

    def data(self, at):
        out = b""
        while at < len(self.blob) and self.blob[at]:
            out += self.blob[at + 1:at + 1 + self.blob[at]]
            at += 1 + self.blob[at]
        return out, at + 1

    def rows(self, f):
        """A frame's indexes, and the bytes of its data after the last of them"""
        n = f["w"] * f["h"]
        flat, _, how, at, left = unpack(self.blob, f["from"], n)
        assert how == "whole", how
        extra = len(flat) - n
        # A code that ends the data belongs to it, and so does one that makes the table new
        after, _, ended, end_at, end_left = unpack(self.blob, f["from"], len(flat) + 1)
        if ended == "end":
            at, left = end_at, end_left
        elif ended == "over":
            at, left = end_at, 0
        extra += left + len(self.data(at + left)[0])
        rows = [flat[i * f["w"]:(i + 1) * f["w"]] for i in range(f["h"])]
        if f["lace"]:
            order = laced(list(range(f["h"])))
            rows = [r for _, r in sorted(zip(order, rows))]
        return rows, extra

    def palette(self, f):
        return [c + (0 if i == f["clear"] else 255,) for i, c in enumerate(f["palette"])]

    def rgba(self, f, v):
        return (0, 0, 0, 0) if v == f["clear"] else f["palette"][v] + (255,)

    def stored(self, f):
        rows, extra = self.rows(f)
        if f["clear"] is not None and f["clear"] >= len(f["palette"]):
            return self.image([[self.rgba(f, v) for v in r] for r in rows], extra)
        return values.Image(values.INDEX8, f["w"], f["h"], bytes(v for r in rows for v in r),
                            palette=self.palette(f), left_out=extra + self.after)

    def image(self, rows, extra=0):
        return values.Image(values.RGBA8, len(rows[0]), len(rows), b"".join(bytes(px) for r in rows for px in r),
                            left_out=extra + self.after)

    def drawn(self, n):
        """The canvas as frame n (from 1) shows it, from nothing on"""
        canvas = {}
        for k, f in enumerate(self.frames[:n]):
            before = dict(canvas)
            rows, extra = self.rows(f)
            place = [(f["x"] + i, f["y"] + j) for j in range(f["h"]) for i in range(f["w"])]
            for (x, y), v in zip(place, (v for r in rows for v in r)):
                if v != f["clear"]:
                    canvas[x, y] = self.rgba(f, v)
            if k == n - 1:
                assert None not in canvas.values()
                return self.image([[canvas.get((x, y), (0, 0, 0, 0)) for x in range(self.width)]
                                   for y in range(self.height)], extra)
            if f["dispose"] == PREVIOUS:
                canvas = before
            elif f["dispose"] == BACKGROUND:
                for at in place:
                    canvas.pop(at, None)
            elif f["dispose"] > PREVIOUS:
                canvas = dict.fromkeys(((x, y) for x in range(self.width) for y in range(self.height)))
        raise AssertionError(n)


# ---- cases -----------------------------------------------------------------------------------------

def outputs(g, image, f, still=False):
    colours = g.palette(f)
    row = values.Image(values.RGBA8, len(colours), 1, b"".join(bytes(c) for c in colours))
    return {"image": values.out_of(image.value), "palette": values.out_of(row.value),
            "frames": number(len(g.frames)),
            "delay": {"error": base.err("noDelay")} if still else number(f["delay"] * 10)}


def case(name, blob, **params):
    """A file with one frame that is all of its canvas"""
    g = Gif(blob)
    f, = g.frames
    return {"name": name, "params": params, **file_in(blob), "out": outputs(g, g.stored(f), f, still=True)}


def frame_case(name, blob, n, take="drawn", **params):
    g = Gif(blob)
    f = g.frames[n - 1]
    image = g.stored(f) if take == "stored" else g.drawn(n)
    return {"name": f"{name}, frame {n}" + (" as stored" if take == "stored" else ""),
            "params": {"frame": n, "take": take, **params}, **file_in(blob), "out": outputs(g, image, f)}


def one(rows, n, seed=7, w=None, h=None, before=b"", **more):
    """One picture with n colours, and its canvas its size"""
    return gif(len(rows[0]) if w is None else w, len(rows) if h is None else h, before, frame(rows, **more),
               palette=base.colours(n, seed))


def made_cases():
    out = []
    for bits in range(2, 9):
        n = 1 << bits
        for lace in (False, True):
            out.append(case(f"codes of {bits} bits{', interlaced' if lace else ''}",
                            one(noise(11, 9, n, bits), n, bits=bits, interlace=lace)))
    out.append(case("codes of 8 bits for 5 colours", one(noise(7, 5, 5), 5, bits=8)))
    out.append(case("codes of 3 bits, a palette of 4", one(noise(7, 5, 4), 4, bits=3)))
    out.append(case("one pixel", one([[1]], 2)))
    # The 4,096 strings run out after about as many pixels of noise
    big = noise(110, 60, 256, 3)
    assert len(codes_of([v for r in big for v in r], 8)) > 4500
    out.append(case("a full table, made new", one(big, 256)))
    out.append(case("a full table, kept", one(big, 256, full="keep")))
    out.append(case("a full table, kept, interlaced", one(big, 256, full="keep", interlace=True)))
    # Runs: each code is the one that isn't in the table yet
    out.append(case("the code that isn't there yet", one([[1] * 50] * 9, 2)))
    out.append(case("the same with a table that fills", one([[(x // 300 + y) % 3 for x in range(3000)]
                                                            for y in range(700)], 4, full="keep")))
    stripes = noise(9, 8, 8, 5)
    out.append(case("no clear at the start", one(stripes, 8, first_clear=False)))
    out.append(case("clears in the middle", one(stripes, 8, clears=(1, 2, 30, 71))))
    out.append(case("no end code", one(stripes, 8, end=False)))
    flat = [v for r in stripes for v in r]
    codes = codes_of(flat, 3, end=False)
    width = codes[-1][1]
    out.append(case("two clears at the start", one(stripes, 8, data=packed([(8, 4)] + codes))))
    out.append(case("a clear before the end code", one(stripes, 8, data=packed(codes + [(8, width), (9, 4)]))))
    for size in (1, 7, 254):
        out.append(case(f"blocks of {size}", one(noise(30, 20, 16), 16, size=size)))
    for h in range(1, 10):
        for w in (1, 4):
            out.append(case(f"interlaced, {w} × {h}", one(noise(w, h, 8, h), 8, interlace=True)))
    # What's left over
    end = codes_of(flat, 3)
    out.append(case("5 bytes after the end code", one(stripes, 8, data=packed(end) + bytes(5), size=10)))
    out.append(case("pixels after the last one", one(stripes, 8, data=packed(codes_of(flat + [1, 2, 3, 4, 5] * 9, 3)))))
    out.append(case("a run that goes past the last pixel", one([[1] * 9] * 5, 2, data=packed(
        codes_of([1] * 60, 2)))))
    out.append(case("9 bytes after the file's end", one(stripes, 8) + bytes(9)))
    # The colours
    out.append(case("a transparent colour", one(stripes, 8, before=control(clear=3))))
    out.append(case("a transparent colour that no pixel has", one(noise(5, 4, 3), 4, before=control(clear=3))))
    # An index of the palette can't say it, so the pixels are RGBA
    hole = [[9 if (x + y) % 3 == 0 else x % 4 for x in range(6)] for y in range(4)]
    out.append(case("a transparent colour past the palette", one(hole, 4, before=control(clear=9))))
    rows = noise(6, 5, 4, 2)
    out.append(case("a palette of its own", gif(6, 5, frame(rows, palette=base.colours(4, 9)),
                                               palette=base.colours(8, 7))))
    out.append(case("only a palette of its own", gif(6, 5, frame(rows, palette=base.colours(4, 9)))))
    out.append(case("GIF87a", gif(6, 5, frame(rows), palette=base.colours(4), version=b"GIF87a")))
    # The blocks around it
    out.append(case("comments, a loop and an extension nobody knows", gif(
        6, 5, COMMENT, LOOP, b"!\xAB\2ab\1c\0", control(clear=1), COMMENT, frame(rows), COMMENT,
        palette=base.colours(4))))
    out.append(case("two controls: the last one counts", gif(
        6, 5, control(clear=1), control(clear=2), frame(rows), palette=base.colours(4))))
    out.append(case("a control that belongs to a text", gif(
        6, 5, control(clear=1), TEXT, frame(rows), palette=base.colours(4))))
    out.append(case("a file that says no canvas, and one frame", gif(0, 0, frame(rows), palette=base.colours(4))))
    out.append(error("frame 2 of a still picture", one(rows, 4), "onePicture", {"frame": 2}))
    return out


def every_disposal():
    """Each disposal after each other one, with a transparent colour or without: 8 ways, and each pair
    of them once"""
    ways = [(d, c) for d in range(4) for c in (None, 2)]
    # A walk over every pair (Hierholzer's)
    stack, order = [0], []
    left = {a: list(range(8)) for a in range(8)}
    while stack:
        if left[stack[-1]]:
            stack.append(left[stack[-1]].pop())
        else:
            order.append(stack.pop())
    order.reverse()
    assert len(set(zip(order, order[1:]))) == 64 and len(order) == 65
    places = [(0, 0), (5, 0), (0, 3), (5, 3), (2, 1), (4, 2), (1, 1)]
    parts = [control(1, 8), frame(noise(8, 6, 4, 1))]
    for k, way in enumerate(order):
        (d, clear), (x, y) = ways[way], places[k % 7]
        parts += [control(d, k, clear), frame(noise(3, 3, 4, k + 2), x, y, interlace=k % 3 == 0,
                                              palette=base.colours(4, k + 20) if k % 4 == 0 else None)]
    return gif(8, 6, LOOP, *parts, palette=base.colours(4))


def animations():
    out = {"every disposal": every_disposal()}
    for clear in (None, 1):
        parts = []
        for k, (whole, d) in enumerate((
                (True, PREVIOUS), (False, LEAVE), (True, KEEP), (True, PREVIOUS), (False, LEAVE),
                (False, PREVIOUS), (True, PREVIOUS), (True, PREVIOUS), (False, BACKGROUND), (False, LEAVE),
                (True, BACKGROUND), (False, LEAVE), (True, PREVIOUS))):
            w, h = (5, 4) if whole else (2, 2)
            parts += [control(d, 3, clear), frame(noise(w, h, 4, k + 1), *((0, 0) if whole else (k % 4, k % 3)))]
        out[f"whole frames that go back, {'over' if clear else 'instead of'} what's there"] = gif(
            5, 4, *parts, palette=base.colours(4))
    # Rectangles that aren't on the canvas, or only in part
    parts = [frame(noise(6, 5, 4, 1))]
    for k, (x, y, w, h, d) in enumerate(((4, 3, 5, 4, LEAVE), (6, 0, 3, 3, LEAVE), (0, 5, 9, 2, BACKGROUND),
                                         (0, 0, 9, 8, LEAVE), (2, 0, 2, 9, BACKGROUND), (65000, 65000, 3, 2, LEAVE),
                                         (0, 0, 7, 5, BACKGROUND), (5, 4, 1, 1, LEAVE), (0, 0, 8, 9, PREVIOUS),
                                         (1, 1, 2, 2, LEAVE))):
        parts += [control(d, 65535 if k == 0 else k, 0 if k % 2 else None),
                  frame(noise(w, h, 4, k + 3), x, y, interlace=k % 3 == 1)]
    out["frames outside the canvas"] = gif(6, 5, *parts, palette=base.colours(4))
    out["a smaller frame alone"] = gif(6, 5, control(0, 7, 1), frame(noise(3, 2, 4), 2, 1),
                                       palette=base.colours(4))
    out["a larger frame alone"] = gif(4, 3, frame(noise(7, 6, 4)), palette=base.colours(4))
    parts = []
    for k in range(4):
        parts += [control(LEAVE, 5, 3), frame(noise(4, 3, 4, k + 1), palette=base.colours(4, k + 3))]
    out["a palette for each frame, and none for all"] = gif(4, 3, *parts)
    # The control goes with the text, so the frame after it is opaque and has no delay
    out["a control that belongs to a text"] = gif(
        4, 3, frame(noise(4, 3, 4)), control(BACKGROUND, 9, 1), TEXT, frame(noise(4, 3, 4, 2)),
        palette=base.colours(4))
    return out


def animation_cases():
    out = []
    for name, blob in animations().items():
        g = Gif(blob)
        n = len(g.frames)
        for k in range(1, n + 1) if n < 20 else (1, 2, 3, 30, n):
            out.append(frame_case(name, blob, k))
            if k < 4 or "outside" in name:
                out.append(frame_case(name, blob, k, "stored"))
        for k in (0, n + 1):
            says = {"first": 1, "last": n} if n > 1 else {}
            out.append(error(f"{name}: no frame {k}", blob, "noFrame" if n > 1 else "oneFrame", {"frame": k}, **says))
    # What the standard has no meaning for is only asked for when a later frame is drawn on it
    for d in range(4, 8):
        first = frame(noise(4, 3, 4))
        parts = [first, control(d, 2), frame(noise(2, 2, 4, 2), 1, 1), control(1, 2), frame(noise(2, 2, 4, 3))]
        blob = gif(4, 3, *parts, palette=base.colours(4))
        g = Gif(blob)
        out.append(frame_case(f"disposal {d}", blob, 2))
        out.append(frame_case(f"disposal {d}", blob, 3, "stored"))
        out.append(error(f"disposal {d}, the next frame", blob, "frameRules", {"frame": 3}, frame=2,
                         offset=offset(g.frames[1]["at"])))
        covered = gif(4, 3, *parts, frame(noise(4, 3, 4, 9)), palette=base.colours(4))
        out.append(frame_case(f"disposal {d}, under a whole frame", covered, 4))
    rows = noise(3, 2, 4)
    zero = gif(4, 3, frame(noise(4, 3, 4)), frame(rows, w=0), frame(rows), palette=base.colours(4))
    out.append(error("a frame without pixels", zero, "emptyFrame", {"frame": 2}, frame=2, width=0, height=2))
    out.append(error("a frame over one without pixels", zero, "emptyFrame", {"frame": 3}, frame=2, width=0,
                     height=2))
    out.append(frame_case("a frame beside one without pixels", zero, 3, "stored"))
    for w, h in ((0, 0), (0, 3), (4, 0)):
        blob = gif(w, h, frame(rows), frame(rows), palette=base.colours(4))
        out.append(error(f"two frames on a canvas of {w} × {h}", blob, "badSize", width=w, height=h))
        out.append(frame_case(f"two frames on a canvas of {w} × {h}", blob, 2, "stored"))
    large = gif(20000, 20000, frame(rows), palette=base.colours(4))
    out.append(error("a canvas over the limit", large, "tooLarge", width=20000, height=20000, max=100))
    out.append(frame_case("a canvas over the limit", large, 1, "stored"))
    out.append(error("a frame over the limit", gif(4, 3, frame(rows, w=65535, h=65535), palette=base.colours(4)),
                     "tooLarge", width=65535, height=65535, max=100))
    bare = gif(3, 2, frame(rows, palette=base.colours(4)), frame(rows))
    out.append(frame_case("a frame beside one without a palette", bare, 1))
    for keep in (False, True):
        out.append(error(f"a frame without a palette{', nothing to keep' if keep else ''}", bare, "noColours",
                         {"frame": 2, "keepRows": keep}))
    for bits in (0, 1, 9, 12, 255):
        blob = gif(3, 2, frame(rows, bits=bits, data=b"\0\0"), palette=base.colours(4))
        out.append(error(f"codes of {bits} bits", blob, "codeSize", frame=1, bits=bits))
    return out


# ---- damage ----------------------------------------------------------------------------------------

def rows_until(w, h, lace, count):
    """The rows from the top that `count` pixels make whole, and the picture's row the next one is in"""
    order = laced(list(range(h))) if lace else list(range(h))
    done = set(order[:count // w])
    whole = next((y for y in range(h) if y not in done), h)
    return whole, order[count // w]


def damaged_cases():
    out = []

    def both(name, blob, whole, w, h, count, key, at, lace=False, cut=False, /, **more):
        """Refused, and with Keep damaged the rows of the sound file `whole` that are there. None where
        the file goes on: a wrong bit may have changed pixels long before it's noticed"""
        keeps, row = rows_until(w, h, lace, count)
        keeps = keeps if cut else 0
        said = {"row": row + 1, "rows": h, **({"offset": offset(at)} if at is not None else {}), **more}
        out.append(error(name, blob, key, **said))
        if not keeps:
            out.append(error(f"{name}, no row to keep", blob, key, {"keepRows": True}, **said))
            return
        g = Gif(whole)
        f, = g.frames
        g.after = 0
        out.append({"name": f"{name}, kept", "params": {"keepRows": True}, **file_in(blob),
                    "out": outputs(g, base.shorter(g.stored(f), keeps), f, still=True)})

    for lace in (False, True):
        rows = noise(7, 9, 16, 4)
        good = one(rows, 16, interlace=lace)
        f, = Gif(good).frames
        end = len(good) - 2
        for cut in (f["from"] + 1, f["from"] + 2, f["from"] + 3, f["from"] + 9, f["from"] + 17, f["from"] + 25,
                    end - 6, end - 3):
            blob = good[:cut]
            got, _, how, at, _ = unpack(blob, f["from"], 63)
            assert how == "over" and at == cut
            both(f"cut at {cut}{', interlaced' if lace else ''}", blob, good, 7, 9, len(got), "endsInRow", cut, lace, True)
    rows = noise(7, 6, 8, 4)
    good = one(rows, 8)
    g = Gif(good)
    f, = g.frames
    flat = [v for r in rows for v in r]

    def ended(name, data, **more):
        blob = one(rows, 8, bits=3, data=data, **more)
        start = Gif(blob).frames[0]["from"]
        got, _, how, at, _ = unpack(blob, start, 42)
        assert how != "whole", name
        both(name, blob, good, 7, 6, len(got), "damagedRow" if how == "bad" else "endsInRow", at)
    ended("an end code in row 4", packed(codes_of(flat[:25], 3)))
    ended("an end code in row 4, and bytes after it", packed(codes_of(flat[:25], 3)) + bytes(9))
    ended("data that stops in row 4", packed(codes_of(flat[:25], 3, end=False)))
    ended("an end code at once", packed([(8, 4), (9, 4)]))
    codes = codes_of(flat, 3)
    for at, code, name in ((0, (12, 4), "a string before there's one"), (2, (15, 4), "a string far ahead"),
                           (15, (63, None), "a string ahead in row 3")):
        bad = list(codes)
        bad[at] = (code[0], code[1] or bad[at][1])
        ended(name, packed(bad))
    # One bit of this file is another: the code that's impossible comes in row 3, and the pixels are
    # wrong from the first row on
    sound = bytes.fromhex("47494638396108000800f10000000000555555aaaaaaffffff2c0000000008000800000214041011226398"
                          "9a33298c31a1cc6b3fe621e0e514003b")
    bit = sound[:0x25] + b"\0" + sound[0x26:]
    f, = Gif(bit).frames
    was, _, how, _, _ = unpack(sound, f["from"], 64)
    got, _, bad_how, at, _ = unpack(bit, f["from"], 64)
    assert (how, bad_how) == ("whole", "bad") and got[:8] != was[:8] and len(got) > 16
    both("a wrong bit that shows two rows later", bit, sound, 8, 8, len(got), "damagedRow", at)
    # A block's length that runs past the file's end mark: the file isn't cut
    small_blocks = one(rows, 8, size=1)
    f, = Gif(small_blocks).frames
    long = bytearray(small_blocks)
    long[f["from"] + 3] = 200
    got, _, how, at, _ = unpack(long, f["from"], 42)
    assert how != "whole" and got[:7] != flat[:7] and len(got) > 7
    both("a block's length past the end", bytes(long), good, 7, 6, len(got),
         "damagedRow" if how == "bad" else "endsInRow", at)
    long = bytearray(one(rows, 8))
    long[Gif(good).frames[0]["from"] + 1] = 250
    out.append(error("the only block's length past the end", bytes(long), "fileEnds", offset=offset(len(long))))
    f, = Gif(good).frames
    g = Gif(good)
    out.append({"name": "the only block's length past the end, kept: the end code comes with the last pixel",
                "params": {"keepRows": True}, **file_in(bytes(long)),
                "out": outputs(g, values.Image(values.INDEX8, 7, 6, bytes(flat), palette=g.palette(f),
                                               left_out=2), f, still=True)})
    # The palette
    wrong = [r[:] for r in rows]
    wrong[3][2] = 13
    blob = one(wrong, 8, bits=4)
    both("a colour the palette doesn't have", blob, good, 7, 6, 3 * 7 + 2, "badIndex", None, index=13)
    # Where the file itself ends
    p = base.colours(4)
    small = noise(4, 3, 4)
    two = gif(4, 3, COMMENT, control(1, 5), frame(small, palette=p), control(1, 6), frame(noise(2, 2, 4, 3), 1, 1),
              palette=p)
    g = Gif(two)
    second = g.frames[1]
    first = 13 + 12

    def ends(name, cut, frames, n=None, take="drawn"):
        blob = two[:cut]
        out.append(error(name, blob, "fileEnds", {"frame": n or 1, "take": take}, offset=offset(cut)))
        if not frames:
            out.append(error(f"{name}, nothing to keep", blob, "fileEnds", {"keepRows": True}, offset=offset(cut)))
            return
        kept = Gif(two)
        kept.frames = kept.frames[:frames]
        f = kept.frames[frames - 1]
        alone = frames == 1
        image = kept.stored(f) if alone else kept.drawn(frames)
        out.append({"name": f"{name}, kept", "params": {"keepRows": True, "frame": frames}, **file_in(blob),
                    "out": outputs(kept, image, f, still=alone)})
    ends("cut in the header", 9, 0)
    ends("cut in the palette", first - 4, 0)
    ends("cut in a comment", first + 4, 0)
    ends("cut after an extension's mark", first + 1, 0)
    ends("cut in a frame's description", g.frames[0]["at"] + 6, 0)
    ends("cut in a frame's palette", g.frames[0]["at"] + 12, 0)
    ends("cut before the code size", g.frames[0]["from"], 0)
    ends("cut between two frames", second["at"], 1)
    ends("without its last byte", len(two) - 1, 2)
    ends("without its last byte, the second frame", len(two) - 1, 2, 2)
    out.append(error("without its last byte, the second as stored", two[:-1], "fileEnds",
                     {"frame": 2, "take": "stored"}, offset=offset(len(two) - 1)))
    cut = second["from"] + 3
    got = unpack(two[:cut], second["from"], 4)[0]
    assert 0 < len(got) < 4
    out.append(error("cut in the second frame", two[:cut], "endsInRow", {"frame": 2}, row=len(got) // 2 + 1,
                     rows=2, offset=offset(cut)))
    out.append(error("cut in the second frame, the first one asked for", two[:cut], "fileEnds", offset=offset(cut)))
    out.append({"name": "cut in the second frame, the first one kept", "params": {"keepRows": True},
                **file_in(two[:cut]), "out": outputs(g, g.drawn(1), g.frames[0])})
    # The second frame begins in the canvas's row 2: what's above its damage is whole
    rows_there = 1 + len(got) // 2
    out.append({"name": "cut in the second frame: the canvas down to it", "params": {"keepRows": True, "frame": 2},
                **file_in(two[:cut]), "out": outputs(g, base.shorter(g.drawn(2), rows_there), second)})
    # All its pixels are there, and only the mark that ends its blocks isn't
    cut = len(two) - 2
    out.append(error("cut after the last pixel", two[:cut], "fileEnds", {"frame": 2}, offset=offset(cut)))
    out.append({"name": "cut after the last pixel, kept", "params": {"keepRows": True, "frame": 2},
                **file_in(two[:cut]), "out": outputs(g, g.drawn(2), second)})
    # A byte that begins no block
    at = second["at"] - 8
    for byte in (0, 0x2A):
        blob = two[:at] + bytes([byte]) + two[at:]
        out.append(error(f"byte {byte} between two frames", blob, "notChunk", offset=offset(at)))
        kept = Gif(two)
        kept.frames = kept.frames[:1]
        out.append({"name": f"byte {byte} between two frames, kept", "params": {"keepRows": True}, **file_in(blob),
                    "out": outputs(kept, kept.stored(kept.frames[0]), kept.frames[0], still=True)})
    blob = gif(4, 3, frame(small, end=False), b"\0", palette=p)
    out.append(error("a byte 0 after a frame without an end code, nothing to keep", blob, "notChunk",
                     {"keepRows": True}, offset=offset(len(blob) - 2)))
    # Damage in one of two frames: the canvas above it, and the frame before it, are whole
    broken = packed([(4, 3), (1, 3), (7, 3)])
    blob = gif(4, 3, frame(small), frame([[1, 2], [3, 0]], 1, 1, data=broken), palette=p)
    g = Gif(blob)
    f = g.frames[1]
    got, _, how, at, _ = unpack(blob, f["from"], 4)
    assert how == "bad" and len(got) == 1
    out.append(error("a damaged second frame", blob, "damagedRow", {"frame": 2}, row=1, rows=2, offset=offset(at)))
    above = Gif(gif(4, 3, frame(small), palette=p)).drawn(1)
    out.append({"name": "a damaged second frame: the canvas above it", "params": {"keepRows": True, "frame": 2},
                **file_in(blob), "out": outputs(g, base.shorter(above, 1), f)})
    out.append(frame_case("a damaged second frame, and the first one kept", blob, 1, keepRows=True))
    blob = gif(4, 3, frame(small, data=broken), frame([[1, 2], [3, 0]], 1, 1), palette=p)
    f = Gif(blob).frames[0]
    _, _, how, at, _ = unpack(blob, f["from"], 12)
    assert how == "bad"
    out.append(error("a frame over a damaged one, nothing to keep", blob, "damagedRow",
                     {"frame": 2, "keepRows": True}, row=1, rows=3, offset=offset(at)))
    out.append(error("no frame", gif(4, 3, COMMENT, palette=p), "noData"))
    out.append(error("GIF88a", gif(4, 3, frame(small), palette=p, version=b"GIF88a"), "notPicture"))
    out.append(error("half a signature", b"GIF8", "notPicture"))
    return out


# ---- what the node says ----------------------------------------------------------------------------

def facts_cases():
    out = []

    def says(name, blob, facts, **params):
        out.append({"name": f"says: a GIF, {name}", "params": params, **file_in(blob),
                    "out": {"facts": {"text": json.dumps(facts, separators=(",", ":"), ensure_ascii=False)}}})
    rows = noise(4, 3, 4)
    says("still", one(rows, 4), {"frames": 1, "first": 1, "colours": 4})
    blob = gif(6, 5, control(1, 7), frame(rows, 1, 2), palette=base.colours(4))
    says("one frame inside its canvas", blob, {
        "frames": 1, "first": 1, "frame": 1, "x": 1, "y": 2, "width": 4, "height": 3, "delay": 70,
        "delayOf": 1000, "colours": 4})
    blob = gif(4, 3, frame(rows), control(1, 65535, 1), frame(rows, palette=base.colours(8)), palette=base.colours(4))
    says("a frame without a delay", blob, {
        "frames": 2, "first": 1, "frame": 1, "x": 0, "y": 0, "width": 4, "height": 3, "delay": 0,
        "delayOf": 1000, "colours": 4})
    says("a frame with a palette of its own", blob, {
        "frames": 2, "first": 1, "frame": 2, "x": 0, "y": 0, "width": 4, "height": 3, "delay": 655350,
        "delayOf": 1000, "colours": 8, "own": True}, frame=2)
    return out


# ---- an example ------------------------------------------------------------------------------------

def square():
    """A square that goes over a checkered ground: 3 frames of 12 × 8, 80 ms each"""
    ground = [[(x // 2 + y // 2) % 2 for x in range(12)] for y in range(8)]
    parts = [control(LEAVE, 8), frame(ground)]
    for x in (1, 6):
        parts += [control(PREVIOUS, 8), frame([[2] * 3] * 4, x, 2)]
    return gif(12, 8, LOOP, *parts, palette=[(235, 238, 242), (208, 214, 222), (214, 72, 60)])


# ---- the graph scenario ----------------------------------------------------------------------------

def scenario():
    """Every frame of the animations on one node each, as a person steps through them: a frame can
    start from what the run before it left, and must give the same"""
    files = {k: v for k, v in animations().items() if "alone" not in k}
    nodes, wires, steps = {}, [], []
    for i, (name, blob) in enumerate(files.items()):
        node, n = f"decode{i}", len(Gif(blob).frames)
        nodes[f"file{i}"] = {"type": "input", "value": {"hex": blob.hex(), "valueType": "bytes"}}
        nodes[node] = values.op_node(base.OP)
        wires.append({"from": f"file{i}.out", "to": f"{node}.in"})
        for k in [*range(1, n + 1), max(1, n - 1), n // 2 + 1, 2]:
            steps += [{"name": f"{name}, to frame {k}", "edit": {"setParam": {
                "node": node, "param": "frame", "value": k}}},
                {"name": f"{name}, frame {k}", "request": {"node": node, "port": "image"},
                 "expect": {"outcome": "value", "out": values.out_of(Gif(blob).drawn(k).value)}}]
    return {"source": "made: frames of GIFs in the order a person goes through them. The pictures are " +
            SOURCE + "'s", "graph": {"nodes": nodes, "wires": wires}, "steps": steps}


# ---- the files -------------------------------------------------------------------------------------

def files():
    def doc(cases):
        names = [c["name"] for c in cases]
        assert len(set(names)) == len(names), sorted(n for n in names if names.count(n) > 1)
        return {"source": "GIFs made from the text of the GIF89a specification, read back and composed by the "
                "independent model in " + SOURCE + "; where each is damaged is worked out by it too",
                "made": f"python -I -B {SOURCE} --write", "cases": cases}
    return {FOLDER + "gif.json": doc(made_cases()),
            FOLDER + "gif-animation.json": doc(animation_cases()),
            FOLDER + "gif-damaged.json": doc(damaged_cases() + facts_cases()),
            "graphs/image-frames-gif.json": scenario()}


def check_pillow():
    """Pillow's reader on these files, and this one's on files that Pillow writes"""
    from io import BytesIO
    from PIL import GifImagePlugin, Image as Pillow
    GifImagePlugin.LOADING_STRATEGY = GifImagePlugin.LoadingStrategy.RGB_ALWAYS
    # It makes the canvas large enough for every frame: 17 GB for one that's far outside. A seek
    # after a refused one asks nothing
    Pillow.MAX_IMAGE_PIXELS = 4_000_000
    still = drawn = written = 0
    differ = []
    for c in made_cases():
        if "out" not in c:
            continue
        given = c["in"]["in"]
        blob = bytes.fromhex(given["hex"]) if "hex" in given else base64.b64decode(given["base64"])
        g = Gif(blob)
        if not g.width:
            continue
        f, = g.frames
        look = {v: bytes(g.rgba(f, v)) for v in range(256) if v < len(f["palette"]) or v == f["clear"]}
        want = b"".join(look[v] for r in g.rows(f)[0] for v in r)
        got = Pillow.open(BytesIO(blob)).convert("RGBA").tobytes()
        if f["clear"] is not None:
            got = b"".join(got[i:i + 4] if got[i + 3] else bytes(4) for i in range(0, len(got), 4))
        if got == want:
            still += 1
        else:
            differ.append(c["name"])
    for name, blob in animations().items():
        g = Gif(blob)
        with Pillow.open(BytesIO(blob)) as image:
            for k in range(len(g.frames)):
                try:
                    image.seek(k)
                    got = list(image.convert("RGBA").getdata())
                except (EOFError, ValueError, OSError, Pillow.DecompressionBombError) as why:
                    differ.append(f"{name}, frame {k + 1}: {why}")
                    break
                want = [px for r in g.drawn(k + 1).rgba8() for px in r]
                same = len(got) == len(want) and all(a == b or not (a[3] or b[3]) for a, b in zip(got, want))
                drawn += same
                if not same:
                    differ.append(f"{name}, frame {k + 1}")
    for seed in range(12):
        pictures = [Pillow.frombytes("P", (40, 30), bytes(v for r in noise(40, 30, 200, seed * 5 + k) for v in r))
                    for k in range(4)]
        for k, p in enumerate(pictures):
            p.putpalette(b"".join(bytes(c[:3]) for c in base.colours(200, seed + k)))
        out = BytesIO()
        pictures[0].save(out, "GIF", save_all=True, append_images=pictures[1:], duration=[10, 20, 50, 90],
                         disposal=seed % 4, interlace=seed % 2, optimize=False)
        g = Gif(out.getvalue())
        assert [f["delay"] * 10 for f in g.frames] == [10, 20, 50, 90]
        for k, p in enumerate(pictures):
            assert [px for r in g.drawn(k + 1).rgba8() for px in r] == list(p.convert("RGBA").getdata()), (seed, k)
            written += 1
    print(f"Pillow: {still} pictures and {drawn} frames the same, and {written} frames that it wrote")
    for name in differ:
        print("  another:", name)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--pillow", action="store_true")
    parser.add_argument("--files")
    args = parser.parse_args()
    if not (args.check or args.write or args.pillow or args.files):
        parser.error("one of --check, --write, --pillow and --files")
    if args.pillow:
        check_pillow()
    if args.files:
        folder = Path(args.files)
        folder.mkdir(parents=True, exist_ok=True)
        said = {}
        for k, (name, blob) in enumerate(animations().items()):
            (folder / f"g{k}.gif").write_bytes(blob)
            g = Gif(blob)
            said[f"g{k}.gif"] = {"name": name, "width": g.width, "height": g.height, "frames": [
                {"ms": f["delay"] * 10, "rgba": [list(px) for r in g.drawn(n + 1).rgba8() for px in r]}
                for n, f in enumerate(g.frames)]}
        (folder / "frames.json").write_text(json.dumps(said), encoding="utf-8")
    if args.check or args.write:
        base.check_or_write(files(), args.write)


if __name__ == "__main__":
    main()
