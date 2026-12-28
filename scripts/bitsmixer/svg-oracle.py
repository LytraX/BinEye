#!/usr/bin/env python3
"""Draw SVG's oracle: each case has an SVG and, beside it, the shapes it must give, worked out by hand after
SVG 1.1 (and SVG 2 and CSS where they went on) as polygons in the picture's own pixels.

  python -B scripts/bitsmixer/svg-oracle.py --check     the vectors and the examples as written, compared
  python -B scripts/bitsmixer/svg-oracle.py --write     writes them
  python -B scripts/bitsmixer/svg-oracle.py --files <dir>
      writes each case's SVG as a file, for a browser to draw

A pixel's cover is the area of the shape in it, in fractions, so that a shape that lies on a half or a
quarter of a pixel says which value is right. Nothing is taken from the engine: the image value is
image-oracle.py's, the colours' names are Pillow's. A half goes up; a value beside a half is
refused here, for no small difference to decide a vector.
"""

import argparse
from fractions import Fraction as F
import importlib.util
import json
from math import cos, pi, sin, sqrt
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


png = load("png-oracle")
values = png.values
SOURCE = "scripts/bitsmixer/svg-oracle.py"
OP = "image.svg.draw"
FOLDER = "image/svg-draw/"

WHITE, BLACK, NOTHING = (255, 255, 255, 1), (0, 0, 0, 1), (0, 0, 0, 0)
GROUNDS = {"white": WHITE, "black": BLACK, "nothing": NOTHING}
RED, LIME, BLUE, GREY = (255, 0, 0), (0, 255, 0), (0, 0, 255), (128, 128, 128)


# ---- shapes ----------------------------------------------------------------------------------------

def rect(x, y, w, h):
    return poly((x, y), (x + w, y), (x + w, y + h), (x, y + h))


def poly(*points):
    """A convex polygon. A shape is a list of them that don't overlap"""
    return [(F(x), F(y)) for x, y in points]


def slice_(x, y, r, start, turns):
    """A slice of a circle: from `start` on by `turns`, in quarters, clockwise from the right"""
    ways = (start * pi / 2 + turns * pi / 2 * i / 64 for i in range(65))
    return poly((x, y), *((x + F(r * cos(a)), y + F(r * sin(a))) for a in ways))


def cut(points, axis, at, below):
    out = []
    for i, p in enumerate(points):
        q = points[i - 1]
        inside, before = ((v[axis] <= at) == below or v[axis] == at for v in (p, q))
        if inside != before:
            t = (at - q[axis]) / (p[axis] - q[axis])
            out.append(tuple(a + (b - a) * t for a, b in zip(q, p)))
        if inside:
            out.append(p)
    return out


def cover(shape, x, y):
    total = F(0)
    for points in shape:
        for axis, at, below in ((0, x, False), (0, x + 1, True), (1, y, False), (1, y + 1, True)):
            points = cut(points, axis, F(at), below)
        total += abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(points, points[1:] + points[:1]))) / 2
    assert 0 <= total <= 1, (shape, x, y, total)
    return total


class Paint:
    """A shape in one colour, or in what `colour(x, y)` says of a pixel's middle: (r, g, b) or with an alpha"""

    def __init__(self, shape, colour=(0, 0, 0), opacity=1):
        self.shape, self.colour, self.opacity = shape, colour, F(opacity)

    def on(self, below, x, y):
        of = self.colour(F(x) + F(1, 2), F(y) + F(1, 2)) if callable(self.colour) else self.colour
        alpha = F(of[3]) if len(of) > 3 else F(1)
        return over(below, tuple(F(v) * alpha for v in of[:3]) + (alpha,), cover(self.shape, x, y) * self.opacity)


class Group:
    def __init__(self, items, opacity=1, clip=None):
        self.items, self.opacity, self.clip = items, F(opacity), clip

    def on(self, below, x, y):
        px = tuple(F(v) for v in NOTHING)
        for item in self.items:
            px = item.on(px, x, y)
        return over(below, px, self.opacity * (cover(self.clip, x, y) if self.clip is not None else 1))


def over(below, px, k):
    """Colours times their alpha"""
    return tuple(p * k + b * (1 - px[3] * k) for p, b in zip(px, below))


def byte(v):
    """To the nearest, a half up"""
    whole = int(v + F(1, 2) + F(1, 10 ** 9))
    assert abs(v - whole) < F(47, 100) or abs(whole - v - F(1, 2)) < F(1, 10 ** 9), f"{float(v)} lies between two"
    return whole


def drawn(w, h, items, on="white"):
    out = bytearray()
    for y in range(h):
        for x in range(w):
            px = tuple(F(v) for v in GROUNDS[on])
            for item in items:
                px = item.on(px, x, y)
            out += bytes((*(byte(v / px[3]) if px[3] else 0 for v in px[:3]), byte(px[3] * 255)))
    return values.Image(values.RGBA8, w, h, bytes(out))


# ---- the cases -------------------------------------------------------------------------------------

NS = 'xmlns="http://www.w3.org/2000/svg"'
CASES = []
DECODED = []  # through Decode image


def said(facts):
    return {"text": json.dumps(facts, separators=(",", ":"))}


def case(name, svg, w, h, items, on="white", size=None, missing=None, blank=False, **facts):
    image = drawn(w, h, items, on)
    facts = {"width": w, "height": h, **({"missing": missing} if missing else {}), **({"blank": True} if blank else {})}
    size = size or max(w, h)
    CASES.append({
        "name": name, "params": {**({"size": size} if size != 1000 else {}), **({"on": on} if on != "white" else {})},
        "in": {"in": svg if isinstance(svg, dict) else {"text": svg}},
        "out": {"image": values.out_of(image.value), "facts": said({"svg": facts})}})


def svg(inside, w=8, h=8, more="", box=None):
    size = f'width="{w}" height="{h}"' if box is None else f'viewBox="{box}"'
    return f'<svg {NS} {size}{" " * bool(more)}{more}>{inside}</svg>'


def eight(name, inside, items, root="", **more):
    """8 × 8, a unit a pixel"""
    case(name, svg(inside, more=root), 8, 8, items, **more)


def refused(name, text, key, params=None, /, **more):
    given = text if isinstance(text, dict) else {"text": text}
    CASES.append({"name": name, "params": params or {}, "in": {"in": given},
                  "error": {"key": f"{OP}.errors.{key}", "values": {k: str(v) for k, v in more.items()}}})


def shape_cases():
    eight("a rectangle on whole pixels", '<rect x="1" y="2" width="5" height="3" fill="red"/>', [Paint([rect(1, 2, 5, 3)], RED)])
    eight("a rectangle on half pixels, black when nothing says a colour", '<rect x="1.5" y="2.5" width="4" height="3"/>',
          [Paint([rect(F(3, 2), F(5, 2), 4, 3)])])
    eight("a rectangle on quarters of pixels", '<rect x="1.25" y="2.75" width="3" height="1.5" fill="blue"/>',
          [Paint([rect(F(5, 4), F(11, 4), 3, F(3, 2))], BLUE)])
    eight("a line thinner than a pixel", '<path d="M0 3.25h8v.25H0z" fill="#000"/>', [Paint([rect(0, F(13, 4), 8, F(1, 4))])])
    for on in GROUNDS:
        eight(f"half of a colour, on {on}", '<rect width="5" height="8" fill="red" fill-opacity=".4"/><rect x="3" y="1.5" width="4" '
              'height="5" fill="blue" opacity="0.6"/>',
              [Paint([rect(0, 0, 5, 8)], RED, F(2, 5)), Paint([rect(3, F(3, 2), 4, 5)], BLUE, F(3, 5))], on=on)
    eight("a triangle at 45°", '<path d="M0 0L8 8H0z"/>', [Paint([poly((0, 0), (8, 8), (0, 8))])])
    eight("a triangle with a flat slope", '<path d="M0 2L8 4L0 6z" fill="red"/>', [Paint([poly((0, 2), (8, 4), (0, 6))], RED)])
    eight("a triangle with a steep slope", '<polygon points="2,0 4,8 0,8" fill="red"/>', [Paint([poly((2, 0), (4, 8), (0, 8))], RED)])
    eight("a diamond past every side", '<path d="M4-2L10 4L4 10L-2 4z" fill="blue"/>',
          [Paint([poly((4, -2), (10, 4), (4, 10), (-2, 4))], BLUE)])
    eight("a shape far past the picture", '<path d="M-1e6-1e6H1e6V4H-1e6z" fill="blue"/>', [Paint([rect(0, 0, 8, 4)], BLUE)])
    eight("nothing of what lies beside the picture", '<rect x="9" width="4" height="8"/><rect x="-5" width="4" height="8"/>'
          '<rect y="-5" width="8" height="4"/><rect y="9" width="8" height="4"/>', [], blank=True)
    eight("a polyline is filled as if it were closed", '<polyline points="1 1 7 1 7 7" fill="red"/>',
          [Paint([poly((1, 1), (7, 1), (7, 7))], RED)])
    eight("a line has nothing to fill, a rectangle without a height nothing to draw",
          '<line x2="8" y2="8" fill="red"/><rect width="5" fill="red"/><rect width="0" height="5" fill="red"/>', [], blank=True)
    square, hole, ring = rect(1, 1, 6, 6), rect(3, 3, 2, 2), [rect(1, 1, 6, 2), rect(1, 5, 6, 2), rect(1, 3, 2, 2), rect(5, 3, 2, 2)]
    same, other = "M1 1H7V7H1zM3 3H5V5H3z", "M1 1H7V7H1zM3 3V5H5V3z"
    eight("both turning one way, nonzero", f'<path d="{same}"/>', [Paint([square])])
    eight("both turning one way, evenodd", f'<path fill-rule="evenodd" d="{same}"/>', [Paint(ring)])
    eight("turning against each other, nonzero", f'<path d="{other}"/>', [Paint(ring)])
    eight("turning against each other, evenodd", f'<path fill-rule="evenodd" d="{other}"/>', [Paint(ring)])
    eight("a bow tie", '<path d="M1 1L7 7V1L1 7z" fill="blue"/>', [Paint([poly((1, 1), (4, 4), (1, 7)), poly((7, 1), (7, 7), (4, 4))], BLUE)])
    eight("two that touch in the middle of a pixel, one path", '<path d="M1 1h2.5v6h-2.5zM3.5 1h3v6h-3z"/>', [Paint([rect(1, 1, F(11, 2), 6)])])
    eight("two that touch in the middle of a pixel, two shapes", '<rect x="1" y="1" width="2.5" height="6"/><rect x="3.5" y="1" width="3" height="6"/>',
          [Paint([rect(1, 1, F(5, 2), 6)]), Paint([rect(F(7, 2), 1, 3, 6)])])


