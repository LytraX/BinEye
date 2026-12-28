#!/usr/bin/env python3
"""The list ops' made cases, from Python's standard library only.

    python -I scripts/bitsmixer/list-oracle.py            # checks the vectors files below
    python -I scripts/bitsmixer/list-oracle.py --write    # writes them

Split, Chunk, Join, Count, Item at, First, Last, Slice list and Reverse list (ENGINE.md, "Lists").
Every expected list comes from Python's own operations on bytes:

- **Split by lines:** bytes.splitlines(), which ends a line at LF, CRLF and CR only
  (str.splitlines() would also split at VT, FF, NEL, U+2028 ...); a final line break makes no empty
  item after it;
- **Split at a separator:** bytes.split(sep), every occurrence, the empty items at the ends kept;
- **Keep empty items off:** the empty items left out (and not counted for *Most items*);
- **Most items:** at most N items, the last one the rest of the input as it is (this script's own
  loop over the same rules, since bytes.split's maxsplit counts the empty items too);
- **Chunk:** slices of one size, the last one shorter;
- **Join:** sep.join(items); Count: len(); Item at, First, Last: items[i]; Slice list:
  items[start:end:step]; Reverse list: items[::-1].

A list is written { "list": { "type": "text", "items": [ ... ] } }: the runner lays an input out
(items back to back, indexed) and compares an output item by item (engine/list.h). The files are
checked as JSON values, so Prettier's layout of them doesn't matter.
"""
import json
import os
import struct
import sys

REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
SOURCE = ("Made for task 131; every expected value is from Python's bytes operations "
          "(scripts/bitsmixer/list-oracle.py: splitlines, split, join, len, indexing, slicing)")


def val(b):
    """A vectors value: text when it's printable UTF-8, else hex"""
    try:
        s = b.decode("utf-8")
        if all(c.isprintable() or c in "\t" for c in s):
            return {"text": s}
    except UnicodeDecodeError:
        pass
    return {"hex": b.hex()}


def lst(kind, items):
    return {"list": {"type": kind, "items": [val(i) for i in items]}}


def split_lines(data, keep, limit):
    lines = data.splitlines(keepends=True)
    items, pos = [], 0
    for i, line in enumerate(lines):
        bare = line.rstrip(b"\r\n") if line.endswith((b"\r\n", b"\n", b"\r")) else line
        if line.endswith(b"\r\n"):
            bare = line[:-2]
        elif line.endswith((b"\n", b"\r")):
            bare = line[:-1]
        if limit and len(items) == limit - 1:
            rest = data[pos:]
            if rest and (keep or rest):
                items.append(rest)
            return items
        if keep or bare:
            items.append(bare)
        pos += len(line)
    assert b"".join(lines) == data
    return items


def split_sep(data, sep, keep, limit):
    parts = data.split(sep)
    items, pos = [], 0
    for i, part in enumerate(parts):
        if limit and len(items) == limit - 1:
            rest = data[pos:]
            if keep or rest:
                items.append(rest)
            return items
        if keep or part:
            items.append(part)
        pos += len(part) + len(sep)
    return items


def split_case(name, data, kind="bytes", by="lines", sep=b",", keep=True, limit=0):
    params = {}
    if by != "lines":
        params["by"] = by
        params["separator"] = val(sep)
    if not keep:
        params["keepEmpty"] = False
    if limit:
        params["limit"] = limit
    items = split_lines(data, keep, limit) if by == "lines" else split_sep(data, sep, keep, limit)
    case = {"name": name, "params": params, "in": {"in": val(data)}, "out": {"out": lst(kind, items)}}
    if kind == "text":
        case["types"] = {"in": "text"}
    return case


