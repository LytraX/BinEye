#!/usr/bin/env python3
"""Parse TOML's expected outputs, outside the engine (task 124).

    python -I scripts/bitsmixer/toml-oracle.py [--write] [--report <report.jsonl> ...]

**The vectors** (src-shared/ops/parse/toml-parse/vectors/made.json): an accepted case's record is
written here from an item table made by hand from record.h's layout (ENGINE.md, "Records"), and
its values are checked against Python's tomllib; an error case's line, column (in characters) and
byte offset are worked out from the offset the case names, and tomllib must refuse it too. Without
--write the vectors file must equal what this script makes; --write writes it.

**--report:** the engine's `toml-suite` report lines (tests/suite_tests.cpp: each file toml-test
lists for TOML 1.0.0) are compared with two oracles: toml-test's own JSON beside the file, and
Python's tomllib (3.11+) reading the file, both as toml-test's tagged values (floats by value, nan
as nan; date-times as times, RFC 3339's T and Z, a fraction's trailing zeros dropped). An invalid
file must be refused, by the engine and by tomllib.
"""
import datetime
import json
import math
import os
import struct
import sys
import tomllib

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
VECTORS = os.path.join(REPO, "src-shared", "ops", "parse", "toml-parse", "vectors", "made.json")
SUITE = os.path.join(REPO, "src-shared", "toml", "toml-test")

KIND = {"null": 0, "false": 1, "true": 2, "number": 3, "string": 4, "array": 5, "object": 6}
INTEGER = 8
SINGLE, DOUBLE, LITERAL, FOLDED = 1, 2, 3, 4
KEY_SHIFT, DATE_SHIFT = 3, 6
OFFSET_DT, LOCAL_DT, LOCAL_DATE, LOCAL_TIME = 1, 2, 3, 4
NON_FINITE = 1 << 12


def item(kind, offset, length, flags=0, style=0, count=0, first=0, key_delta=0, key_length=0):
    b = bytes([KIND[kind], flags]) + offset.to_bytes(6, "little") + length.to_bytes(6, "little")
    b += struct.pack("<HIIII", style, count, first, key_delta, key_length)
    return b


def record(source, items, root, depth):
    out = source + b"".join(items)
    t = b"BMR1" + struct.pack("<HHQQQII", 2, 3, len(items), root, len(source), depth, 0)
    return (out + t + bytes(64 - len(t))).hex()


def at(text, offset):
    b = text.encode("utf-8") if isinstance(text, str) else text
    head = b[:offset]
    line = head.count(b"\n") + 1
    start = head.rfind(b"\n") + 1
    column = len(head[start:].decode("utf-8", errors="replace")) + 1
    return {"line": str(line), "column": str(column), "offset": str(offset)}


ERR = "parse.toml.parse.errors."