def path_cases():
    stair = [rect(1, 1, 2, 6), rect(3, 3, 2, 4), rect(5, 5, 2, 2)]
    for name, d in (("absolute", "M1 1H3V3H5V5H7V7H1Z"), ("relative", "m1 1h2v2h2v2h2v2h-6z"), ("lines without their letter", "m1 1 2 0 0 2 2 0 0 2 2 0 0 2-6 0z"),
                    ("numbers that touch", "M1 1L3 1 3,3L5 3,5 5L7 5 7 7L1 7z"), ("commas, tabs and new lines", "M 1,1\n\tH 3\r\nV 3\nH5\tV5 H7 V7 H1 Z"),
                    ("exponents and signs", "M+1e0 .1E1H30e-1V3H+5V5.0H7V7H1z")):
        eight(f"path: {name}", f'<path d="{d}"/>', [Paint(stair)])
    eight("path: 1.5.5 are two numbers", '<path d="M1.5.5h4v3h-4z"/>', [Paint([rect(F(3, 2), F(1, 2), 4, 3)])])
    eight("path: a move after a close starts where the figure did", '<path d="M1 1h3v3h-3zm4 4h2v2h-2z"/>', [Paint([rect(1, 1, 3, 3), rect(5, 5, 2, 2)])])
    eight("path: a line after a close too", '<path d="M1 1h3v3h-3zv3h-1v-3z"/>', [Paint([rect(1, 1, 3, 3), rect(0, 1, 1, 3)])])
    half = [poly((0, 0), (8, 8), (0, 8))]
    for name, d in (("a cubic curve", "M0 0C2 2 6 6 8 8H0z"), ("one that goes on smoothly", "M0 0C1 1 3 3 4 4S7 7 8 8H0z"), ("a quadratic curve", "M0 0Q4 4 8 8H0z"),
                    ("one that goes on smoothly, quadratic", "M0 0Q2 2 4 4T8 8H0z"), ("relative curves", "M0 0c1 1 3 3 4 4s3 3 4 4H0z"),
                    ("an arc without a radius", "M0 0A0 5 0 0 1 8 8H0z"), ("an arc's flags that touch", "M0 0a0 5 0 018 8H0z")):
        eight(f"path: {name} that is a line", f'<path fill="#010101" d="{d}"/>', [Paint(half, (1, 1, 1))])
    eight("path: up to where it's damaged", '<path d="M1 1h3v3h-3zM5 5h2v2h-2zL7 x"/>', [Paint([rect(1, 1, 3, 3), rect(5, 5, 2, 2)])], missing={"damaged": 1})
    eight("path: one that doesn't start with a move", '<path d="L4 4H0z"/>', [], missing={"damaged": 1}, blank=True)
    eight("a polygon with half a point", '<polygon points="1,1 7,1 7,7 1"/>', [Paint([poly((1, 1), (7, 1), (7, 7))])], missing={"damaged": 1})


