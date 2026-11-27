#!/usr/bin/env python3
"""The Tree monitor's pin ops' expected outputs (parse.path.*), outside the engine.

    python -I scripts/bitsmixer/pin-oracle.py [--write]

Each case names a JSON text, a path and the pin's type. The input record is json-oracle.py's (Python's
json module); the value the path finds is found here by a small walker of RFC 9535's simplest
selectors, on json's own tree: `.name` / `['name']` (the last member of the name), `[n]` (from the
end when negative), `[*]`, and filters `[?@.name==literal]`. A pin's output from that value:

- text: the string json read, a lone surrogate as U+FFFD, in UTF-8;
- number: an integer in the narrowest of 8, 16, ... 1024 bits (signed when negative, two's
  complement, little-endian) after a 4-byte head (0, signed, the width); else binary64 (Python's
  float of the text) after the head (1, 1, 64); past 1024 bits or binary64's range, an error;
- bool: one byte; record: json-oracle's record of the value's own bytes; bytes: those bytes.

The cases with errors (a path's syntax, nothing found, several, a wrong kind) are made: their
expected error is the case's own. Without --write it checks; with --write it writes each op's
vectors/made.json from the case list below.
"""
import hashlib
import importlib.util
import json
import os
import re
import struct
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
spec = importlib.util.spec_from_file_location("json_oracle", os.path.join(REPO, "scripts", "bitsmixer", "json-oracle.py"))
jo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(jo)

OPS = os.path.join(REPO, "src-shared", "ops", "parse")
DOC = ('{"users": [{"id": 41, "name": "Ada", "tags": ["admin", "ops"], "ok": true},'
       ' {"id": 42, "name": "Brian", "tags": [], "ok": false, "name": "Bri"},'
       ' {"id": 43, "name": "Chlo\\u00e9 \\ud83d\\ude00", "tags": ["x"], "ok": null}],'
       ' "count": 3, "big": 123456789012345678901234567890, "neg": -128, "n129": -129,'
       ' "huge": 1e400, "tiny": -1e-400, "pi": 3.14159, "wide": ' + "9" * 310 + ','
       ' "lone": "a\\ud800b", "esc": "tab\\there\\n", "empty": {}, "list": [1, [2, [3]]],'
       ' "a b": "spaced", "zero": 0, "minus0": -0}')


def walk(text, path):
    """The json nodes a simple path finds (Node, raw bytes), from json-oracle's scan"""
    data = text.encode("utf-8")
    root = jo.scan(text)
    starts = [0] * (len(text) + 1)
    acc = 0
    for i, ch in enumerate(text):
        starts[i] = acc
        acc += len(ch.encode("utf-8"))
    starts[len(text)] = acc
    assert path.startswith("$")
    rest = path[1:]
    nodes = [root]
    tok = re.compile(r"\.([A-Za-z_][A-Za-z0-9_]*)|\['([^']*)'\]|\[(-?\d+)\]|\[\*\]|\[\?@\.([A-Za-z_]+)==(-?\d+|\"[^\"]*\"|'[^']*')\]")
    while rest:
        m = tok.match(rest)
        assert m, "the walker can't read " + rest
        rest = rest[m.end():]
        nxt = []
        for n in nodes:
            if m.group(1) is not None or m.group(2) is not None:
                name = m.group(1) if m.group(1) is not None else m.group(2)
                if n.kind == "object" and name in n.names:
                    nxt.append(n.children[len(n.names) - 1 - n.names[::-1].index(name)])
            elif m.group(3) is not None:
                i = int(m.group(3))
                if n.kind == "array":
                    i = i + len(n.children) if i < 0 else i
                    if 0 <= i < len(n.children):
                        nxt.append(n.children[i])
            elif m.group(4) is not None:
                key, lit = m.group(4), m.group(5)
                want = int(lit) if lit[0] not in "\"'" else lit[1:-1]
                for c in n.children:
                    if c.kind != "object" or key not in c.names:
                        continue
                    v = c.children[len(c.names) - 1 - c.names[::-1].index(key)]
                    if isinstance(want, int) and v.kind == "number" and float(v.text) == want:
                        nxt.append(c)
                    elif isinstance(want, str) and v.kind == "string" and v.text == want:
                        nxt.append(c)
            else:
                nxt.extend(n.children)
        nodes = nxt
    return [(n, data[starts[n.start]:starts[n.end]]) for n in nodes]


