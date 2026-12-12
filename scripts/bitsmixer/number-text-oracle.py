#!/usr/bin/env python3
"""Number to text's vectors, from Python's standard library only.

    python -I scripts/bitsmixer/number-text-oracle.py            # checks the vectors file
    python -I scripts/bitsmixer/number-text-oracle.py --write    # writes it

- **Shortest:** repr(x): the shortest digits that read back, fixed from 1e-4 up to under 1e16;
  float(repr(x)) == x is checked for each (the round trip; the engine's own is in its tests and the
  number fuzz target).
- **Fixed decimals:** format(x, '.Nf'), which rounds the binary64's exact value half to even.
- **Integers:** str(n) in base 10; in base 16, 2 and 8, format(pattern, 'X' / 'b' / 'o'), the
  pattern being the value's bits at its width (the calculator's printToBase: -1 at 8 bits is FF).
- **The decimal mark and the group separator** are put in by hand: the mark replaces the dot, and
  the separator goes between each three digits of the whole part, from the right.
"""
import json
import math
import os
import struct
import sys
from decimal import Decimal

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
FILE = os.path.join(REPO, "src-shared", "ops", "bridge", "number-to-text", "vectors", "made.json")
OP = "bridge.number.to-text"
GROUPS = {"none": "", "comma": ",", "dot": ".", "space": " ", "apostrophe": "'", "underscore": "_"}