def stroke_cases():
    def stroke(name, inside, shape, colour=(0, 0, 0), **more):
        eight(f"stroke: {name}", inside, [Paint(shape, colour)], **more)
    frame = [rect(1, 1, 6, 1), rect(1, 6, 6, 1), rect(1, 2, 1, 4), rect(6, 2, 1, 4)]
    stroke("a rectangle's, 1 wide", '<rect x="1.5" y="1.5" width="5" height="5" fill="none" stroke="#000"/>', frame)
    stroke("in the middle of a pixel's edge", '<path d="M0 4H8" stroke="red"/>', [rect(0, F(7, 2), 8, 1)], RED)
    eight("stroke: over its fill", '<rect x="2" y="2" width="4" height="4" fill="lime" stroke="blue" stroke-width="2"/>',
          [Paint([rect(2, 2, 4, 4)], LIME), Paint([rect(1, 1, 6, 2), rect(1, 5, 6, 2), rect(1, 3, 2, 2), rect(5, 3, 2, 2)], BLUE)])
    eight("stroke: over its fill, both in one opacity", '<rect x="2" y="2" width="4" height="4" fill="lime" stroke="blue" stroke-width="2" opacity=".4"/>',
          [Group([Paint([rect(2, 2, 4, 4)], LIME), Paint([rect(1, 1, 6, 2), rect(1, 5, 6, 2), rect(1, 3, 2, 2), rect(5, 3, 2, 2)], BLUE)], F(2, 5))])
    stroke("butt ends", '<path d="M2 4H6" stroke="#000" stroke-width="2"/>', [rect(2, 3, 4, 2)])
    stroke("square ends", '<path d="M2 4H6" stroke="#000" stroke-width="2" stroke-linecap="square"/>', [rect(1, 3, 6, 2)])
    stroke("a point with square ends", '<path d="M4 4z" stroke="#000" stroke-width="2" stroke-linecap="square"/>', [rect(3, 3, 2, 2)])
    corner = "M1 6H6V1"
    stroke("a corner, miter", f'<path d="{corner}" fill="none" stroke="#000" stroke-width="2"/>', [rect(1, 5, 6, 2), rect(5, 1, 2, 4)])
    beveled = [rect(1, 5, 5, 2), rect(5, 1, 2, 4), poly((6, 5), (7, 5), (7, 6), (6, 7))]
    stroke("a corner, bevel", f'<path d="{corner}" fill="none" stroke="#000" stroke-width="2" stroke-linejoin="bevel"/>',
           beveled)
    stroke("a miter over its limit is a bevel", f'<path d="{corner}" fill="none" stroke="#000" stroke-width="2" stroke-miterlimit="1.4"/>', beveled)
    stroke("a miter within its limit", f'<path d="{corner}" fill="none" stroke="#000" stroke-width="2" stroke-miterlimit="1.5"/>', [rect(1, 5, 6, 2), rect(5, 1, 2, 4)])
    wide = 2 * sqrt(2)
    stroke("at 45°", f'<path d="M2 2L6 6" stroke="#000" stroke-width="{wide}"/>', [poly((1, 3), (3, 1), (7, 5), (5, 7))])
    stroke("a diamond's", f'<path d="M4 1L7 4L4 7L1 4z" fill="none" stroke="red" stroke-width="{sqrt(2)}"/>',
           [poly((4, 0), (8, 4), (6, 4), (4, 2)), poly((8, 4), (4, 8), (4, 6), (6, 4)), poly((4, 8), (0, 4), (2, 4), (4, 6)), poly((0, 4), (4, 0), (4, 2), (2, 4))], RED)
    line = '<path d="M0 4H8" stroke="#000" stroke-width="2" {}/>'
    stroke("dashes", line.format('stroke-dasharray="3 1"'), [rect(0, 3, 3, 2), rect(4, 3, 3, 2)])
    stroke("dashes, an odd number of them", line.format('stroke-dasharray="1,2,1"'), [rect(0, 3, 1, 2), rect(3, 3, 1, 2), rect(5, 3, 2, 2)])
    stroke("dashes from a place on", line.format('stroke-dasharray="3 1" stroke-dashoffset="2"'), [rect(0, 3, 1, 2), rect(2, 3, 3, 2), rect(6, 3, 2, 2)])
    stroke("dashes from a place before", line.format('stroke-dasharray="3 1" stroke-dashoffset="-1.5"'), [rect(0, 3, F(1, 2), 2), rect(F(3, 2), 3, 3, 2), rect(F(11, 2), 3, F(5, 2), 2)])
    stroke("dashes with square ends", line.format('stroke-dasharray="1 3" stroke-linecap="square"'), [rect(0, 3, 2, 2), rect(3, 3, 3, 2)])
    stroke("dashes of nothing are a line", line.format('stroke-dasharray="0 0"'), [rect(0, 3, 8, 2)])
    stroke("dashes of a length that isn't its own", line.format('stroke-dasharray="25" pathLength="100"'), [rect(0, 3, 2, 2), rect(4, 3, 2, 2)])
    # Dashes that begin where the line does something: at its corners, at its end, where a closed one starts
    ways = {"butt": "", "round": ' stroke-opacity=".04"', "square": ""}
    right, down, left, up = -1, 0, 1, 2

    def dashed(name, d, dashes, **shapes):
        for cap, shape in shapes.items():
            eight(f"stroke: dashes, {name}, {cap} ends", f'<path d="{d}" fill="none" stroke="#000" stroke-width="2" stroke-dasharray="{dashes}" '
                  f'stroke-linejoin="round" stroke-linecap="{cap}"{ways[cap]}/>', [Paint(shape, opacity=F(1, 25) if cap == "round" else 1)])

    def ends(*of):
        return [slice_(x, y, 1, way, 2) for x, y, way in of]
    butt = [rect(1, 0, 2, 2), rect(4, 1, 2, 2), rect(4, 5, 2, 2)]
    dashed("one from the corner on, one up to the line's end", "M1 1H5V7", "2", butt=butt, square=[rect(0, 0, 4, 2), rect(4, 0, 2, 8)],
           round=butt + ends((1, 1, left), (3, 1, right), (5, 1, up), (5, 3, down), (5, 5, up), (5, 7, down)))
    dashed("the next would begin at the line's end", "M1 1H5V5", "2", butt=butt[:2], square=[rect(0, 0, 4, 2), rect(4, 0, 2, 4)],
           round=butt[:2] + ends((1, 1, left), (3, 1, right), (5, 1, up), (5, 3, down)))
    butt = [rect(1, 0, 2, 2), rect(4, 1, 2, 2), rect(3, 4, 2, 2), rect(0, 3, 2, 2)]
    dashed("each from a corner of a closed line on", "M1 1H5V5H1z", "2", butt=butt, square=[rect(0, 0, 4, 2), rect(4, 0, 2, 4), rect(2, 4, 4, 2), rect(0, 2, 2, 4)],
           round=butt + ends((1, 1, left), (3, 1, right), (5, 1, up), (5, 3, down), (5, 5, right), (3, 5, left), (1, 5, down), (1, 3, up)))
    butt = [rect(1, 0, 2, 2), rect(0, 1, 1, 1), rect(0, 2, 2, 1), slice_(1, 1, 1, 2, 1), rect(4, 1, 2, 2),
            rect(4, 5, 2, 1), rect(4, 6, 1, 1), slice_(5, 6, 1, 0, 1), rect(0, 5, 2, 1), rect(1, 6, 1, 1), slice_(1, 6, 1, 1, 1)]
    dashed("one up to where a closed line starts", "M1 1H5V6H1z", "2",
           round=butt + ends((3, 1, right), (1, 3, down), (5, 1, up), (5, 3, down), (5, 5, up), (4, 6, left), (2, 6, right), (1, 5, up)))
    dashed("one over a round corner", "M1 1H5V6", "6 3", round=[rect(1, 0, 4, 2), rect(5, 1, 1, 1), rect(4, 2, 2, 1), slice_(5, 1, 1, 3, 1), *ends((1, 1, left), (5, 3, down))])
    stroke("dashes, a dot where the line starts, none where it ends", line.format('stroke-dasharray="0 4" stroke-linecap="square"'), [rect(0, 3, 1, 2), rect(3, 3, 2, 2)])
    stroke("none of width 0", '<path d="M0 4H8" stroke="#000" stroke-width="0"/>', [], blank=True)
    eight("stroke: wider in one direction", '<g transform="scale(1 2)"><path d="M2 0V4" stroke="#000" stroke-width="2"/><path d="M4 3H8" stroke="red" stroke-width="1"/></g>',
          [Paint([rect(1, 0, 2, 8)]), Paint([rect(4, 5, 4, 2)], RED)])
    eight("stroke: one that isn't scaled", '<g transform="scale(2)"><path d="M0 2H4" stroke="#000" stroke-width="2" vector-effect="non-scaling-stroke"/></g>', [Paint([rect(0, 3, 8, 2)])])
    # One that keeps its width has it in pixels of the picture, whatever size the file gives itself
    kept = '<path d="M0 12H24" stroke="#000" stroke-width="3" vector-effect="non-scaling-stroke"{}/>'
    for own in ("", ' width="1em" height="1em"', ' width="24" height="24"', ' width="12"'):
        for size in (8, 24):
            y = F(size, 2) - F(3, 2)
            root = f'<svg {NS} viewBox="0 0 24 24"{own}>'
            case(f"stroke: 3 pixels wide at {size},{own or ' a viewBox alone'}", root + kept.format("") + "</svg>", size, size, [Paint([rect(0, y, size, 3)])], size=size)
            case(f"stroke: 3 pixels wide at {size}, dashes in pixels too,{own or ' a viewBox alone'}", root + kept.format(' stroke-dasharray="3 1" stroke-dashoffset="-1"') + "</svg>",
                 size, size, [Paint([rect(x, y, min(3, size - x), 3) for x in range(1, size, 4)])], size=size)


def transform_cases():
    for name, how, shape in (
            ("translate", "translate(3 1)", rect(3, 1, 4, 2)), ("translate, one number", "translate(3)", rect(3, 0, 4, 2)), ("scale", "scale(2,3)", rect(0, 0, 8, 6)),
            ("scale, one number", "scale(1.5)", rect(0, 0, 6, 3)), ("a quarter turn", "translate(5 1) rotate(90)", rect(3, 1, 2, 4)),
            ("a turn about a point", "rotate(180 4 4)", rect(4, 6, 4, 2)), ("matrix", "matrix(0 1 1 0 2 3)", rect(2, 3, 2, 4)),
            ("skewX", "skewX(45)", poly((0, 0), (4, 0), (6, 2), (2, 2))), ("skewY", "skewY(45)", poly((0, 0), (4, 4), (4, 6), (0, 2))),
            ("several, the last one first", "translate(1,1)scale(2)translate(1 0)", rect(3, 1, 8, 4)), ("mirrored", "translate(8 8) scale(-1)", rect(4, 6, 4, 2)),
            ("one that leaves nothing", "scale(0)", None)):
        eight(f"transform: {name}", f'<rect width="4" height="2" fill="blue" transform="{how}"/>', [Paint([shape], BLUE)] if shape else [], blank=not shape)
    for name, how, shape in (
            ("translate", "translate(3px, 1px)", rect(3, 1, 4, 2)), ("translateX and translateY", "translateX(2px) translateY(3px)", rect(2, 3, 4, 2)), ("scaleX", "scaleX(2)", rect(0, 0, 8, 2)),
            ("scaleY, in percent", "scaleY(150%)", rect(0, 0, 4, 3)), ("a quarter turn", "translate(5px,1px) rotate(.25turn)", rect(3, 1, 2, 4)), ("a half turn in gradians", "translate(6px,6px) rotate(200grad)", rect(2, 4, 4, 2)),
            ("skew", "skew(45deg)", poly((0, 0), (4, 0), (6, 2), (2, 2))), ("matrix", "matrix(0,1,1,0,2,3)", rect(2, 3, 2, 4)), ("in capitals", "TRANSLATE(3PX) Scale(1.5)", rect(3, 0, 6, 3)),
            ("a font's size", "translate(.25em)", rect(4, 0, 4, 2)), ("0 without a unit", "translate(0,0) rotate(0) scale(2)", rect(0, 0, 8, 4))):
        eight(f"transform in CSS: {name}", f'<rect width="4" height="2" fill="blue" style="transform:{how}"/>', [Paint([shape], BLUE)])
    for name, how in (("an angle without its unit", "rotate(30)"), ("a length without its unit", "translate(1,1)"), ("no comma", "translate(1px 1px)"), ("a part of the element", "translate(10%,0)")):
        eight(f"transform in CSS: not with {name}", f'<rect width="4" height="2" fill="blue" style="transform:{how}"/>', [Paint([rect(0, 0, 4, 2)], BLUE)], missing={"style": 1})
    eight("transform: an attribute has no units", '<rect width="4" height="2" fill="blue" transform="translate(3px)"/>', [Paint([rect(0, 0, 4, 2)], BLUE)], missing={"damaged": 1})
    eight("transform: groups in groups", '<g transform="translate(2 2)"><g transform="scale(2)"><rect x="1" width="2" height="1"/></g><rect y="4" width="2" height="2"/></g>',
          [Paint([rect(4, 2, 4, 2)]), Paint([rect(2, 6, 2, 2)])])
    d = sqrt(2)
    eight("transform: an eighth turn", f'<rect x="{-2 * d}" y="{-2 * d}" width="{4 * d}" height="{4 * d}" transform="translate(4 4) rotate(45)"/>', [Paint([poly((4, 0), (8, 4), (4, 8), (0, 4))])])


