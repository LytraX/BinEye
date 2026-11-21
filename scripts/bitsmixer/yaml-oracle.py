#!/usr/bin/env python3
"""Parse YAML's expected outputs, outside the engine (task 124).

    python -I scripts/bitsmixer/yaml-oracle.py [--write] [--report <report.jsonl> ...]

**The vectors** (src-shared/ops/parse/yaml-parse/vectors/made.json): Python has no YAML parser, so
an accepted case's record is written here from an item table made by hand from record.h's layout
(ENGINE.md, "Records"): each item's kind, flags, style, range, children and name, worked out from
the case's text and the indexer's rules (record/yaml_index.h). An error case's line, column (in
characters) and byte offset are worked out from the offset the case names. Without --write the
vectors file must equal what this script makes; --write writes it.

**--report:** the engine's `yaml-suite` report lines (tests/suite_tests.cpp: each case of the YAML
test suite with a JSON form, read with Document: All and written by Format JSON, minified) are
compared, in Python, with the suite's own in.json (one JSON value per document): the same values,
a bool never a number. A case the suite marks `error` must be refused; a case in
src-shared/yaml/ryml-fails.json must still be read wrong (rapidyaml's, with its reason).
"""
import json
import os
import struct
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
VECTORS = os.path.join(REPO, "src-shared", "ops", "parse", "yaml-parse", "vectors", "made.json")
SUITE = os.path.join(REPO, "src-shared", "yaml", "test-suite")
FAILS = os.path.join(REPO, "src-shared", "yaml", "ryml-fails.json")

# record.h
KIND = {"null": 0, "false": 1, "true": 2, "number": 3, "string": 4, "array": 5, "object": 6, "alias": 7}
INTEGER, SYNTHETIC = 8, 64
SINGLE, DOUBLE, LITERAL, FOLDED = 1, 2, 3, 4
KEY_SHIFT = 3
TAGGED, ANCHORED, COMPLEX_KEY, NON_FINITE = 1 << 9, 1 << 10, 1 << 11, 1 << 12
TRAILER_ALIASES = 2


def item(kind, offset, length, flags=0, style=0, count=0, first=0, key_delta=0, key_length=0):
    b = bytes([KIND[kind], flags]) + offset.to_bytes(6, "little") + length.to_bytes(6, "little")
    b += struct.pack("<HIIII", style, count, first, key_delta, key_length)
    assert len(b) == 32
    return b


def record(source, items, root, depth, flags=0, documents=1, fmt=2):
    out = source + b"".join(items)
    t = b"BMR1" + struct.pack("<HHQQQII", 2, fmt, len(items), root, len(source), depth, flags)
    t += struct.pack("<I", documents if fmt == 2 else 0)
    return (out + t + bytes(64 - len(t))).hex()


def at(text, offset):
    """The line and column (in characters) of a byte offset of a UTF-8 text"""
    b = text.encode("utf-8") if isinstance(text, str) else text
    head = b[:offset]
    line = head.count(b"\n") + 1
    start = head.rfind(b"\n") + 1
    column = len(head[start:].decode("utf-8", errors="replace")) + 1
    return {"line": str(line), "column": str(column), "offset": str(offset)}


ERR = "parse.yaml.parse.errors."
LAUGHS = os.path.join(os.path.dirname(VECTORS), "billion-laughs.yaml")
NAMES = "abcdefghi"


def laughs_text():
    """The classic YAML bomb's shape: a: &a ["lol" x 9], then each line nine aliases of the last"""
    lines = []
    for n, name in enumerate(NAMES):
        items = ['"lol"'] * 9 if n == 0 else [f"*{NAMES[n - 1]}"] * 9
        lines.append(f"{name}: &{name} [{','.join(items)}]\n")
    return "".join(lines)


