#!/usr/bin/env python3
"""Parse JSON's expected records, computed outside the engine with Python's json module.

    python -I scripts/bitsmixer/json-oracle.py [--write] [--dump <file>]

Parse JSON (src-shared/ops/parse/json-parse) turns JSON text into a record: the input's bytes,
then 32 bytes per item, then a 64-byte trailer (ENGINE.md, "Records"; record/record.h). This
script builds the same bytes from what Python's json module reads:

- The values, their kinds, names and order are json's: its scanner (json.scanner.py_make_scanner)
  is driven through its own hooks (parse_object, parse_array, object_pairs_hook, parse_int,
  parse_float, parse_constant), which see where each value starts and ends. Its number pattern is
  given ASCII digits (as json's C scanner reads them; RFC 8259 6). NaN and Infinity are refused.
- The rules that are RFC 8259's and not json's: the input must be UTF-8 (8.1: a UTF-16 or UTF-32
  BOM, or their zero bytes, is refused; a UTF-8 BOM is skipped); invalid UTF-8 is refused.
- What's layout, not parsing: each container's children are written when it closes, the root
  last; a name's range is found back from its value (the `:` and the closing quote before it).

Without --write it checks every case of the op's vectors files it can compute (a `sha256` out, or
an error: Python must refuse it too); with --write it fills in the hashes and writes
jsontestsuite.json from the files in vectors/jsontestsuite/. --dump prints a file's items.

**Format JSON** (parse.json.format, task 121): the text is laid out again from the spans of json's
own tokens, by the same rules (`layout`): each value's text as written and each name's as written;
minified, no whitespace between them; pretty, one member or item a line, the indent per level, `": "`
after a name, `{}` and `[]` when empty, no line break at the end. A record whose root has no bytes
of its own (a Query's matches) is laid out as an array of its children's texts. The output must
equal the engine's byte for byte, and `json.loads` of it must equal `json.loads` of the input.
Checked: the op's vectors (the input record's source is the text), and with --report the engine's
`json-format` lines (tests/jsonpath_tests.cpp: big-json.txt formatted each way; its sha256).
"""
import hashlib
import json
import json.decoder
import json.scanner
import os
import re
import struct
import sys

sys.setrecursionlimit(10000)  # json's scanner takes about four frames per level of nesting
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OP = os.path.join(REPO, "src-shared", "ops", "parse", "json-parse")
VECTORS = os.path.join(OP, "vectors")
SUITE = os.path.join(VECTORS, "jsontestsuite")
ANY_ERROR = "parse.json.parse.errors.*"

KIND = {"null": 0, "false": 1, "true": 2, "number": 3, "string": 4, "array": 5, "object": 6}
DUP, KEY_ESC, VAL_ESC, INTEGER, LONE, KEY_LONE = 1, 2, 4, 8, 16, 32

# RFC 8259 6 with ASCII digits (json's pure-Python pattern uses \d, which is any Unicode digit)
json.scanner.NUMBER_RE = re.compile(
    r"(-?(?:0|[1-9][0-9]*))(\.[0-9]+)?([eE][-+]?[0-9]+)?", re.VERBOSE | re.MULTILINE | re.DOTALL
)


class Refused(Exception):
    pass


class Node:
    def __init__(self, kind, start, end, children=None, names=None, text=None):
        self.kind, self.start, self.end = kind, start, end
        self.children = children or []
        self.names = names  # an object's member names, decoded
        self.text = text  # a string's value, decoded (with lone surrogates as Python keeps them)


class Num:
    def __init__(self, text):
        self.text = text