def group_cases():
    two = '<rect width="5" height="5" fill="red"/><rect x="3" y="3" width="5" height="5" fill="blue"/>'
    a, b = Paint([rect(0, 0, 5, 5)], RED), Paint([rect(3, 3, 5, 5)], BLUE)
    for on in GROUNDS:
        eight(f"a group's opacity, on {on}", f'<g opacity=".6">{two}</g>', [Group([a, b], F(3, 5))], on=on)
    eight("each one's own", f'<g fill-opacity=".6">{two}</g>', [Paint(a.shape, RED, F(3, 5)), Paint(b.shape, BLUE, F(3, 5))])
    eight("a group in a group", f'<rect width="8" height="4" fill="lime"/><g opacity=".8"><g opacity=".5">{two}</g><rect y="6" width="2" height="2"/></g>',
          [Paint([rect(0, 0, 8, 4)], LIME), Group([Group([a, b], F(1, 2)), Paint([rect(0, 6, 2, 2)])], F(4, 5))])
    eight("an opacity in percent, one over 1 and one under 0", '<rect width="4" height="4" opacity="40%"/><rect x="4" width="4" height="4" opacity="7"/><rect y="4" width="4" height="4" opacity="-1"/>',
          [Paint([rect(0, 0, 4, 4)], opacity=F(2, 5)), Paint([rect(4, 0, 4, 4)])])
    eight("display and visibility", '<g display="none"><rect width="2" height="8"/></g><g visibility="hidden"><rect x="2" width="2" height="8"/><rect x="4" width="2" height="8" visibility="visible"/></g>',
          [Paint([rect(4, 0, 2, 8)])])
    eight("definitions aren't drawn where they are", '<defs><rect width="8" height="8"/></defs><symbol><rect width="8" height="8"/></symbol><clipPath id="c"><rect width="8" height="8"/></clipPath><rect width="2" height="2"/>',
          [Paint([rect(0, 0, 2, 2)])])
    eight("a switch and an anchor", '<a href="https://example.com"><rect width="2" height="2"/></a><switch><rect x="4" width="2" height="2"/><rect x="6" width="2" height="2"/></switch>',
          [Paint([rect(0, 0, 2, 2)]), Paint([rect(4, 0, 2, 2)])])


def clip_cases():
    def clip(name, defs, inside, items, **more):
        eight(f"clip: {name}", f"<defs>{defs}</defs>{inside}", items, **more)
    full = '<rect width="8" height="8" fill="red" clip-path="url(#c)"/>'
    clip("to whole pixels", '<clipPath id="c"><rect x="2" y="1" width="3" height="5"/></clipPath>', full, [Paint([rect(2, 1, 3, 5)], RED)])
    clip("to half pixels", '<clipPath id="c"><rect x="2.5" y="1" width="3" height="5"/></clipPath>', full, [Paint([rect(F(5, 2), 1, 3, 5)], RED)])
    clip("to a diamond", '<clipPath id="c"><path d="M4 0L8 4L4 8L0 4z"/></clipPath>', full, [Paint([poly((4, 0), (8, 4), (4, 8), (0, 4))], RED)])
    clip("to two shapes", '<clipPath id="c"><rect width="3" height="3"/><rect x="2" y="2" width="4" height="4"/></clipPath>', full,
         [Paint([rect(0, 0, 3, 2), rect(0, 2, 6, 1), rect(2, 3, 4, 3)], RED)])
    clip("by its own rule", '<clipPath id="c"><path clip-rule="evenodd" d="M1 1H7V7H1zM3 3H5V5H3z"/></clipPath>', full,
         [Paint([rect(1, 1, 6, 2), rect(1, 5, 6, 2), rect(1, 3, 2, 2), rect(5, 3, 2, 2)], RED)])
    clip("a group", '<clipPath id="c"><rect x="1" y="1" width="6" height="6"/></clipPath>', '<g clip-path="url(#c)" opacity=".4"><rect width="5" height="5"/><rect x="3" y="3" width="5" height="5" fill="blue"/></g>',
         [Group([Paint([rect(1, 1, 4, 4)]), Paint([rect(3, 3, 4, 4)], BLUE)], F(2, 5))])
    clip("in a clip", '<clipPath id="c"><rect width="5" height="8"/></clipPath><clipPath id="d"><rect y="3" width="8" height="4"/></clipPath>', f'<g clip-path="url(#d)">{full}</g>', [Paint([rect(0, 3, 5, 4)], RED)])
    clip("one that is clipped itself", '<clipPath id="c" clip-path="url(#d)"><rect width="5" height="8"/></clipPath><clipPath id="d"><rect y="3" width="8" height="4"/></clipPath>', full, [Paint([rect(0, 3, 5, 4)], RED)])
    clip("in parts of the shape's own box", '<clipPath id="c" clipPathUnits="objectBoundingBox"><rect width=".5" height="1"/></clipPath>', '<rect x="2" y="2" width="4" height="4" clip-path="url(#c)"/>', [Paint([rect(2, 2, 2, 4)])])
    clip("with the shape's transform", '<clipPath id="c"><rect width="2" height="2"/></clipPath>', '<rect width="8" height="8" transform="translate(1 1) scale(2)" clip-path="url(#c)"/>', [Paint([rect(1, 1, 4, 4)])])
    clip("to nothing", '<clipPath id="c"/>', full + '<rect width="1" height="1"/>', [Paint([rect(0, 0, 1, 1)])])
    clip("to one that isn't there", "", full, [Paint([rect(0, 0, 8, 8)], RED)])
    clip("with a use in it", '<clipPath id="c"><use href="#r" x="1"/></clipPath><rect id="r" width="3" height="3"/>', full, [Paint([rect(1, 0, 3, 3)], RED)])
    clip("a stroke in it counts for nothing", '<clipPath id="c"><rect x="2" y="2" width="4" height="4" stroke="#000" stroke-width="4"/></clipPath>', full, [Paint([rect(2, 2, 4, 4)], RED)])


def use_cases():
    def use(name, inside, items, **more):
        eight(f"use: {name}", inside, items, **more)
    use("at a place", '<defs><rect id="r" width="2" height="2"/></defs><use href="#r" x="1" y="1"/><use href="#r" x="5" y="4" fill="red"/>', [Paint([rect(1, 1, 2, 2)]), Paint([rect(5, 4, 2, 2)], RED)])
    use("by xlink:href, before what it uses", '<use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#r" transform="scale(2)"/><defs><rect id="r" x="1" width="2" height="1" fill="blue"/></defs>', [Paint([rect(2, 0, 4, 2)], BLUE)])
    use("of a use of a group", '<defs><g id="g" transform="translate(1 0)"><rect width="1" height="4"/></g><use id="u" href="#g" x="2"/></defs><use href="#u" y="3"/>', [Paint([rect(3, 3, 1, 4)])])
    use("of a symbol with its own box", '<symbol id="s" viewBox="0 0 2 2"><rect width="1" height="1" fill="red"/><rect x="1" y="1" width="3" height="3"/></symbol><use href="#s" x="2" y="2" width="4" height="4"/>',
        [Paint([rect(2, 2, 2, 2)], RED), Paint([rect(4, 4, 2, 2)])])
    use("its colour comes from where it's used", '<defs><rect id="r" width="2" height="2" fill="currentColor"/></defs><g color="lime"><use href="#r"/></g><use href="#r" x="4" color="blue"/>',
        [Paint([rect(0, 0, 2, 2)], LIME), Paint([rect(4, 0, 2, 2)], BLUE)])
    use("of itself", '<g id="g"><rect width="2" height="2"/><use href="#g" x="4"/></g>', [Paint([rect(0, 0, 2, 2)])], missing={"itself": 1})
    use("of another file", '<use href="other.svg#r"/><use href="https://example.com/a.svg#r"/><rect width="2" height="2"/>', [Paint([rect(0, 0, 2, 2)])], missing={"outside": 2})
    use("of nothing", '<use href="#none"/><rect width="2" height="2"/>', [Paint([rect(0, 0, 2, 2)])])


