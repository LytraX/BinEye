#!/usr/bin/env python3
"""The oracle of Raster operation, Compare images and Histogram: a model of each on the pixels that
image-oracle.py's model reads, that writes their vectors and examples.

  python -B scripts/bitsmixer/compare-pictures-oracle.py --check     the vectors as written, compared
  python -B scripts/bitsmixer/compare-pictures-oracle.py --write     writes them
  python -B scripts/bitsmixer/compare-pictures-oracle.py --windows   Raster operation's model beside
      Windows' own BitBlt and PatBlt, all 256 codes (on Windows)

Nothing is taken from the engine. Each model gives first what was worked out by hand, then what numpy
and Pillow give for noise in every pixel format. The vectors of the 256 codes are the pictures that
--windows lets Windows draw.

How Windows is called: three DIB sections of 32 bits a pixel, top row first, each in a memory device
context of its own (CreateDIBSection, CreateCompatibleDC). The pattern's becomes a brush by
CreatePatternBrush, whose origin SetBrushOrgEx leaves at 0, 0. A code c is given to BitBlt as c << 16,
at Left and Top, as large as the source; without a source to PatBlt, over all of the destination.
"""

import argparse
import importlib.util
import json
from pathlib import Path
import struct

import numpy
from PIL import Image as Pillow, ImageChops

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


p = load("picture-ops-oracle")
v = p.v
SOURCE = "scripts/bitsmixer/compare-pictures-oracle.py"
v.SOURCE = SOURCE
GREY8, GREY16, GREY16BE, RGBA8, RGBA16, INDEX8 = v.GREY8, v.GREY16, v.GREY16BE, v.RGBA8, v.RGBA16, v.INDEX8
BGRA8, RGB8, BGR8, GREY1 = v.BGRA8, v.RGB8, v.BGR8, v.GREY1
OPAQUE, BOTTOM_UP, GREYS, CHANNELS = v.OPAQUE, v.BOTTOM_UP, p.GREYS, p.CHANNELS
Refused, hand, alpha_there = p.Refused, p.hand, p.alpha_there

# The codes of wingdi.h by their names, as its macros have them
NAMED = {"srccopy": 0x00CC0020, "srcpaint": 0x00EE0086, "srcand": 0x008800C6, "srcinvert": 0x00660046,
         "srcerase": 0x00440328, "notsrccopy": 0x00330008, "notsrcerase": 0x001100A6, "mergecopy": 0x00C000CA,
         "mergepaint": 0x00BB0226, "patcopy": 0x00F00021, "patpaint": 0x00FB0A09, "patinvert": 0x005A0049,
         "dstinvert": 0x00550009, "blackness": 0x00000042, "whiteness": 0x00FF0062}


def number(n):
    """A count as the engine's number value: at the narrowest of 8, 16, 32 and 64 bits"""
    size = next(b for b in (1, 2, 4, 8) if n >> 8 * b == 0)
    return struct.pack("<BBH", 0, 0, 8 * size) + n.to_bytes(size, "little")


def deep(image):
    return image.fmt in (GREY16, GREY16BE, RGBA16)


def made(rows, grey, wide, opaque):
    flat = [c for row in rows for px in row for c in (px[:1] if grey else px)]
    fmt = (GREY16 if wide else GREY8) if grey else (RGBA16 if wide else RGBA8)
    return v.Image(fmt, len(rows[0]), len(rows), struct.pack(f"<{len(flat)}{'H' if wide else 'B'}", *flat),
                   flags=OPAQUE if opaque and not grey else 0)


# ---- Raster operation ------------------------------------------------------------------------------

def table(code, a, b, c, bits):
    """The truth table read bit by bit, as the page says it"""
    out = 0
    for k in range(bits):
        row = 4 * (a >> k & 1) + 2 * (b >> k & 1) + (c >> k & 1)
        out |= (code >> row & 1) << k
    return out


def uses(code, row):
    """Whether the input with this weight (4 pattern, 2 source) changes anything"""
    return any((code >> i & 1) != (code >> (i ^ row) & 1) for i in range(8))


def raster(destination, source=None, pattern=None, operation="srccopy", code=0xCC, left=0, top=0, alpha=False):
    code = NAMED[operation] >> 16 if operation != "byNumber" else code
    if uses(code, 2) and source is None:
        raise Refused("noSource")
    if uses(code, 4) and pattern is None:
        raise Refused("noPattern")
    w, h = (source.width, source.height) if source else (destination.width, destination.height)
    if source is None:
        left = top = 0
    if left + w > destination.width or top + h > destination.height:
        raise Refused("outside", width=w, height=h, left=left, top=top, pictureWidth=destination.width,
                      pictureHeight=destination.height)
    used = [(n, i) for n, i, row in (("Source", source, 2), ("Pattern", pattern, 4)) if uses(code, row)]
    for name, image in used:
        if deep(image) != deep(destination):
            raise Refused("otherDepth", first=name, firstBits=16 if deep(image) else 8, second="Destination",
                          secondBits=16 if deep(destination) else 8)
    grey = all(i.fmt in GREYS for i in (destination, *(i for _, i in used)))
    rows, most = destination.rows()
    rows = [list(row) for row in rows]
    s = dict(used)["Source"].rows()[0] if uses(code, 2) else None
    q = dict(used)["Pattern"].rows()[0] if uses(code, 4) else None
    for y in range(top, top + h):
        for x in range(left, left + w):
            d = rows[y][x]
            a = q[y % len(q)][x % len(q[0])] if q else (0,) * 4
            b = s[y - top][x - left] if s else (0,) * 4
            rows[y][x] = tuple(table(code, a[c], b[c], d[c], most.bit_length()) if c < 3 or alpha else d[c]
                               for c in range(4))
    return made(rows, grey, most == 65535, not alpha and not alpha_there(destination))