def number_value(t):
    if re.fullmatch(r"-?\d+", t):
        n = int(t)
        need = n.bit_length() if n >= 0 else (-n - 1).bit_length() + 1
        for w in (8, 16, 32, 64, 128, 256, 512, 1024):
            if need <= w:
                return bytes([0, 1 if n < 0 else 0, w & 0xFF, w >> 8]) + (n % (1 << w)).to_bytes(w // 8, "little")
        return ("integerTooWide", {"bits": str(need)})
    f = float(t)
    if f in (float("inf"), float("-inf")):
        return ("floatOverflow", {})
    return bytes([1, 1, 64, 0]) + struct.pack("<d", f)


def expected(text, path, kind, first=False):
    found = walk(text, path)
    if not found:
        return ("notFound", {})
    if len(found) > 1 and not first:
        return ("severalMatches", {"count": str(len(found))})
    n, raw = found[0]
    if kind == "bytes":
        return raw
    if kind == "text":
        # Task 159: an object or an array says to pin it as a tree
        if n.kind in ("object", "array"):
            return ("treeAsText", {"found": n.kind})
        if n.kind != "string":
            return ("wrongKind", {"found": jo_kind(n), "want": "text"})
        s = "".join("�" if 0xD800 <= ord(c) <= 0xDFFF else c for c in n.text)
        return s.encode("utf-8")
    if kind == "number":
        if n.kind != "number":
            return ("wrongKind", {"found": jo_kind(n), "want": "a number"})
        return number_value(n.text)
    if kind == "bool":
        if n.kind not in ("true", "false"):
            return ("wrongKind", {"found": jo_kind(n), "want": "true or false"})
        return bytes([1 if n.kind == "true" else 0])
    if kind == "record":
        if n.kind not in ("object", "array"):
            return ("wrongKind", {"found": jo_kind(n), "want": "a tree (an object or an array)"})
        return jo.record(raw)[0]
    raise ValueError(kind)


def jo_kind(n):
    return "bool" if n.kind in ("true", "false") else n.kind


CASES = {
    "text": [
        ("a name", "$.users[0].name"), ("an escape and a surrogate pair", "$.users[2].name"),
        ("the last of a name twice", "$.users[1].name"), ("by key", "$.users[?@.id==42].name"),
        ("by key, a string", "$.users[?@.name=='Ada'].tags[1]"), ("from the end", "$.users[-1].tags[0]"),
        ("a lone surrogate", "$.lone"), ("escapes", "$.esc"), ("a bracketed name", "$['a b']"),
        ("a number is a wrong kind", "$.count"), ("an object is a wrong kind", "$.users[0]"),
        ("null is a wrong kind", "$.users[2].ok"), ("nothing", "$.users[7].name"),
        ("a missing name", "$.nobody"), ("several", "$.users[*].name"),
        ("several, the first", "$.users[*].name", True),
    ],
    "number": [
        ("a small integer", "$.count"), ("by key", "$.users[?@.id==43].id"), ("zero", "$.zero"),
        ("minus zero", "$.minus0"), ("-128 in 8 bits", "$.neg"), ("-129 in 16 bits", "$.n129"),
        ("a 97-bit integer", "$.big"), ("past 1024 bits", "$.wide"), ("a float", "$.pi"),
        ("past binary64", "$.huge"), ("under binary64: zero", "$.tiny"), ("a string is a wrong kind", "$.users[0].name"),
        ("an array item", "$.list[0]"),
    ],
    "bool": [
        ("true", "$.users[0].ok"), ("false", "$.users[1].ok"), ("null is a wrong kind", "$.users[2].ok"),
        ("several", "$.users[*].ok"),
    ],
    "record": [
        ("an object", "$.users[1]"), ("an array", "$.list"), ("nested", "$.list[1]"), ("empty", "$.empty"),
        ("the whole tree", "$"), ("by key", "$.users[?@.id==41]"), ("a string is a wrong kind", "$.lone"),
        ("an object with a name twice", "$.users[-2]"),
    ],
    "bytes": [
        ("a string, as written", "$.users[2].name"), ("an object", "$.users[0]"), ("a number", "$.big"),
        ("true", "$.users[0].ok"), ("the whole", "$"), ("nothing", "$.users[9]"),
    ],
}
SYNTAX = [
    ("the brief's half filter", "$.users[?@.id==", "pathExpected",
     {"position": "16", "expected": "a value, a query or a function", "found": "the end"}),
    ("an unclosed bracket", "$.users[3", "pathExpected", {"position": "10", "expected": "`,` or `]`", "found": "the end"}),
    ("no root", "users", "pathRoot", {"position": "1", "found": "`u`"}),
    ("empty", "", "pathEmpty", {}),
    ("a leading zero", "$[01]", "pathBadIndex", {"position": "3", "text": "01"}),
    ("minus zero", "$[-0]", "pathBadIndex", {"position": "3", "text": "-0"}),
    ("past 2^53", "$[9007199254740992]", "pathBadIndex", {"position": "3", "text": "9007199254740992"}),
    ("a bad escape", "$['a\\q']", "pathBadEscape", {"position": "5", "escape": "\\q"}),
    ("a lone surrogate escape", "$['\\ud800']", "pathBadEscape", {"position": "4", "escape": "\\ud800"}),
    ("an unknown function", "$[?foo(@)]", "pathUnknownFunction", {"position": "4", "name": "foo"}),
    ("not singular", "$[?@.*==1]", "pathNotSingular", {"position": "4"}),
    ("a literal alone", "$[?true]", "pathNotTest", {"position": "4"}),
    ("length's arguments", "$[?length(@.a, 1)==1]", "pathFunctionArgs", {"position": "4", "name": "length", "count": "1"}),
    ("count of a value", "$[?count(1)==1]", "pathArgumentType", {"position": "10", "name": "count", "index": "1", "want": "a query"}),
    ("a trailing space", "$.a ", "pathExpected", {"position": "4", "expected": "a segment (`.name`, `[...]` or `..`)", "found": "` `"}),
    ("positions count characters", "$['αβ'][", "pathExpected",
     {"position": "9", "expected": "a selector (a name in quotes, `*`, an index, a slice or `?`)", "found": "the end"}),
    ("a control character in a name", "$['a\tb']", "pathBadString", {"position": "5", "char": "U+0009"}),
]
GOOD = ["$", "$.users[?@.id==42].name", "$..name", "$[*]", "$.users[1:3:1]", "$[?@.a && !(@.b > 1) || count(@.c[*]) == 2]",
        "$[?length(@.name) > 3]", "$[?value(@..x) == 'y']",
        "$[?match(@.a, 'x')]", "$[?search(@.a, '[a-z]+')]", "$[?match(@.a, '\\\\p{Lu}.')]", "$['\\u00e9\\ud83d\\ude00']", " $"[1:]]


def write_cases():
    rec = jo.record(DOC.encode("utf-8"))[0]
    source = ("Made (task 120): RFC 9535's simplest selectors on one JSON text; the input is its record "
              "from Python's json module (json-oracle.py), every output from scripts/bitsmixer/pin-oracle.py's "
              "walker over json's own tree")
    for kind, cases in CASES.items():
        out = []
        for c in cases:
            name, path = c[0], c[1]
            first = len(c) > 2 and c[2]
            want = expected(DOC, path, kind, first)
            case = {"name": name, "params": {"path": path, **({"first": True} if first else {})},
                    "in": {"in": {"hex": rec.hex()}}}
            if isinstance(want, tuple):
                case["error"] = {"key": f"parse.path.{kind}.errors.{want[0]}", "values": want[1]}
            else:
                case["out"] = {"out": {"hex": want.hex()}}
            out.append(case)
        # The path's own errors reach every pin
        out.append({"name": "a path's syntax error", "params": {"path": "$.users[?@.id=="},
                    "in": {"in": {"hex": rec.hex()}},
                    "error": {"key": f"parse.path.{kind}.errors.pathExpected",
                              "values": {"position": "16", "expected": "a value, a query or a function", "found": "the end"}}})
        out.append({"name": "not a record", "params": {"path": "$"}, "in": {"in": {"text": "{\"a\": 1}"}},
                    "error": {"key": f"parse.path.{kind}.errors.notRecord", "values": {}}})
        d = os.path.join(OPS, f"path-{kind}", "vectors")
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "made.json"), "w", encoding="utf-8", newline="\n") as f:
            json.dump({"source": source, "made": True, "cases": out}, f, indent=2, ensure_ascii=False)
            f.write("\n")
    checks = [{"name": "valid: " + p, "params": {"path": p}, "in": {}, "out": {"out": {"hex": ""}}} for p in GOOD]
    for name, p, err, values in SYNTAX:
        checks.append({"name": name, "params": {"path": p}, "in": {}, "error": {"key": f"parse.path.check.errors.{err}", "values": values}})
    d = os.path.join(OPS, "path-check", "vectors")
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, "made.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump({"source": "Made (task 120) from RFC 9535's grammar (2.1, 2.3, 2.4): valid queries, and each kind of "
                   "refusal with its 1-based character position, worked out by hand", "made": True, "cases": checks},
                  f, indent=2, ensure_ascii=False)
        f.write("\n")


def check():
    problems = n = 0
    rec = jo.record(DOC.encode("utf-8"))[0]
    for kind, cases in CASES.items():
        path = os.path.join(OPS, f"path-{kind}", "vectors", "made.json")
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
        for case in doc["cases"]:
            if case["in"]["in"].get("hex") != rec.hex():
                continue
            p = case["params"]["path"]
            if p == "$.users[?@.id==":
                continue
            n += 1
            want = expected(DOC, p, kind, case["params"].get("first", False))
            if isinstance(want, tuple):
                ok = case.get("error", {}).get("key", "").endswith("." + want[0]) and case["error"].get("values") == want[1]
            else:
                ok = case.get("out", {}).get("out", {}).get("hex") == want.hex()
            if not ok:
                problems += 1
                print("pin-oracle: %s: %s differs" % (kind, case["name"]))
    print("pin-oracle: %d cases checked, %d different" % (n, problems))
    return 1 if problems else 0


if __name__ == "__main__":
    if "--write" in sys.argv:
        write_cases()
    sys.exit(check())
