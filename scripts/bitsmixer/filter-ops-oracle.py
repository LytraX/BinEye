#!/usr/bin/env python3
"""The oracle of the ops that work out new values for a picture's pixels: Premultiply alpha.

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
import struct

import numpy
from PIL import Image as Pillow

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


p = load("picture-ops-oracle")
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


# ---- the files ---------------------------------------------------------------------------------------

OPS = {"premultiply": ("image.alpha.premultiply", alpha_cases, alpha_examples)}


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
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    for name in ("--check", "--write"):
        mode.add_argument(name, action="store_true")
    args = parser.parse_args()
    v.check_by_hand()
    check_alpha()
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