# ---- Compare images --------------------------------------------------------------------------------

def compare(a, b, tolerance=0, alpha=True, shows="difference"):
    if (a.width, a.height) != (b.width, b.height):
        raise Refused("otherSize", widthA=a.width, heightA=a.height, widthB=b.width, heightB=b.height)
    wide, grey = deep(a) or deep(b), a.fmt in GREYS and b.fmt in GREYS
    rows = []
    for image in (a, b):
        px = image.rows()[0]
        rows.append([[tuple(c * 257 for c in one) for one in row] for row in px] if wide and not deep(image) else px)
    away = [[tuple(abs(m - n) for m, n in zip(one, other)) for one, other in zip(*pair)] for pair in zip(*rows)]
    most = [[max(px if alpha else px[:3]) for px in row] for row in away]
    where = [(x, y) for y, row in enumerate(most) for x, d in enumerate(row) if d > tolerance]
    full = 65535 if wide else 255
    if shows == "mask":
        picture = made([[(full if d > tolerance else 0,) for d in row] for row in most], True, wide, False)
    else:
        picture = made([[px[:3] + (full,) for px in row] for row in away], grey, wide, True)
    xs, ys = zip(*where) if where else ((), ())
    return {"same": not where, "different": len(where), "largest": max(map(max, most)), "picture": picture,
            "where": {"left": min(xs), "top": min(ys), "width": max(xs) - min(xs) + 1,
                      "height": max(ys) - min(ys) + 1} if where else None}


# ---- Histogram -------------------------------------------------------------------------------------