def split_cases():
    c = []
    for kind in ("bytes", "text"):
        k = f" ({kind})"
        c.append(split_case("lines: LF" + k, b"one\ntwo\nthree", kind))
        c.append(split_case("lines: CRLF" + k, b"one\r\ntwo\r\nthree", kind))
        c.append(split_case("lines: CR alone" + k, b"one\rtwo\rthree", kind))
        c.append(split_case("lines: mixed, CR then LF is one break" + k, b"a\r\nb\rc\nd\n\re", kind))
        c.append(split_case("lines: a final break makes no empty item" + k, b"a\nb\n", kind))
        c.append(split_case("lines: empty lines kept" + k, b"a\n\n\nb\n\n", kind))
        c.append(split_case("lines: empty lines left out" + k, b"\na\n\n\nb\n\n", kind, keep=False))
        c.append(split_case("lines: empty input, no item" + k, b"", kind))
        c.append(split_case("lines: one break, one empty line" + k, b"\n", kind))
        c.append(split_case("lines: LF CR is two breaks" + k, b"a\n\rb", kind))
        c.append(split_case("lines: most 2, the rest as it is" + k, b"a\nb\nc\n", kind, limit=2))
        c.append(split_case("lines: most 1 is the whole input" + k, b"a\nb\n", kind, limit=1))
        c.append(split_case("lines: most 3, empties left out first" + k, b"\n\na\n\nb\nc\nd", kind,
                            keep=False, limit=3))
        c.append(split_case("lines: most past the count" + k, b"a\nb", kind, limit=10))
        c.append(split_case("separator: a comma" + k, b"a,b,c", kind, "separator"))
        c.append(split_case("separator: at both ends" + k, b",a,,b,", kind, "separator"))
        c.append(split_case("separator: at both ends, empties left out" + k, b",a,,b,", kind,
                            "separator", keep=False))
        c.append(split_case("separator: empty input is one empty item" + k, b"", kind, "separator"))
        c.append(split_case("separator: empty input, empties left out" + k, b"", kind, "separator",
                            keep=False))
        c.append(split_case("separator: several bytes" + k, b"a::b:::c::", kind, "separator", b"::"))
        c.append(split_case("separator: overlapping candidates" + k, b"aaaa", kind, "separator", b"aa"))
        c.append(split_case("separator: not found" + k, b"abc", kind, "separator", b";"))
        c.append(split_case("separator: most 2" + k, b"a,b,c,d", kind, "separator", limit=2))
        c.append(split_case("separator: most 2, a trailing one in the rest" + k, b"a,b,", kind,
                            "separator", limit=2))
        c.append(split_case("separator: the whole input" + k, b",", kind, "separator"))
        c.append(split_case("separator: UTF-8" + k, "α→β→γ".encode(), kind, "separator", "→".encode()))
    c.append(split_case("separator: bytes of a NUL", b"\x00a\x00\x00b", "bytes", "separator", b"\x00"))
    c.append(split_case("separator: a byte past ASCII", b"\x01\xff\x02\xff\xff", "bytes", "separator",
                        b"\xff"))
    # A text's separator must be valid UTF-8
    c.append({"name": "a text's separator isn't UTF-8", "params": {"by": "separator",
              "separator": {"hex": "ff"}}, "in": {"in": {"text": "a,b"}}, "types": {"in": "text"},
              "error": {"key": "list.split.split.errors.separatorNotText", "values": {}}})
    # Large: 300 lines over a 1 MiB chunk boundary and more, as a generated input's sha would
    # need the engine's own layout; these stay small and exact
    long = b"".join(b"line %d\r\n" % i for i in range(3000))
    c.append(split_case("lines: 3000 CRLF lines", long, "text"))
    return c


def chunk_cases():
    c = []
    for name, data, size in [("even", b"abcdefgh", 4), ("the last one shorter", b"abcdefghij", 4),
                             ("one byte each", b"abc", 1), ("the size past the input", b"abc", 16),
                             ("empty input, no chunk", b"", 3), ("exactly one", b"abcd", 4),
                             ("binary", bytes(range(20)), 7)]:
        chunks = [data[i:i + size] for i in range(0, len(data), size)]
        c.append({"name": name, "params": {"size": size}, "in": {"in": val(data)},
                  "out": {"out": lst("bytes", chunks)}})
    return c


def join_cases():
    c = []
    for kind in ("text", "bytes"):
        k = f" ({kind})"
        for name, items, sep in [("lines", [b"a", b"b", b"c"], b"\n"), ("a comma", [b"a", b"b"], b","),
                                 ("no separator", [b"ab", b"cd"], b""), ("one item", [b"x"], b", "),
                                 ("empty items", [b"", b"", b""], b"-"), ("an empty list", [], b"\n"),
                                 ("UTF-8", ["α".encode(), "β".encode()], "·".encode())]:
            params = {} if sep == b"\n" else {"separator": val(sep)}
            c.append({"name": name + k, "params": params, "in": {"in": lst(kind, items)},
                      "out": {"out": val(sep.join(items)) if sep.join(items) else {"text": ""}}})
    c.append({"name": "bytes: a separator past ASCII", "params": {"separator": {"hex": "ff00"}},
              "in": {"in": lst("bytes", [b"\x01", b"\x02"])}, "out": {"out": {"hex": "01ff0002"}}})
    c.append({"name": "texts: a separator that isn't UTF-8", "params": {"separator": {"hex": "c3"}},
              "in": {"in": lst("text", [b"a", b"b"])},
              "error": {"key": "list.join.join.errors.separatorNotText", "values": {}}})
    return c


