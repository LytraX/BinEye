#!/usr/bin/env python3
"""The oracle of the ops that work out new values for a picture's pixels: Premultiply alpha
and Convolve.

  python -B scripts/bitsmixer/filter-ops-oracle.py --check    the hand-made rows, the models against
                                                              numpy and Pillow, then the files
  python -B scripts/bitsmixer/filter-ops-oracle.py --write    writes the vectors and examples

Nothing is taken from the engine. The models are written from the rules in the ops' texts, in whole
numbers and fractions; pictures and their values are image-oracle.py's.
"""

import argparse
from fractions import Fraction
import importlib.util
import json
from math import floor
from pathlib import Path
import re
import struct

import numpy
from PIL import Image as Pillow, ImageFilter

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


p = load("picture-ops-oracle")
formats = load("formats-oracle")
v = p.v
SOURCE = "scripts/bitsmixer/filter-ops-oracle.py"
v.SOURCE = SOURCE
GREY8, GREY16, RGBA8, RGBA16, INDEX8, BGRA8, RGB8 = v.GREY8, v.GREY16, v.RGBA8, v.RGBA16, v.INDEX8, v.BGRA8, v.RGB8
OPAQUE, BOTTOM_UP = v.OPAQUE, v.BOTTOM_UP
Refused, hand = p.Refused, p.hand


def nearest(value):
    """Halves up"""
    return floor(value + Fraction(1, 2))


# ---- Premultiply alpha ------------------------------------------------------------------------------

def one_pixel(px, most, direction):
    """The pixel, and whether a value of it is lost"""
    *colour, a = px
    if direction == "multiply":
        return (*(nearest(Fraction(c * a, most)) for c in colour), a), a == 0 and any(colour)
    return (*(min(most, nearest(Fraction(c * most, a))) if a else 0 for c in colour), a), any(c > a for c in colour)


def premultiply(image, direction="multiply"):
    """The picture, and how many of its pixels lost a value"""
    alpha = p.alpha_there(image) and (image.fmt != INDEX8 or any(c[3] != 255 for c in image.palette))
    if not alpha:
        return image, 0
    if image.fmt == INDEX8:
        made = [one_pixel(c, 255, direction) for c in image.palette]
        rows = p.indexes(image)
        out = v.Image(INDEX8, image.width, image.height, b"".join(rows), palette=[c for c, _ in made])
        return out, sum(made[n][1] for row in rows for n in row)
    rows, most = image.rows()
    made = [[one_pixel(px, most, direction) for px in row] for row in rows]
    order = (2, 1, 0, 3) if image.fmt == BGRA8 else (0, 1, 2, 3)
    data = b"".join(struct.pack("<4H" if most == 65535 else "4B", *(px[i] for i in order)) for row in made for px, _ in row)
    return v.Image(image.fmt, image.width, image.height, data), sum(lost for row in made for _, lost in row)


# 200 × 128 / 255 is 100.4, 100 × 128 / 255 is 50.2 and 50 × 128 / 255 is 25.1
ALPHA_BY_HAND = [
    ("half alpha, and a colour under alpha 0", hand(RGBA8, 2, 1, "C8643280 FF000000"), "multiply", "64321980 00000000", 1),
    # 100 × 255 / 128 is 199.2, 50 × 255 / 128 is 99.6 and 25 × 255 / 128 is 49.8
    ("back again", hand(RGBA8, 2, 1, "64321980 00000000"), "divide", "C7643280 00000000", 0),
    ("alpha 1: only from 128 on is anything left", hand(RGBA8, 1, 1, "7F80FF01"), "multiply", "00010101", 0),
    # 128 × 254 / 255 is 127.498
    ("alpha 254 and 255", hand(RGBA8, 2, 1, "FF8001FE FF8001FF"), "multiply", "FE7F01FE FF8001FF", 0),
    ("a colour above its alpha is cut at 255", hand(RGBA8, 1, 1, "80403240"), "divide", "FFFFC740", 1),
    ("divided by alpha 0", hand(RGBA8, 1, 1, "01000000"), "divide", "00000000", 1),
    ("blue first stays first", hand(BGRA8, 1, 1, "FF000080"), "multiply", "80000080", 0),
    # 65535 × 32768 / 65535 is 32768, and 1 × 32768 / 65535 is 0.50001
    ("16 bits", hand(RGBA16, 1, 1, "FFFF 0100 0000 0080"), "multiply", "0080 0100 0000 0080", 0),
]