def laughs_record():
    text = laughs_text()
    items, members, copies = [], [], []
    pos = 0
    for n, line in enumerate(text.splitlines(keepends=True)):
        seq = pos + line.index("[")
        end = pos + line.index("]") + 1
        first = len(items)
        k = seq + 1
        for _ in range(9):
            if n == 0:
                items.append(item("string", k, 5, style=DOUBLE))
                k += 6
            else:
                items.append(item("alias", k, 2, first=copies[-1]))
                k += 3
        # The sequence, anchored: its copy (no name) as it completes, then its member
        items.append(item("array", seq, end - seq, style=ANCHORED, count=9, first=first))
        copies.append(len(items) - 1)
        members.append(item("array", seq, end - seq, style=ANCHORED, count=9, first=first,
                            key_delta=seq - pos, key_length=1))
        pos += len(line)
    first = len(items)
    items += members
    items.append(item("object", 0, len(text) - 1, count=9, first=first))
    return record(text.encode(), items, root=len(items) - 1, depth=2, flags=TRAILER_ALIASES)


def cases():
    out = []

    def ok(name, text, rec, params=None):
        c = {"name": name, "in": {"in": {"text": text}}, "out": {"out": {"hex": rec}}}
        if params:
            c["params"] = params
        out.append(c)

    def err(name, value, key, values, params=None):
        c = {"name": name, "in": {"in": value}, "error": {"key": ERR + key, "values": values}}
        if params:
            c["params"] = params
        out.append(c)

    # a: 1 -- the member (a number, named `a`), then the mapping (from its first name to its last
    # value's end)
    s = "a: 1\n"
    ok("a mapping with a number", s, record(s.encode(), [
        item("number", 3, 1, flags=INTEGER, key_delta=3, key_length=1),
        item("object", 0, 4, count=1, first=0),
    ], root=1, depth=1))

    # Quoted and block scalars keep their quotes and their header: the reader reads them
    s = "a: 'x''y'\nb: |\n  line\n"
    ok("quoted and block scalars", s, record(s.encode(), [
        item("string", 3, 6, style=SINGLE, key_delta=3, key_length=1),
        # the literal block from its `|` to its content's end, its indentation (2) in `count`
        item("string", 13, 9, style=LITERAL, count=2, key_delta=3, key_length=1),
        item("object", 0, 22, count=2, first=0),
    ], root=2, depth=1))

    # - &a x / - *a -- the anchor's copy is written as its node completes (item 0), before the
    # sequence's run; the alias's item points at it
    s = "- &a x\n- *a\n"
    ok("an anchor and its alias", s, record(s.encode(), [
        item("string", 5, 1, style=ANCHORED),
        item("string", 5, 1, style=ANCHORED),
        item("alias", 9, 2, first=0),
        item("array", 0, 11, count=2, first=1),
    ], root=3, depth=1, flags=TRAILER_ALIASES))

    # Several documents: All is an array of them with no bytes of its own; First, the first
    s = "a\n---\nb\n"
    ok("several documents, all", s, record(s.encode(), [
        item("string", 0, 1),
        item("string", 6, 1),
        item("array", 0, 0, flags=SYNTHETIC, count=2, first=0),
    ], root=2, depth=1, documents=2), {"document": "all"})
    ok("several documents, the first", s, record(s.encode(), [
        item("string", 0, 1),
    ], root=0, depth=0, documents=2))

    # A tag that isn't a standard one is kept as a flag; the value is read as written (1: a number)
    s = "!custom 1\n"
    ok("a kept tag", s, record(s.encode(), [
        item("number", 8, 1, flags=INTEGER, style=TAGGED),
    ], root=0, depth=0))

    # A complex key: its range is the name's, flagged; the mapping starts at its `?`
    s = "? [a, b]\n: c\n"
    ok("a complex key", s, record(s.encode(), [
        item("string", 3, 1),
        item("string", 6, 1),
        item("string", 11, 1, style=COMPLEX_KEY, key_delta=9, key_length=6),
        item("object", 0, 12, count=1, first=2),
    ], root=3, depth=2))

    # Billion laughs: nine anchored lines, each nine aliases of the line before. Parsed, it's 100
    # items: each line's run of 9 (strings, then aliases), then its sequence's anchor copy; the
    # mapping's 9 members; the root. Walked whole it would be 9^9 strings: the reader stops
    out.append({"name": "billion laughs", "in": {"in": {"file": "billion-laughs.yaml"}},
                "out": {"out": {"hex": laughs_record()}}})

    # The errors
    err("empty", {"text": ""}, "empty", {})
    err("only a comment", {"text": "# nothing\n"}, "empty", {})
    err("a UTF-16LE BOM", {"hex": "fffe61000a00"}, "notUtf8Bom", {"encoding": "UTF-16LE"})
    err("UTF-16LE without a BOM", {"hex": "61003a00"}, "notUtf8Zeros", {"encoding": "UTF-16LE"})
    b = b"a: \xc3\x28\n"
    err("invalid UTF-8", {"hex": b.hex()}, "badUtf8", at(b, 3))
    # An unclosed flow sequence: ryml finds it where the next line starts, and says no more than
    # "parse error" (so the error has no detail)
    s = "a: [1, 2\nb: 3\n"
    err("an unclosed flow sequence", {"text": s}, "invalid", at(s, 9))
    s = "a: *x\n"
    err("an alias with no anchor", {"text": s}, "aliasUnknown", {**at(s, 3), "alias": "*x"})
    s = "a: &x [*x]\n"
    err("an alias inside its own anchor", {"text": s}, "aliasCycle",
        {**at(s, 7), "alias": "*x", "path": "$['a'][0]"})
    s = "a: !!int abc\n"
    err("a standard tag that doesn't fit", {"text": s}, "tagMismatch",
        {**at(s, 9), "tag": "!!int", "text": "abc"})
    s = "[[[1]]]"
    err("deeper than Deepest nesting", {"text": s}, "limitDepth", {**at(s, 2), "limit": "2"},
        {"maxDepth": 2})
    s = "[1, 2, 3]"
    err("more than Most values", {"text": s}, "limitItems", {**at(s, 7), "limit": "2"},
        {"maxItems": 2})
    # The yaml fuzz target's findings (task 124), refused by ryml's own checks (on in
    # yaml_index.cpp) wherever ryml stops: the key alone. The first: three anchors pending where
    # ryml keeps two
    out.append({"name": "three anchors pending (the fuzz target's finding)",
                "params": {"document": "all"},
                "in": {"in": {"hex": b'a: &x [)\x01a: &xa: &xa: &x [1, "two", 0x3x [1, "two", 0x3]\x01-?'.hex()}},
                "error": ERR + "unreadable"})
    # Its second: a path of ryml's that reports through its process-wide callbacks (set now)
    out.append({"name": "a %TAG-like line ryml refuses through its own callbacks (the fuzz target's finding)",
                "params": {"document": "all"},
                "in": {"in": {"hex": (b"\x01}aT:A::\rG !e!" + b"\x7f" * 19 + b" g:e.com\x07400%\x01&a [x,\x00").hex()}},
                "error": ERR + "unreadable"})
    return out