def scan(text):
    """The tree of one JSON text (a str), from json's scanner; Refused when json refuses it"""

    def wrap(scan_once):
        def rec(s, idx):
            value, end = scan_once(s, idx)
            if isinstance(value, Node):
                return value, end
            if isinstance(value, Num):
                return Node("number", idx, end, text=value.text), end
            if isinstance(value, str):
                return Node("string", idx, end, text=value), end
            if value is None:
                return Node("null", idx, end), end
            if value is True:
                return Node("true", idx, end), end
            if value is False:
                return Node("false", idx, end), end
            raise Refused("unexpected value %r" % (value,))

        return rec

    class Ctx:
        strict = True
        object_hook = None
        memo = {}

        @staticmethod
        def object_pairs_hook(pairs):
            return pairs

        @staticmethod
        def parse_object(s_and_end, strict, scan_once, object_hook, object_pairs_hook, memo):
            s, end = s_and_end
            pairs, stop = json.decoder.JSONObject(
                s_and_end, strict, wrap(scan_once), object_hook, object_pairs_hook, memo
            )
            node = Node("object", end - 1, stop, [v for _, v in pairs], [k for k, _ in pairs])
            return node, stop

        @staticmethod
        def parse_array(s_and_end, scan_once):
            s, end = s_and_end
            values, stop = json.decoder.JSONArray(s_and_end, wrap(scan_once))
            return Node("array", end - 1, stop, values), stop

        parse_string = staticmethod(json.decoder.scanstring)

        @staticmethod
        def parse_int(t):
            return Num(t)

        @staticmethod
        def parse_float(t):
            return Num(t)

        @staticmethod
        def parse_constant(t):
            raise Refused("json's non-standard constant " + t)

    scan_once = json.scanner.py_make_scanner(Ctx)
    ws = re.compile(r"[ \t\n\r]*")
    idx = ws.match(text, 0).end()
    try:
        node, end = wrap(scan_once)(text, idx)
    except (json.JSONDecodeError, StopIteration, RecursionError, ValueError) as e:
        raise Refused(str(e))
    end = ws.match(text, end).end()
    if end != len(text):
        raise Refused("extra data")
    return node


def sniff(data):
    """RFC 8259 8.1: UTF-8 only. The prefix to skip (a UTF-8 BOM), or Refused"""
    if data[:4] in (b"\xff\xfe\x00\x00", b"\x00\x00\xfe\xff") or data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        raise Refused("a UTF-16 or UTF-32 byte order mark")
    if len(data) >= 4 and data[0] == 0 and data[1] == 0 and data[2] == 0 and data[3] != 0:
        raise Refused("UTF-32 BE zeros")
    if len(data) >= 4 and data[0] != 0 and data[1] == 0 and data[2] == 0 and data[3] == 0:
        raise Refused("UTF-32 LE zeros")
    if len(data) >= 2 and ((data[0] == 0) != (data[1] == 0)):
        raise Refused("UTF-16 zeros")
    return 3 if data[:3] == b"\xef\xbb\xbf" else 0


