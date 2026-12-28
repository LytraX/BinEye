#!/usr/bin/env python3
"""Decode image's oracle for BMPs: files made from the text of Microsoft's documentation of bitmap
headers and run-length encoding, and of OS/2's, each from pixels that are known, that write the BMP
vectors under src-shared/ops/image/decode.

  python -I -B scripts/bitsmixer/bmp-oracle.py --check     the files as written, compared
  python -I -B scripts/bitsmixer/bmp-oracle.py --write     writes them
  python -B scripts/bitsmixer/bmp-oracle.py --pillow       the pictures again with Pillow's reader
  python -I -B scripts/bitsmixer/bmp-oracle.py --files <dir>
      writes the BMPs as files, and their pixels as JSON, for a browser to draw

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

SOURCE = "scripts/bitsmixer/bmp-oracle.py"
FOLDER = base.FOLDER
RGB, RLE8, RLE4, FIELDS, JPEG, PNG, ALPHA_FIELDS = range(7)
CORE, OS2_SHORT, OS2 = 12, 16, 64
file_in, error, offset = base.file_in, base.error, base.offset
RGB565, RGB555 = (0xF800, 0x7E0, 0x1F), (0x7C00, 0x3E0, 0x1F)
RGB888 = (0xFF0000, 0xFF00, 0xFF)


# ---- a BMP made from its pixels --------------------------------------------------------------------

def bit_rows(rows, bits, top_down=False, pad=0xA5):
    """Rows of numbers as they're stored: the leftmost pixel in a byte's high bits, 16 and 32 bits
    with the low byte first, each row up to 4 bytes with padding that isn't zero"""
    out = []
    for row in rows:
        if bits < 8:
            text = "".join(f"{v:0{bits}b}" for v in row)
            text = text.ljust(-(-len(text) // 8) * 8, "1")
            line = bytes(int(text[i:i + 8], 2) for i in range(0, len(text), 8))
        else:
            line = b"".join(v.to_bytes(bits // 8, "little") for v in row)
        out.append(line + bytes([pad]) * (-len(line) % 4))
    return b"".join(out if top_down else reversed(out))


def header(size, w, h, bits, compression=RGB, image_size=0, used=0, masks=(), space=0x73524742, gamma=(0, 0, 0),
           profile=(0, 0), planes=1):
    if size == CORE:
        return struct.pack("<IHHHH", 12, w, h, planes, bits)
    out = struct.pack("<IiiHHIIiiII", size, w, h, planes, bits, compression, image_size, 2835, 2835, used, 0)
    if size in (52, 56, 108, 124):
        out += b"".join(struct.pack("<I", m) for m in (*masks, *(0,) * 4)[:4])
        out += struct.pack("<I", space) + bytes(36) + struct.pack("<3I", *(int(g * 65536) for g in gamma))
        out += struct.pack("<4I", 4, *profile, 0)
    return out.ljust(size, b"\0")[:size]


def bmp(size, rows, bits, compression=RGB, palette=None, top_down=False, data=None, after=b"", gap=b"", w=None,
        h=None, pixels_at=None, file_size=None, masks=(), alpha_after=False, table=None, **more):
    """`palette`: (r, g, b)s; `table`: the colour table's bytes in place of it"""
    w = len(rows[0]) if w is None else w
    h = len(rows) if h is None else h
    if data is None:
        data = bit_rows(rows, bits, top_down)
    dib = header(size, w, -h if top_down else h, bits, compression, masks=masks, **more)
    if size == 40 and compression in (FIELDS, ALPHA_FIELDS):
        dib += b"".join(struct.pack("<I", m) for m in (*masks, 0)[:4 if alpha_after else 3])
    if table is None:
        # The fourth byte is reserved, and here isn't zero
        table = b"".join(bytes((b, g, r)) + (b"" if size == CORE else b"\x5A") for r, g, b in palette or ())
    at = 14 + len(dib) + len(table) + len(gap)
    whole = dib + table + gap + data + after
    return b"BM" + struct.pack("<IHHI", 14 + len(whole) if file_size is None else file_size, 0, 0,
                               at if pixels_at is None else pixels_at) + whole


def colours(n, seed=7):
    return [c[:3] for c in base.colours(n, seed)]


def noise(w, h, n, seed=1):
    data = values.random_bytes(w * h * 4, seed)
    flat = [int.from_bytes(data[i:i + 4], "little") % n for i in range(0, len(data), 4)]
    return [flat[y * w:(y + 1) * w] for y in range(h)]


# ---- what it has to give ---------------------------------------------------------------------------

def field(v, mask):
    """A channel's bits as 0 to 255: the nearest to value * 255 / largest"""
    if not mask:
        return 0
    shift = (mask & -mask).bit_length() - 1
    return values.nearest((v & mask) >> shift, mask >> shift)


def rgba_of(rows, bits, masks=None):
    if bits == 24:
        masks = RGB888
    masks = masks or (RGB555 if bits == 16 else RGB888)
    alpha = masks[3] if len(masks) > 3 else 0
    return [[(*(field(v, m) for m in masks[:3]), field(v, alpha) if alpha else 255) for v in row] for row in rows]


def image_of(rows, palette=None, left=0):
    """`rows`: indexes with a palette, else RGBA"""
    if palette:
        return values.Image(values.INDEX8, len(rows[0]), len(rows), bytes(v for r in rows for v in r),
                            palette=[(*c, 255) for c in palette], left_out=left)
    return values.Image(values.RGBA8, len(rows[0]), len(rows), b"".join(bytes(px) for r in rows for px in r),
                        left_out=left)


def outputs(image):
    if image.palette:
        row = values.Image(values.RGBA8, len(image.palette), 1, b"".join(bytes(c) for c in image.palette))
        palette = values.out_of(row.value)
    else:
        palette = {"error": base.err("noPalette")}
    return {"image": values.out_of(image.value), "palette": palette, "frames": base.number(1),
            "delay": {"error": base.err("noDelay")}}


CASES = {}  # a case's file and picture, for the other readers


def case(name, blob, image, facts=None, **params):
    CASES[name] = (blob, image)
    out = outputs(image)
    if facts is not None:
        out["orientation"] = base.number(1)
        out["facts"] = {"text": json.dumps({"frames": 1, "first": 1, **facts}, separators=(",", ":"))}
    return {"name": name, "params": params, **file_in(blob), "out": out}


NAMES = {12: "core", 16: "OS/2, 16 bytes", 40: "info", 52: "V2", 56: "V3", 64: "OS/2 2.x", 108: "V4", 124: "V5"}


def made_cases():
    out = []
    for size in NAMES:
        for bits in (1, 2, 4, 8, 16, 24, 32):
            if size == CORE and bits in (16, 32):
                continue
            for top_down in (False, True)[:1 if size in (CORE, OS2_SHORT) else 2]:
                n = {1: 2, 2: 4, 4: 16}.get(bits, 256)
                # A header that counts its colours can have fewer
                used = 20 if bits == 8 and size not in (CORE, OS2_SHORT) else 0
                rows = noise(7, 3, min(n, used or n) if bits <= 8 else 1 << bits, size + bits)
                palette = colours(used or n) if bits <= 8 else None
                blob = bmp(size, rows, bits, palette=palette, top_down=top_down, **({"used": used} if used else {}))
                out.append(case(f"{NAMES[size]}, {bits} bits{', the top row first' if top_down else ''}", blob,
                                image_of(rows if palette else rgba_of(rows, bits), palette)))
    for bits in (1, 2, 4, 8, 16, 24, 32):
        for w in range(1, 6):
            rows = noise(w, 2, min(1 << bits, 256) if bits <= 8 else 1 << bits, w)
            palette = colours(1 << bits if bits < 8 else 256) if bits <= 8 else None
            blob = bmp(40, rows, bits, palette=palette)
            out.append(case(f"{bits} bits, {w} pixels a row", blob,
                            image_of(rows if palette else rgba_of(rows, bits), palette)))
    # More than the reader makes at once
    rows = noise(66000, 2, 2, 5)
    out.append(case("66,000 pixels of a bit", bmp(40, rows, 1, palette=colours(2)), image_of(rows, colours(2))))
    rows = noise(3, 300, 1 << 24, 6)
    out.append(case("300 rows", bmp(40, rows, 24), image_of(rgba_of(rows, 24))))
    # The masks
    masks = [
        ("565", 16, RGB565), ("555", 16, RGB555), ("4444", 16, (0xF00, 0xF0, 0xF, 0xF000)),
        ("1555", 16, (*RGB555, 0x8000)), ("332", 16, (0xE0, 0x1C, 3)), ("blue on top", 16, (0x1F, 0x7E0, 0xF800)),
        ("one bit each", 16, (4, 2, 1, 8)), ("11 bits of red", 16, (0xFFE0, 0x1C, 3)),
        ("888", 32, RGB888), ("8888", 32, (*RGB888, 0xFF000000)), ("red first", 32, (0xFF, 0xFF00, 0xFF0000)),
        ("alpha at the bottom", 32, (0xFF000000, 0xFF0000, 0xFF00, 0xFF)),
        ("10 bits each", 32, (0x3FF00000, 0xFFC00, 0x3FF, 0xC0000000)), ("7187", 32, (0xFE000000, 0x1800000, 0x7F8000)),
        ("all 32 bits", 32, (0xFFFFFFFF, 0, 0)), ("no blue", 32, (0xFF0000, 0xFF00, 0)),
        ("no colour", 32, (0, 0, 0)), ("one mask for all", 16, (0xFFFF, 0xFFFF, 0xFFFF)),
        ("two that overlap", 32, (0xFFFF00, 0xFFFF, 0xFF)), ("27 bits", 32, (0xFFFFFFE0, 0x1C, 3)),
    ]
    for name, bits, m in masks:
        rows = noise(6, 3, 1 << bits, len(name))
        want = image_of(rgba_of(rows, bits, m))
        for size in (40, 52, 56, 108, 124):
            if len(m) > 3 and size == 52 or size == 108 and name != "8888":
                continue
            with_alpha = len(m) > 3 and size == 40
            blob = bmp(size, rows, bits, ALPHA_FIELDS if with_alpha else FIELDS, masks=m, alpha_after=with_alpha)
            out.append(case(f"masks: {name}, {NAMES[size]}", blob, want))
    rows = noise(5, 4, 1 << 16, 3)
    for size in (56, 108, 124):
        out.append(case(f"an alpha mask without bit fields, 16 bits, {NAMES[size]}",
                        bmp(size, rows, 16, masks=(1, 2, 4, 0x8000)), image_of(rgba_of(rows, 16, (*RGB555, 0x8000)))))
    rows = noise(5, 4, 1 << 32, 3)
    out.append(case("an alpha mask without bit fields, 32 bits", bmp(124, rows, 32, masks=(0, 0, 0, 0xFF000000)),
                    image_of(rgba_of(rows, 32, (*RGB888, 0xFF000000)))))
    # The palette
    rows = noise(5, 4, 5, 3)
    out.append(case("core, a palette of 5 colours before the pixels", bmp(CORE, rows, 8, palette=colours(5)),
                    image_of(rows, colours(5))))
    out.append(case("5 colours of 16", bmp(40, rows, 4, palette=colours(5), used=5), image_of(rows, colours(5))))
    out.append(case("300 colours said and there", bmp(40, rows, 8, palette=colours(300), used=300),
                    image_of(rows, colours(300)[:256])))
    out.append(case("256 colours said, room for 6", bmp(40, rows, 8, palette=colours(6), used=256),
                    image_of(rows, colours(6))))
    # A suggested one
    true = noise(5, 4, 1 << 24, 3)
    out.append(case("24 bits with a palette", bmp(40, true, 24, palette=colours(9), used=9), image_of(rgba_of(true, 24))))
    # Sizes that lie, and don't matter
    want = image_of(rgba_of(true, 24))
    out.append(case("a wrong file size", bmp(40, true, 24, file_size=99), want))
    out.append(case("a wrong picture size", bmp(40, true, 24, image_size=7), want))
    out.append(case("no planes", bmp(40, true, 24, planes=0), want))
    out.append(case("20 bytes before the pixels", bmp(40, true, 24, gap=bytes(range(20))), want))
    # What's after the pixels
    out.append(case("2 bytes after the pixels", bmp(40, true, 24, after=b"\0\0"), image_of(rgba_of(true, 24), left=2)))
    size = 124 + 4 * 16
    out.append(case("a profile after the pixels", bmp(
        124, true, 24, after=bytes(40), space=0x4D424544, profile=(size, 40)), want, {"profile": "ICC"}))
    out.append(case("a profile after the pixels, and 3 bytes", bmp(
        124, true, 24, after=bytes(43), space=0x4D424544, profile=(size, 40)), image_of(rgba_of(true, 24), left=3),
        {"profile": "ICC"}))
    out.append(case("a linked profile", bmp(124, true, 24, gap=b"c:\\a.icc\0", space=0x4C494E4B, profile=(124, 9)),
                    want, {"profile": "ICC"}))
    out.append(case("a gamma", bmp(108, true, 24, space=0, gamma=(2.2, 2.2, 2.2)), want, {"gamma": "2.2"}))
    out.append(case("three gammas", bmp(124, true, 24, space=0, gamma=(1.8, 2.2, 2.5)), want,
                    {"gamma": "1.8/2.2/2.5"}))
    out.append(case("no gamma", bmp(108, true, 24, space=0), want, {}))
    # The last row's padding isn't a pixel's
    out.append(case("cut in the last row's padding", bmp(40, true, 24)[:-1], want))
    # The fourth byte
    rows = noise(5, 4, 1 << 24, 4)
    out.append(case("32 bits, the fourth byte 0", bmp(40, rows, 32), image_of(rgba_of(rows, 32)), {}))
    rows[2][3] |= 0x1000000
    out.append(case("32 bits, one fourth byte not 0", bmp(40, rows, 32), image_of(rgba_of(rows, 32)), {"spare": 4}))
    out.append(case("bit fields without an alpha, and a fourth byte", bmp(40, rows, 32, FIELDS, masks=RGB888),
                    image_of(rgba_of(rows, 32)), {"spare": 4}))
    for name, m, spare in (("red first", (0xFF, 0xFF00, 0xFF0000), 4), ("the first byte", (0xFF000000, 0xFF0000, 0xFF00), 1),
                           ("the second byte", (0xFF000000, 0xFF0000, 0xFF), 2), ("half a byte", (0xFF, 0xFF00, 0xFFF0000), 0),
                           ("two bytes", (0xFF, 0xFF00, 0), 0)):
        for there in (True, False):
            some = [[v if there else v & (m[0] | m[1] | m[2]) for v in r] for r in noise(5, 4, 1 << 32, 4)]
            out.append(case(f"unused bits, {name}{'' if there else ', all 0'}", bmp(40, some, 32, FIELDS, masks=m),
                            image_of(rgba_of(some, 32, m)), {"spare": spare} if there and spare else {}))
    # Alpha bits that a pixel of 16 doesn't have
    rows = noise(5, 4, 1 << 16, 8)
    for size in (40, 56, 108, 124):
        for alpha, counts in ((0xFF000000, 0), (0xFF008000, 0x8000)):
            m = RGB555 if counts else RGB565
            after = size == 40
            out.append(case(f"alpha 0x{alpha:X} in 16 bits, {NAMES[size]}", bmp(
                size, rows, 16, ALPHA_FIELDS if after else FIELDS, masks=(*m, alpha), alpha_after=after),
                image_of(rgba_of(rows, 16, (*m, counts)))))
    return out


# ---- run-length encoding ---------------------------------------------------------------------------

# A row's pieces: ("run", n, value), ("as", pixels), ("jump", dx, dy), "row", "end"; bytes stay as they are
def pack(pieces, bits):
    out = b""
    for p in pieces:
        if isinstance(p, bytes):
            out += p
        elif p == "row":
            out += b"\0\0"
        elif p == "end":
            out += b"\0\1"
        elif p[0] == "run":
            out += bytes((p[1], p[2]))
        elif p[0] == "jump":
            out += bytes((0, 2, p[1], p[2]))
        else:
            px = p[1]
            data = bytes(px) if bits == 8 else bytes(
                a << 4 | b for a, b in zip(px[::2], [*px[1::2], 0xE][:len(px[::2])]))
            out += bytes((0, len(px))) + data + (b"\xEE" if len(data) % 2 else b"")
    return out


def unpack(pieces, bits, w, h):
    """The rows these pieces draw, the top one first, and which pixels they never reach"""
    grid = [[None] * w for _ in range(h)]
    x = y = 0
    for p in pieces:
        if p == "row":
            x, y = 0, y + 1
        elif p == "end":
            break
        elif p[0] == "jump":
            x, y = x + p[1], y + p[2]
        else:
            px = p[1] if p[0] == "as" else [p[2]] * p[1] if bits == 8 else [
                p[2] >> 4 if i % 2 == 0 else p[2] & 15 for i in range(p[1])]
            for v in px:
                grid[y][x] = v
                x += 1
    left = sum(v is None for r in grid for v in r)
    return [[v or 0 for v in r] for r in reversed(grid)], left


def rle(pieces, bits, w, h, palette, size=40, **more):
    return bmp(size, None, bits, RLE8 if bits == 8 else RLE4, palette=palette, w=w, h=h, data=pack(pieces, bits),
               used=len(palette), **more)


def rle_cases():
    out = []
    for bits in (8, 4):
        p = colours(12)
        w, h = 9, 4

        def good(name, pieces, left=0, after=b"", says=None, w=w, h=h, size=40, p=p, bits=bits):
            rows, skipped = unpack(pieces, bits, w, h)
            out.append(case(f"RLE{bits}: {name}", rle(pieces, bits, w, h, p, size, after=after),
                            image_of(rows, p, left),
                            {"colours": len(p), **({"skipped": skipped} if skipped else {})} if says is None else says))
        two = 0x37 if bits == 4 else 7
        full = [("run", 9, two), "row"]
        good("runs", full * 3 + [("run", 4, 1), ("run", 5, two), "end"])
        good("runs and pixels", [
            ("as", [1, 2, 3]), ("run", 6, two), "row", ("run", 1, 5), ("as", [3, 2, 1, 0]), ("as", [7, 8, 9, 10]), "row",
            ("as", [1, 2, 3, 4, 5]), ("run", 4, two), "row", ("as", [11, 1, 2, 3, 4, 5, 6, 7, 8]), "row", "end"])
        for n in range(3, 10):
            good(f"{n} pixels as they are", [("as", list(range(1, n + 1))), "end"], w=n, h=1)
        good("a jump along a row", [("run", 2, two), ("jump", 4, 0), ("run", 3, 1), "row"] + full * 3 + ["end"])
        good("a jump over rows", [("run", 2, two), ("jump", 3, 2), ("run", 4, 1), "row", ("run", 9, 2), "end"])
        good("a jump to the end of a row", [("jump", 9, 0), "row"] + full * 3 + ["end"])
        good("rows that end early", [("run", 2, two), "row", "row", ("as", [4, 5, 6]), "row", "end"])
        good("a picture that ends early", [("run", 9, two), "row", ("run", 3, 2), "end"])
        good("nothing at all", ["end"])
        good("no end mark", full * 3 + [("run", 9, 1)])
        good("no end mark, after a row's", full * 4)
        good("a row's mark after the last", full * 4 + ["row", "end"])
        good("7 bytes after the end mark", full * 4 + ["end"], left=7, after=b"\1\2\3\4\5\6\7")
        for size in (OS2, 52, 124):
            good(f"{NAMES[size]}", full * 4 + ["end"], size=size)
        blob = rle(full * 4 + ["end"], bits, w, h, p, image_size=3)
        rows, _ = unpack(full * 4, bits, w, h)
        out.append(case(f"RLE{bits}: a wrong picture size", blob, image_of(rows, p)))
    rows, left = unpack([("run", 255, 3), ("run", 45, 4), "row", ("jump", 255, 0), ("as", list(range(40))), "end"],
                        8, 300, 2)
    out.append(case("RLE8: 300 pixels a row", rle(
        [("run", 255, 3), ("run", 45, 4), "row", ("jump", 255, 0), ("as", list(range(40))), "end"], 8, 300, 2,
        colours(64)), image_of(rows, colours(64)), {"colours": 64, "skipped": left}))
    return out


# ---- damage ----------------------------------------------------------------------------------------

def damaged_cases():
    out = []

    def both(name, blob, key, whole, rows, /, skipped=0, **more):
        """`rows`: the ones of the sound picture's that are kept, from the top"""
        out.append(error(name, blob, key, **more))
        if rows:
            image = image_of(rows, whole)
            out.append({"name": f"{name}, kept", "params": {"keepRows": True}, **file_in(blob), "out": outputs(image)})
        else:
            out.append(error(f"{name}, no row to keep", blob, key, {"keepRows": True}, **more))
    rows = noise(5, 6, 1 << 24, 3)
    want = rgba_of(rows, 24)
    for top_down in (False, True):
        good = bmp(40, rows, 24, top_down=top_down)
        first = 54
        way = "the top row first" if top_down else "the bottom row first"
        for there, more in ((0, 0), (0, 9), (1, 0), (2, 14), (5, 0), (5, 14)):
            cut = first + there * 16 + more
            row = there + 1 if top_down else 6 - there
            both(f"{way}, cut at {cut}", good[:cut], "endsInRow", None,
                 want[:there] if top_down else want[6 - there:], row=row, rows=6, offset=offset(cut))
    out.append(error("cut in the header", good[:40], "fileEnds", offset=offset(40)))
    out.append(error("cut after the header's size", good[:18], "fileEnds", offset=offset(18)))
    out.append(error("cut before the header's size", good[:17], "notPicture"))
    fields = bmp(40, rows, 32, FIELDS, masks=RGB888)
    out.append(error("cut in the masks", fields[:60], "fileEnds", {"keepRows": True}, offset=offset(60)))
    index = noise(5, 6, 4, 3)
    p = colours(4)
    good = bmp(40, index, 8, palette=p, used=4)
    out.append(error("cut in the palette", good[:60], "fileEnds", {"keepRows": True}, offset=offset(60)))
    both("cut after the palette", good[:70], "endsInRow", p, [], row=6, rows=6, offset=offset(70))
    # A header that doesn't fit what follows, in a file of the size it says: the rows can lie elsewhere
    for name, w, h, row in (("a width", 7, 6, 1), ("a height", 5, 8, 2)):
        both(f"{name} that's too large", bmp(40, rows, 24, w=w, h=h), "endsInRow", None, [], row=row if h == 8 else 2,
             rows=h, offset=offset(54 + 96))
    # An index past the palette
    for bits, wrong in ((8, 4), (8, 255), (4, 9), (2, 3), (1, 1)):
        n = min(4, 2 ** bits) if bits != 2 and bits != 1 else 2 ** bits - 1
        index = noise(5, 6, n, 3)
        index[4][3] = wrong
        for top_down in (False, True):
            blob = bmp(40, index, bits, palette=colours(n), used=n, top_down=top_down)
            both(f"{bits} bits, colour {wrong} of {n}{', the top row first' if top_down else ''}", blob, "badIndex",
                 colours(n), [], row=5, rows=6, index=wrong)
    # Runs. The first row in the file is row 4 of 4
    for bits in (8, 4):
        p = colours(12)

        def bad(name, sound, last, key, more=b"", **said):
            """Rows `sound`, then `last`, whose first bytes are where it's wrong. A wrong length may have
            come before it, so no row is kept"""
            data = pack(sound + last, bits) + more
            blob = rle([data], bits, 9, 4, p)
            at = len(blob) - len(data) + len(pack(sound, bits))
            values_ = {k: (offset(at + v) if k == "offset" else v) for k, v in said.items()}
            both(f"RLE{bits}: {name}", blob, key, p, [], **values_)
        two = [("run", 9, 0x21 if bits == 4 else 2), "row", ("as", [1, 2, 3]), ("run", 6, 1), "row"]
        bad("a run past its row", two, [("run", 10, 1), "end"], "pastRow", row=2, rows=4, offset=0)
        bad("pixels past their row", two, [("run", 5, 1), ("as", [1, 2, 3, 4, 5]), "end"], "pastRow", row=2, rows=4,
            offset=2)
        bad("a jump past its row", two, [("run", 5, 1), ("jump", 5, 0), "end"], "pastRow", row=2, rows=4, offset=2)
        bad("a jump past the picture", two, [("jump", 1, 3), "end"], "pastRow", row=2, rows=4, offset=0)
        bad("a run after the last row", two * 2, [("run", 1, 1), "end"], "pastPicture", offset=0)
        bad("a run past the first row", [], [("run", 10, 1), "end"], "pastRow", row=4, rows=4, offset=0)
        wrong = 0xD if bits == 8 else 0x1D
        bad("a colour the palette doesn't have", two, [("run", 5, wrong), "end"], "badIndex", row=2, rows=4, index=13)
        for name, rest in (("in a row", b"\3\1"), ("in a run", b"\3"), ("in pixels", b"\0\4\1"), ("in a jump", b"\0\2\1"),
                           ("after a row", b"")):
            size = len(rle([pack(two, bits) + rest], bits, 9, 4, p))
            blob = rle([pack(two, bits) + rest], bits, 9, 4, p, file_size=size + 20)
            rows, _ = unpack(two, bits, 9, 4)
            both(f"RLE{bits}: cut {name}", blob, "endsInRow", p, rows[2:], row=2, rows=4, offset=offset(size))
            both(f"RLE{bits}: ends {name}", rle([pack(two, bits) + rest], bits, 9, 4, p), "endsInRow", p, [], row=2,
                 rows=4, offset=offset(size))
        # What a jump left out of the rows that are kept is said, and nothing of the damaged one
        sound = [("run", 2, 1), "row", ("run", 9, 1), "row"]
        data = pack(sound + [("jump", 3, 0), ("run", 2, 1)], bits)
        blob = rle([data], bits, 9, 4, p, file_size=999)
        rows, _ = unpack(sound, bits, 9, 4)
        out.append({"name": f"RLE{bits}: pixels left out, and cut", "params": {"keepRows": True}, **file_in(blob),
                    "out": {**outputs(image_of(rows[2:], p)), "facts": {"text": json.dumps(
                        {"frames": 1, "first": 1, "colours": 12, "skipped": 7, "rows": 2, "of": 4, "damage": {
                            "key": f"{base.OP}.errors.endsInRow", "values": {
                                "row": "2", "rows": "4", "offset": offset(len(blob))}}}, separators=(",", ":"))}}})
    return out


def refused_cases():
    out = []
    rows = noise(3, 2, 1 << 24)
    index = noise(3, 2, 2)
    p = colours(2)

    def no(name, blob, key, **more):
        out.append(error(name, blob, key, **more))
    for size, compression, kind in ((40, JPEG, "JPEG"), (124, PNG, "PNG"), (40, 11, "CMYK"), (108, 12, "CMYK"),
                                    (40, 13, "CMYK"), (OS2, 3, "Huffman 1D"), (OS2, 4, "RLE24")):
        no(f"{kind} inside, {compression}, {NAMES[size]}", bmp(size, rows, 24, compression), "inside", kind=kind)
    for size, bits, compression in ((40, 0, 0), (40, 3, 0), (40, 64, 0), (CORE, 16, 0), (CORE, 32, 0), (40, 4, RLE8),
                                    (40, 8, RLE4), (40, 24, FIELDS), (40, 8, FIELDS), (40, 1, FIELDS), (40, 24, 7),
                                    (OS2, 16, 6), (124, 24, 0xFFFFFFFF)):
        no(f"{bits} bits, compression {compression}, {NAMES[size]}", bmp(size, rows, bits, compression, data=bytes(64)),
           "packing", bits=bits, compression=compression)
    for size in (0, 11, 13, 15, 65, 100, 123, 125, 255):
        blob = bytearray(bmp(40, rows, 24))
        blob[14:18] = struct.pack("<I", size)
        no(f"a header of {size} bytes", bytes(blob), "headerSize", size=size)
    blob[14:18] = struct.pack("<I", 256)
    no("BM and something else", bytes(blob), "notPicture")
    no("a text that begins with BM", b"BMW isn't a picture, it's a car", "notPicture")
    for bits, palette in ((8, p), (4, p)):
        no(f"runs with the top row first, {bits} bits",
           bmp(40, index, bits, RLE8 if bits == 8 else RLE4, palette=palette, used=2, top_down=True, data=b"\0\1"),
           "topDownRuns")
    for w, h in ((0, 2), (3, 0), (-3, 2), (-2 ** 31, -5)):
        no(f"{w} × {h}", bmp(40, rows, 24, w=w, h=h), "badSize", width=w, height=h)
    no("0 × 2, core", bmp(CORE, rows, 24, w=0), "badSize", width=0, height=2)
    for w, h in ((10001, 10000), (2 ** 31 - 1, 1), (1, -2 ** 31), (2 ** 31 - 1, -2 ** 31)):
        no(f"{w} × {h}, over 100 megapixels", bmp(40, rows, 24, w=w, h=h), "tooLarge", width=w, height=abs(h), max=100)
    for at in (0, 14, 53):
        no(f"pixels at {at}", bmp(40, rows, 24, pixels_at=at), "pixelsAt", offset=offset(at))
    no("pixels in the masks", bmp(40, rows, 32, FIELDS, masks=RGB888, pixels_at=54), "pixelsAt", offset="0x36")
    no("pixels far behind the file", bmp(40, rows, 24, pixels_at=2 ** 32 - 1), "endsInRow", row=2, rows=2,
       offset=offset(54 + 24))
    no("no room for a colour", bmp(40, index, 8, table=b"\1\2\3"), "noColours")
    no("no palette", bmp(CORE, index, 1), "noColours")
    for name, bits, m, wrong in (("a gap", 16, (0xF800, 0x7A0, 0x1F), 0x7A0), ("a gap", 32, (0xFF00FF00, 1, 2), 0xFF00FF00),
                                 ("bits the pixel doesn't have", 16, (0x1F0000, 0x7E0, 0x1F), 0x1F0000)):
        for size in (40, 124):
            no(f"a mask with {name}, {bits} bits, {NAMES[size]}",
               bmp(size, noise(3, 2, 1 << bits), bits, FIELDS, masks=m), "mask", mask=f"0x{wrong:08X}", bits=bits)
    no("an alpha mask with a gap", bmp(56, rows, 32, masks=(0, 0, 0, 0x5000000)), "mask", mask="0x05000000", bits=32)
    no("frame 0 of a BMP", bmp(40, rows, 24), "onePicture")
    out[-1]["params"] = {"frame": 0}
    return out


# ---- the files -------------------------------------------------------------------------------------

def files():
    def doc(cases):
        names = [c["name"] for c in cases]
        assert len(set(names)) == len(names), sorted(n for n in names if names.count(n) > 1)
        return {"source": "BMPs made from the text of Microsoft's and OS/2's documentation of bitmaps, each from "
                "pixels that are known, by " + SOURCE + "; where each is damaged is worked out from the format",
                "made": f"python -I -B {SOURCE} --write", "cases": cases}
    return {FOLDER + "bmp.json": doc(made_cases() + rle_cases()),
            FOLDER + "bmp-damaged.json": doc(damaged_cases() + refused_cases())}


def check_pillow():
    from io import BytesIO
    from PIL import Image as Pillow
    files()
    same = 0
    for name, (blob, image) in CASES.items():
        want = [px for r in image.rgba8() for px in r]
        try:
            got = list(Pillow.open(BytesIO(blob)).convert("RGBA").getdata())
        except (OSError, ValueError, KeyError) as why:
            print(f"  not read: {name}: {why}")
            continue
        if got == want:
            same += 1
        else:
            n = sum(a != b for a, b in zip(got, want))
            at = next(i for i, (a, b) in enumerate(zip(got, want)) if a != b)
            print(f"  another: {name}: {n} of {len(want)} pixels; the first {at}: {got[at]}, not {want[at]}")
    print(f"Pillow: {same} of {len(CASES)} the same")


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
        files()
        folder = Path(args.files)
        folder.mkdir(parents=True, exist_ok=True)
        said = []
        for k, (name, (blob, image)) in enumerate(CASES.items()):
            said.append({"name": name, "file": base64.b64encode(blob).decode(), "width": image.width,
                         "height": image.height, "rgba": [list(px) for r in image.rgba8() for px in r]})
        (folder / "bmps.json").write_text(json.dumps(said), encoding="utf-8")
    if args.check or args.write:
        base.check_or_write(files(), args.write)


if __name__ == "__main__":
    main()
