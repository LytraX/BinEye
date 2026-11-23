#!/usr/bin/env python3
"""The Query node's and Format JSON's expected outputs, outside the engine (task 121).

    python -I scripts/bitsmixer/query-oracle.py [--write] [--report <report.jsonl> ...]

**Query** (parse.record.query): the input record is json-oracle.py's (Python's json module). The
values a query finds are found here by a small JSONPath walker of its own, over json's tree: names
(`.a`, `['a']`, the last member of a name), `[n]` (from the end when negative), `[*]` and `.*`,
slices `[a:b:c]`, the descendant segment `..`, and filters `[?@.k]`, `[?@.k OP literal]` and
`[?@.k[0] OP literal]` with ==, !=, <, <=, >, >= (numbers as floats, strings by code point, other
kinds equal only to their own). The expected record is the input's bytes but its trailer, then
each match's item (json-oracle's, its name taken off), then the root (an array of the matches, with
no bytes of its own), then the trailer with the new counts (ENGINE.md, "Query"). The count is a
number value, as pin-oracle.py makes one.

**Format JSON** (parse.json.format): this script writes its cases (records of made JSON texts, and
of a Query's result); their expected text is json-oracle.py's layout of json's own tokens by their
spans (`format_record`), which json-oracle.py checks again.

**--report:** the engine's report lines `jsonpath-query` (tests/jsonpath_tests.cpp: each case of the
JSONPath Compliance Test Suite the engine passes, run as the Query node, then Format minified) are
compared with the suite's own `result` (or one of its `results`), as JSON values in order (a bool is
never a number), and each match's text must be its own text in the case's document.

Without --write it checks the vectors files; with --write it writes them from the cases below.
"""
import importlib.util
import json
import os
import re
import struct
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(REPO, "scripts", "bitsmixer", file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


jo = load("json_oracle", "json-oracle.py")
po = load("pin_oracle", "pin-oracle.py")

OPS = os.path.join(REPO, "src-shared", "ops", "parse")
CTS = os.path.join(REPO, "src-shared", "jsonpath", "cts", "cts.json")
SYNTHETIC = 64

# ---- the walker ----------------------------------------------------------------------------------

SEG = re.compile(
    r"(?P<desc>\.\.)?"
    r"(?:"
    r"\.(?P<dotname>[A-Za-z_][A-Za-z0-9_]*)"
    r"|(?P<dotstar>\.\*)"
    r"|\['(?P<qname>[^']*)'\]"
    r"|\[(?P<index>-?\d+)\]"
    r"|\[(?P<slice>-?\d*:-?\d*(?::-?\d+)?)\]"
    r"|\[\*\]"
    r"|\[\?(?P<fn>match|search)\(@\.(?P<rkey>[A-Za-z_][A-Za-z0-9_]*),\s*'(?P<rx>[^']*)'\)\]"
    r"|\[\?@\.(?P<fkey>[A-Za-z_][A-Za-z0-9_]*)(?:\[(?P<fidx>-?\d+)\])?"
    r"(?:\s*(?P<op>==|!=|<=|>=|<|>)\s*(?P<lit>-?\d+(?:\.\d+)?|'[^']*'|\"[^\"]*\"|true|false|null))?\]"
    r"|(?P<descname>(?<=\.\.)[A-Za-z_][A-Za-z0-9_]*)"
    r"|(?P<descstar>(?<=\.\.)\*)"
    r")"
)


def last_of(n, name):
    if n.kind != "object" or name not in n.names:
        return None
    return n.children[len(n.names) - 1 - n.names[::-1].index(name)]


def scalar(n):
    """(type, value) for a comparison"""
    if n is None:
        return ("nothing", None)
    if n.kind == "number":
        return ("number", float(n.text))
    if n.kind == "string":
        return ("string", n.text)
    if n.kind in ("true", "false"):
        return ("bool", n.kind == "true")
    if n.kind == "null":
        return ("null", None)
    return ("tree", id(n))


def literal(t):
    if t in ("true", "false"):
        return ("bool", t == "true")
    if t == "null":
        return ("null", None)
    if t[0] in "'\"":
        return ("string", t[1:-1])
    return ("number", float(t))


def compare(a, op, b):
    eq = a[0] == b[0] and a[1] == b[1]
    if op == "==":
        return eq
    if op == "!=":
        return not eq
    lt = a[0] == b[0] and a[0] in ("number", "string") and a[1] < b[1]
    gt = a[0] == b[0] and a[0] in ("number", "string") and a[1] > b[1]
    return {"<": lt, ">": gt, "<=": lt or eq, ">=": gt or eq}[op]


def select(n, m):
    """One selector on one node: the nodes it finds"""
    g = m.groupdict()
    name = g["dotname"] if g["dotname"] is not None else g["qname"] if g["qname"] is not None else g["descname"]
    if name is not None:
        c = last_of(n, name)
        return [c] if c is not None else []
    if g["index"] is not None:
        if n.kind != "array":
            return []
        i = int(g["index"])
        i = i + len(n.children) if i < 0 else i
        return [n.children[i]] if 0 <= i < len(n.children) else []
    if g["slice"] is not None:
        if n.kind != "array":
            return []
        parts = (g["slice"].split(":") + [""])[:3]
        start, end, step = (int(p) if p else None for p in parts)
        return n.children[slice(start, end, 1 if step is None else step)] if step != 0 else []
    if g["fn"] is not None:
        # match() and search() (task 132): I-Regexp, here only patterns whose dot is RFC 9485's
        # [^\n\r] and whose other syntax Python's re reads the same; match is the whole string
        rx = re.compile(g["rx"].replace(".", r"[^\n\r]"))
        out = []
        for c in n.children:
            v = scalar(last_of(c, g["rkey"]))
            if v[0] == "string" and (rx.fullmatch(v[1]) if g["fn"] == "match" else rx.search(v[1])):
                out.append(c)
        return out
    if g["fkey"] is not None:
        out = []
        for c in n.children:
            v = last_of(c, g["fkey"])
            if v is not None and g["fidx"] is not None:
                i = int(g["fidx"])
                v = v.children[i] if v.kind == "array" and -len(v.children) <= i < len(v.children) else None
            if g["op"] is None:
                if v is not None:
                    out.append(c)
            elif compare(scalar(v), g["op"], literal(g["lit"])):
                out.append(c)
        return out
    # [*], .*, ..*
    return list(n.children)


def preorder(n):
    yield n
    for c in n.children:
        yield from preorder(c)


def walk(root, path):
    assert path.startswith("$")
    rest = path[1:]
    nodes = [root]
    while rest:
        m = SEG.match(rest)
        assert m and m.end() > 0, "the walker can't read " + rest
        rest = rest[m.end():]
        out = []
        for n in nodes:
            for d in (preorder(n) if m.group("desc") else [n]):
                out.extend(select(d, m))
        nodes = out
    return nodes


# ---- Query's record ------------------------------------------------------------------------------

def item_bytes(it):
    return (bytes([it["kind"], it["flags"]]) + it["offset"].to_bytes(6, "little") +
            it["length"].to_bytes(6, "little") + b"\0\0" +
            struct.pack("<IIII", it["count"], it["first"], it["keyDelta"], it["keyLength"]))


def byte_starts(text, skip=0):
    starts = [0] * (len(text) + 1)
    acc = skip
    for i, ch in enumerate(text):
        starts[i] = acc
        acc += len(ch.encode("utf-8"))
    starts[len(text)] = acc
    return starts


def query_expected(text, path, max_matches=1 << 20):
    data = text.encode("utf-8")
    rec, items = jo.record(data)
    root = jo.scan(text)
    found = walk(root, path)
    if len(found) > max_matches:
        return ("limitMatches", {"limit": str(max_matches)})
    starts = byte_starts(text)
    at = {(it["offset"], it["length"]): i for i, it in enumerate(items)}
    out = bytearray(rec[:-64])
    for n in found:
        it = dict(items[at[(starts[n.start], starts[n.end] - starts[n.start])]])
        it["keyDelta"] = it["keyLength"] = 0
        it["flags"] &= ~(jo.DUP | jo.KEY_ESC | jo.KEY_LONE)
        out += item_bytes(it)
    count = len(found)
    out += item_bytes({"kind": 5, "flags": SYNTHETIC, "offset": 0, "length": 0, "count": count,
                       "first": len(items) if count else 0, "keyDelta": 0, "keyLength": 0})
    version, fmt, n_items, _root, items_off, depth, flags = struct.unpack("<HHQQQII", rec[-60:-24])
    trailer = b"BMR1" + struct.pack("<HHQQQII", version, fmt, n_items + count + 1, n_items + count,
                                    items_off, min(depth + 1, 4096), flags)
    out += trailer + b"\0" * (64 - len(trailer))
    return bytes(out), po.number_value(str(count))


# ---- the vectors' cases --------------------------------------------------------------------------

DOC = ('{"items": [{"name": "pen", "price": 2.5, "tags": ["x", "blue"], "id": 1},'
       ' {"name": "book", "price": 12, "tags": ["paper"], "id": 2},'
       ' {"name": "cup\\u00e9", "price": 7.0, "tags": [], "id": 3, "name": "mug"},'
       ' {"name": "lamp", "price": 1e2, "tags": ["x"], "id": 4}],'
       ' "a": {"b": "deep", "id": "a-id"}, "users": [{"role": "admin", "name": "Ada", "id": 10},'
       ' {"role": "guest", "name": "Bo", "id": 11}, {"role": "admin", "name": "Cy", "id": 12}],'
       ' "empty": [], "none": {}, "esc": "tab\\there \\"q\\"", "big": 123456789012345678901234567890}')

QUERIES = [
    ("a name", "$.a.b"),
    ("every name of the items", "$.items[*].name"),
    ("every id, the descendant segment", "$..id"),
    ("a slice", "$.items[0:3]"),
    ("the last item", "$.items[-1]"),
    ("a filter, less than", "$.items[?@.price < 10]"),
    ("a filter on an array's first item", "$.items[?@.tags[0] == 'x']"),
    ("a filter, then a name", "$.users[?@.role == 'admin'].name"),
    ("a filter on a string", "$.users[?@.role == 'admin']"),
    ("the root", "$"),
    ("a wildcard over an object", "$.a.*"),
    ("a slice backwards", "$.items[::-1].id"),
    ("a slice with a step", "$.items[0:4:2].name"),
    ("everything", "$..*"),
    ("a name twice: the last", "$.items[2].name"),
    ("a member's existence", "$.items[?@.tags]"),
    ("no match: an empty array", "$.nothing"),
    ("no match on an empty array", "$.empty[*]"),
    ("an escape kept as written", "$.esc"),
    ("a big integer as written", "$.big"),
    ("1e2 kept as written", "$.items[3].price"),
]


FORMAT_DOCS = [
    ("nested empties", '{"a": {}, "b": [], "c": [{}, []], "d": {"e": [[]], "f": {"g": {}}}}'),
    ("escapes and numbers as written",
     '{ "s" : "tab\\there \\"q\\" \\u00e9 \\ud83d\\ude00 \\/" ,\n "n":1e2, "f": 1.0, "e": 1E-2,'
     ' "neg": -0, "big": 123456789012345678901234567890, "t": true, "z": null, "a\\u0062": "key escaped" }'),
    ("a name twice: both, in order", '{"a": 1, "b": 2, "a": 3}'),
    ("a scalar root", '  "just a string"  '),
    ("a number root", '\n42\n'),
    ("an array of mixed values", '[1, "two", [3, {"four": 4}], {"five": [5, 5.0]}, true, false, null]'),
]


def write_format():
    cases = []

    def add(name, rec, params, big=False):
        out = jo.format_record(rec, params.get("style", "pretty") == "pretty",
                               jo.INDENTS[params.get("indent", "two")])
        want = {"sha256": __import__("hashlib").sha256(out).hexdigest()} if big else {"text": out.decode("utf-8")}
        cases.append({"name": name, "params": params, "in": {"in": {"hex": rec.hex()}}, "out": {"out": want}})

    styles = [({"style": "pretty", "indent": "two"}, "pretty, 2 spaces"),
              ({"style": "pretty", "indent": "four"}, "pretty, 4 spaces"),
              ({"style": "pretty", "indent": "tab"}, "pretty, a tab"),
              ({"style": "minified"}, "minified")]
    for name, text in FORMAT_DOCS:
        rec = jo.record(text.encode("utf-8"))[0]
        for params, how in styles:
            add(f"{name}: {how}", rec, params)
    # A UTF-8 BOM: the text starts after it
    rec = jo.record(b"\xef\xbb\xbf" + b'{"bom": [1, 2]}')[0]
    add("after a UTF-8 BOM: pretty", rec, {"style": "pretty", "indent": "two"})
    # Deep nesting: 512 levels
    deep = ("[" * 511 + '{"x": 1}' + "]" * 511).encode()
    rec = jo.record(deep)[0]
    add("512 levels: pretty", rec, {"style": "pretty", "indent": "two"}, big=True)
    add("512 levels: minified", rec, {"style": "minified"}, big=True)
    # A 70,000-character string, escapes in it
    # 16 characters of source a unit, 4,375 units: 70,000 characters between the quotes
    long = '{"long": "' + "abc\\n\\u00e9xyz." * 4375 + '", "after": [1, 2]}'
    rec = jo.record(long.encode())[0]
    add("a 70,000-character string: pretty", rec, {"style": "pretty", "indent": "two"}, big=True)
    add("a 70,000-character string: minified", rec, {"style": "minified"}, big=True)
    # A Query's result: an array of the matches, each its own text
    q = query_expected(DOC, "$.items[?@.price < 10]")[0]
    add("a Query's result: pretty", q, {"style": "pretty", "indent": "two"})
    add("a Query's result: minified", q, {"style": "minified"})
    q = query_expected(DOC, "$..id")[0]
    add("a Query's result of scalars: pretty, 4 spaces", q, {"style": "pretty", "indent": "four"})
    q = query_expected(DOC, "$.nothing")[0]
    add("a Query's empty result: []", q, {"style": "pretty", "indent": "two"})
    cases.append({"name": "not a record", "params": {}, "in": {"in": {"text": "{\"a\": 1}"}},
                  "error": {"key": "parse.json.format.errors.notRecord", "values": {}}})
    write(os.path.join(OPS, "json-format", "vectors", "made.json"),
          "Made (task 121): JSON texts and Query results as records from Python's json module "
          "(json-oracle.py; the Query results' from query-oracle.py's walker); every expected text from "
          "json-oracle.py's layout of json's own tokens by their spans (format_record), run apart", cases)


def write_query():
    rec = jo.record(DOC.encode("utf-8"))[0]
    cases = []
    for name, path in QUERIES:
        out, count = query_expected(DOC, path)
        cases.append({"name": name, "params": {"expression": path}, "in": {"in": {"hex": rec.hex()}},
                      "out": {"out": {"hex": out.hex()}, "count": {"hex": count.hex()}}})
    # The limit, raisable
    cases.append({"name": "past Most matches", "params": {"expression": "$..*", "maxMatches": 5},
                  "in": {"in": {"hex": rec.hex()}},
                  "error": {"key": "parse.record.query.errors.limitMatches", "values": {"limit": "5"}}})
    out, count = query_expected(DOC, "$.items[*].name", 4)
    cases.append({"name": "exactly Most matches", "params": {"expression": "$.items[*].name", "maxMatches": 4},
                  "in": {"in": {"hex": rec.hex()}},
                  "out": {"out": {"hex": out.hex()}, "count": {"hex": count.hex()}}})
    # A wired expression: the wire wins over the parameter
    out, count = query_expected(DOC, "$.users[*].id")
    cases.append({"name": "a wired expression", "params": {"expression": "$.nothing"},
                  "in": {"in": {"hex": rec.hex()}, "expression": {"text": "$.users[*].id"}},
                  "out": {"out": {"hex": out.hex()}, "count": {"hex": count.hex()}}})
    # A query of a query's result
    q1 = query_expected(DOC, "$.items[?@.price < 10]")[0]
    cases.append({"name": "a query of a query's result", "params": {"expression": "$[*].name"},
                  "in": {"in": {"hex": q1.hex()}},
                  "out": {"out": {"hex": query_on_result(q1, ["pen", "mug"]).hex()},
                          "count": {"hex": po.number_value("2").hex()}}})
    # Errors
    cases.append({"name": "a syntax error, with its position", "params": {"expression": "$.users[?@.id=="},
                  "in": {"in": {"hex": rec.hex()}},
                  "error": {"key": "parse.record.query.errors.pathExpected",
                            "values": {"position": "16", "expected": "a value, a query or a function", "found": "the end"}}})
    for expr in ("$.items[?match(@.name, 'p.*')]", "$.items[?search(@.name, 'u')]",
                 "$.users[?match(@.name, '[A-C].')]", "$.items[?match(@.name, 'up')]"):
        out, count = query_expected(DOC, expr)
        cases.append({"name": "I-Regexp (task 132): " + expr, "params": {"expression": expr},
                      "in": {"in": {"hex": rec.hex()}},
                      "out": {"out": {"hex": out.hex()}, "count": {"hex": count.hex()}}})
    cases.append({"name": "not a record", "params": {"expression": "$"}, "in": {"in": {"text": "{\"a\": 1}"}},
                  "error": {"key": "parse.record.query.errors.notRecord", "values": {}}})
    write(os.path.join(OPS, "record-query", "vectors", "made.json"),
          "Made (task 121): queries on one JSON text; the input is its record from Python's json module "
          "(json-oracle.py), every output from scripts/bitsmixer/query-oracle.py's own walker over json's tree, "
          "the count as pin-oracle.py makes a number value", cases)


def query_on_result(q1, names):
    """A query of a query's result: `$[*].name` over the matches, the expected record by hand from q1"""
    n_items = struct.unpack("<Q", q1[-56:-48])[0]
    root_at = struct.unpack("<Q", q1[-48:-40])[0]
    items_off = struct.unpack("<Q", q1[-40:-32])[0]

    def item(i):
        b = q1[items_off + 32 * i: items_off + 32 * (i + 1)]
        return {"kind": b[0], "flags": b[1], "offset": int.from_bytes(b[2:8], "little"),
                "length": int.from_bytes(b[8:14], "little"),
                "count": struct.unpack("<I", b[16:20])[0], "first": struct.unpack("<I", b[20:24])[0],
                "keyDelta": struct.unpack("<I", b[24:28])[0], "keyLength": struct.unpack("<I", b[28:32])[0]}

    root = item(root_at)
    data = q1[:items_off]
    found = []
    for k in range(root["count"]):
        m = item(root["first"] + k)
        # The last member named "name"
        hit = None
        for j in range(m["count"]):
            c = item(m["first"] + j)
            key = data[c["offset"] - c["keyDelta"]: c["offset"] - c["keyDelta"] + c["keyLength"]]
            if json.loads(key) == "name":
                hit = c
        if hit:
            found.append(hit)
    assert [json.loads(data[h["offset"]:h["offset"] + h["length"]]) for h in found] == names
    out = bytearray(q1[:-64])
    for h in found:
        h = dict(h)
        h["keyDelta"] = h["keyLength"] = 0
        h["flags"] &= ~(jo.DUP | jo.KEY_ESC | jo.KEY_LONE)
        out += item_bytes(h)
    out += item_bytes({"kind": 5, "flags": SYNTHETIC, "offset": 0, "length": 0, "count": len(found),
                       "first": n_items, "keyDelta": 0, "keyLength": 0})
    version, fmt, _n, _r, _o, depth, flags = struct.unpack("<HHQQQII", q1[-60:-24])
    trailer = b"BMR1" + struct.pack("<HHQQQII", version, fmt, n_items + len(found) + 1, n_items + len(found),
                                    items_off, min(depth + 1, 4096), flags)
    out += trailer + b"\0" * (64 - len(trailer))
    return bytes(out)


def write(path, source, cases):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"source": source, "made": True, "cases": cases}, f, indent=2, ensure_ascii=False)
        f.write("\n")