def vectors():
    return {
        "source": "Made (task 124) from YAML 1.2.2 (5.2: the encodings; 6.9.2: tags; 7.1: aliases; "
        "8.1: block scalars; 9.2: documents; 10.3: the core schema) and BitsMixer's limits. "
        "Accepted cases: the record written by scripts/bitsmixer/yaml-oracle.py from an item table "
        "made by hand from record.h's layout (Python has no YAML parser); errors: the line, column "
        "and byte offset worked out from the offset each names. The YAML test suite's cases are "
        "the runner's (tests/suite_tests.cpp)",
        "made": True,
        "cases": cases(),
    }


def check_report(files):
    fails = json.load(open(FAILS, encoding="utf-8"))["cases"]
    manifest = {c["id"]: c for c in json.load(open(os.path.join(SUITE, "cases.json"), encoding="utf-8"))["cases"]}
    seen = equal = refused = ryml = 0
    bad = []
    for f in files:
        for line in open(f, encoding="utf-8"):
            r = json.loads(line)
            if r.get("op") != "yaml-suite":
                continue
            seen += 1
            cid, result = r["case"], r["result"]
            if manifest[cid].get("error"):
                if result == "refused":
                    refused += 1
                else:
                    bad.append(f"{cid}: should be refused")
                continue
            text = open(os.path.join(SUITE, *cid.split("/"), "in.json"), encoding="utf-8").read()
            docs, dec, i = [], json.JSONDecoder(), 0
            while True:
                while i < len(text) and text[i].isspace():
                    i += 1
                if i >= len(text):
                    break
                v, i = dec.raw_decode(text, i)
                docs.append(v)
            if cid in fails:
                if not result.startswith("ryml: "):
                    bad.append(f"{cid}: is in ryml-fails.json but wasn't counted apart")
                ryml += 1
                continue
            try:
                got = json.loads(result)
            except ValueError:
                bad.append(f"{cid}: {result[:80]}")
                continue
            if same(got, docs):
                equal += 1
            else:
                bad.append(f"{cid}: {result[:80]}")
    print(f"yaml-suite: {seen} report lines, {equal} equal the suite's JSON, {refused} refused as the "
          f"suite says, {ryml} that ryml reads wrong; {len(bad)} different")
    for b in bad:
        print("  DIFFERENT", b)
    return not bad and seen > 0