def alpha_cases(op):
    def case(name, image, direction="multiply"):
        out, lost = premultiply(image, direction)
        return {"name": name, "params": {"direction": direction}, **v.image_in(image),
                "out": {"out": v.out_of(out.value), "facts": {"text": f'{{"lost":{lost}}}'}}}
    out = []
    for name, image, direction, want, lost in ALPHA_BY_HAND:
        got = premultiply(image, direction)
        assert (got[0].pixels, got[1]) == (bytes.fromhex(want), lost), name
        out.append(case(f"by hand: {name}", image, direction))
    for name, image in v.pictures():
        out += [case(f"{name}: {way}", image, way) for way in ("multiply", "divide")]
    # Every colour with the alphas where a rounding goes wrong first
    for a in (0, 1, 2, 127, 128, 254, 255):
        image = v.Image(RGBA8, 256, 1, bytes(c for n in range(256) for c in (n, 255 - n, n // 2, a)))
        out += [case(f"every colour with alpha {a}: {way}", image, way) for way in ("multiply", "divide")]
    for a in (0, 1, 2, 32767, 32768, 65534, 65535):
        row = [(n * 1024 + k) for n in range(64) for k in (0, 1023)]
        image = v.Image(RGBA16, 128, 1, b"".join(struct.pack("<4H", c, 65535 - c, c // 2, a) for c in row))
        out += [case(f"16 bits with alpha {a}: {way}", image, way) for way in ("multiply", "divide")]
    for way in ("multiply", "divide"):
        big = v.picture(BGRA8, 500, 600, 16001, flags=BOTTOM_UP)
        out.append({**case(f"{v.SPILLED}: {way}", big, way), "budget": 2 * v.BUDGET})
    left = case("passes, without what Make image left out", v.Image(RGB8, 2, 1, bytes(6)))
    out.append({**left, **v.image_in(v.Image(RGB8, 2, 1, bytes(6), left_out=5))})
    return out + [{**v.index_error(), "params": {}}] + p.lying(op)


def check_alpha():
    """All 65,536 pairs of colour and alpha: numpy, and what Pillow makes of them"""
    c, a = numpy.meshgrid(numpy.arange(256), numpy.arange(256))
    ours = numpy.array([[one_pixel((x, 0, 0, y), 255, "multiply")[0][0] for x in range(256)] for y in range(256)])
    assert (ours == numpy.floor(c * a / 255 + 0.5)).all()
    back = numpy.array([[one_pixel((x, 0, 0, y), 255, "divide")[0][0] for x in range(256)] for y in range(256)])
    with numpy.errstate(divide="ignore", invalid="ignore"):
        assert (back == numpy.where(a > 0, numpy.minimum(255, numpy.floor(c * 255 / a + 0.5)), 0)).all()
    pixels = numpy.dstack([c, c, c, a]).astype("u1")
    pillow = numpy.asarray(Pillow.fromarray(pixels, "RGBA").convert("RGBa"))[:, :, 0].astype(int)
    assert (ours == pillow).all()
    other = numpy.asarray(Pillow.fromarray(pixels, "RGBa").convert("RGBA"))[:, :, 0].astype(int)
    apart = (other != back) & (a > 0)
    print(f"Premultiply alpha: 65,536 pairs the same with numpy both ways, and with Pillow's RGBa for Multiply. Pillow's "
          f"way back cuts the fraction off: {int(apart.sum())} pairs differ, by {int(abs(other - back)[apart].max())}")


# ---- Convolve ----------------------------------------------------------------------------------------

KERNELS = {
    "sharpen": "0 -1 0\n-1 5 -1\n0 -1 0", "box": "1 1 1\n1 1 1\n1 1 1", "gaussian3": "1 2 1\n2 4 2\n1 2 1",
    "gaussian5": "1 4 6 4 1\n4 16 24 16 4\n6 24 36 24 6\n4 16 24 16 4\n1 4 6 4 1", "laplacian": "0 1 0\n1 -4 1\n0 1 0",
    "sobelAcross": "-1 0 1\n-2 0 2\n-1 0 1", "sobelDown": "-1 -2 -1\n0 0 0\n1 2 1", "emboss": "-2 -1 0\n-1 1 1\n0 1 2",
}


def read_kernel(text):
    rows = []
    for line in text.split("\n"):
        numbers = []
        for word in line.replace(",", " ").split():
            # The error quotes at most 24 bytes of it, whole characters
            start = word.encode()[:24].decode(errors="ignore")
            at = {"row": len(rows) + 1, "number": len(numbers) + 1, "text": start + "…" * (start != word)}
            if not re.fullmatch(r"[+-]?[0-9]+", word):
                raise Refused("notNumber", **at)
            if abs(int(word)) > 65535:
                raise Refused("tooFar", **at)
            numbers.append(int(word))
        if not numbers:
            continue
        rows.append(numbers)
        if len(numbers) != len(rows[0]):
            raise Refused("uneven", row=len(rows), count=len(numbers), first=len(rows[0]))
    if not rows:
        raise Refused("noKernel")
    w, h = len(rows[0]), len(rows)
    if not all(n % 2 and n <= 15 for n in (w, h)):
        raise Refused("size", width=w, height=h)
    return rows


def beside(i, n, edges):
    """The pixel that stands for number i of n; None is black. Walked a step at a time: outside, back in"""
    if edges == "black" and not 0 <= i < n:
        return None
    while not 0 <= i < n:
        if edges == "repeat":
            i += 1 if i < 0 else -1
        elif edges == "wrap":
            i += n if i < 0 else -n
        else:
            i = 0 if n == 1 else -i if i < 0 else 2 * (n - 1) - i
    return i


def convolve(image, kernel="sharpen", weights=KERNELS["sharpen"], divisor="auto", by=1, offset=0, edges="repeat",
             alpha=False):
    table = read_kernel(weights if kernel == "own" else KERNELS[kernel])
    total = sum(map(sum, table))
    d = by if divisor == "fixed" else total or 1
    if not d:
        raise Refused("noDivisor")
    rows, most = image.rows()
    clear = p.alpha_there(image) and (image.fmt != INDEX8 or any(c[3] != 255 for c in image.palette))
    grey = image.fmt in p.GREYS
    changed = 1 if grey else 4 if alpha and clear else 3
    w, h, right, down = image.width, image.height, len(table[0]) // 2, len(table) // 2
    columns = [[beside(x + i - right, w, edges) for i in range(len(table[0]))] for x in range(w)]
    out = []
    for y in range(h):
        lines = [beside(y + j - down, h, edges) for j in range(len(table))]
        seen = [(rows[line], [(i, n) for i, n in enumerate(weight) if n]) for line, weight in zip(lines, table)
                if line is not None]
        for x in range(w):
            px = list(rows[y][x])
            for c in range(changed):
                total = sum(n * row[columns[x][i]][c] for row, weight in seen for i, n in weight
                            if columns[x][i] is not None)
                # The nearest whole number of total / d, halves up: the floor of it and a half
                px[c] = max(0, min(most, (2 * total * (1 if d > 0 else -1) + abs(d)) // (2 * abs(d)) + offset))
            out.append(px[0] if grey else px)
    word = "H" if most == 65535 else "B"
    if grey:
        return v.Image(GREY16 if most == 65535 else GREY8, w, h, struct.pack(f"<{len(out)}{word}", *out))
    return v.Image(RGBA16 if most == 65535 else RGBA8, w, h,
                   b"".join(struct.pack(f"<4{word}", *px) for px in out), flags=0 if clear else OPAQUE)


DOT = hand(GREY8, 3, 3, "64 64 64 64 82 64 64 64 64")
ROW = hand(GREY8, 4, 1, "0A 14 28 50")
CONVOLVE_BY_HAND = [
    # 5 × 130 - 400 = 250; beside it 500 - 300 - 130 = 70; a corner has no dot beside it: 500 - 400 = 100
    ("a dot sharpened", DOT, {}, "64 46 64 46 FA 46 64 46 64"),
    # Eight times 100 and once 130 are 930 / 9 = 103.3; it's in every pixel's reach
    ("a dot in a box", DOT, {"kernel": "box"}, "67 67 67 67 67 67 67 67 67"),
    # 10 20 40 80 with 1 0 0: each becomes its left neighbour, so the kernel isn't turned round
    ("not turned round", ROW, {"kernel": "own", "weights": "1 0 0"}, "0A 0A 14 28"),
    ("mirror: the outermost isn't there twice", ROW, {"kernel": "own", "weights": "1 0 0", "edges": "mirror"},
     "14 0A 14 28"),
    ("wrap", ROW, {"kernel": "own", "weights": "1 0 0", "edges": "wrap"}, "50 0A 14 28"),
    ("black", ROW, {"kernel": "own", "weights": "1 0 0", "edges": "black"}, "00 0A 14 28"),
    # 5 / 2 is 2.5, so 3; -5 / 2 is -2.5, so -2, and 10 more are 8
    ("a half goes up", hand(GREY8, 1, 1, "05"), {"kernel": "own", "weights": "1", "divisor": "fixed", "by": 2}, "03"),
    ("a half under 0 goes up", hand(GREY8, 1, 1, "05"),
     {"kernel": "own", "weights": "-1", "divisor": "fixed", "by": 2, "offset": 10}, "08"),
    ("a divisor under 0", hand(GREY8, 1, 1, "05"),
     {"kernel": "own", "weights": "1", "divisor": "fixed", "by": -2, "offset": 10}, "08"),
    ("cut at both ends", hand(GREY8, 3, 1, "00 80 FF"),
     {"kernel": "own", "weights": "0 3 0", "divisor": "fixed", "by": 1, "offset": -200}, "00 B8 FF"),
    ("the sum is 0, so the divisor is 1", hand(GREY8, 3, 1, "0A 14 28"), {"kernel": "own", "weights": "-1 0 1"},
     "0A 1E 14"),
    ("alpha stays", hand(RGBA8, 3, 1, "00000000 1E1E1EFF 00000000"), {"kernel": "own", "weights": "1 1 1"},
     "0A0A0A00 0A0A0AFF 0A0A0A00"),
    ("alpha too", hand(RGBA8, 3, 1, "00000000 1E1E1EFF 00000000"), {"kernel": "own", "weights": "1 1 1", "alpha": True},
     "0A0A0A55 0A0A0A55 0A0A0A55"),
]
EVERY_EDGE = ("repeat", "mirror", "wrap", "black")


def noise_kernel(w, h, seed, most=9):
    data = v.random_bytes(w * h * 4, seed)
    n = [int.from_bytes(data[i:i + 4], "little") % (2 * most + 1) - most for i in range(0, len(data), 4)]
    return "\n".join(" ".join(map(str, n[y * w:y * w + w])) for y in range(h))


def convolve_cases(op):
    def case(name, image, **params):
        out = {"name": name, "params": params, **v.image_in(image)}
        try:
            return {**out, "out": {"out": v.out_of(convolve(image, **params).value)}}
        except Refused as e:
            return {**out, "error": p.refusal(e, op)}

    def own(text, **more):
        return {"kernel": "own", "weights": text, **more}
    out = []
    for name, image, params, want in CONVOLVE_BY_HAND:
        assert convolve(image, **params).pixels == bytes.fromhex(want), (name, convolve(image, **params).pixels.hex())
        out.append(case(f"by hand: {name}", image, **params))
    names = [*KERNELS]
    for i, (name, image) in enumerate([*v.pictures(), *v.switched()]):
        out.append(case(f"{i}: {name}", image, kernel=names[i % len(names)], edges=EVERY_EDGE[i // 3 % 4],
                        offset=(0, 128, -20)[i % 3], alpha=i % 2 == 1))
    small = v.picture(RGB8, 7, 6, seed=5)
    for name in names:
        out.append(case(f"kernel {name}", small, kernel=name))
        out.append(case(f"kernel {name}, as numbers", small, **own(KERNELS[name])))
        out.append(case(f"kernel {name}, 16 bits, 128 more", v.picture(RGBA16, 6, 5, seed=6), kernel=name, offset=128,
                        alpha=True))
    # Pictures smaller than the kernel: an edge stands in for pixels more than once
    for w, h in ((1, 1), (2, 1), (1, 2), (2, 2), (3, 1), (1, 3), (3, 2), (8, 3)):
        for edges in EVERY_EDGE:
            out.append(case(f"15 × 15 over {w} × {h}, {edges}", v.picture(GREY8, w, h, seed=w * 10 + h),
                            **own(noise_kernel(15, 15, w + h), edges=edges, offset=99)))
            out.append(case(f"5 × 5 over {w} × {h}, {edges}", v.picture(RGBA8, w, h, seed=w * 10 + h),
                            kernel="gaussian5", edges=edges, alpha=True))
    for w, h in ((1, 1), (3, 1), (1, 3), (15, 1), (1, 15), (7, 11), (13, 5)):
        out.append(case(f"a kernel of {w} × {h}", v.picture(RGBA8, 17, 16, seed=w), **own(noise_kernel(w, h, w * h), offset=60)))
    # Weights that no sum under 2^24 holds
    far = "\n".join(" ".join("65535" if (x + y) % 2 else "-65535" for x in range(15)) for y in range(15))
    for name, image in (("8 bits", v.picture(RGBA8, 9, 8, seed=7)), ("16 bits", v.picture(RGBA16, 9, 8, seed=7))):
        out.append(case(f"the largest weights, {name}", image, **own(far, divisor="fixed", by=1_000_003, offset=100)))
        out.append(case(f"the largest weights, all of one sign, {name}", image, **own("\n".join([" ".join(["65535"] * 15)] * 15))))
        for by in (-2 ** 31, 2 ** 31 - 1):
            out.append(case(f"divided by {by}, {name}", image, **own("65535", divisor="fixed", by=by, offset=65535 if by < 0 else 0)))
        out.append(case(f"cut at both ends, {name}", image, **own("99", divisor="fixed", by=1, offset=-6000)))
    ramp = v.Image(GREY8, 256, 1, bytes(range(256)))
    for by in (2, -2, 3, 6, 254, 255, 256, 510):
        out.append(case(f"every value by {by}", ramp, **own("1", divisor="fixed", by=by, offset=128 if by < 0 else 0)))
        out.append(case(f"every value less than 0 by {by}", ramp, **own("-1", divisor="fixed", by=by, offset=128)))
    halves = v.Image(GREY16, 512, 1, struct.pack("<512H", *(n * 128 for n in range(512))))
    for by in (256, 512, 65535):
        out.append(case(f"16 bits by {by}", halves, **own("1", divisor="fixed", by=by)))
    # One row and one column that make a kernel, and one number that keeps it from being so
    for name, text in (("a product", "2 -4 6\n0 0 0\n-3 6 -9"), ("nearly a product", "2 -4 6\n0 0 0\n-3 6 -8"),
                       ("a product after an empty row", "0 0 0\n0 2 3\n0 -4 -6"), ("only 0", "0 0 0\n0 0 0\n0 0 0"),
                       ("a row of 0 first and last", "0 0 0\n1 2 3\n0 0 0"), ("not whole times", "2 4 2\n3 6 3\n2 4 2")):
        out.append(case(f"the kernel is {name}", small, **own(text, offset=90)))
    for name, text in (("commas, tabs and ends of lines", "\r\n 1,2 , 1\r\n\r\n2\t4,,2\r\n+1 2 01,\r\n\n"),
                       ("one number", "7")):
        out.append(case(f"typed with {name}", small, **own(text)))
    for name, text in (("nothing", ""), ("only commas", " , \n,"), ("a word", "1 2 1\n2 x 2\n1 2 1"), ("a fraction", "0.5"),
                       ("two signs", "+-5"), ("a sign alone", "1 - 1"), ("another minus", "1 −1 1"),
                       ("a long word", "1 " + "é" * 30 + " 1"), ("65,536", "0 1 0\n1 65536 1\n0 1 0"),
                       ("-65536", "-65536"), ("a number with 20 digits", "9" * 20), ("a short row", "1 2 1\n2 4\n1 2 1"),
                       ("a long row", "1 2 1\n2 4 2 1\n1 2 1"), ("2 × 2", "1 1\n1 1"), ("3 × 2", "1 1 1\n1 1 1"),
                       ("17 × 1", " ".join(["1"] * 17)), ("1 × 16", "\n".join(["1"] * 16))):
        out.append(case(f"refused: {name}", small, **own(text)))
    out.append(case("refused: divided by 0", small, divisor="fixed", by=0))
    out.append(case("the numbers of another choice aren't read", small, kernel="box", weights="x"))
    out.append(case("Auto doesn't read Divide by", small, kernel="box", by=0))
    # Wider than the 65,536 pixels that are worked out at once
    wide = v.Image(v.GREY1, 65_537 + 20, 3, v.random_bytes(3 * 8195, 4))
    for edges in ("wrap", "mirror"):
        out.append(case(f"65,557 pixels a row, {edges}", wide, kernel="gaussian5", edges=edges))
    out.append({**case(v.SPILLED, v.spilled(), kernel="box"), "budget": 2 * v.BUDGET})
    return out + [{**v.index_error(), "params": {}}] + p.lying(op)


def check_convolve():
    """numpy and scipy for every kernel and edge, in whole numbers; Pillow away from the edges"""
    n = pillow_same = pillow_all = 0
    apart = 0
    pads = {"repeat": "edge", "mirror": "reflect", "wrap": "wrap", "black": "constant"}
    for seed, (fmt, w, h) in enumerate(((GREY8, 24, 19), (RGB8, 21, 23), (RGBA16, 18, 20), (GREY8, 3, 2))):
        image = v.picture(fmt, w, h, seed=seed + 40)
        rows, most = image.rows()
        px = numpy.array(rows, dtype=numpy.int64)[:, :, :3]
        for name, text in [*KERNELS.items(), *((f"noise {k}", noise_kernel(*k, 3)) for k in ((15, 15), (5, 3)))]:
            table = numpy.array(read_kernel(text))
            d = int(table.sum()) or 1
            down, right = table.shape[0] // 2, table.shape[1] // 2
            for edges, mode in pads.items():
                got = convolve(image, "own", text, edges=edges, offset=7)
                ours = numpy.array(got.rows()[0])[:, :, :3]
                padded = numpy.pad(px, ((down, down), (right, right), (0, 0)), mode=mode)
                parts = numpy.lib.stride_tricks.sliding_window_view(padded, table.shape, axis=(0, 1))
                total = (parts * table).sum(axis=(-1, -2))
                want = numpy.clip(numpy.floor_divide(2 * total * numpy.sign(d) + abs(d), 2 * abs(d)) + 7, 0, most)
                assert (ours == want).all(), (name, edges)
                n += 1
            if most == 255 and table.shape in ((3, 3), (5, 5)) and w > 5:
                # Its rows from the last one up, a fraction as a float, and rounded by its own rule
                kernel = ImageFilter.Kernel(table.shape, [int(x) for x in table[::-1].ravel()], scale=d, offset=7)
                theirs = numpy.asarray(Pillow.fromarray(px.astype("u1")).filter(kernel)).astype(int)
                inner = numpy.s_[down:-down, right:-right]
                gap = abs(theirs[inner] - ours[inner])
                apart = max(apart, int(gap.max()))
                pillow_same += int((gap == 0).sum())
                pillow_all += gap.size
    print(f"Convolve: {n} pictures the same with numpy; Pillow away from the edges: {pillow_same} of {pillow_all} values "
          f"the same, the rest {apart} apart")


# ---- the examples ------------------------------------------------------------------------------------

def shown(name, data, make, op, params, want):
    return v.example(name, {"data": v.input_node(data), "image": v.op_node("image.raw.make", **make),
                            "last": v.op_node(op, **params)},
                     [("data.out", "image.in"), ("image.image", "last.in")], "last", "out", want.value)


def alpha_examples(op):
    first, again = "C8643280 FF000000", "64321980 00000000"
    four = {"format": "rgba", "width": 2}
    out = [shown("multiply", first, four, op, {}, premultiply(hand(RGBA8, 2, 1, first))[0]),
           shown("divide", again, four, op, {"direction": "divide"}, premultiply(hand(RGBA8, 2, 1, again), "divide")[0])]
    index = hand(INDEX8, 3, 1, "00 01 00", palette=((200, 100, 50, 128), (0, 0, 0, 255)))
    want = premultiply(index)[0]
    out.append(v.example("palette", {
        "data": v.input_node("00 01 00"), "colours": v.input_node("C8643280 000000FF"),
        "image": v.op_node("image.raw.make", format="grey8", width=3), "set": v.op_node("image.palette.set"),
        "last": v.op_node(op)},
        [("data.out", "image.in"), ("image.image", "set.in"), ("colours.out", "set.palette"), ("set.image", "last.in")],
        "last", "out", want.value))
    return out


def convolve_examples(op):
    grey = {"format": "grey8", "width": 3}
    made = [shown("sharpen", "646464 648264 646464", grey, op, {}, convolve(DOT)),
            shown("own", "0A 14 28 50", {"format": "grey8", "width": 4}, op,
                  {"kernel": "own", "weights": "1 0 -1", "offset": 128}, convolve(ROW, "own", "1 0 -1", offset=128))]
    two = hand(RGBA8, 2, 1, "FF0000FF 0000FF00")
    blur = {"kernel": "own", "weights": "1 1 1", "alpha": True}
    want = premultiply(convolve(premultiply(two)[0], **blur), "divide")[0]
    assert all(px[2] == 0 for px in want.rows()[0][0])
    made.append(v.example("premultiply", {
        "data": v.input_node("FF0000FF 0000FF00"), "image": v.op_node("image.raw.make", format="rgba", width=2),
        "before": v.op_node("image.alpha.premultiply"), "last": v.op_node(op, **blur),
        "after": v.op_node("image.alpha.premultiply", direction="divide")},
        [("data.out", "image.in"), ("image.image", "before.in"), ("before.out", "last.in"), ("last.out", "after.in")],
        "after", "out", want.value))
    return made


# ---- the graph scenario ------------------------------------------------------------------------------

def scenario():
    """A list of pictures through the ops one after another, a kernel's numbers from wires, and a
    picture written in another format and read back"""
    def wire(a, b):
        return {"from": a, "to": b}

    def gives(name, node, port="out", **expect):
        return {"name": name, "request": {"node": node, "port": port}, "expect": {"outcome": "value", **expect}}
    data = ["C8643280 FF000000 010203FF 0A141EFE", "00000001 FFFFFFFF 80808080 20406080"]
    pictures = [hand(RGBA8, 2, 2, d) for d in data]
    soft = [convolve(premultiply(i)[0], "gaussian3", alpha=True) for i in pictures]
    back = [premultiply(i, "divide")[0] for i in soft]
    first = pictures[0]
    small = formats.to_bytes(first, "rgb565", "four", bottomUp=True)
    read = v.Image(v.RGB565, 2, 2, small, 4, BOTTOM_UP)
    make = {"width": 2, "format": "rgb565", "stride": "four", "bottomUp": True}

    def items(images):
        return {"list": {"type": "image", "items": [v.out_of(i.value) for i in images]}}
    return {
        "source": f"made: two pictures through Premultiply alpha, Convolve and back, one written as RGB565 and read "
                  f"again, and Convolve's divisor and offset from wires. The values are {SOURCE}'s",
        "graph": {
            "nodes": {
                "list": {"type": "input", "value": {"list": {"type": "bytes", "items": [
                    {"hex": d.replace(" ", "").lower()} for d in data]}}},
                "make": v.op_node("image.raw.make", format="rgba", width=2),
                "before": v.op_node("image.alpha.premultiply"),
                "blur": v.op_node("image.filter.convolve", kernel="gaussian3", alpha=True),
                "after": v.op_node("image.alpha.premultiply", direction="divide"),
                "one": v.op_node("list.shape.first"),
                "raw": v.op_node("image.raw.to-bytes", format="rgb565", stride="four", bottomUp=True),
                "again": v.op_node("image.raw.make", **make),
                "bmp": v.op_node("image.file.encode", format="bmp"),
                "decoded": v.op_node("image.file.decode"),
                "by": {"type": "input", "value": {"hex": v.number(3), "valueType": "number"}},
                "more": {"type": "input", "value": {"hex": v.number(20), "valueType": "number"}},
                "wired": v.op_node("image.filter.convolve", kernel="box", divisor="fixed"),
            },
            "wires": [wire("list.out", "make.in"), wire("make.image", "before.in"), wire("before.out", "blur.in"),
                      wire("blur.out", "after.in"), wire("make.image", "one.in"), wire("one.out", "raw.in"),
                      wire("raw.out", "again.in"), wire("one.out", "bmp.in"), wire("bmp.out", "decoded.in"),
                      wire("one.out", "wired.in"), wire("by.out", "wired.by"), wire("more.out", "wired.offset")],
        },
        "steps": [
            gives("each picture blurred", "blur", **items(soft), lift={"items": 2}),
            gives("and divided by its alpha again", "after", **items(back)),
            gives("two rows of a small screen's pixels", "raw", out={"hex": small.hex()}),
            gives("read with the same settings", "again", "image", out=v.out_of(read.value)),
            gives("a BMP and back: the same pixels", "decoded", "image", out=v.out_of(first.value)),
            gives("a divisor and an offset from wires", "wired",
                  out=v.out_of(convolve(first, "box", divisor="fixed", by=3, offset=20).value)),
            {"name": "a divisor of 0 comes in", "edit": {"setInput": {"node": "by", "value": {
                "hex": v.number(0), "valueType": "number"}}}},
            {"name": "is refused", "request": {"node": "wired"},
             "expect": {"outcome": "error", "error": "image.filter.convolve.errors.noDivisor"}},
        ],
    }


# ---- the files ---------------------------------------------------------------------------------------

OPS = {"premultiply": ("image.alpha.premultiply", alpha_cases, alpha_examples),
       "convolve": ("image.filter.convolve", convolve_cases, convolve_examples)}


def files():
    out = {}
    for folder, (op, cases, examples) in OPS.items():
        made = cases(op)
        names = [c["name"] for c in made]
        assert len(set(names)) == len(names), sorted(n for n in names if names.count(n) > 1)
        out[f"image/{folder}/vectors/{folder}.json"] = {
            "source": f"pixels worked out by hand, and the model in {SOURCE} in whole numbers and fractions, which gives "
                      "what numpy and Pillow give", "made": f"python -B {SOURCE} --write", "cases": made}
        out[f"image/{folder}/examples.json"] = {"$schema": "../../examples.schema.json", "examples": examples(op)}
    out["graphs/picture-filters.json"] = scenario()
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    for name in ("--check", "--write"):
        mode.add_argument(name, action="store_true")
    args = parser.parse_args()
    v.check_by_hand()
    check_alpha()
    check_convolve()
    for name, want in files().items():
        path = v.OPS / name
        text = json.dumps(want, ensure_ascii=False, indent=2) + "\n"
        if args.write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8", newline="\n")
        else:
            assert json.loads(path.read_text(encoding="utf-8")) == want, name
        if "cases" in want:
            print(f"{name}: {len(want['cases'])} cases, {len(text) >> 10} KB")


if __name__ == "__main__":
    main()