def style_cases():
    def style(name, sheet, inside, *colours, **more):
        """Two pixels' width for each colour"""
        eight(f"style: {name}", (f"<style>{sheet}</style>" if sheet else "") + inside, [Paint([rect(2 * i, 0, 2, 8)], c) for i, c in enumerate(colours)], **more)

    def bars(*attributes):
        return "".join(f'<rect x="{2 * i}" width="2" height="8" {a}/>' for i, a in enumerate(attributes))
    style("name, class and id, the heavier one", "#i{fill:blue}.a{fill:lime}rect{fill:red}", bars("", 'class="b a"', 'class="a" id="i"'), RED, LIME, BLUE)
    style("the later of two alike", ".a{fill:red}.b{fill:blue}", bars('class="b a"'), BLUE)
    style("over attributes, under a style of its own", "rect{fill:lime}", bars('fill="red"', 'fill="red" style="fill:blue"'), LIME, BLUE)
    style("!important", "rect{fill:lime!important}", bars('style="fill:blue"', 'style="fill:blue !important"'), LIME, BLUE)
    style("in another and right in another", "g rect{fill:red}g>g>rect{fill:blue}", f'<g>{bars("")}<g><rect x="2" width="2" height="8"/></g></g>', RED, BLUE)
    style("lists, comments and white space", "/* a */ .a , .b\n{ fill : blue ; }/* { */", bars('class="a"', 'class="b"'), BLUE, BLUE)
    style("in a CDATA section, for any screen", "<![CDATA[@media screen{.a{fill:red}}@media print{.a{fill:blue}}]]>", bars('class="a"'), RED)
    style("inherited, and by name", ".r{fill:red}", f'<g class="r">{bars("", "fill=" + chr(34) + "inherit" + chr(34))}<g fill="blue"><rect x="4" width="2" height="8"/></g></g>', RED, RED, BLUE)
    # Nobody points at a picture: what depends on that matches nothing, and the rest of its list counts
    style("a list with :hover in it", ".a,.a:hover{fill:red}.b:focus-visible,.b{fill:blue}", bars('class="a"', 'class="b"'), RED, BLUE)
    style(":hover alone, and what isn't under it", "rect{fill:lime}.a:hover{fill:red}.b:not(:hover){fill:blue}.c:not(:active,.c){fill:red}", bars('class="a"', 'class="b"', 'class="c"'), LIME, BLUE, LIME)
    style("a list with ::before in it", ".a,.a::before,.a:after,.b::part(x){fill:red}", bars('class="a"'), RED)
    style("a list with one nobody knows is left out", ".a{fill:lime}.a,.a:no-such{fill:red}", bars('class="a"'), LIME, missing={"style": 1})
    style("what has another in it", "g:has(.b) .a{fill:red}g:has(.c) .a{fill:blue}", f'<g>{bars(chr(105) + "d=" + chr(34) + "x" + chr(34), "class=" + chr(34) + "a" + chr(34))}<g class="b"/></g>', (0, 0, 0), RED)
    style("media of every kind", "@media only screen{.a{fill:red}}@media(prefers-color-scheme:light){.b{fill:lime}}@media not print{.c{fill:blue}}"
          "@media screen and (prefers-color-scheme: dark){.a{fill:black}}@media print, not all{.b{fill:black}}", bars('class="a"', 'class="b"', 'class="c"'), RED, LIME, BLUE)
    style("capitals", "", bars('fill="RED" style="DISPLAY:Inline"', 'visibility="HIDDEN"', 'fill="NONE" style="FILL:Lime"', 'fill="lime" style="fill:INHERIT"'), RED, (0, 0, 0, 0), LIME, (0, 0, 0))
    style("unset", "", f'<g fill="red" opacity="1">{bars("fill=" + chr(34) + "blue" + chr(34) + " style=" + chr(34) + "fill:unset" + chr(34), "opacity=" + chr(34) + "0" + chr(34) + " style=" + chr(34) + "opacity:unset" + chr(34))}</g>', RED, RED)
    a = bars('class="a"')
    for name, tag, colour in (("for print", 'media="print"', (0, 0, 0)), ("for a screen", 'media="screen, print"', RED), ("of another language", 'type="text/less"', (0, 0, 0)), ("of CSS", 'type="Text/CSS"', RED)):
        eight(f"style: a sheet {name}", f"<style {tag}>.a{{fill:red}}</style>{a}", [Paint([rect(0, 0, 2, 8)], colour)])
    eight("style: a sheet with a comment after it", f"<style>.a{{fill:red}}<!-- a --></style>{a}", [Paint([rect(0, 0, 2, 8)], RED)])
    style("the first of its kind", "rect:first-of-type{fill:red}rect:nth-child(3){fill:blue}", bars("", ""), RED, BLUE)
    style("a value nobody can read is left out", "rect{fill:red;fill:no-colour}", bars("", 'fill="also-none"'), RED, RED, missing={"colour": 3})


def colour_cases():
    from PIL import ImageColor
    names = sorted(ImageColor.colormap)
    assert len(names) == 148
    rows, items = "", []
    for i, name in enumerate(names):
        x, y = i % 16, i // 16
        rows += f'<rect x="{x}" y="{y}" width="1" height="1" fill="{name.upper() if i % 2 else name}"/>'
        items.append(Paint([rect(x, y, 1, 1)], ImageColor.getrgb(name)))
    case("colours: all 148 names", svg(rows, 16, 10), 16, 10, items)
    ways = [("#f80", (255, 136, 0)), ("#0A141e", (10, 20, 30)), ("rgb(1,2,3)", (1, 2, 3)), ("rgb( 100% , 0% , 20% )", (255, 0, 51)), ("rgb(300,-5,7)", (255, 0, 7)),
            ("hsl(120,100%,50%)", LIME), ("hsl(240 100% 50%)", BLUE), ("hsl(0,0%,20%)", (51, 51, 51)), ("rgb(1 2 3)", (1, 2, 3)), ("#f008", (255, 0, 0, F(136, 255))),
            ("#0000ff33", (0, 0, 255, F(1, 5))), ("rgba(255,0,0,.4)", (255, 0, 0, F(2, 5))), ("rgb(0 0 255/40%)", (0, 0, 255, F(2, 5))), ("transparent", (0, 0, 0, 0))]
    case("colours: every way to write one", svg("".join(f'<rect x="{i}" width="1" height="1" fill="{c}"/>' for i, (c, _) in enumerate(ways)), 14, 1), 14, 1,
         [Paint([rect(i, 0, 1, 1)], c) for i, (_, c) in enumerate(ways)])


def gradient_cases():
    def slope(a, b, stops, how=lambda t: t):
        """From x = a to b"""
        def colour(x, y):
            t = how(F(x - a) / (b - a))
            t = min(max(t, F(0)), F(1))
            for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
                if t0 <= t < t1:
                    k = (t - t0) / (t1 - t0)
                    c0, c1 = (tuple(map(F, c)) + (F(1),) * (4 - len(c)) for c in (c0, c1))
                    alpha = c0[3] + (c1[3] - c0[3]) * k
                    return tuple(p + (q - p) * k for p, q in zip(c0[:3], c1[:3])) + (alpha,)
            return stops[0][1] if t < stops[0][0] else stops[-1][1]
        return colour
    two = '<stop stop-color="#fa0000"/><stop offset="1" stop-color="#0000fa"/>'
    ends = [(0, (250, 0, 0)), (1, (0, 0, 250))]
    full = '<rect width="8" height="8" fill="url(#g)"/>'

    def gradient(name, defs, inside, items, **more):
        eight(f"gradient: {name}", f"<defs>{defs}</defs>{inside}", items, **more)
    all_ = [rect(0, 0, 8, 8)]
    gradient("from side to side", f'<linearGradient id="g">{two}</linearGradient>', full, [Paint(all_, slope(0, 8, ends))])
    gradient("in the shape's own box", f'<linearGradient id="g">{two}</linearGradient>', '<rect x="2" y="1" width="5" height="4" fill="url(#g)"/>', [Paint([rect(2, 1, 5, 4)], slope(2, 7, ends))])
    gradient("in the drawing's units, the ends go on", f'<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="2" x2="6">{two}</linearGradient>', full, [Paint(all_, slope(2, 6, ends))])
    gradient("reflected", f'<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" x2="3" spreadMethod="reflect">{two}</linearGradient>', full, [Paint(all_, slope(0, 3, ends, lambda t: 1 - abs(t % 2 - 1)))])
    gradient("repeated", f'<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" x2="3" spreadMethod="repeat">{two}</linearGradient>', full, [Paint(all_, slope(0, 3, ends, lambda t: t % 1))])
    gradient("stops of another one, percentages and a hard edge", '<linearGradient id="s"><stop offset="25%" stop-color="red"/><stop offset=".5" stop-color="lime"/><stop offset=".5" stop-color="blue"/><stop offset=".2" stop-color="black"/>'
             '</linearGradient><linearGradient id="g" href="#s"/>', full, [Paint(all_, slope(0, 8, [(F(1, 4), RED), (F(1, 2), LIME), (F(1, 2), BLUE), (F(1, 2), (0, 0, 0))]))])
    gradient("turned", f'<linearGradient id="g" gradientTransform="rotate(90)">{two}</linearGradient>', full, [Paint(all_, lambda x, y: slope(0, 8, ends)(y, x))])
    for on in ("white", "nothing"):
        gradient(f"with an alpha, on {on}", '<linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="red" stop-opacity="0"/></linearGradient>', full, [Paint(all_, slope(0, 8, [(0, (*RED, 1)), (1, (*RED, 0))]))], on=on)
    gradient("one stop is a colour", '<linearGradient id="g"><stop offset=".3" stop-color="lime"/></linearGradient>', full, [Paint(all_, LIME)])
    gradient("no stop is nothing", '<linearGradient id="g"/>', full, [], blank=True)
    gradient("one that isn't there, and what to take then", "", '<rect width="4" height="8" fill="url(#none) blue"/><rect x="4" width="4" height="8" fill="url(#none)"/>', [Paint([rect(0, 0, 4, 8)], BLUE)])

    def round_(x, y):
        return slope(0, 4, ends)(F(sqrt(float((x - 4) ** 2 + (y - 4) ** 2))), 0)
    gradient("round", f'<radialGradient id="g">{two}</radialGradient>', full, [Paint(all_, round_)])
    # The focus on the circle's edge, at (3.2, 4): a circle through a point on its other side there is none
    def edge(x, y):
        x, y = x - F(16, 5), y - 4
        return slope(0, 1, ends)((x * x + y * y) / (F(16, 5) * x), 0) if x > 0 else (0, 0, 0, 0)
    gradient("round, its focus on its edge", f'<radialGradient id="g" cx=".6" r=".2" fx=".4">{two}</radialGradient>', full, [Paint(all_, edge)])
    gradient("mixed as light is, which isn't done", '<linearGradient id="g" color-interpolation="linearRGB"><stop stop-color="lime"/><stop offset="1" stop-color="lime"/></linearGradient>', full, [Paint(all_, LIME)], missing={"style": 1})
    gradient("in a stroke", f'<linearGradient id="g" gradientUnits="userSpaceOnUse" x2="8">{two}</linearGradient>', '<path d="M0 4H8" stroke="url(#g)" stroke-width="2"/>', [Paint([rect(0, 3, 8, 2)], slope(0, 8, ends))])


