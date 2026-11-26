#!/usr/bin/env python3
"""Filter's, Sort's, Unique's, Range's and the List input's vectors (task 133), from Python's
standard library only.

    python -I scripts/bitsmixer/choose-oracle.py            # checks the vectors files
    python -I scripts/bitsmixer/choose-oracle.py --write    # writes them

- **Filter:** a list comprehension over zip(items, keep).
- **Sort:** sorted(), which is stable (with reverse=True too: equal items keep their order).
  Texts by str's order (code points), bytes by bytes' order, bools False before True; numbers
  by fractions.Fraction (an integer and a float compared exactly), every NaN after every number.
- **Unique:** the first of each, by the same keys (Fraction: 1 and 1.0 are one, -0.0 and 0 one;
  every NaN one).
- **Range:** Python's own `from + i * step` for i = 0, 1, ... while it's within To (To included),
  in Python's ints or floats; the count limit and Step 0 are the node's errors.
- **The List input** (list.make.lines, internal): str.splitlines() on LF, CRLF and CR only (a
  final break makes no empty item), each line read as its type says; the first line that doesn't
  fit is the node's error, naming the line.
Numbers are written as number values by this script (ENGINE.md, "The number value").
"""
import json
import math
import os
import struct
import sys
from fractions import Fraction

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")
MAX_ITEMS = 16 << 20