def same(a, b):
    """JSON values equal, a bool never a number"""
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    return type(a) is type(b) and a == b


GRAPH = os.path.join(REPO, "src-shared", "ops", "graphs", "yaml-record.json")

# The graph scenario's values, written here from YAML 1.2.2's core schema: what each expected JSON
# text must be
DEFAULTS = {"restart": "always", "image": "nginx:1.27"}
GRAPH_VALUES = {
    "json": {
        "x-defaults": DEFAULTS,
        "services": {
            "web": {"<<": DEFAULTS, "ports": ["80:80", 443]},
            "db": {"image": "postgres", "enabled": "yes", "replicas": 16, "ratio": 0.5},
        },
    },
    "matches": ["nginx:1.27", "nginx:1.27", "postgres"],
    "docsJson": [{"a": 1}, {"b": ["x", None]}],
    "image": "nginx:1.27",
}


def check_graphs():
    g = json.load(open(GRAPH, encoding="utf-8"))
    bad = 0
    for step in g["steps"]:
        node = step["request"]["node"]
        out = step["expect"].get("out", {})
        if node in GRAPH_VALUES and "text" in out:
            text = out["text"]
            v = text if node == "image" else json.loads(text)
            if not same(v, GRAPH_VALUES[node]):
                print("  DIFFERENT", node, text)
                bad += 1
    if g["graph"]["nodes"]["laughs"]["value"]["text"] != laughs_text():
        print("  DIFFERENT: the scenario's billion laughs isn't the vector's")
        bad += 1
    print(f"yaml-oracle --graphs: {len(GRAPH_VALUES)} expected texts, {bad} different")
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
        with open(LAUGHS, "w", encoding="utf-8", newline="\n") as f:
            f.write(laughs_text())
        with open(VECTORS, "w", encoding="utf-8", newline="\n") as f:
            f.write(want)
        print("wrote", os.path.relpath(VECTORS, REPO), len(vectors()["cases"]), "cases")
        return
    have = open(VECTORS, encoding="utf-8").read() if os.path.exists(VECTORS) else ""
    laughs = open(LAUGHS, encoding="utf-8", newline="").read() if os.path.exists(LAUGHS) else ""
    if laughs != laughs_text():
        print("DIFFERENT:", os.path.relpath(LAUGHS, REPO), "isn't what yaml-oracle.py makes (--write)")
        sys.exit(1)
    if have != want:
        print("DIFFERENT:", os.path.relpath(VECTORS, REPO), "isn't what yaml-oracle.py makes (--write)")
        sys.exit(1)
    print("yaml-oracle:", len(vectors()["cases"]), "vector cases, 0 different")


if __name__ == "__main__":
    main()