def size_cases():
    box = '<rect width="2" height="1" fill="red"/>'
    case("size: from the viewBox", svg(box, box="0 0 4 2"), 8, 4, [Paint([rect(0, 0, 4, 2)], RED)])
    case("size: the longer side is the height", svg(box, box="0 0 2 4"), 4, 8, [Paint([rect(0, 0, 4, 2)], RED)])
    case("size: a viewBox that starts elsewhere", svg(box, box="-1,-1 4,2"), 8, 4, [Paint([rect(2, 2, 4, 2)], RED)])
    case("size: smaller", svg(box, 40, 20), 4, 2, [Paint([rect(0, 0, F(1, 5), F(1, 10))], RED)])
    case("size: 1 pixel", svg('<rect width="40" height="10"/>', 40, 40), 1, 1, [Paint([rect(0, 0, 1, F(1, 4))])])
    case("size: a side of less than a pixel is one", svg('<rect width="1000" height="1"/>', 1000, 1), 8, 1, [Paint([rect(0, 0, 8, 1)])])
    for unit, wide in (("px", 96), ("in", 1), ("pt", 72), ("pc", 6), ("cm", "2.54"), ("mm", "25.4"), ("em", 6)):
        case(f"size: in {unit}", svg('<rect width="48" height="96"/>', f"{wide}{unit}", 96), 8, 8, [Paint([rect(0, 0, 4, 8)])])
    case("size: width and height in percent take the viewBox", svg(box, "100%", "100%", 'viewBox="0 0 4 2"'), 8, 4, [Paint([rect(0, 0, 4, 2)], RED)])
    case("size: a width alone, the rest from the viewBox", f'<svg {NS} width="16" viewBox="0 0 4 2">{box}</svg>', 8, 4, [Paint([rect(0, 0, 4, 2)], RED)])
    case("size: none at all is 300 × 150", f'<svg {NS}><rect width="150" height="75"/></svg>', 8, 4, [Paint([rect(0, 0, 4, 2)])])
    case("size: the attributes', not the style's", svg(box, 4, 2, 'style="width:20px;height:80px"'), 8, 4, [Paint([rect(0, 0, 4, 2)], RED)])
    case("size: the style's, when there's no other", f'<svg {NS} style="width:4px;height:2px">{box}</svg>', 8, 4, [Paint([rect(0, 0, 4, 2)], RED)])
    fit = '<rect width="2" height="2" fill="blue"/><rect x="2" y="2" width="2" height="2"/>'
    for align, x, y, scale in (("", 2, 0, 1), ("xMinYMin", 0, 0, 1), ("xMaxYMax meet", 4, 0, 1), ("xMidYMid slice", 0, -2, 2), ("xMinYMin slice", 0, 0, 2), ("xMaxYMax slice", 0, -4, 2)):
        case(f"size: preserveAspectRatio {align or 'when not said'}", svg(fit, 8, 4, 'viewBox="0 0 4 4"' + (f' preserveAspectRatio="{align}"' if align else "")), 8, 4,
             [Paint([rect(x, y, 2 * scale, 2 * scale)], BLUE), Paint([rect(x + 2 * scale, y + 2 * scale, 2 * scale, 2 * scale)])])
    case("size: preserveAspectRatio none", svg(fit, 8, 4, 'viewBox="0 0 4 4" preserveAspectRatio="none"'), 8, 4, [Paint([rect(0, 0, 4, 2)], BLUE), Paint([rect(4, 2, 4, 2)])])
    eight("size: percentages are parts of the drawing", '<rect x="25%" y="50%" width="50%" height="25%"/>', [Paint([rect(2, 4, 4, 2)])])
    eight("size: an SVG in an SVG", '<svg x="2" y="2" width="4" height="4" viewBox="0 0 2 2"><rect width="1" height="1" fill="red"/><rect x="1" y="1" width="9" height="9"/></svg>', [Paint([rect(2, 2, 2, 2)], RED), Paint([rect(4, 4, 2, 2)])])
    eight("size: an SVG in an SVG that shows what's past it", '<svg x="2" y="2" width="4" height="4" overflow="visible"><rect x="2" y="2" width="9" height="9"/></svg>', [Paint([rect(4, 4, 4, 4)])])


def length_cases():
    """Lengths a browser reads and this doesn't: the value before it counts, and it's said"""
    style = {"style": 1}
    half = [Paint([rect(0, 0, 4, 8)], RED)]
    for name, value in (("calc()", "calc(3px + 3px)"), ("min()", "min(6px, 50%)"), ("max()", "MAX(6px,1px)"), ("clamp()", "clamp(1px, 6px, 9px)"), ("vw", "50vw"), ("vh", ".5e1VH"), ("rlh", "1rlh"),
                        ("one nobody knows", "20foo")):
        eight(f"a length: {name} in a style, over the attribute", f'<rect width="4" height="8" fill="red" style="width:{value}"/>', half, missing=style)
        eight(f"a length: {name} in a style sheet, over the attribute", f'<style>rect{{width:{value}}}</style><rect width="4" height="8" fill="red"/>', half, missing=style)
        eight(f"a length: {name} in an attribute", f'<rect width="{value}" height="8"/><rect x="0" width="4" height="8" fill="red"/>', half, missing=style)
    eight("a length: in a style, over another in it", '<rect height="8" fill="red" style="width:4px;width:calc(1px*2)"/>', half, missing=style)
    # What a browser can't read either is no loss
    for name, value in (("less than nothing", "-3px"), ("auto", "auto"), ("no length", "wide"), ("a colour", "#123")):
        eight(f"a length: {name} in a style is left out without a word", f'<rect width="4" height="8" fill="red" style="width:{value}"/>', half)
    line = '<path d="M0 4H8" stroke="#000" {}/>'
    for name, how, shape in (
            ("a stroke's width", 'stroke-width="2" style="stroke-width:calc(1px*4)"', [rect(0, 3, 8, 2)]), ("a stroke's width, in an attribute", 'stroke-width="1vw"', [rect(0, F(7, 2), 8, 1)]),
            ("dashes", 'stroke-width="2" stroke-dasharray="3 1" style="stroke-dasharray:calc(1px + 1px) 1px"', [rect(0, 3, 3, 2), rect(4, 3, 3, 2)]),
            ("where the dashes start", 'stroke-width="2" stroke-dasharray="3 1" stroke-dashoffset="1rlh"', [rect(0, 3, 3, 2), rect(4, 3, 3, 2)])):
        eight(f"a length: {name}", line.format(how), [Paint(shape)], missing=style)
    eight("a length: an opacity", '<rect width="4" height="8" opacity=".4" style="opacity:calc(1/2)"/>', [Paint([rect(0, 0, 4, 8)], opacity=F(2, 5))], missing=style)
    eight("a length: a font's size, which others are in", '<g font-size="4"><rect width="1em" height="2em" fill="red" style="font-size:calc(1px + 1px)"/></g>', half, missing=style)
    for name, wide in (("medium", 16), ("small", 13), ("smaller", 10), ("larger", F(72, 5))):
        eight(f"a length: a font's size of {name}", f'<g transform="scale(.25)" font-size="12"><rect width="1em" height="32" fill="red" style="font-size:{name}"/></g>', [Paint([rect(0, 0, F(wide) / 4, 8)], RED)])
    eight("a length: a use's place and an SVG's in it", '<defs><rect id="r" width="4" height="8" fill="red"/></defs><use href="#r" x="calc(0px)"/><svg y="1rlh" width="0"/>', half, missing={"style": 2})
    box, red = '<rect width="2" height="2" fill="red"/>', [Paint([rect(0, 0, 4, 4)], RED)]
    for name, size, missing in (("calc()", 'width="calc(1px*8)" height="calc(1px*8)"', {"style": 2}), ("a page's own", 'width="100vw" height="100VH"', None), ("percentages", 'width="100%" height="100%"', None),
                                ("a style's, which the viewBox comes before", 'style="width:calc(1px*8);height:1rlh"', None)):
        case(f"a length: the drawing's size, {name}", f'<svg {NS} viewBox="0 0 4 4" {size}>{box}</svg>', 8, 8, red, missing=missing)
    case("a length: the drawing's size, a style's when there's no other", f'<svg {NS} style="width:calc(1px*8);height:4px"><rect width="150" height="4" fill="red"/></svg>', 75, 1, [Paint([rect(0, 0, F(75, 2), 1)], RED)], size=75, missing=style)