def int_value(n):
    for w in (8, 16, 32, 64, 128, 256, 512, 1024):
        if 0 <= n < (1 << w):
            return bytes([0, 0, w & 255, w >> 8]) + n.to_bytes(w // 8, "little")
        if n < 0 and n >= -(1 << (w - 1)):
            return bytes([0, 1, w & 255, w >> 8]) + (n % (1 << w)).to_bytes(w // 8, "little")
    raise ValueError(n)


def float_value(d):
    return bytes([1, 1, 64, 0]) + struct.pack("<d", d)


def num_item(x):
    if isinstance(x, int):
        return {"hex": int_value(x).hex()}
    return {"hex": float_value(x).hex()}


def item(kind, x):
    if kind == "number":
        return num_item(x)
    if kind == "bool":
        return {"bool": x}
    if kind == "bytes":
        return {"hex": x.hex()}
    return {"text": x}


def lst(kind, items):
    return {"list": {"type": kind, "items": [item(kind, x) for x in items]}}


def number_key(x):
    """NaN after every number; -inf before and +inf after every finite one; else exact"""
    if isinstance(x, float) and math.isnan(x):
        return (1, 0, 0)
    if isinstance(x, float) and math.isinf(x):
        return (0, 1 if x > 0 else -1, 0)
    return (0, 0, Fraction(x))


def key_of(kind):
    if kind == "number":
        return number_key
    return lambda x: x


TEXTS = ["pear", "apple", "Äpfel", "apple", "Zebra", "zebra", "item10", "item9", "", "éclair",
         "eclair", "😀", "日本", "apple pie"]
NUMBERS = [3, 1.0, 1, -0.0, 0, float("nan"), -5, 2.5, float("inf"), float("-inf"), 1 << 70,
           float(1 << 70), (1 << 53) + 1, float(1 << 53), -(1 << 100), 0.1, float("nan"), 7, -2.5]
BOOLS = [True, False, True, True, False]
BYTES = [b"\x01\x02", b"\x01", b"", b"\xff", b"\x01\x02\x00", b"\x01"]


def filter_cases():
    out = []
    sets = [("text", TEXTS), ("number", NUMBERS), ("bool", BOOLS), ("bytes", BYTES)]
    for kind, items in sets:
        keep = [(i * 7 + 3) % 3 != 0 for i in range(len(items))]
        for which in ("matching", "notMatching"):
            want = [x for x, k in zip(items, keep) if k == (which == "matching")]
            out.append({"name": "%s: %s" % (kind, which), "params": {"which": which},
                        "in": {"in": lst(kind, items), "keep": lst("bool", keep)},
                        "out": {"out": lst(kind, want)}})
    out.append({"name": "all kept", "params": {},
                "in": {"in": lst("text", TEXTS[:4]), "keep": lst("bool", [True] * 4)},
                "out": {"out": lst("text", TEXTS[:4])}})
    out.append({"name": "none kept", "params": {},
                "in": {"in": lst("text", TEXTS[:4]), "keep": lst("bool", [False] * 4)},
                "out": {"out": lst("text", [])}})
    out.append({"name": "empty lists", "params": {},
                "in": {"in": lst("text", []), "keep": lst("bool", [])}, "out": {"out": lst("text", [])}})
    out.append({"name": "the user's lines: only those with error, whole", "params": {},
                "in": {"in": lst("text", ["boot ok", "ERROR: disk full", "warning", "error again"]),
                       "keep": lst("bool", [False, True, False, True])},
                "out": {"out": lst("text", ["ERROR: disk full", "error again"])}})
    out.append({"name": "lengths that don't pair", "params": {},
                "in": {"in": lst("text", TEXTS[:5]), "keep": lst("bool", [True] * 3)},
                "error": {"key": "list.choose.filter.errors.lengths",
                          "values": {"count": "5", "keep": "3"}}})
    return out


def sort_cases():
    out = []
    sets = [("text", TEXTS), ("number", NUMBERS), ("bool", BOOLS), ("bytes", BYTES)]
    for kind, items in sets:
        for order in ("ascending", "descending"):
            want = sorted(items, key=key_of(kind), reverse=order == "descending")
            if kind == "number" and order == "descending":
                # NaN last either way: sorted(reverse=True) would put it first
                nans = [x for x in want if isinstance(x, float) and math.isnan(x)]
                rest = [x for x in want if not (isinstance(x, float) and math.isnan(x))]
                want = rest + nans
            out.append({"name": "%s %s" % (kind, order), "params": {"order": order},
                        "in": {"in": lst(kind, items)}, "out": {"out": lst(kind, want)}})
    # Stable: equal values keep their order (1.0 before 1, then 1 before 1.0)
    for items in ([1.0, 1, 0], [1, 1.0, 0], [-0.0, 0, 0.0]):
        for order in ("ascending", "descending"):
            want = sorted(items, key=number_key, reverse=order == "descending")
            out.append({"name": "stable %r %s" % (items, order), "params": {"order": order},
                        "in": {"in": lst("number", items)}, "out": {"out": lst("number", want)}})
    out.append({"name": "an empty list", "params": {}, "in": {"in": lst("text", [])},
                "out": {"out": lst("text", [])}})
    big = ["%05d" % ((i * 7919) % 5003) for i in range(5003)]
    out.append({"name": "5003 texts", "params": {}, "in": {"in": lst("text", big)},
                "out": {"out": lst("text", sorted(big))}})
    return out


def unique_cases():
    out = []
    sets = [("text", TEXTS), ("number", NUMBERS), ("bool", BOOLS), ("bytes", BYTES)]
    for kind, items in sets:
        seen, want = set(), []
        k = key_of(kind)
        for x in items:
            if k(x) not in seen:
                seen.add(k(x))
                want.append(x)
        out.append({"name": kind, "params": {}, "in": {"in": lst(kind, items)},
                    "out": {"out": lst(kind, want)}})
    for items in ([1, 1.0], [1.0, 1], [-0.0, 0.0, 0], [float("nan"), 1, float("nan")]):
        seen, want = set(), []
        for x in items:
            if number_key(x) not in seen:
                seen.add(number_key(x))
                want.append(x)
        out.append({"name": "equal by value: %r" % items, "params": {}, "in": {"in": lst("number", items)},
                    "out": {"out": lst("number", want)}})
    out.append({"name": "an empty list", "params": {}, "in": {"in": lst("number", [])},
                "out": {"out": lst("number", [])}})
    # Task 150, CI run 45805518698's fuzz finding: a list value (its bytes, not items) whose stride's
    # last item ends at 2^64. Python's integers don't wrap: the end is past the payload, so the
    # value isn't a list (engine/list.cpp's readInfo)
    value = bytes.fromhex("ce424d4c310100012a00010000000000000100000000000000000000000000000100"
                          "00000000000000000000000000000148000000480a0048484848484848487a")
    t = value[-64:]
    count, index_offset, stride, base, last_length = struct.unpack("<5Q", t[8:48])
    assert t[:4] == b"BML1" and stride and len(value) - 64 - index_offset == 0
    end = base + (count - 1) * stride + last_length
    assert end == 1 << 64 and end > index_offset
    out.append({"name": "a list whose stride ends past 2^64 (task 150's fuzz finding)",
                "params": {}, "in": {"in": {"hex": value.hex()}},
                "error": {"key": "engine.errors.listInvalid",
                          "values": {"what": "not a list this BitsMixer reads"}}})
    return out


def text_of(x):
    """A number as the param's text: Python's repr is read back exactly by the reader"""
    return repr(x) if isinstance(x, float) else str(x)


def range_items(f, t, s):
    if s > 0:
        within = lambda x: x <= t
    else:
        within = lambda x: x >= t
    out, i = [], 0
    while True:
        x = f + i * s
        if not within(x):
            return out
        out.append(x)
        i += 1


def range_count_past(f, t, s, known):
    """A float range's count past the limit (task 137 fix 1): the first i whose f + i * s is
    beyond t, by doubling then halving (f + i * s is monotone in i); past 2**64 - 1, said so"""
    within = (lambda x: x <= t) if s > 0 else (lambda x: x >= t)
    top = 2**64 - 1
    lo = hi = known
    while True:
        if hi == top:
            return "more than %d" % top
        hi = min(hi * 2, top)
        if not within(f + hi * s):
            break
        lo = hi
    while hi - lo > 1:
        mid = lo + (hi - lo) // 2
        if within(f + mid * s):
            lo = mid
        else:
            hi = mid
    return str(hi)


def range_cases():
    out = []
    cases = [(1, 10, 1), (0, 9, 3), (0, 10, 3), (10, 1, -1), (10, 1, -3), (5, 5, 1), (5, 4, 1),
             (1, 10, -1), (-3, 3, 2), (0, 1, 0.1), (0.0, 1.0, 0.1), (0, 0.3, 0.1), (1, 2, 0.25),
             (1.5, -1.5, -0.5), (0.1, 0.7, 0.2), (1 << 70, (1 << 70) + 4, 2), (-(1 << 100), -(1 << 100) + 2, 1),
             (0, 1e-300, 1e-301), (0, 3, 1.0)]
    for f, t, s in cases:
        floats = any(isinstance(v, float) for v in (f, t, s))
        if floats:
            items = range_items(float(f), float(t), float(s))
        else:
            items = range_items(f, t, s)
        out.append({"name": "from %s to %s by %s" % (text_of(f), text_of(t), text_of(s)),
                    "params": {"from": text_of(f), "to": text_of(t), "step": text_of(s)},
                    "in": {}, "out": {"out": lst("number", items)}})
    out.append({"name": "step 0", "params": {"from": "1", "to": "10", "step": "0"}, "in": {},
                "error": "generate.list.range.errors.stepZero"})
    out.append({"name": "step 0.0", "params": {"from": "1", "to": "10", "step": "0.0"}, "in": {},
                "error": "generate.list.range.errors.stepZero"})
    n = (100000000 - 1) // 1 + 1
    out.append({"name": "past the count limit, integers", "params": {"from": "1", "to": "100000000", "step": "1"},
                "in": {}, "error": {"key": "generate.list.range.errors.tooMany",
                                    "values": {"from": "1", "to": "100000000", "step": "1", "count": str(n)}}})
    out.append({"name": "the count limit itself", "params": {"from": "1", "to": str(MAX_ITEMS), "step": "1"},
                "in": {}, "sha256": None})
    out.append({"name": "past the count limit, floats", "params": {"from": "0", "to": "1e9", "step": "1.0"},
                "in": {}, "error": {"key": "generate.list.range.errors.tooMany",
                                    "values": {"from": "0", "to": "1e+09", "step": "1",
                                               "count": "%.0f" % (math.floor((1e9 - 0) / 1.0) + 1)}}})
    # A step below From's precision (task 137 fix 1): From + i × Step rounds back to From, so the
    # list runs on far past the limit; its count is searched for, never walked
    for step in ("1e-25", "1e-300"):
        out.append({"name": "past the count limit, a step below From's precision, " + step,
                    "params": {"from": "1", "to": "1", "step": step}, "in": {},
                    "error": {"key": "generate.list.range.errors.tooMany",
                              "values": {"from": "1", "to": "1", "step": step,
                                         "count": range_count_past(1.0, 1.0, float(step), MAX_ITEMS)}}})
    out.append({"name": "not a number", "params": {"from": "one"}, "in": {},
                "error": {"key": "generate.list.range.errors.notNumber", "values": {"name": "from", "text": "one"}}})
    out = [c for c in out if "sha256" not in c]
    return out


def lines_of(text):
    """splitlines() on LF, CRLF and CR only"""
    out, cur, i = [], "", 0
    while i < len(text):
        c = text[i]
        if c in "\r\n":
            out.append(cur)
            cur = ""
            i += 2 if (c == "\r" and text[i + 1:i + 2] == "\n") else 1
            continue
        cur += c
        i += 1
    if cur:
        out.append(cur)
    return out


def lines_cases():
    out = []
    texts = ["one\ntwo\r\nthree\rfour\n", "a\n\nb", "", "\n", "  spaced  \nlast"]
    for t in texts:
        out.append({"name": "text lines: %r" % t, "params": {"itemType": "text"},
                    "in": {"in": {"text": t}}, "out": {"out": lst("text", lines_of(t))}})
    nums = "1\n-2\n0x1F\n3.5e2\n 7 \n19.99\n"
    want = [1, -2, 31, 350.0, 7, 19.99]
    out.append({"name": "numbers", "params": {"itemType": "number"}, "in": {"in": {"text": nums}},
                "out": {"out": lst("number", want)}})
    out.append({"name": "numbers as floats", "params": {"itemType": "number", "as": "floating"},
                "in": {"in": {"text": "1\n2\n"}}, "out": {"out": lst("number", [1.0, 2.0])}})
    out.append({"name": "numbers with a decimal comma and dot groups",
                "params": {"itemType": "number", "mark": "comma", "group": "dot"},
                "in": {"in": {"text": "1.234,5\n19,99"}}, "out": {"out": lst("number", [1234.5, 19.99])}})
    out.append({"name": "a line that isn't a number", "params": {"itemType": "number"},
                "in": {"in": {"text": "1\n2\nthree\n4"}},
                "error": {"key": "list.make.lines.errors.notNumber",
                          "values": {"line": "3", "text": "three", "found": "t", "position": "1"}}})
    out.append({"name": "an empty line among numbers", "params": {"itemType": "number"},
                "in": {"in": {"text": "1\n\n2"}},
                "error": {"key": "list.make.lines.errors.empty", "values": {"line": "2", "text": ""}}})
    out.append({"name": "bools", "params": {"itemType": "bool"}, "in": {"in": {"text": "true\nfalse\ntrue"}},
                "out": {"out": lst("bool", [True, False, True])}})
    out.append({"name": "a line that isn't a bool", "params": {"itemType": "bool"},
                "in": {"in": {"text": "true\nTrue"}},
                "error": {"key": "list.make.lines.errors.notBool", "values": {"line": "2", "text": "True"}}})
    out.append({"name": "bytes as hex", "params": {"itemType": "bytes"},
                "in": {"in": {"text": "50 4B 03 04\ndeadbeef\n\n00"}},
                "out": {"out": lst("bytes", [bytes.fromhex("504b0304"), bytes.fromhex("deadbeef"), b"", b"\x00"])}})
    out.append({"name": "a line that isn't hex", "params": {"itemType": "bytes"},
                "in": {"in": {"text": "00\n0g"}},
                "error": {"key": "list.make.lines.errors.notHex",
                          "values": {"line": "2", "text": "0g", "found": "g", "position": "2"}}})
    out.append({"name": "an odd count of hex digits", "params": {"itemType": "bytes"},
                "in": {"in": {"text": "abc"}},
                "error": {"key": "list.make.lines.errors.oddHex", "values": {"line": "1", "text": "abc"}}})
    return out


def number_errors_values(case):
    return case


FILES = {
    "list/filter": filter_cases,
    "list/sort": sort_cases,
    "list/unique": unique_cases,
    "generate/range": range_cases,
    "list/from-lines": lines_cases,
}
SOURCE = ("Made for task 133: every expected list is from Python (scripts/bitsmixer/choose-oracle.py): "
          "a comprehension for Filter, sorted() (stable; Fraction for numbers, NaN last) for Sort, "
          "the first of each by the same keys for Unique, Python's own from + i * step for Range, "
          "splitlines on LF, CRLF and CR for the List input")


def main():
    write = "--write" in sys.argv
    problems = 0
    total = 0
    for folder, make in FILES.items():
        doc = {"source": SOURCE, "made": True, "cases": make()}
        names = [c["name"] for c in doc["cases"]]
        dup = {n for n in names if names.count(n) > 1}
        assert not dup, dup
        total += len(doc["cases"])
        path = os.path.join(OPS, folder, "vectors", "made.json")
        if write:
            with open(path, "w", encoding="utf-8", newline="") as f:
                json.dump(doc, f, ensure_ascii=False, indent=2)
                f.write("\n")
            print("wrote", os.path.relpath(path, REPO), len(doc["cases"]), "cases")
            continue
        try:
            have = json.load(open(path, encoding="utf-8"))
        except FileNotFoundError:
            have = None
        if have != doc:
            print("differs:", os.path.relpath(path, REPO))
            problems += 1
    print("%d cases, %d problems" % (total, problems))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