def cases():
    out = []

    def ok(name, text, rec):
        tomllib.loads(text)  # Python reads it too
        out.append({"name": name, "in": {"in": {"text": text}}, "out": {"out": {"hex": rec}}})

    def err(name, value, key, values, params=None):
        raw = bytes.fromhex(value["hex"]) if "hex" in value else value["text"].encode("utf-8")
        try:
            tomllib.loads(raw.decode("utf-8"))
            # Valid TOML that BitsMixer refuses: its own limit, and integers past 64 bits (TOML
            # 1.0: an implementation must refuse what it can't hold; Python's ints hold them)
            if key not in ("limitDepth", "integerRange"):
                raise SystemExit(f"tomllib reads the error case {name!r}")
        except (tomllib.TOMLDecodeError, UnicodeDecodeError):
            pass
        c = {"name": name, "in": {"in": value}, "error": {"key": ERR + key, "values": values}}
        if params:
            c["params"] = params
        out.append(c)

    # a = 1: the member, then the root (the whole input)
    s = "a = 1\n"
    ok("a key and an integer", s, record(s.encode(), [
        item("number", 4, 1, flags=INTEGER, key_delta=4, key_length=1),
        item("object", 0, 6, count=1, first=0),
    ], root=1, depth=1))

    # A table: from its name in the header to its section's end; a basic string with its quotes
    s = '[t]\nb = "x"\n'
    ok("a table and a string", s, record(s.encode(), [
        item("string", 8, 3, style=DOUBLE, key_delta=4, key_length=1),
        item("object", 1, 10, count=1, first=0, key_delta=0, key_length=1),
        item("object", 0, 12, count=1, first=1),
    ], root=2, depth=2))

    # A local date: a string flagged with its kind
    s = "d = 1979-05-27\n"
    ok("a local date", s, record(s.encode(), [
        item("string", 4, 10, style=LOCAL_DATE << DATE_SHIFT, key_delta=4, key_length=1),
        item("object", 0, 15, count=1, first=0),
    ], root=1, depth=1))

    # A quoted key, hex, a float, inf
    s = "'k' = 0xff\nf = 1_0.5\ni = -inf\n"
    ok("a literal key, hex, a float, inf", s, record(s.encode(), [
        item("number", 6, 4, flags=INTEGER, style=SINGLE << KEY_SHIFT, key_delta=6, key_length=3),
        item("number", 15, 5, key_delta=4, key_length=1),
        item("number", 25, 4, style=NON_FINITE, key_delta=4, key_length=1),
        item("object", 0, 30, count=3, first=0),
    ], root=3, depth=1))

    # The errors
    def e(name, source, which, offset, **more):
        err(name, {"text": source}, which, {**at(source, offset), **more})

    e("a key twice", "a = 1\na = 2\n", "duplicateKey", 6, key="a")
    e("a table twice", "[a]\n[a]\n", "duplicateTable", 4, key="a")
    e("a leading zero", "a = 01\n", "badNumber", 4, text="01")
    e("an integer past 64 bits", "a = 9223372036854775808\n", "integerRange", 4,
      text="9223372036854775808")
    e("a month 13", "a = 1979-13-01\n", "badDate", 4, text="1979-13-01")
    e("an unterminated string", 'a = "x\n', "unterminatedString", 4)
    e("an escape TOML 1.0 hasn't", 'a = "\\q"\n', "badEscape", 5, escape="\\q")
    e("no equals sign", "a 1\n", "expectedEquals", 2, key="a", found="`1`")
    e("no value", "a =\n", "expectedValue", 3, found="the end of the line")
    e("two values on a line", "a = 1 2\n", "expectedNewline", 6, after="the value", found="`2`")
    e("an inline table extended", "a = {b = 1}\n[a.c]\n", "inlineFrozen", 12, key="a")
    e("an array of tables over a static array", "a = []\n[[a]]\n", "appendToStatic", 7, key="a")
    e("a table over a value", "a = 1\n[a.b]\n", "notATable", 6, key="a")
    e("a dotted key into a defined table", "[a.b]\n[a]\nb.c = 1\n", "tableDefined", 10, key="a.b")
    e("an unclosed array", "a = [1, 2\n", "unclosedArray", 4)
    e("no comma in an array", "a = [1 2]\n", "expectedArrayEnd", 7, found="`2`")
    e("an unclosed inline table", "a = {b = 1\n", "unclosedInline", 4)
    e("no comma in an inline table", "a = {b = 1 c = 2}\n", "expectedInlineEnd", 11, found="`c`")
    e("an unclosed header", "[a\n", "badHeader", 2, close="]", found="the end of the line")
    e("no key", "= 1\n", "expectedKey", 0, found="`=`")
    e("a control character in a string", 'a = "\x01"\n', "controlChar", 5, char="0x01")
    b = b'a = "\xff"\n'
    err("invalid UTF-8", {"hex": b.hex()}, "badUtf8", at(b, 5))
    err("a UTF-16LE BOM", {"hex": "fffe61003d0031000a00"}, "notUtf8Bom", {"encoding": "UTF-16LE"})
    err("UTF-16LE without a BOM", {"hex": "61003d003100"}, "notUtf8Zeros", {"encoding": "UTF-16LE"})
    s = "a = [[[1]]]\n"
    err("deeper than Deepest nesting", {"text": s}, "limitDepth", {**at(s, 6), "limit": "2"},
        {"maxDepth": 2})
    return out


def vectors():
    return {
        "source": "Made (task 124) from TOML 1.0.0 (keys, strings, integers, floats, booleans, "
        "date-times, arrays, tables, inline tables, arrays of tables) and BitsMixer's limits. "
        "Accepted cases: the record written by scripts/bitsmixer/toml-oracle.py from an item table "
        "made by hand from record.h's layout, the text read by Python's tomllib too; errors: the "
        "line, column and byte offset worked out from the offset each names, and tomllib refuses "
        "each. toml-test's files are the runner's (tests/suite_tests.cpp)",
        "made": True,
        "cases": cases(),
    }


# ---- the suite ------------------------------------------------------------------------------------


def tagged(v):
    """tomllib's value as toml-test's tagged JSON"""
    if isinstance(v, dict):
        return {k: tagged(x) for k, x in v.items()}
    if isinstance(v, list):
        return [tagged(x) for x in v]
    if isinstance(v, bool):
        return {"type": "bool", "value": "true" if v else "false"}
    if isinstance(v, int):
        return {"type": "integer", "value": str(v)}
    if isinstance(v, float):
        return {"type": "float", "value": "nan" if math.isnan(v) else repr(v).replace("inf", "inf")}
    if isinstance(v, datetime.datetime):
        kind = "datetime" if v.tzinfo else "datetime-local"
        return {"type": kind, "value": v.isoformat()}
    if isinstance(v, datetime.date):
        return {"type": "date-local", "value": v.isoformat()}
    if isinstance(v, datetime.time):
        return {"type": "time-local", "value": v.isoformat()}
    return {"type": "string", "value": v}