def root_cases():
    """What the root says of the whole drawing"""
    bar = '<rect x="1" y="1" width="2" height="2" fill="red"/>'
    red, all_ = Paint([rect(1, 1, 2, 2)], RED), [rect(0, 0, 8, 8)]

    def ground(name, how, colour, items=(red,), **more):
        eight(f"the root's background: {name}", f'{how[1] if isinstance(how, tuple) else ""}{bar}', [Paint(all_, colour), *items], root=how[0] if isinstance(how, tuple) else f'style="{how}"', **more)
    ground("a colour", "background-color:#1e1e1e", (30, 30, 30))
    ground("among others", "background: none rgb(0, 0, 255) no-repeat", BLUE, missing={"style": 1})
    ground("the text's colour", "color:lime;background:currentColor", LIME)
    ground("from a style sheet", ("", "<style>svg{background:blue}rect{background:lime}</style>"), BLUE)
    ground("half of one, on nothing", "background:rgba(0,0,255,.4)", (0, 0, 255, F(2, 5)), on="nothing")
    ground("of the picture, not of what's in it", "background:blue;opacity:0;transform:scale(.5)", BLUE, ())
    ground("none", "background:blue;background:none", (0, 0, 0, 0))
    ground("a gradient, which isn't drawn", "background-image:linear-gradient(red,blue)", (0, 0, 0, 0), missing={"style": 1})
    ground("a picture over a colour", "background-image:url(a.png);background-color:blue", BLUE, missing={"style": 1})
    ground("no picture over a colour", "background-image:url(a.png);background-color:blue;background-image:NONE", BLUE)
    ground("a picture, and then a colour alone", "background-image:url(a.png);background:blue", BLUE)
    eight("the root's background: alone, it's a drawing", "", [Paint(all_, BLUE)], root='style="background:blue"')
    eight("the root's transform", bar, [Paint([rect(4, 3, 2, 2)], RED)], root='transform="translate(3 2)"')
    eight("the root's transform: about its middle", bar, [Paint([rect(F(5, 2), F(5, 2), 1, 1)], RED)], root='transform="scale(.5)"')
    eight("the root's transform: a style's, over the attribute", bar, [Paint([rect(5, 1, 2, 2)], RED)], root='transform="scale(2)" style="transform:rotate(90deg)"')
    case("the root's transform: before its viewBox", svg('<rect width="1" height="1" fill="red"/>', 8, 8, 'viewBox="0 0 4 4" transform="translate(4 2)"'), 8, 8, [Paint([rect(4, 2, 2, 2)], RED)])
    case("the root's transform: a drawing without a size has the one asked for", svg('<rect width="4" height="2" fill="red"/>', box="0 0 8 8", more='transform="translate(4 2)"'), 8, 8, [Paint([rect(4, 2, 4, 2)], RED)])
    eight("a root that isn't displayed is a file all the same", bar, [red], root='style="display:none"')


def left_out_cases():
    box = '<rect width="4" height="4" fill="red"/>'
    items = [Paint([rect(0, 0, 4, 4)], RED)]
    for name, inside, missing in (
            ("texts", "<text>a<tspan>b</tspan></text><text>c</text><text/>", {"text": 3}), ("pictures", '<image href="data:image/png;base64,AAAA"/>', {"image": 1}),
            ("HTML", '<foreignObject><p xmlns="http://www.w3.org/1999/xhtml">a</p></foreignObject>', {"html": 1}), ("a script, which doesn't run", '<script>document.documentElement.innerHTML=""</script>', {"script": 1}),
            ("animations", '<g><animate attributeName="x" to="4"/><set attributeName="y" to="4"/></g>', {"animation": 2}), ("a style sheet of another file", "<style>@import url(a.css);</style>", {"outside": 1}),
            ("what's hidden isn't said", '<g display="none"><text>a</text></g><defs><image/></defs>', None), ("metadata isn't a drawing", "<title>a</title><desc>b</desc><metadata><a:b xmlns:a='x'/></metadata>", None)):
        eight(f"not drawn: {name}", inside + box, items, missing=missing)
    for name, defs, attribute in (("mask", '<mask id="m"/>', 'mask="url(#m)"'), ("filter", '<filter id="m"/>', 'filter="url(#m)"')):
        eight(f"not drawn: a {name}, its shape is", f'<defs>{defs}</defs><rect width="4" height="4" fill="red" {attribute}/>', items, missing={name: 1})
    eight("not drawn: a pattern, nor what it fills", f'<defs><pattern id="p"/></defs>{box}<rect x="4" width="4" height="4" fill="url(#p)"/>', items, missing={"pattern": 1})
    eight("not drawn: markers", '<defs><marker id="m"/></defs><path d="M0 1H8" stroke="red" stroke-width="2" marker-end="url(#m)"/>', [Paint([rect(0, 0, 8, 2)], RED)], missing={"marker": 1})
    eight("not drawn: a blend mode", '<rect width="4" height="4" fill="red" style="mix-blend-mode:multiply"/>', items, missing={"blend": 1})
    eight("nothing but texts", "<text>a</text>", [], missing={"text": 1}, blank=True)
    for on, blank in (("white", True), ("black", False), ("nothing", False)):
        eight(f"white, on {on}", '<rect width="4" height="4" fill="#fff"/>', [Paint([rect(0, 0, 4, 4)], WHITE[:3])], on=on, blank=blank)


def entity_cases():
    bar = '<rect width="4" height="4" fill="red"/>'
    items = [Paint([rect(0, 0, 4, 4)], RED)]

    def doctype(*declared):
        return "<!DOCTYPE svg [\n" + "".join(f"\t<!ENTITY {d}>\n" for d in declared) + "]>\n"
    old = doctype('ns_svg "http://www.w3.org/2000/svg"', 'ns_xlink "http://www.w3.org/1999/xlink"', "ns_ai 'http://ns.adobe.com/AdobeIllustrator/10.0/'")
    case("entities: an old drawing program's namespaces",
         f'<?xml version="1.0" encoding="utf-8"?>\n{old}<svg version="1.1" xmlns:i="&ns_ai;" xmlns="&ns_svg;" xmlns:xlink="&ns_xlink;" width="8" height="8"><defs><rect id="r" width="4" height="4" fill="red"/></defs><i:pgf/><use xlink:href="#r"/></svg>',
         8, 8, items)
    case("entities: in a style, and in a style sheet", doctype("st0 'fill:red;'", 'four "4"', 'sheet ".a{stroke:none}"') + svg('<style>&sheet;</style><rect class="a" width="&four;" height="&four;" style="&st0;"/>'), 8, 8, items)
    case("entities: one with quotes and a >", doctype("sheet 'g>rect[id=\"a\"]{fill:red}'") + svg('<style>&sheet;</style><g><rect id="a" width="4" height="4"/></g>'), 8, 8, items)
    case("entities: the first of two of a name", doctype("c 'red'", "c 'blue'") + svg('<rect width="4" height="4" fill="&c;"/>'), 8, 8, items)
    case("entities: ones that aren't used", doctype("a '&b;'", "b SYSTEM 'file:///etc/passwd'", "% c 'red'") + svg(bar), 8, 8, items)
    case("entities: in UTF-16", {"hex": (b"\xff\xfe" + ('<?xml version="1.0" encoding="UTF-16"?>' + doctype("c 'red'") + svg('<rect width="4" height="4" fill="&c;"/>')).encode("utf-16-le")).hex()}, 8, 8, items)
    use = svg('<rect width="4" height="4" fill="&a;"/>')
    for name, declared in (("one with another in it", ("b 'red'", "a '&b;'")), ("one with a tag in it", ("a '<g/>'",)), ("one of another file", ("a SYSTEM 'red.txt'",))):
        refused(f"entities: {name}", doctype(*declared) + use, "entity", line=3 + len(declared))
    refused("entities: one that a parameter entity may declare", "<!DOCTYPE svg [<!ENTITY % p SYSTEM 'a.dtd'>%p;<!ENTITY a 'red'>]>" + use, "entity", line=1)