def histogram(image):
    """By output: 256 counts, or None where the picture has no such channel"""
    rows, most = image.rows()
    out = dict.fromkeys((*CHANNELS, "grey", "index"))

    def counts(values):
        n = [0] * 256
        for one in values:
            n[one] += 1
        return n
    if image.fmt in GREYS:
        grey = counts(px[0] // 256 if most == 65535 else px[0] for row in rows for px in row)
        return {**out, **dict.fromkeys(("red", "green", "blue", "grey"), grey)}
    for i, name in enumerate(CHANNELS):
        if name != "alpha" or alpha_there(image):
            out[name] = counts(px[i] // 256 if most == 65535 else px[i] for row in rows for px in row)
    if image.fmt == INDEX8:
        out["index"] = counts(i for row in p.indexes(image) for i in row)
    return out


# ---- by hand ---------------------------------------------------------------------------------------

# One row of eight pixels has every row of the truth table: the bits of pattern, source and destination
PPP, SSS, DDD = "00000000 FFFFFFFF", "0000FFFF 0000FFFF", "00FF00FF 00FF00FF"
RASTER_BY_HAND = [
    ("the truth table of SRCPAINT", "srcpaint", {}, "00FFFFFF 00FFFFFF"),
    ("the truth table of SRCERASE", "srcerase", {}, "0000FF00 0000FF00"),
    ("the truth table of MERGECOPY", "mergecopy", {}, "00000000 0000FFFF"),
    ("the truth table of PATPAINT", "patpaint", {}, "FFFF00FF FFFFFFFF"),
    ("the truth table of 0xE2, read from its lowest bit: 0 1 0 0 0 1 1 1", "byNumber", {"code": 0xE2},
     "00FF0000 00FFFFFF"),
]


def check_by_hand():
    a, b, c = (hand(GREY8, 8, 1, x) for x in (PPP, SSS, DDD))
    for name, operation, params, want in RASTER_BY_HAND:
        assert raster(c, b, a, operation, **params).pixels == bytes.fromhex(want), name
    # A mask cuts a hole, and the sprite comes into it: 2 × 1 at 1, 0 of three pixels
    under, mask, sprite = hand(RGB8, 3, 1, "112233 445566 778899"), hand(GREY1, 2, 1, "40"), \
        hand(RGB8, 2, 1, "0A0B0C 000000")
    hole = raster(under, mask, operation="srcand", left=1)
    assert hole.value == hand(RGBA8, 3, 1, "112233FF 000000FF 778899FF", flags=OPAQUE).value
    assert raster(hole, sprite, operation="srcpaint", left=1).pixels.hex() == "112233ff0a0b0cff778899ff"
    # Alpha: the destination's 0x40, or 0x40 XOR 0xC0
    one, other = hand(RGBA8, 1, 1, "01020340"), hand(BGRA8, 1, 1, "FFFFFFC0")
    assert raster(one, other, operation="srcinvert").pixels.hex() == "fefdfc40"
    assert raster(one, other, operation="srcinvert", alpha=True).pixels.hex() == "fefdfc80"
    # 0x7F80 stands at 7, 9 away from 0x7F89; 8 bits' 0x7F is 0x7F7F
    left, right = hand(RGBA8, 2, 2, "00000000 0A141E28 0000000A 00000000"), \
        hand(RGBA8, 2, 2, "00000000 0B121E2C 00000000 00000000")
    got = compare(left, right)
    assert (got["same"], got["different"], got["largest"]) == (False, 2, 10)
    assert got["where"] == {"left": 0, "top": 0, "width": 2, "height": 2}
    assert got["picture"].value == hand(RGBA8, 2, 2, "000000FF 010200FF 000000FF 000000FF", flags=OPAQUE).value
    got = compare(left, right, tolerance=2, alpha=False)
    assert (got["same"], got["different"], got["largest"], got["where"]) == (True, 0, 2, None)
    got = compare(left, right, tolerance=1, alpha=False, shows="mask")
    assert got["picture"].value == hand(GREY8, 2, 2, "00FF 0000").value
    assert got["where"] == {"left": 1, "top": 0, "width": 1, "height": 1}
    got = compare(hand(GREY8, 2, 1, "7F FF"), hand(GREY16, 2, 1, "897F FFFF"))
    assert (got["different"], got["largest"], got["picture"].pixels.hex()) == (1, 10, "0a000000")
    got = histogram(hand(GREY16, 3, 1, "FF00 0001 01FF"))["grey"]
    assert [i for i, n in enumerate(got) if n] == [0, 1, 255]
    got = histogram(hand(INDEX8, 3, 1, "01 00 01", palette=p.TWO))
    assert (got["index"][:2], got["red"][5], got["red"][9], got["alpha"][2], got["grey"]) == ([1, 2], 2, 1, 2, None)


# ---- numpy and Pillow ------------------------------------------------------------------------------

def array(image):
    rows, most = image.rows()
    return numpy.array(rows, dtype="u4"), most


def check_others(pictures):
    n = 0
    for k, (name, image) in enumerate(pictures):
        px, most = array(image)
        # The codes as the minterms of three numbers, on noise under all of it
        source = v.picture(RGBA16 if most == 65535 else BGRA8, image.width, image.height, seed=500 + k)
        brush = v.picture(RGBA16 if most == 65535 else RGBA8, 3, 2, seed=600 + k)
        s, q = array(source)[0], numpy.tile(array(brush)[0], (image.height // 2 + 1, image.width // 3 + 1, 1))
        q = q[:image.height, :image.width]
        for code in range(k % 7, 256, 7):
            want = numpy.zeros_like(px)
            for row in range(8):
                if code >> row & 1:
                    want |= (q if row & 4 else ~q) & (s if row & 2 else ~s) & (px if row & 1 else ~px)
            want &= most
            got = raster(image, source, brush, "byNumber", code, alpha=True)
            if got.fmt in (RGBA8, RGBA16):
                assert (array(got)[0] == want).all(), (name, code)
                n += 1
        # Compared with the noise, and with itself where a few pixels are changed
        near = v.Image(RGBA16 if most == 65535 else RGBA8, image.width, image.height,
                       ((px + 3 * (numpy.arange(px.size).reshape(px.shape) % 11 == 0)).clip(0, most)).astype(
                           "<u2" if most == 65535 else "u1").tobytes())
        for other in (source, near):
            away = numpy.abs(px.astype("i8") - array(other)[0].astype("i8"))
            for tolerance in (0, 2, 100):
                for alpha in (True, False):
                    far = away[:, :, :4 if alpha else 3].max(2)
                    ys, xs = numpy.nonzero(far > tolerance)
                    got = compare(image, other, tolerance, alpha, "mask")
                    assert (got["different"], got["largest"]) == (len(xs), far.max()), name
                    assert got["picture"].pixels == numpy.where(far > tolerance, most, 0).astype(
                        "<u2" if most == 65535 else "u1").tobytes(), name
                    if len(xs):
                        assert tuple(got["where"].values()) == (xs.min(), ys.min(), numpy.ptp(xs) + 1, numpy.ptp(ys) + 1)
                    n += 1
        counts = histogram(image)
        for i, c in enumerate(CHANNELS):
            if counts[c]:
                assert (numpy.bincount((px[:, :, i] // (257 if most < 255 else 256 if most == 65535 else 1)).ravel(),
                                       minlength=256) == counts[c]).all(), (name, c)
                n += 1
        if most == 255:
            size = (image.width, image.height)
            mine = Pillow.frombytes("RGBA", size, px.astype("u1").tobytes())
            other = Pillow.frombytes("RGBA", size, array(near)[0].astype("u1").tobytes())
            got = compare(image, near)
            assert ImageChops.difference(mine.convert("RGB"), other.convert("RGB")).tobytes() == \
                bytes(c for i, c in enumerate(rgba_of(got["picture"])) if i % 4 != 3), name
            box = Pillow.fromarray(numpy.array(ImageChops.difference(mine, other)).max(2)).getbbox()
            w = got["where"]
            assert box == ((w["left"], w["top"], w["left"] + w["width"], w["top"] + w["height"]) if w else None), name
            bands = mine.histogram()
            for i, c in enumerate(CHANNELS):
                assert counts[c] in (None, bands[i * 256:i * 256 + 256]), name
            if counts["grey"]:
                assert counts["grey"] == bands[:256], name
            n += 1
    return n


def rgba_of(image):
    return bytes(c for row in image.rows()[0] for px in row for c in px)


# ---- Windows ---------------------------------------------------------------------------------------

def codes_pictures(size=1):
    """What the 256 codes are tried on: noise, a source inside the destination and a pattern smaller than it"""
    return (v.picture(BGRA8, 6 * size, 4 * size, seed=71), v.picture(BGRA8, 4 * size, 3 * size, seed=72),
            v.picture(BGRA8, 3, 2, seed=73))


def check_windows():
    import ctypes
    from ctypes import wintypes as w
    gdi = ctypes.WinDLL("gdi32", use_last_error=True)

    class Header(ctypes.Structure):
        _fields_ = [("size", w.DWORD), ("width", w.LONG), ("height", w.LONG), ("planes", w.WORD), ("bits", w.WORD),
                    ("compression", w.DWORD), ("image", w.DWORD), ("x", w.LONG), ("y", w.LONG), ("used", w.DWORD),
                    ("important", w.DWORD), ("colours", w.DWORD)]
    gdi.CreateCompatibleDC.restype = w.HDC
    gdi.CreateCompatibleDC.argtypes = [w.HDC]
    gdi.CreateDIBSection.restype = w.HBITMAP
    gdi.CreateDIBSection.argtypes = [w.HDC, ctypes.POINTER(Header), w.UINT, ctypes.POINTER(ctypes.c_void_p), w.HANDLE,
                                     w.DWORD]
    gdi.SelectObject.restype = w.HGDIOBJ
    gdi.SelectObject.argtypes = [w.HDC, w.HGDIOBJ]
    gdi.CreatePatternBrush.restype = w.HBRUSH
    gdi.CreatePatternBrush.argtypes = [w.HBITMAP]
    gdi.SetBrushOrgEx.argtypes = [w.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
    gdi.BitBlt.argtypes = [w.HDC, *[ctypes.c_int] * 4, w.HDC, ctypes.c_int, ctypes.c_int, w.DWORD]
    gdi.PatBlt.argtypes = [w.HDC, *[ctypes.c_int] * 4, w.DWORD]

    def section(image):
        head = Header(size=40, width=image.width, height=-image.height, planes=1, bits=32)
        bits, dc = ctypes.c_void_p(), gdi.CreateCompatibleDC(None)
        bitmap = gdi.CreateDIBSection(dc, ctypes.byref(head), 0, ctypes.byref(bits), None, 0)
        assert dc and bitmap and bits.value, "CreateDIBSection"
        ctypes.memmove(bits, image.pixels, len(image.pixels))
        return dc, bitmap, bits

    n = alphas = 0
    for size, left, top in ((1, 1, 1), (9, 13, 5)):
        destination, source, pattern = codes_pictures(size)
        dc, bitmap, bits = section(destination)
        gdi.SelectObject(dc, bitmap)
        from_dc, from_bitmap, _ = section(source)
        gdi.SelectObject(from_dc, from_bitmap)
        # A bitmap that is selected can't become a brush
        _, brush_bitmap, _ = section(pattern)
        brush = gdi.CreatePatternBrush(brush_bitmap)
        assert brush
        gdi.SelectObject(dc, brush)
        gdi.SetBrushOrgEx(dc, 0, 0, None)
        codes = [(c << 16, {"operation": "byNumber", "code": c}) for c in range(256)]
        codes += [(c, {"operation": name}) for name, c in NAMED.items()]
        for rop, params in codes:
            for with_source in (True, False):
                if not with_source and uses(rop >> 16, 2):
                    continue
                ctypes.memmove(bits, destination.pixels, len(destination.pixels))
                if with_source:
                    assert gdi.BitBlt(dc, left, top, source.width, source.height, from_dc, 0, 0, rop)
                else:
                    assert gdi.PatBlt(dc, 0, 0, destination.width, destination.height, rop)
                gdi.GdiFlush()
                drawn = v.Image(BGRA8, destination.width, destination.height,
                                ctypes.string_at(bits, len(destination.pixels)))
                mine = raster(destination, source if with_source else None, pattern, left=left, top=top, alpha=True,
                              **params)
                a, b = numpy.array(drawn.rows()[0]), numpy.array(mine.rows()[0])
                assert (a[:, :, :3] == b[:, :, :3]).all(), (hex(rop), with_source)
                alphas += bool((a == b).all())
                n += 1
    print(f"Windows: {n} pictures the same in red, green and blue; {alphas} of them in the fourth byte too")


# ---- the vectors -----------------------------------------------------------------------------------

def case_of(name, params, work, op, wired, first=None):
    """A case: `wired` are its pictures by input, `work` gives its outputs or refuses"""
    case = {"name": name, "params": params, "in": {k: v.image_in(i)["in"]["in"] for k, i in wired.items() if i},
            "types": {k: "image" for k, i in wired.items() if i}}
    try:
        got = work()
        return {**case, "out": got if isinstance(got, dict) else {"out": v.out_of(got.value)}}
    except Refused as e:
        return {**case, "error": p.refusal(e, op)}


def lying(op, port, others, params):
    out = []
    for case in v.refusals(("no bytes", "a byte missing", "format 13", "rows past the end")):
        wired = {k: v.image_in(i)["in"]["in"] for k, i in others.items()}
        out.append({**case, "name": f"{case['name']}, {port}", "params": params,
                    "in": {**wired, port: case["in"]["in"]}, "types": {k: "image" for k in (*others, port)}})
    return out


# Each depth's formats, for pictures that go together
EIGHT = (GREY8, GREY1, RGBA8, BGRA8, RGB8, BGR8, v.RGB565, v.RGB555, INDEX8)
SIXTEEN = (GREY16, GREY16BE, RGBA16)


def one_of(fmt, width, height, seed, **more):
    if fmt == INDEX8:
        more["palette"] = v.COLOURS
    return v.picture(fmt, width, height, seed=seed, **more)


def raster_cases(op):
    def one(name, destination, source=None, pattern=None, **params):
        return case_of(name, params, lambda: raster(destination, source, pattern, **params), op,
                       {"source": source, "destination": destination, "pattern": pattern})
    a, b, c = (hand(GREY8, 8, 1, x) for x in (PPP, SSS, DDD))
    out = [one(f"by hand: {name}", c, b, a, operation=operation, **params)
           for name, operation, params, _ in RASTER_BY_HAND]
    under, source, brush = codes_pictures()
    for code in range(256):
        out.append(one(f"as Windows draws it: 0x{code:02X}", under, source if uses(code, 2) else None,
                       brush if uses(code, 4) else None, operation="byNumber", code=code,
                       **({"left": 1, "top": 1} if uses(code, 2) else {})))
    for name in NAMED:
        out.append(one(f"{name.upper()}, all three wired", under, source, brush, operation=name, left=2))
        out.append(one(f"{name.upper()}, alpha too", under, source, brush, operation=name, top=1, alpha=True))
    out.append(one("the settings as they are", under, source))
    names = [*NAMED]
    for formats in (EIGHT, SIXTEEN):
        for i, first in enumerate(formats):
            for k, second in enumerate(formats):
                destination = one_of(first, 9, 5, 100 + i, row_bytes=v.packed(first, 9) + i,
                                     flags=BOTTOM_UP if (i + k) % 2 else 0)
                from_ = one_of(second, 7, 4, 200 + k, row_bytes=v.packed(second, 7) + k, flags=BOTTOM_UP if k % 2 else 0)
                third = formats[(i + 2 * k) % len(formats)]
                params = {"operation": "byNumber", "code": (37 * i + 91 * k + 6) % 256, "left": i % 3, "top": k % 2,
                          "alpha": (i + k) % 3 == 0}
                out.append(one(f"{p.NAMES[first]} under {p.NAMES[second]} with {p.NAMES[third]}: 0x{params['code']:02X}",
                               destination, from_, one_of(third, 4, 3, 300 + i + k), **params))
    for i, (name, image) in enumerate(v.pictures()):
        half = one_of(RGBA16 if deep(image) else GREY8 if i % 2 else BGR8, max(1, image.width // 2),
                      max(1, image.height // 2), 400 + i)
        out.append(one(f"{name}: SRCINVERT in its last corner", image, half, operation="srcinvert",
                       left=image.width - half.width, top=image.height - half.height))
    opaque = v.picture(RGBA8, 6, 5, seed=3, flags=OPAQUE)
    out += [one("alpha ignored under alpha", opaque, v.picture(RGBA8, 6, 5, seed=4), operation="srcand", alpha=on)
            for on in (False, True)]
    # The pattern lies as the destination does, not as the source
    for width, height in ((1, 1), (1, 3), (5, 1), (16, 16), (7, 2)):
        tile = v.picture(RGB8, width, height, seed=9)
        out.append(one(f"a pattern of {width} × {height}", v.picture(RGB8, 13, 7, seed=8), v.picture(RGB8, 9, 5, seed=7),
                       tile, operation="patpaint", left=3, top=2))
        out.append(one(f"a pattern of {width} × {height}, no source", v.picture(RGB8, 13, 7, seed=8), None, tile,
                       operation="patinvert"))
    wide = v.picture(GREY16, 3, 2, seed=5)
    out.append(one("a source the code doesn't use: only its size counts", under, wide, operation="dstinvert", left=3, top=2))
    out.append(one("a pattern the code doesn't use", under, source, wide, operation="srccopy"))
    grey = v.picture(GREY8, 6, 4, seed=6)
    out.append(one("a colour picture that isn't used leaves grey", grey, source, brush, operation="whiteness"))
    out.append(one("Left and Top without a source", grey, None, None, operation="dstinvert", left=9, top=9))
    out.append(one("refused: no source", under, operation="srcand"))
    out.append(one("refused: no source, by its number", under, pattern=brush, operation="byNumber", code=0xE2))
    out.append(one("refused: no pattern", under, source, operation="mergecopy"))
    for params in ({"left": 3}, {"top": 2}, {"left": 100_000_000, "top": 100_000_000}):
        out.append(one(f"refused: {', '.join(f'{k} {n}' for k, n in params.items())}", under, source, **params))
    out.append(one("refused: a source larger than the destination", source, under, operation="dstinvert"))
    out.append(one("refused: a source of 16 bits", under, wide))
    out.append(one("refused: a pattern of 8 bits", wide, wide, brush, operation="mergecopy"))
    out.append({**one(f"{v.SPILLED}", v.spilled(), v.picture(RGB8, 300, 400, seed=11), v.picture(GREY8, 17, 9, seed=12),
                      operation="byNumber", code=0x96, left=100, top=50), "budget": 2 * v.BUDGET})
    wrong = v.index_error()
    out.append({**wrong, "params": {"operation": "dstinvert"}, "in": {"destination": wrong["in"]["in"]},
                "types": {"destination": "image"}})
    small = v.picture(RGBA8, 2, 2, seed=1)
    out += lying(op, "destination", {"source": small}, {}) + lying(op, "source", {"destination": under}, {})
    return out + lying(op, "pattern", {"source": small, "destination": under}, {"operation": "mergecopy"})


def compare_out(got):
    return {"same": {"hex": "01" if got["same"] else "00"}, "different": {"hex": number(got["different"]).hex()},
            "largest": {"hex": number(got["largest"]).hex()}, "picture": v.out_of(got["picture"].value),
            "where": {"json": got["where"]} if got["where"] else
            {"error": {"key": "image.compare.images.errors.nothingDiffers"}}}


def touched(image, seed, many=3):
    """The picture as RGBA with a few pixels a little or far away"""
    rows, most = image.rows()
    noise, rows = v.random_bytes(many * 4, seed), [list(row) for row in rows]
    for i in range(many):
        x, y, c, d = noise[i * 4:i * 4 + 4]
        px = list(rows[y % image.height][x % image.width])
        px[c % 4] = (px[c % 4] + d + 1) % (most + 1)
        rows[y % image.height][x % image.width] = tuple(px)
    return made(rows, False, most == 65535, False)


def compare_cases(op):
    def one(name, a, b, **params):
        return case_of(name, params, lambda: compare_out(compare(a, b, **params)), op, {"a": a, "b": b})
    left = hand(RGBA8, 2, 2, "00000000 0A141E28 0000000A 00000000")
    right = hand(RGBA8, 2, 2, "00000000 0B121E2C 00000000 00000000")
    out = [one("by hand: a colour and an alpha differ", left, right),
           one("by hand: nothing by more than 2, alpha aside", left, right, tolerance=2, alpha=False),
           one("by hand: one by more than 1, as a mask", left, right, tolerance=1, alpha=False, shows="mask"),
           one("by hand: 8 bits beside 16", hand(GREY8, 2, 1, "7F FF"), hand(GREY16, 2, 1, "897F FFFF"))]
    for i, (name, image) in enumerate([*v.switched(), *v.pictures()]):
        rows, most = image.rows()
        plain = made(rows, False, most == 65535, not alpha_there(image))
        out.append(one(f"{name}: itself as RGBA", image, plain))
        near = touched(image, 700 + i)
        out.append(one(f"{name}: a few pixels changed", image, near))
        params = {"tolerance": (0, 40, 128)[i % 3] * (257 if most == 65535 else 1), "alpha": i % 2 == 0, "shows": "mask"}
        out.append(one(f"{name}: a mask", near, image, **params))
    every = [*EIGHT, *SIXTEEN]
    for i, first in enumerate(every):
        for k, second in enumerate(every):
            params = {"alpha": (i + k) % 2 == 0, "shows": ("difference", "mask")[k % 2], "tolerance": i * k * 3}
            out.append(one(f"noise: {p.NAMES[first]} beside {p.NAMES[second]}", one_of(first, 5, 3, 20 + i),
                           one_of(second, 5, 3, 40 + k), **params))
    # Every value of 8 bits is its double byte in 16
    ramp = hand(GREY8, 256, 1, bytes(range(256)).hex())
    out.append(one("v × 257", ramp, hand(GREY16BE, 256, 1, bytes(b for n in range(256) for b in (n, n)).hex())))
    out.append(one("a tolerance the difference reaches", ramp, hand(GREY8, 256, 1, bytes(256).hex()), tolerance=255))
    out.append(one("a tolerance one under it", ramp, hand(GREY8, 256, 1, bytes(256).hex()), tolerance=254))
    out.append(one("the largest tolerance", hand(GREY16, 1, 1, "0000"), hand(GREY16, 1, 1, "FFFF"), tolerance=65535))
    out.append(one("one under the largest", hand(GREY16, 1, 1, "0000"), hand(GREY16, 1, 1, "FFFF"), tolerance=65534))
    for i, (x, y) in enumerate(((0, 0), (8, 0), (0, 5), (8, 5), (4, 3))):
        image = v.picture(RGB8, 9, 6, seed=50)
        rows = [list(r) for r in image.rows()[0]]
        rows[y][x] = (rows[y][x][0] ^ 1, *rows[y][x][1:])
        out.append(one(f"one pixel, at {x}, {y}", image, made(rows, False, False, True), shows=("difference", "mask")[i % 2]))
    out.append(one("refused: another width", v.picture(GREY8, 3, 2), v.picture(RGB8, 4, 2)))
    out.append(one("refused: another height", v.picture(GREY8, 3, 2), v.picture(GREY8, 3, 1)))
    out.append(one("refused: the same number of pixels", v.picture(GREY8, 3, 2), v.picture(GREY8, 2, 3)))
    big = v.spilled()
    out.append({**one(v.SPILLED, big, v.picture(RGB8, 500, 600, seed=13)), "budget": 2 * v.BUDGET})
    wrong = v.index_error()
    out.append({**wrong, "params": {}, "in": {"a": v.image_in(v.picture(GREY8, 3, 3))["in"]["in"], "b": wrong["in"]["in"]},
                "types": {"a": "image", "b": "image"}})
    small = v.picture(RGBA8, 2, 2, seed=1)
    return out + lying(op, "a", {"b": small}, {}) + lying(op, "b", {"a": small}, {})


def histogram_cases(op):
    why = {"alpha": "noAlpha", "grey": "notGrey", "index": "noPalette"}

    def one(name, image):
        got = histogram(image)
        out = {c: {"list": {"type": "number", "ints": " ".join(map(str, n))}} if n else
               {"error": {"key": f"{op}.errors.{why[c]}", "values": {}}}
               for c, n in got.items()}
        return {"name": name, "params": {}, **v.image_in(image), "out": out}
    out = [one("by hand: the upper byte of 16 bits", hand(GREY16, 3, 1, "FF00 0001 01FF")),
           one("by hand: a palette", hand(INDEX8, 3, 1, "01 00 01", palette=p.TWO))]
    seen = {}
    for name, image in [*v.switched(), *v.pictures()]:
        seen[name] = image
    # A few of each format: a case has up to six lists of 256
    for i, (name, image) in enumerate(seen.items()):
        if i % 3 == 0 or image.fmt in (INDEX8, RGBA16) or image.before:
            out.append(one(name, image))
    # Two colours of a palette with the same red are counted together
    out.append(one("colours that share values", v.Image(INDEX8, 4, 1, bytes([0, 1, 2, 2]),
                                                        palette=[(7, 1, 2, 3), (7, 1, 9, 3), (8, 1, 2, 0)])))
    # Six lists are written at once, each into a chunk of 1 MiB
    out.append({**one(v.SPILLED, v.spilled()), "budget": 2 * v.BUDGET})
    return out + [{**v.index_error(), "params": {}}] + p.lying(op)


# ---- the examples ----------------------------------------------------------------------------------

BACK = bytes(c for y in range(8) for x in range(8) for c in (40 + 20 * y, 90, 200 - 15 * x))
# 1 where the background stays, and the sprite in the rest
MASK = "FF C3 81 81 81 81 C3 FF"


def sprite():
    keep = "".join(f"{b:08b}" for b in bytes.fromhex(MASK))
    return bytes(c for i, k in enumerate(keep) for c in ((0, 0, 0) if k == "1" else (255, 220 - 8 * (i // 8), 40)))


def examples():
    make, op, node = "image.raw.make", v.op_node, v.input_node

    def ex(name, nodes, wires, node_, port, value):
        out = v.example(name, nodes, wires, node_, port, b"")
        out["steps"][0]["expect"]["out"] = {"text": value} if isinstance(value, str) else {"hex": bytes(value).hex()}
        if isinstance(value, list):
            out["steps"][0]["expect"] = {"outcome": "value", "list": {"type": "number", "items": [
                {"hex": number(n).hex()} for n in value]}}
        return out
    back, mask, ball = hand(RGB8, 8, 8, BACK.hex()), hand(GREY1, 8, 8, MASK), hand(RGB8, 8, 8, sprite().hex())
    hole = raster(back, mask, operation="srcand")
    whole = raster(hole, ball, operation="srcpaint")
    grounds = {"back": node(BACK.hex()), "mask": node(MASK), "under": op(make, format="rgb", width=8),
               "shape": op(make, format="grey1", width=8), "cut": op("image.combine.raster", operation="srcand")}
    to_cut = [("back.out", "under.in"), ("mask.out", "shape.in"), ("under.image", "cut.destination"),
              ("shape.image", "cut.source")]
    white, dots = hand(GREY8, 2, 1, "FF 00"), hand(GREY8, 4, 2, "00 40 80 C0 C0 80 40 00")
    other = hand(GREY8, 4, 2, "00 40 80 C0 C0 90 40 00")
    lighter = hand(GREY8, 4, 2, "01 41 82 C2 C1 81 42 02")
    eight = hand(GREY8, 4, 2, "80 00 40 80 FF 80 40 00")
    tones = hand(GREY8, 4, 2, "10 11 12 13 14 15 16 17")
    even = raster(tones, hand(GREY8, 4, 2, "FE" * 8), operation="srcand")
    assert even.pixels.hex() == "1010121214141616"
    differ = compare(dots, other)
    # The sun stands still from the third frame to the fourth
    animation, frames = p.sunrise([2, 3, 4, 4, 6, 7])
    changed = [compare(a, b)["different"] for a, b in zip(frames, frames[1:])]
    assert [n == 0 for n in changed] == [False, False, True, False, False]

    def grey(width):
        return op(make, format="grey8", width=width)
    pair = [("a.out", "first.in"), ("b.out", "second.in"), ("first.image", "compare.a"), ("second.image", "compare.b")]
    return {
        "raster-operation": [
            ex("cut-hole", grounds, to_cut, "cut", "out", hole.value),
            ex("paint-sprite", {**grounds, "ball": node(sprite().hex()), "sprite": op(make, format="rgb", width=8),
                                "paint": op("image.combine.raster", operation="srcpaint")},
               [*to_cut, ("ball.out", "sprite.in"), ("cut.out", "paint.destination"), ("sprite.image", "paint.source")],
               "paint", "out", whole.value),
            ex("by-number", {"data": node(dots.pixels.hex()), "stripes": node("FF00"), "image": grey(4), "pattern": grey(2),
                             "invert": op("image.combine.raster", operation="byNumber", code=0x5A)},
               [("data.out", "image.in"), ("stripes.out", "pattern.in"), ("image.image", "invert.destination"),
                ("pattern.image", "invert.pattern")], "invert", "out",
               raster(dots, None, white, "byNumber", 0x5A).value),
        ],
        "compare-images": [
            ex("one-pixel", {"a": node(dots.pixels.hex()), "b": node(other.pixels.hex()), "first": grey(4), "second": grey(4),
                             "compare": op("image.compare.images"), "json": op("format.json.format")},
               [*pair, ("compare.where", "json.in")], "json", "out",
               json.dumps(differ["where"], indent=2)),
            ex("tolerance", {"a": node(dots.pixels.hex()), "b": node(lighter.pixels.hex()), "first": grey(4),
                             "second": grey(4), "compare": op("image.compare.images", tolerance=2)}, pair,
               "compare", "same", bytes([compare(dots, lighter, 2)["same"]])),
            ex("frames", {"file": node(animation.hex()), "decode": op("image.file.decode"),
                          "before": op("list.shape.slice", toEnd=False, end=-1), "after": op("list.shape.slice", start=1),
                          "compare": op("image.compare.images")},
               [("file.out", "decode.in"), ("decode.all", "before.in"), ("decode.all", "after.in"),
                ("before.out", "compare.a"), ("after.out", "compare.b")], "compare", "different", changed),
        ],
        "histogram": [
            ex("grey-values", {"data": node(eight.pixels.hex()), "image": grey(4), "counts": op("image.analyse.histogram"),
                               "item": op("list.shape.item-at", index=128)},
               [("data.out", "image.in"), ("image.image", "counts.in"), ("counts.grey", "item.in")], "item", "out",
               number(3)),
            ex("written-over", {"data": node(even.pixels.hex()), "image": grey(4), "counts": op("image.analyse.histogram"),
                                "part": op("list.shape.slice", start=16, toEnd=False, end=24)},
               [("data.out", "image.in"), ("image.image", "counts.in"), ("counts.grey", "part.in")], "part", "out", histogram(even)["grey"][16:24]),
        ],
    }


# ---- the files -------------------------------------------------------------------------------------

def scenario():
    """A sprite drawn with its mask in two steps, and compared with the picture it should be; then moved
    by a wire, and what its mask covers taken out by Where"""
    op, node = v.op_node, v.input_node
    back, mask = v.picture(RGB8, 6, 5, seed=81), hand(GREY1, 3, 2, "40 A0")
    ball = hand(RGB8, 3, 2, "FF0000 000000 00FF00 000000 0000FF 000000")

    def drawn(left, top):
        return raster(raster(back, mask, operation="srcand", left=left, top=top), ball, operation="srcpaint", left=left,
                      top=top)
    capture = drawn(2, 1)
    moved = compare(capture, drawn(3, 1))
    assert not moved["same"]

    def value(name, at, port, want):
        return {"name": name, "request": {"node": at, "port": port},
                "expect": {"outcome": "value", "out": {"hex": want if isinstance(want, str) else want.hex()}}}
    box = moved["where"]
    part = p.crop(moved["picture"], **box)
    return {
        "source": "made: BitBlt with a mask in two steps, compared with the picture it gives; then drawn one pixel "
                  "further by a wire. The values are " + SOURCE + "'s",
        "graph": {"nodes": {
            "back": node(back.pixels.hex()), "mask": node("40a0"), "ball": node(ball.pixels.hex()),
            "right": node(capture.pixels.hex()), "left": {"type": "input", "value": {"hex": v.number(2), "valueType": "number"}},
            "under": op("image.raw.make", format="rgb", width=6), "shape": op("image.raw.make", format="grey1", width=3),
            "sprite": op("image.raw.make", format="rgb", width=3), "capture": op("image.raw.make", format="rgba", width=6),
            "cut": op("image.combine.raster", operation="srcand", top=1),
            "paint": op("image.combine.raster", operation="srcpaint", top=1), "compare": op("image.compare.images"),
            "not": op("math.logic.not"),
            **{k: op("record.path.number", path=f"$.{k}") for k in ("top", "width", "height")},
            "start": op("record.path.number", path="$.left"), "part": op("image.area.crop"),
        }, "wires": [{"from": a, "to": b} for a, b in (
            ("back.out", "under.in"), ("mask.out", "shape.in"), ("ball.out", "sprite.in"), ("right.out", "capture.in"),
            ("under.image", "cut.destination"), ("shape.image", "cut.source"), ("left.out", "cut.left"),
            ("cut.out", "paint.destination"), ("sprite.image", "paint.source"), ("left.out", "paint.left"),
            ("paint.out", "compare.a"), ("capture.image", "compare.b"), ("compare.same", "not.a"),
            ("compare.picture", "part.in"), *((f"compare.where", f"{k}.in") for k in ("start", "top", "width", "height")),
            ("start.out", "part.left"), *((f"{k}.out", f"part.{k}") for k in ("top", "width", "height")))]},
        "steps": [
            value("the sprite on its background", "paint", "out", capture.value),
            value("no pixel differs from the capture", "compare", "different", number(0)),
            value("Same goes into Not", "not", "out", "00"),
            {"name": "nothing differs, so nothing is cut out", "request": {"node": "part"},
             "expect": {"outcome": "error", "error": "image.compare.images.errors.nothingDiffers", "errorNode": "compare"}},
            {"name": "one pixel further", "edit": {"setInput": {"node": "left", "value": {"hex": v.number(3), "valueType": "number"}}}},
            value("some pixels differ", "compare", "different", number(moved["different"])),
            value("and now it is true", "not", "out", "01"),
            value("the part around them", "part", "out", part.value),
        ],
    }


OPS = {"raster-operation": ("image.combine.raster", raster_cases),
       "compare-images": ("image.compare.images", compare_cases),
       "histogram": ("image.analyse.histogram", histogram_cases)}


def files():
    made_by = f"python -B {SOURCE} --write"
    also = {"raster-operation": " and, for the 256 codes and the 15 names, what Windows' BitBlt and PatBlt draw (--windows)"}
    out = {}
    for folder, (op, cases) in OPS.items():
        out[f"image/{folder}/vectors/{folder}.json"] = {
            "source": f"pixels worked out by hand, and the independent model in {SOURCE}, which gives what numpy and "
                      f"Pillow give{also.get(folder, '')}", "made": made_by, "cases": cases(op)}
    for folder, items in examples().items():
        out[f"image/{folder}/examples.json"] = {"$schema": "../../examples.schema.json", "examples": items}
    out["graphs/compare-pictures.json"] = scenario()
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    for name in ("--check", "--write", "--windows"):
        mode.add_argument(name, action="store_true")
    args = parser.parse_args()
    v.check_by_hand()
    check_by_hand()
    if args.windows:
        return check_windows()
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