def record(data, max_depth=512, max_items=16 << 20):
    """The record's bytes for `data`, or Refused"""
    skip = sniff(data)
    try:
        text = data[skip:].decode("utf-8")
    except UnicodeDecodeError as e:
        raise Refused("not UTF-8: " + str(e))
    if not text.strip(" \t\n\r"):
        raise Refused("empty")
    root = scan(text)

    # Byte offsets of every character index
    starts = [0] * (len(text) + 1)
    acc = skip
    for i, ch in enumerate(text):
        starts[i] = acc
        acc += len(ch.encode("utf-8"))
    starts[len(text)] = acc

    def depth(n):
        if n.kind not in ("array", "object"):
            return 0
        return 1 + max((depth(c) for c in n.children), default=0)

    def count(n):
        return 1 + sum(count(c) for c in n.children)

    if depth(root) > max_depth:
        raise Refused("limitDepth")
    if count(root) > max_items:
        raise Refused("limitItems")

    def name_span(value_start):
        """The member name before a value: back over whitespace, `:`, whitespace, the closing
        quote, then to the opening quote (the first `"` with an even run of backslashes before)"""
        i = value_start - 1
        while text[i] in " \t\n\r":
            i -= 1
        assert text[i] == ":"
        i -= 1
        while text[i] in " \t\n\r":
            i -= 1
        assert text[i] == '"'
        close = i
        i -= 1
        while True:
            if text[i] == '"':
                k, slashes = i - 1, 0
                while text[k] == "\\":
                    slashes += 1
                    k -= 1
                if slashes % 2 == 0:
                    return i, close + 1
            i -= 1

    def lone(s):
        return any(0xD800 <= ord(c) <= 0xDFFF for c in s)

    items = []
    dup_any = [False]

    def item(n, name=None, key=None):
        b, e = starts[n.start], starts[n.end]
        flags = 0
        key_delta = key_len = 0
        if key is not None:
            ks, ke = key
            kb, kend = starts[ks], starts[ke]
            key_delta, key_len = b - kb, kend - kb
            raw_key = text[ks:ke]
            if "\\" in raw_key:
                flags |= KEY_ESC
            if lone(name):
                flags |= KEY_LONE
        if n.kind == "string":
            if "\\" in text[n.start:n.end]:
                flags |= VAL_ESC
            if lone(n.text):
                flags |= LONE
        if n.kind == "number" and not re.search("[.eE]", n.text):
            flags |= INTEGER
        return {"kind": KIND[n.kind], "flags": flags, "offset": b, "length": e - b,
                "count": len(n.children), "first": 0, "keyDelta": key_delta, "keyLength": key_len}

    def close(n, it):
        """Writes n's children (after their own children), returns n's item with `first` set"""
        child_items = []
        for i, c in enumerate(n.children):
            key = name_span(c.start) if n.kind == "object" else None
            name = n.names[i] if n.kind == "object" else None
            ci = item(c, name, key)
            if c.kind in ("array", "object"):
                ci = close(c, ci)
            child_items.append(ci)
        if n.kind == "object":
            last = {}
            for i, nm in enumerate(n.names):
                last[nm] = i
            for i, nm in enumerate(n.names):
                if last[nm] != i:
                    child_items[i]["flags"] |= DUP
                    dup_any[0] = True
        if child_items:
            it["first"] = len(items)
        items.extend(child_items)
        return it

    root_item = item(root)
    if root.kind in ("array", "object"):
        root_item = close(root, root_item)
    items.append(root_item)

    out = bytearray(data)
    for it in items:
        out += bytes([it["kind"], it["flags"]])
        out += it["offset"].to_bytes(6, "little") + it["length"].to_bytes(6, "little") + b"\0\0"
        out += struct.pack("<IIII", it["count"], it["first"], it["keyDelta"], it["keyLength"])
    trailer = b"BMR1" + struct.pack("<HHQQQII", 1, 1, len(items), len(items) - 1, len(data),
                                    depth(root), 1 if dup_any[0] else 0)
    out += trailer + b"\0" * (64 - len(trailer))
    return bytes(out), items


# ---- Format JSON's layout (task 121) --------------------------------------------------------------

SYNTHETIC = 64
INDENTS = {"two": "  ", "four": "    ", "tab": "\t"}


def member_name(text, value_start):
    """A member's name as written, before its value: back over `:` to the opening quote"""
    i = value_start - 1
    while text[i] in " \t\n\r":
        i -= 1
    assert text[i] == ":"
    i -= 1
    while text[i] in " \t\n\r":
        i -= 1
    close = i
    i -= 1
    while True:
        if text[i] == '"':
            k, slashes = i - 1, 0
            while text[k] == "\\":
                slashes += 1
                k -= 1
            if slashes % 2 == 0:
                return text[i:close + 1]
        i -= 1


def wrap(parts, obj, pretty, indent, depth):
    o, c = ("{", "}") if obj else ("[", "]")
    if not parts:
        return o + c
    if not pretty:
        return o + ",".join(parts) + c
    inner = "\n" + indent * (depth + 1)
    return o + inner + ("," + inner).join(parts) + "\n" + indent * depth + c