def int_value(n, width=None, signed=None, chosen=False):
    if width is None:
        for w in (8, 16, 32, 64, 128, 256, 512, 1024):
            if 0 <= n < (1 << w):
                width, signed = w, False
                break
            if n < 0 and n >= -(1 << (w - 1)):
                width, signed = w, True
                break
    flags = int(signed) | (2 if chosen else 0)
    return bytes([0, flags, width & 255, width >> 8]) + (n % (1 << width)).to_bytes(
        width // 8, "little"), width


def float_value(d):
    return bytes([1, 1, 64, 0]) + struct.pack("<d", d)


def shortest_text(x):
    """number::text's float: C++'s to_chars shortest (fixed or scientific, the shorter)"""
    if math.isnan(x):
        return "-nan" if math.copysign(1, x) < 0 else "nan"
    if math.isinf(x):
        return "-inf" if x < 0 else "inf"
    sign, digits, exp = Decimal(repr(x)).as_tuple()
    ds = "".join(map(str, digits))
    exp += len(ds) - len(ds.rstrip("0") or "0")
    ds = ds.rstrip("0").lstrip("0") or "0"
    neg = "-" if sign else ""
    if ds == "0":
        return neg + "0"
    point = len(ds) + exp
    e = point - 1
    sci = ds[0] + ("." + ds[1:] if len(ds) > 1 else "") + "e" + ("-" if e < 0 else "+") + str(abs(e)).rjust(2, "0")
    if point <= 0:
        fixed = "0." + "0" * (-point) + ds
    elif point >= len(ds):
        fixed = ds + "0" * (point - len(ds))
    else:
        fixed = ds[:point] + "." + ds[point:]
    return neg + (fixed if len(fixed) <= len(sci) else sci)


def marks(text, mark, group):
    """The dot as the mark, the separator every three digits of the whole part"""
    if text in ("nan", "inf", "-inf"):
        return text
    neg = text.startswith("-")
    body = text[1:] if neg else text
    exp = ""
    if "e" in body:
        body, exp = body.split("e")
        exp = "e" + exp
    whole, _, frac = body.partition(".")
    g = GROUPS[group]
    if g and not exp and len(whole) > 3:
        first = len(whole) % 3 or 3
        whole = whole[:first] + "".join(g + whole[i:i + 3] for i in range(first, len(whole), 3))
    m = "," if mark == "comma" else "."
    return ("-" if neg else "") + whole + (m + frac if frac else "") + exp


FLOATS = [0.0, -0.0, 0.1, 1.0, -1.0, 0.5, 1.5, 2.5, 0.125, 2.675, -2.675, 1.005, 1e16, 1.5e16,
          9999999999999998.0, 1e-4, 9.99e-5, 1e-5, 123456.789, 1234567.891, -1234567.891, 19.99,
          59.97, 1e300, 5e-324, 1.7976931348623157e308, 3.141592653589793, 1 / 3,
          float("nan"), float("inf"), float("-inf"), 1e21, 0.000123456]
INTS = [(0, None), (5, None), (-5, None), (255, None), (-1, None), (1234567, None), (1 << 64, None),
        (-(1 << 100), None), (5, (16, True)), (-128, None), ((1 << 1024) - 1, None)]


def case(name, value, params, out=None, error=None):
    c = {"name": name, "params": params, "in": {"in": {"hex": value.hex()}}}
    if error is not None:
        c["error"] = error
    else:
        c["out"] = {"out": {"text": out}}
    return c


def make():
    cases = []
    for x in FLOATS:
        r = repr(x)
        if math.isfinite(x):
            assert float(r) == x and math.copysign(1, float(r)) == math.copysign(1, x)
        cases.append(case("shortest %r" % x, float_value(x), {}, marks(r, "dot", "none")))
        for places in (0, 1, 2, 3, 10, 20):
            cases.append(case("fixed %d: %r" % (places, x), float_value(x),
                              {"decimals": "fixed", "places": places},
                              marks(format(x, ".%df" % places), "dot", "none")))
        cases.append(case("hex: the float %r is refused" % x, float_value(x), {"base": "hex"},
                          error={"key": OP + ".errors.floatBase", "values": {"value": shortest_text(x)}}))
    # The marks and the separators: shortest and fixed
    for x in (1234567.891, -1234567.5, 0.25, 1e16, 999.5, 1000.0):
        for mark, group in (("dot", "comma"), ("comma", "dot"), ("comma", "space"), ("dot", "apostrophe"),
                            ("dot", "underscore"), ("comma", "none")):
            p = {"mark": mark, "group": group}
            cases.append(case("shortest %r, %s and %s" % (x, mark, group), float_value(x), p,
                              marks(repr(x), mark, group)))
            p2 = {"decimals": "fixed", "places": 2, "mark": mark, "group": group}
            cases.append(case("fixed 2: %r, %s and %s" % (x, mark, group), float_value(x), p2,
                              marks(format(x, ".2f"), mark, group)))
    for n, at in INTS:
        vb, width = int_value(n) if at is None else int_value(n, *at, chosen=True)
        label = "%d%s" % (n, "" if at is None else " (%d bits, read signed)" % at[0])
        cases.append(case("integer " + label, vb, {}, str(n)))
        cases.append(case("integer, fixed decimals don't apply: " + label, vb,
                          {"decimals": "fixed", "places": 3}, str(n)))
        cases.append(case("integer with commas: " + label, vb, {"group": "comma"},
                          marks(str(n), "dot", "comma")))
        pattern = n % (1 << width)
        for base, fmt, prefix in (("hex", "X", "0x"), ("bin", "b", "0b"), ("oct", "o", "0o")):
            text = format(pattern, fmt)
            cases.append(case("%s %s" % (base, label), vb, {"base": base}, prefix + text))
            cases.append(case("%s, no prefix: %s" % (base, label), vb, {"base": base, "prefix": False},
                              text))
    for mark, group in (("dot", "dot"), ("comma", "comma")):
        cases.append(case("the same mark and separator (%s)" % mark, float_value(1.5),
                          {"mark": mark, "group": group}, error=OP + ".errors.sameMarks"))
    cases.append(case("a separator in base 16 doesn't apply", int_value(255)[0],
                      {"base": "hex", "group": "dot"}, "0xFF"))
    cases.append(case("an adapted negative uses its narrowest width", int_value(-1, 16, True)[0],
                      {"base": "hex"}, "0xFF"))
    cases.append(case("a chosen negative keeps its width", int_value(-1, 16, True, chosen=True)[0],
                      {"base": "hex"}, "0xFFFF"))
    cases.append({"name": "a decimal kind is refused", "params": {},
                  "in": {"in": {"hex": "020040000000000000000000"}},
                  "error": {"key": "engine.errors.numberKind", "values": {"kind": "2"}}})
    return cases


SOURCE = ("Made for task 133: every expected text is from Python's repr() (Shortest), format(x, "
          "'.Nf') (fixed decimals, the exact value rounded half to even), str() and format(n, "
          "'X'/'b'/'o') on the value's pattern (scripts/bitsmixer/number-text-oracle.py); the marks "
          "and separators by hand")


def main():
    doc = {"source": SOURCE, "made": True, "cases": make()}
    names = [c["name"] for c in doc["cases"]]
    dup = {n for n in names if names.count(n) > 1}
    assert not dup, dup
    if "--write" in sys.argv:
        with open(FILE, "w", encoding="utf-8", newline="") as f:
            json.dump(doc, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print("wrote", os.path.relpath(FILE, REPO), len(doc["cases"]), "cases")
        return 0
    with open(FILE, encoding="utf-8") as f:
        bad = json.load(f) != doc
    print(("differs: " if bad else "ok ") + os.path.relpath(FILE, REPO))
    print("%d problems" % bad)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