def file_cases():
    plain = svg('<rect width="4" height="4" fill="red"/>')
    items = [Paint([rect(0, 0, 4, 4)], RED)]
    head = '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<!-- a <svg> --><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n'
    for name, data in (("its declaration, a comment and a DOCTYPE", head.encode() + plain.encode()), ("a byte order mark", b"\xef\xbb\xbf" + plain.encode()),
                       ("UTF-16, the high byte first", b"\xfe\xff" + plain.encode("utf-16-be")),
                       ("no namespace", plain.replace(" " + NS, "").encode()), ("a prefix", plain.replace("<rect", "<s:rect").replace("<svg xmlns", "<s:svg xmlns:s").replace("</svg", "</s:svg").encode())):
        case(f"file: {name}", {"hex": data.hex()}, 8, 8, items)
    refused("no SVG: a text", "a rectangle", "notSvg")
    refused("no SVG: nothing", "", "notSvg")
    refused("no SVG: a page with one in it", f"<html><body>{plain}</body></html>", "notSvg")
    refused("no SVG: a PNG's start", {"hex": "89504e470d0a1a0a"}, "notSvg")
    refused("damaged: an end that isn't its start's", f'<svg {NS}>\n<g><rect/></svg>', "badXml", line=2, column=11)
    named = '<?xml version="1.0" encoding="ISO-8859-1"?>' + svg("<title>caf\u00e9</title>")
    refused("in another encoding, which it says", {"hex": named.encode("latin-1").hex()}, "encoding", encoding="ISO-8859-1")
    refused("in another encoding, which it doesn't say", {"hex": svg("<title>caf\u00e9</title>").encode("latin-1").hex()}, "notUtf8")
    for encoding, codec, mark in (("UTF-16LE", "utf-16-le", ""), ("UTF-16BE", "utf-16-be", ""), ("UTF-32LE", "utf-32-le", "\ufeff"), ("UTF-32BE", "utf-32-be", "\ufeff"), ("UTF-32BE", "utf-32-be", "")):
        refused(f"in {encoding}, {'with' if mark else 'without'} a byte order mark", {"hex": (mark + plain).encode(codec).hex()}, "encoding", encoding=encoding)
    refused("no size: a viewBox without a width", svg("", box="0 0 0 10"), "noSize")
    refused("no size: a height of 0", svg("", 10, 0), "noSize")
    refused("over 100 megapixels", svg("", 10, 10), "tooLarge", {"size": 20000}, width=20000, height=20000, max=100)
    refused("513 elements in one another", {"concat": [{"text": f"<svg {NS}>"}, *[{"text": "<g>" * 64}] * 8, *[{"text": "</g>" * 64}] * 8, {"text": "</svg>"}]}, "tooDeep", limit=512)


def decode_cases():
    """What Decode image makes of an SVG: 1,000 on its longer side, on white. The drawings are a row high"""
    def through(name, data, items, w=1000, h=1, params=None, **facts):
        image = drawn(w, h, items)
        given = {"hex": data.hex()} if isinstance(data, bytes) else {"text": data}
        DECODED.append({"name": name, "params": params or {}, "in": {"in": given}, "out": {
            "image": values.out_of(image.value), "frames": png.number(1), "orientation": png.number(1),
            **{port: {"error": {"key": f"image.file.decode.errors.{key}", "values": {}}} for port, key in (("palette", "noPalette"), ("delay", "noDelay"))},
            "facts": said({"frames": 1, "first": 1, "svg": {"width": w, "height": h, **facts}})}})

    def not_read(name, text, key, params=None, /, **more):
        DECODED.append({"name": name, "params": params or {}, "in": {"in": {"text": text}},
                        "error": {"key": f"image.file.decode.errors.{key}", "values": {k: str(v) for k, v in more.items()}}})

    bar = svg('<path d="M125 0H500V1H125z" fill="red"/>', box="0 0 1000 1")
    items = [Paint([rect(125, 0, 375, 1)], RED)]
    through("an SVG", bar, items)
    through("an SVG of its own small size", svg('<path d="M1 0h3v.008H1z" fill="red"/>', 8, ".008"), items)
    through("an SVG higher than wide", svg('<path d="M0 1v3h.008V1z" fill="red"/>', ".008", 8), [Paint([rect(0, 125, 1, 375)], RED)], 1, 1000)
    through("an SVG after its declaration and a comment, with a byte order mark",
            b"\xef\xbb\xbf<?xml version='1.0'?>\n<!-- a drawing -->\n" + bar.encode(), items)
    through("an SVG in UTF-16", b"\xff\xfe" + bar.encode("utf-16-le"), items)
    # Bytes 2D 2D 3E: a comment's end, if they were read one by one
    through("an SVG in UTF-16 after a comment that isn't ASCII", b"\xff\xfe" + ("<!--\u2d2d\u043e-->" + bar).encode("utf-16-le"), items)
    through("an SVG that isn't all drawn", bar.replace("<path", "<text>a</text><text>b</text><mask/><path"), items, missing={"text": 2})
    through("an SVG in white", bar.replace("red", "#fff"), [], blank=True)
    not_read("an SVG has one picture", bar, "onePicture", {"frame": 2})
    open_path = bar.replace("/>", ">")
    end = open_path.index("</svg>")
    not_read("a damaged SVG", open_path, "badXml", line=1, column=end + 1)
    not_read("an SVG with an entity in another", "<!DOCTYPE svg [<!ENTITY a '&#38;'>]>\n" + bar.replace("red", "&a;"), "entity", line=2)
    through("an SVG with entities", "<!DOCTYPE svg [<!-- it's a > --><!ENTITY b ']>'><!ENTITY a 'red'>]>" + bar.replace("red", "&a;"), items)
    for encoding, codec in (("windows-1252", "cp1252"), (None, "cp1252")):
        head = f'<?xml version="1.0" encoding="{encoding}"?>' if encoding else ""
        DECODED.append({"name": f"an SVG in another encoding, which it {'says' if encoding else 'does not say'}", "params": {}, "in": {"in": {"hex": (head + bar.replace("<path", "<!-- caf\u00e9 --><path")).encode(codec).hex()}},
                        "error": {"key": "image.file.decode.errors." + ("encoding" if encoding else "notUtf8"), "values": {"encoding": encoding} if encoding else {}}})
    not_read("an SVG without a size", svg("", 0, 10), "noSize")
    not_read("a page with an SVG in it", f"<html><body>{bar}</body></html>", "notPicture")


def example(name, graph, wires, step, node, expect):
    return {"id": name, "source": SOURCE, "graph": {"nodes": graph, "wires": [{"from": a, "to": b} for a, b in wires]},
            "steps": [{"name": step, "request": {"node": node, "port": expect[0]}, "expect": {"outcome": "value", "out": expect[1]}}]}


BADGE = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <style>.ink { fill: #1e6fd9 }</style>
  <path class="ink" d="M8 0 16 8 8 16 0 8z"/>
  <path fill="#fff" d="M6 5h4v2H6zm0 4h4v2H6z"/>
</svg>
"""


def examples():
    badge = drawn(16, 16, [Paint([poly((8, 0), (16, 8), (8, 16), (0, 8))], (0x1E, 0x6F, 0xD9)), Paint([rect(6, 5, 4, 2), rect(6, 9, 4, 2)], WHITE[:3])], "nothing")
    text = "Meet at 18:30, gate B"
    return {"$schema": "../../examples.schema.json", "examples": [
        example("badge", {"file": {"type": "input", "value": {"text": BADGE, "valueType": "text"}}, "draw": values.op_node(OP, size=16, on="nothing")},
                [("file.out", "draw.in")], "The badge", "draw", ("image", {"hex": badge.value.hex()})),
        example("qr", {"text": {"type": "input", "value": {"text": text, "valueType": "text"}}, "make": values.op_node("generate.qr.make", format="svg"),
                       "draw": values.op_node(OP), "read": values.op_node("image.qr.read")},
                [("text.out", "make.in"), ("make.image", "draw.in"), ("draw.image", "read.in")], "What Generate QR was given", "read", ("text", {"text": text}))]}


def files():
    for group in (shape_cases, path_cases, stroke_cases, transform_cases, group_cases, clip_cases, use_cases, style_cases, colour_cases, gradient_cases, size_cases, length_cases, root_cases, left_out_cases, entity_cases, file_cases, decode_cases):
        group()
    for cases in (CASES, DECODED):
        names = [c["name"] for c in cases]
        assert len(set(names)) == len(names), sorted(n for n in names if names.count(n) > 1)
    by_hand = "SVGs with the shapes they give worked out by hand after SVG 1.1, SVG 2 and CSS, their cover of each pixel in fractions, by " + SOURCE
    return {FOLDER + "vectors/draw.json": {
        "source": by_hand, "made": f"python -B {SOURCE} --write", "cases": CASES},
        "image/decode/vectors/svg.json": {"source": by_hand, "made": f"python -B {SOURCE} --write", "cases": DECODED},
        FOLDER + "examples.json": examples()}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--files")
    args = parser.parse_args()
    if not (args.check or args.write or args.files):
        parser.error("one of --check, --write and --files")
    docs = files()
    for name, want in docs.items():
        path = values.OPS / name
        if args.write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(want, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        elif args.check:
            assert json.loads(path.read_text(encoding="utf-8")) == want, name
    if args.files:
        folder = Path(args.files)
        folder.mkdir(parents=True, exist_ok=True)
        for i, c in enumerate(CASES):
            if "text" in c["in"]["in"] and "out" in c:
                (folder / f"{i:03d}.svg").write_text(c["in"]["in"]["text"], encoding="utf-8", newline="\n")
    print(f"{len(CASES) + len(DECODED)} vectors, {len(docs[FOLDER + 'examples.json']['examples'])} examples")


if __name__ == "__main__":
    main()