def layout(text, n, pretty, indent, depth=0):
    """n's text (a node of `scan(text)`) laid out again from its tokens' spans"""
    if n.kind not in ("object", "array"):
        return text[n.start:n.end]
    parts = []
    for c in n.children:
        head = ""
        if n.kind == "object":
            head = member_name(text, c.start) + (": " if pretty else ":")
        parts.append(head + layout(text, c, pretty, indent, depth + 1))
    return wrap(parts, n.kind == "object", pretty, indent, depth)


def record_parts(rec):
    """A record's trailer and items, decoded (record.h's layout)"""
    version, fmt, n_items, root, items_off, depth, flags = struct.unpack("<HHQQQII", rec[-60:-24])

    def item(i):
        b = rec[items_off + 32 * i: items_off + 32 * (i + 1)]
        return {"kind": b[0], "flags": b[1], "offset": int.from_bytes(b[2:8], "little"),
                "length": int.from_bytes(b[8:14], "little"),
                "count": struct.unpack("<I", b[16:20])[0], "first": struct.unpack("<I", b[20:24])[0]}

    return root, items_off, item


def format_record(rec, pretty, indent="  "):
    """Format JSON's text of a record: its source re-laid out, or a Query's matches as an array"""
    root_at, items_off, item = record_parts(rec)
    root = item(root_at)
    source = rec[:items_off]

    def text_of(it, depth):
        t = source[it["offset"]:it["offset"] + it["length"]].decode("utf-8")
        return layout(t, scan(t), pretty, indent, depth)

    if root["flags"] & SYNTHETIC:
        parts = [text_of(item(root["first"] + k), 1) for k in range(root["count"])]
        out = wrap(parts, False, pretty, indent, 0)
        want = [json.loads(source[m["offset"]:m["offset"] + m["length"]])
                for m in (item(root["first"] + k) for k in range(root["count"]))]
    else:
        out = text_of(root, 0)
        want = json.loads(source[root["offset"]:root["offset"] + root["length"]])
    assert json.loads(out) == want, "the layout changed a value"
    return out.encode("utf-8")


FORMAT_VECTORS = os.path.join(REPO, "src-shared", "ops", "parse", "json-format", "vectors")


def check_format():
    """Format JSON's vectors: each output equals the layout of its input record"""
    path = os.path.join(FORMAT_VECTORS, "made.json")
    if not os.path.exists(path):
        return 0, 0
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    n = bad = 0
    for case in doc["cases"]:
        if "out" not in case:
            continue
        p = case.get("params", {})
        rec = value_bytes(case["in"]["in"], FORMAT_VECTORS)
        want = format_record(rec, p.get("style", "pretty") == "pretty", INDENTS[p.get("indent", "two")])
        got = case["out"]["out"]
        same = (hashlib.sha256(want).hexdigest() == got["sha256"]) if "sha256" in got else value_bytes(got, FORMAT_VECTORS) == want
        n += 1
        if not same:
            bad += 1
            print("json-oracle: Format JSON: %s differs" % case["name"])
    return n, bad