def norm_time(kind, s):
    """A date-time as a value: Python's, from RFC 3339's forms"""
    s = s.replace("z", "Z").replace("t", "T")
    if len(s) > 10 and s[10] == " ":
        s = s[:10] + "T" + s[11:]
    if kind == "time-local":
        return datetime.time.fromisoformat(s)
    if kind == "date-local":
        return datetime.date.fromisoformat(s)
    return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))


def same(a, b):
    if isinstance(a, dict) and set(a) == {"type", "value"} and isinstance(b, dict) and set(b) == {"type", "value"}:
        if a["type"] != b["type"]:
            return False
        t = a["type"]
        if t == "float":
            x, y = float(a["value"]), float(b["value"])
            return (math.isnan(x) and math.isnan(y)) or x == y
        if t in ("datetime", "datetime-local", "date-local", "time-local"):
            return norm_time(t, a["value"]) == norm_time(t, b["value"])
        return a["value"] == b["value"]
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


def check_report(files):
    seen = valid = suite_ok = toml_ok = invalid = refused = py_refused = 0
    bad = []
    for f in files:
        for line in open(f, encoding="utf-8"):
            r = json.loads(line)
            if r.get("op") != "toml-suite":
                continue
            seen += 1
            rel = r["file"][len("toml/toml-test/"):]
            path = os.path.join(SUITE, *rel.split("/"))
            result = r["result"]
            raw = open(path, "rb").read()
            try:
                py = tomllib.loads(raw.decode("utf-8"))
                py_error = None
            except (tomllib.TOMLDecodeError, UnicodeDecodeError, ValueError) as ex:
                py, py_error = None, ex
            if rel.startswith("valid/"):
                valid += 1
                if result.startswith("error"):
                    bad.append(f"{rel}: refused ({result[:60]})")
                    continue
                got = json.loads(result)
                want = json.load(open(path[:-5] + ".json", encoding="utf-8"))
                if same(got, want):
                    suite_ok += 1
                else:
                    bad.append(f"{rel}: not toml-test's JSON")
                if py_error is None and same(got, tagged(py)):
                    toml_ok += 1
                elif py_error is None:
                    bad.append(f"{rel}: not tomllib's")
                else:
                    print(f"  note: tomllib refuses the valid {rel}: {py_error}")
            else:
                invalid += 1
                if result.startswith("error"):
                    refused += 1
                else:
                    bad.append(f"{rel}: read, but toml-test says it's invalid")
                if py_error is not None:
                    py_refused += 1
                else:
                    print(f"  note: tomllib reads the invalid {rel}")
    print(f"toml-suite: {seen} report lines; {valid} valid: {suite_ok} equal toml-test's JSON, "
          f"{toml_ok} equal tomllib's; {invalid} invalid: {refused} refused ({py_refused} by tomllib "
          f"too); {len(bad)} different")
    for b in bad:
        print("  DIFFERENT", b)
    return not bad and seen > 0


GRAPH = os.path.join(REPO, "src-shared", "ops", "graphs", "toml-record.json")


def as_json(v):
    """tomllib's value as Format JSON writes a TOML tree: a date-time as its RFC 3339 text"""
    if isinstance(v, dict):
        return {k: as_json(x) for k, x in v.items()}
    if isinstance(v, list):
        return [as_json(x) for x in v]
    if isinstance(v, (datetime.datetime, datetime.date, datetime.time)):
        return v.isoformat().replace("+00:00", "Z")
    return v


def check_graphs():
    g = json.load(open(GRAPH, encoding="utf-8"))
    nodes = g["graph"]["nodes"]
    value = as_json(tomllib.loads(nodes["pyproject"]["value"]["text"]))
    want = {
        "json": value,
        "names": [t["name"] for t in value["tool"]["targets"]],
        "released": value["project"]["released"],
    }
    bad = 0
    for step in g["steps"]:
        node = step["request"]["node"]
        text = step["expect"].get("out", {}).get("text")
        if node in want and text is not None:
            got = text if node == "released" else json.loads(text)
            if got != want[node]:
                print("  DIFFERENT", node, text)
                bad += 1
    print(f"toml-oracle --graphs: {len(want)} expected texts, {bad} different")
    return bad == 0


def main():
    args = sys.argv[1:]
    if "--graphs" in args:
        sys.exit(0 if check_graphs() else 1)
    if "--report" in args:
        i = args.index("--report")
        sys.exit(0 if check_report(args[i + 1:]) else 1)
    want = json.dumps(vectors(), indent=2, ensure_ascii=False) + "\n"
    if "--write" in args:
        with open(VECTORS, "w", encoding="utf-8", newline="\n") as f:
            f.write(want)
        print("wrote", os.path.relpath(VECTORS, REPO), len(vectors()["cases"]), "cases")
        return
    have = open(VECTORS, encoding="utf-8").read() if os.path.exists(VECTORS) else ""
    if have != want:
        print("DIFFERENT:", os.path.relpath(VECTORS, REPO), "isn't what toml-oracle.py makes (--write)")
        sys.exit(1)
    print("toml-oracle:", len(vectors()["cases"]), "vector cases, 0 different")


if __name__ == "__main__":
    main()