# ---- the checks ----------------------------------------------------------------------------------

def check_query():
    path = os.path.join(OPS, "record-query", "vectors", "made.json")
    if not os.path.exists(path):
        return 0, 0
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    rec = jo.record(DOC.encode("utf-8"))[0]
    n = bad = 0
    for case in doc["cases"]:
        if "out" not in case or case["in"]["in"].get("hex") != rec.hex():
            continue
        expr = case["in"].get("expression", {}).get("text", case["params"]["expression"])
        n += 1
        out, count = query_expected(DOC, expr, case["params"].get("maxMatches", 1 << 20))
        if case["out"]["out"]["hex"] != out.hex() or case["out"]["count"]["hex"] != count.hex():
            bad += 1
            print("query-oracle: %s differs" % case["name"])
    return n, bad


def strict_equal(a, b):
    """JSON values equal, a bool never equal to a number"""
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(strict_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(strict_equal(a[k], b[k]) for k in a)
    return type(a) is type(b) and a == b


def check_report(report):
    with open(CTS, encoding="utf-8") as f:
        suite = {c["name"]: c for c in json.load(f)["tests"]}
    n = bad = 0
    with open(report, encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            if r.get("op") != "jsonpath-query":
                continue
            n += 1
            case = suite[r["case"]]
            text, document = r["result"], r["document"]
            got = json.loads(text)
            wants = [case["result"]] if "result" in case else case["results"]
            ok = any(strict_equal(got, w) for w in wants)
            # Each match is its own text in the document, byte for byte
            root = jo.scan(text)
            texts_ok = root.kind == "array" and all(text[c.start:c.end] in document for c in root.children)
            if not (ok and texts_ok):
                bad += 1
                print("query-oracle: %s: %s (%s)" % (r["case"], text, "values" if not ok else "texts"))
    print("query-oracle: %s: %d suite cases queried and formatted, %d different" % (os.path.basename(report), n, bad))
    return n, bad


def main():
    if "--write" in sys.argv:
        write_query()
        write_format()
    problems = 0
    n, bad = check_query()
    print("query-oracle: Query's vectors: %d cases checked, %d different" % (n, bad))
    problems += bad
    args = sys.argv[1:]
    for i, a in enumerate(args):
        if a == "--report":
            n, bad = check_report(args[i + 1])
            problems += bad + (0 if n else 1)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