def int_value(n):
    """A number value (ENGINE.md, "The number value") of a Python int, the narrowest width"""
    for w in (8, 16, 32, 64, 128, 256, 512, 1024):
        if n >= 0 and n < (1 << w):
            return bytes([0, 0, w & 255, w >> 8]) + n.to_bytes(w // 8, "little")
        if n < 0 and n >= -(1 << (w - 1)):
            return bytes([0, 1, w & 255, w >> 8]) + (n % (1 << w)).to_bytes(w // 8, "little")
    raise ValueError(n)


def dot(grey):
    """An image value (ENGINE.md, "The image value") of one grey pixel"""
    return bytes([grey]) + struct.pack("<4sHBBIIQQQIIQQ", b"BMI1", 1, 1, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0)


def step_cases():
    """Slice list's Step"""
    out = []

    def case(name, kind, items, s, e, step, wire=False):
        params = {"start": s} | ({} if e is None else {"toEnd": False, "end": e})
        given = {"in": lst(kind, items)}
        if wire:
            given["step"] = {"hex": int_value(step).hex()}
        else:
            params["step"] = step
        out.append({"name": name, "params": params, "in": given, "out": {"out": lst(kind, items[s:e:step])}})

    for kind, items in [("text", [b"zero", b"one", b"", b"three", b"four", b"five", b"six"]),
                        ("bytes", [b"\x00", b"", b"\x01\x02", b"\xff", b"\x03"]),
                        ("number", [int_value(n) for n in (5, 6, 7, 8, 9)]),
                        ("number", [int_value(n) for n in (5, -300, 1 << 70, 0)]),
                        ("bool", [b"\x01", b"\x00", b"\x01", b"\x01"]),
                        ("image", [dot(v) for v in (10, 20, 30, 40, 50)])]:
        n = len(items)
        for s, e, step in [(0, None, 1), (0, None, 2), (1, None, 2), (0, None, 3), (0, None, n), (1, None, n + 5),
                           (0, None, 1 << 24), (-3, None, 2), (-99, -1, 2), (1, 99, 3), (0, -99, 2), (n, None, 2),
                           (3, 1, 2)]:
            case(f"[{s}:{'' if e is None else e}:{step}] ({kind}, {n} items)", kind, items, s, e, step)
    case("[1::2], the step wired", "text", [b"a", b"b", b"c", b"d", b"e"], 1, None, 2, wire=True)
    for step in (1, 2, 7):
        case(f"an empty list, step {step}", "text", [], 0, None, step)
    many = [b"%d" % i for i in range(1000)]
    case("every seventh of 1,000", "text", many, 3, -2, 7)
    case("every 500th of 1,000 numbers", "number", [int_value(i % 200) for i in range(1000)], 0, None, 500)
    for step in (0, -1, (1 << 24) + 1):
        out.append({"name": f"the step wired: {step} is out of its range", "params": {},
                    "in": {"in": lst("text", [b"a", b"b"]), "step": {"hex": int_value(step).hex()}},
                    "error": {"key": "engine.errors.wiredRange",
                              "values": {"name": "step", "value": str(step), "min": "1", "max": "16777216"}}})
    return out


def shape_cases():
    texts = [b"zero", b"one", b"two", b"three"]
    out = {"count": [], "item-at": [], "first": [], "last": [], "slice": [], "reverse": []}
    for kind, items in [("text", texts), ("bytes", [b"\x00", b"\x01\x02", b""]),
                        ("number", [int_value(5), int_value(-300), int_value(1 << 70)]),
                        ("bool", [b"\x01", b"\x00", b"\x01"])]:
        k = f" ({kind})"
        L = lst(kind, items)
        out["count"].append({"name": f"{len(items)} items" + k, "params": {}, "in": {"in": L},
                             "out": {"out": {"hex": int_value(len(items)).hex()}}})
        for i in (0, 1, -1, -len(items)):
            out["item-at"].append({"name": f"index {i}" + k, "params": {"index": i}, "in": {"in": L},
                                   "out": {"out": val(items[i]) if items[i] else {"text": ""}}})
        for i in (len(items), -len(items) - 1):
            out["item-at"].append({"name": f"index {i}, out of range" + k, "params": {"index": i},
                                   "in": {"in": L}, "error": {
                                       "key": "list.shape.item-at.errors.outOfRange",
                                       "values": {"index": str(i), "count": str(len(items))}}})
        out["first"].append({"name": "first" + k, "params": {}, "in": {"in": L},
                             "out": {"out": val(items[0]) if items[0] else {"text": ""}}})
        out["last"].append({"name": "last" + k, "params": {}, "in": {"in": L},
                            "out": {"out": val(items[-1]) if items[-1] else {"text": ""}}})
        for s, e in [(0, None), (1, None), (-2, None), (0, 2), (1, -1), (5, None), (-9, 2), (2, 1),
                     (0, 0), (-1, None), (0, 99)]:
            params = {"start": s} if e is None else {"start": s, "toEnd": False, "end": e}
            out["slice"].append({"name": f"[{s}:{'' if e is None else e}]" + k, "params": params,
                                 "in": {"in": L}, "out": {"out": lst(kind, items[s:e])}})
        out["reverse"].append({"name": "reversed" + k, "params": {}, "in": {"in": L},
                               "out": {"out": lst(kind, items[::-1])}})
    # Item at's index wired from a number: an integer; a float is refused, whatever its
    # fraction (never rounded), naming the index and the value
    L = lst("text", texts)
    out["item-at"].append({"name": "index wired: the integer 2", "params": {},
                           "in": {"in": L, "index": {"hex": int_value(2).hex()}},
                           "out": {"out": val(texts[2])}})
    out["item-at"].append({"name": "index wired: -1, a signed integer", "params": {},
                           "in": {"in": L, "index": {"hex": int_value(-1).hex()}},
                           "out": {"out": val(texts[-1])}})
    f = lambda d: (bytes([1, 1, 64, 0]) + struct.pack("<d", d)).hex()
    out["item-at"].append({"name": "index wired: the float 1.0 is refused (task 133)", "params": {},
                           "in": {"in": L, "index": {"hex": f(1.0)}},
                           "error": {"key": "engine.errors.wiredFloat",
                                     "values": {"name": "index", "value": "1.0"}}})
    out["item-at"].append({"name": "index wired: the float 1.5 isn't an integer", "params": {},
                           "in": {"in": L, "index": {"hex": f(1.5)}},
                           "error": {"key": "engine.errors.wiredFloat",
                                     "values": {"name": "index", "value": "1.5"}}})
    out["item-at"].append({"name": "index wired: past its range (task 133)", "params": {},
                           "in": {"in": L, "index": {"hex": int_value(1 << 40).hex()}},
                           "error": {"key": "engine.errors.wiredRange",
                                     "values": {"name": "index", "value": str(1 << 40),
                                                "min": "-16777216", "max": "16777215"}}})
    out["item-at"].append({"name": "index wired: a decimal kind is refused", "params": {},
                           "in": {"in": L, "index": {"hex": "020040000000000000000000"}},
                           "error": {"key": "engine.errors.numberKind", "values": {"kind": "2"}}})
    E = lst("text", [])
    out["count"].append({"name": "an empty list", "params": {}, "in": {"in": E},
                         "out": {"out": {"hex": int_value(0).hex()}}})
    out["item-at"].append({"name": "an empty list", "params": {"index": 0}, "in": {"in": E},
                           "error": {"key": "list.shape.item-at.errors.outOfRange",
                                     "values": {"index": "0", "count": "0"}}})
    for op in ("first", "last"):
        out[op].append({"name": "an empty list", "params": {}, "in": {"in": E},
                        "error": {"key": f"list.shape.{op}.errors.empty", "values": {}}})
    out["slice"].append({"name": "an empty list", "params": {"start": 1}, "in": {"in": E},
                         "out": {"out": lst("text", [])}})
    out["reverse"].append({"name": "an empty list", "params": {}, "in": {"in": E},
                           "out": {"out": lst("text", [])}})
    many = [b"%d" % i for i in range(1000)]
    out["count"].append({"name": "1000 items", "params": {}, "in": {"in": lst("text", many)},
                         "out": {"out": {"hex": int_value(1000).hex()}}})
    out["reverse"].append({"name": "1000 items", "params": {}, "in": {"in": lst("text", many)},
                           "out": {"out": lst("text", many[::-1])}})
    return out


def files():
    out = {
        "src-shared/ops/list/split/vectors/made.json": split_cases(),
        "src-shared/ops/list/chunk/vectors/made.json": chunk_cases(),
        "src-shared/ops/list/join/vectors/made.json": join_cases(),
    }
    for op, cases in shape_cases().items():
        out[f"src-shared/ops/list/{op}/vectors/made.json"] = cases
    docs = {rel: {"source": SOURCE, "made": True, "cases": cases} for rel, cases in out.items()}
    docs["src-shared/ops/list/slice/vectors/step.json"] = {
        "source": "made: every expected list is Python's own items[start:end:step] (scripts/bitsmixer/list-oracle.py)",
        "made": True, "cases": step_cases()}
    return docs


def main():
    write = "--write" in sys.argv[1:]
    problems = count = 0
    for rel, doc in files().items():
        count += len(doc["cases"])
        path = os.path.join(REPO, rel)
        if write:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
            print(f"wrote {rel}")
            continue
        try:
            with open(path, encoding="utf-8") as f:
                if json.load(f) != doc:
                    print(f"{rel} isn't what list-oracle.py writes (--write)")
                    problems += 1
        except FileNotFoundError:
            print(f"{rel} is missing (--write)")
            problems += 1
    print(f"list-oracle: {count} cases, {problems} problems")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