def check_format_report(report):
    """The engine's `json-format` report lines: a file formatted each way, its sha256"""
    n = bad = 0
    with open(report, encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            if r.get("op") != "json-format":
                continue
            with open(os.path.join(REPO, "src-shared", "ops", r["file"]), "rb") as g:
                data = g.read()
            rec = record(data)[0]
            want = format_record(rec, r["style"] == "pretty", INDENTS[r.get("indent", "two")])
            n += 1
            if hashlib.sha256(want).hexdigest() != r["sha256"] or len(want) != r["size"]:
                bad += 1
                print("json-oracle: %s, %s %s: differs" % (r["file"], r["style"], r.get("indent", "")))
    print("json-oracle: %s: %d Format JSON lines checked, %d different" % (os.path.basename(report), n, bad))
    return n, bad


# ---- the vectors files ---------------------------------------------------------------------------

def value_bytes(v, base):
    if "text" in v:
        return v["text"].encode("utf-8")
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "file" in v:
        with open(os.path.join(base, v["file"]), "rb") as f:
            return f.read()
    raise ValueError("an input Parse JSON's oracle can't read: %r" % (v,))


def suite_cases():
    cases = []
    for name in sorted(os.listdir(SUITE)):
        if not name.endswith(".json"):
            continue
        with open(os.path.join(SUITE, name), "rb") as f:
            data = f.read()
        case = {"name": name, "in": {"in": {"file": "jsontestsuite/" + name}}}
        try:
            out, _ = record(data)
            case["out"] = {"out": {"sha256": hashlib.sha256(out).hexdigest()}}
            verdict = "accepted"
        except Refused as e:
            case["error"] = ANY_ERROR
            verdict = "refused (%s)" % e
        if name.startswith("i_"):
            case["note"] = "implementation-defined: Parse JSON " + verdict.split(" (")[0]
        cases.append(case)
    return cases


def main():
    args = sys.argv[1:]
    write = "--write" in args
    if "--dump" in args:
        path = args[args.index("--dump") + 1]
        with open(path, "rb") as f:
            _, items = record(f.read())
        for i, it in enumerate(items):
            print(i, it)
        return 0
    if write:
        doc = {
            "source": "JSONTestSuite's test_parsing files (github.com/nst/JSONTestSuite, MIT; "
            "vectors/jsontestsuite/SOURCE.md) as inputs; every expected record is from Python 3's "
            "json module (scripts/bitsmixer/json-oracle.py), run apart. y_ files are accepted, n_ "
            "files refused (any of Parse JSON's errors); for i_ files, `note` says what Parse JSON "
            "does",
            "cases": suite_cases(),
        }
        with open(os.path.join(VECTORS, "jsontestsuite.json"), "w", encoding="utf-8", newline="\n") as f:
            json.dump(doc, f, indent=2, ensure_ascii=False)
            f.write("\n")
    problems = checked = 0
    for fname in sorted(os.listdir(VECTORS)):
        if not fname.endswith(".json"):
            continue
        path = os.path.join(VECTORS, fname)
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
        changed = False
        for case in doc["cases"]:
            if case.get("oracle") is False:
                continue
            p = case.get("params", {})
            try:
                data = value_bytes(case["in"]["in"], VECTORS)
            except ValueError:
                continue
            try:
                out, _ = record(data, p.get("maxDepth", 512), p.get("maxItems", 16 << 20))
                got = hashlib.sha256(out).hexdigest()
                err = None
            except Refused as e:
                got, err = None, str(e)
            checked += 1
            if "error" in case:
                if err is None:
                    problems += 1
                    print("%s: %s: Python accepts it, the vector expects an error" % (fname, case["name"]))
                continue
            want = case["out"]["out"]
            if err is not None:
                problems += 1
                print("%s: %s: Python refuses it (%s)" % (fname, case["name"], err))
            elif "sha256" in want:
                if write and want["sha256"] != got:
                    want["sha256"] = got
                    changed = True
                elif want["sha256"] != got:
                    problems += 1
                    print("%s: %s: sha256 differs (Python %s)" % (fname, case["name"], got))
            elif "hex" in want:
                if bytes.fromhex(want["hex"]) != out:
                    problems += 1
                    print("%s: %s: hex differs" % (fname, case["name"]))
        if changed:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                json.dump(doc, f, indent=2, ensure_ascii=False)
                f.write("\n")
    print("json-oracle: %d cases checked, %d different" % (checked, problems))
    n, bad = check_format()
    print("json-oracle: Format JSON's vectors: %d cases checked, %d different" % (n, bad))
    problems += bad
    for i, a in enumerate(args):
        if a == "--report":
            n, bad = check_format_report(args[i + 1])
            problems += bad + (0 if n else 1)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
