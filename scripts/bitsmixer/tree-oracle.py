#!/usr/bin/env python3
"""The Tree node's and the tree ops' oracle (ENGINE.md, "Trees: built and changed").

Python's standard library only (json, base64, struct, tomllib). Run apart from the engine, it
writes every expected value from the cases' own templates, slot values, paths and trees:

- **Build** (record.tree.build): the expected text of each template and its slots, laid out by
  this file's own reading of the spec (docs/local/specs/bitsmixer-trees.md 4): the kinds, names
  and name slots, literals, value slots by type, the bytes rules, the missing rules, text with
  slots, one item per list item, the errors and the limits. The engine's record, formatted by
  Format JSON minified, must equal it byte for byte; json.loads of the text is checked here too.
- **Set, Delete, Merge**: the same edits on this file's own tree (raw-preserving: a number and a
  string keep their text, an object keeps every member, a name twice too), then minified; and
  json.loads of the result must equal the edit done on json.loads's tree by the rule written out
  below (json.loads keeps a name's last value at its first place: the rule's view of a tree).

The duplicate names' rule (spec 9.1), which isn't Python's own:
- a path's name selector finds the LAST member of a name (as the engine's JSONPath does); a
  wildcard finds every member;
- Set replaces what the path finds; Delete removes EVERY member of a name it finds in that object;
- Merge: A's members in A's order, A's last member of a name merged with B's last value of it;
  then B's names A hasn't, each once, at its first place in B, with its last value; a shadowed
  member of A stays as it was.

Writes src-shared/ops/graphs/tree-build.json, tree-edit.json and tree-readers.json (scenarios run
native and WebAssembly), and the three public ops' vectors (records made by json-oracle.py's
reader, which is Python's json scanner). `--check` compares instead of writing.
"""

import base64
import codecs
import hashlib
import json
import math
import os
import struct
import sys
import tomllib

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OPS = os.path.join(ROOT, "src-shared", "ops")
GRAPHS = os.path.join(OPS, "graphs")


def op_version(op_id):
    for dirpath, _, files in os.walk(OPS):
        if "op.json" in files:
            with open(os.path.join(dirpath, "op.json"), encoding="utf-8") as f:
                spec = json.load(f)
            if spec["id"] == op_id:
                return spec["version"]
    raise SystemExit("no op " + op_id)


# ---- a raw-preserving JSON tree ------------------------------------------------------------------


class Scalar:
    def __init__(self, raw):
        self.raw = raw  # its JSON text as written


class Obj:
    def __init__(self, pairs=None):
        self.pairs = pairs or []  # [raw name, name text, node]


class Arr:
    def __init__(self, items=None):
        self.items = items or []


def parse_raw(text):
    """Strict JSON (RFC 8259) into the raw tree: every token as written, every member kept"""
    i = 0
    n = len(text)

    def ws():
        nonlocal i
        while i < n and text[i] in " \t\r\n":
            i += 1

    def string():
        nonlocal i
        start = i
        i += 1
        while text[i] != '"':
            i += 2 if text[i] == "\\" else 1
        i += 1
        raw = text[start:i]
        return raw, json.loads(raw)

    def value():
        nonlocal i
        ws()
        c = text[i]
        if c == "{":
            i += 1
            o = Obj()
            ws()
            if text[i] == "}":
                i += 1
                return o
            while True:
                ws()
                raw, name = string()
                ws()
                assert text[i] == ":"
                i += 1
                o.pairs.append([raw, name, value()])
                ws()
                if text[i] == ",":
                    i += 1
                    continue
                assert text[i] == "}"
                i += 1
                return o
        if c == "[":
            i += 1
            a = Arr()
            ws()
            if text[i] == "]":
                i += 1
                return a
            while True:
                a.items.append(value())
                ws()
                if text[i] == ",":
                    i += 1
                    continue
                assert text[i] == "]"
                i += 1
                return a
        if c == '"':
            return Scalar(string()[0])
        start = i
        while i < n and text[i] not in ",]} \t\r\n":
            i += 1
        return Scalar(text[start:i])

    v = value()
    ws()
    assert i == n, "text after the value"
    return v


def quoted(s):
    """A string as Format JSON escapes it: json.dumps without ASCII escapes (the same escapes)"""
    return json.dumps(s, ensure_ascii=False)


def write(node):
    if isinstance(node, Scalar):
        return node.raw
    if isinstance(node, Arr):
        return "[" + ",".join(write(x) for x in node.items) + "]"
    return "{" + ",".join(raw + ":" + write(v) for raw, _, v in node.pairs) + "}"


def from_py(v):
    """A Python value (tomllib's, or a hand-written expectation) as a raw tree, strings quoted"""
    if isinstance(v, dict):
        return Obj([[quoted(k), k, from_py(x)] for k, x in v.items()])
    if isinstance(v, list):
        return Arr([from_py(x) for x in v])
    if v is True:
        return Scalar("true")
    if v is False:
        return Scalar("false")
    if v is None:
        return Scalar("null")
    if isinstance(v, (int, float)):
        return Scalar(json.dumps(v))
    return Scalar(quoted(v))


def copy(node):
    return parse_raw(write(node))


# ---- slot values ---------------------------------------------------------------------------------


def number_value(x):
    """A number value's bytes (ENGINE.md, "The number value"): an int at its narrowest width
    (signed only when negative), a float as binary64"""
    if isinstance(x, float):
        return bytes([1, 1]) + struct.pack("<H", 64) + struct.pack("<d", x)
    neg = x < 0
    width = 8
    while True:
        lo, hi = (-(1 << (width - 1)), (1 << (width - 1)) - 1) if neg else (0, (1 << width) - 1)
        if lo <= x <= hi:
            break
        width *= 2
    twos = x & ((1 << width) - 1)
    return bytes([0, 1 if neg else 0]) + struct.pack("<H", width) + twos.to_bytes(width // 8, "little")


def number_json(x):
    if isinstance(x, float):
        if x != x or x in (float("inf"), float("-inf")):
            raise Refused("treeNonFinite")
        return repr(x)
    return str(x)


class Refused(Exception):
    def __init__(self, error, **values):
        super().__init__(error)
        self.name = error
        self.values = {k: str(v) for k, v in values.items()}


BYTE_SAMPLE_SIZE = 64 * 1024


def bytes_text(b, rule):
    if rule == "detect":
        try:
            sample = codecs.getincrementaldecoder("utf-8")().decode(
                b[:BYTE_SAMPLE_SIZE], final=len(b) <= BYTE_SAMPLE_SIZE)
        except UnicodeDecodeError:
            sample = ""
        if sample and all(c in "\t\r\n" or 32 <= ord(c) < 127 or ord(c) >= 160 for c in sample):
            rule = "text"
    if rule == "hex":
        return b.hex()
    if rule == "text":
        try:
            return b.decode("utf-8")
        except UnicodeDecodeError:
            raise Refused("treeNotUtf8")
    return base64.b64encode(b).decode("ascii")


# A slot: ("text", str) ("number", int|float) ("bool", bool) ("bytes", bytes)
# ("record", fmt, source, expected tree) ("list", item type, [values]) ("absent",) ("failed",)
def slot_scalar_text(s, rule):
    kind = s[0]
    if kind == "text":
        return s[1]
    if kind == "number":
        return number_json(s[1])
    if kind == "bool":
        return "true" if s[1] else "false"
    if kind == "bytes":
        return bytes_text(s[1], rule)
    raise AssertionError(kind)


def slot_json(s, rule):
    kind = s[0]
    if kind in ("text", "bytes"):
        return Scalar(quoted(slot_scalar_text(s, rule)))
    if kind in ("number", "bool"):
        return Scalar(slot_scalar_text(s, rule))
    if kind == "record":
        return copy(s[3])
    if kind == "list":
        return Arr([slot_json((s[1], v), rule) for v in s[2]])
    raise AssertionError(kind)


def type_word(s):
    if s[0] == "list":
        return "list<" + s[1] + ">"
    return s[0]


# ---- the Tree node: the rows' own reading ---------------------------------------------------------


def ident(name):
    return (
        bool(name)
        and (name[0].isascii() and (name[0].isalpha() or name[0] == "_"))
        and all(c.isascii() and (c.isalnum() or c == "_") for c in name)
    )


def normalized_name(name):
    out = "['"
    for c in name:
        o = ord(c)
        if c == "'":
            out += "\\'"
        elif c == "\\":
            out += "\\\\"
        elif o < 0x20:
            out += {8: "\\b", 9: "\\t", 10: "\\n", 12: "\\f", 13: "\\r"}.get(o, "\\u%04x" % o)
        else:
            out += c
    return out + "']"


def member_step(name):
    return "." + name if ident(name) else normalized_name(name)


def text_slots(text):
    """`${name}` and `$${`: the pieces (str, or (name,)) and the names in order of first use"""
    pieces, names, lit, i = [], [], "", 0
    while i < len(text):
        if text.startswith("$${", i):
            lit += "${"
            i += 3
        elif text.startswith("${", i):
            close = text.find("}", i + 2)
            if close < 0:
                raise Refused("slotUnclosed", position=i + 1)
            name = text[i + 2 : close]
            if lit:
                pieces.append(lit)
                lit = ""
            pieces.append((name,))
            if name not in names:
                names.append(name)
            i = close + 1
        else:
            lit += text[i]
            i += 1
    if lit:
        pieces.append(lit)
    return pieces, names


def build(tpl, slots):
    """Build the expected raw-preserving JSON from the checked cells."""
    elems = {}

    def at(k):
        source = slots.get(k, ("absent",))
        if source[0] in ("absent", "failed"):
            return None
        if source[0] == "list" and k in elems:
            return (source[1], source[2][elems[k]])
        return source

    def paired_refs(row):
        for key in ("nameSlot", "slot"):
            if key in row:
                yield row[key], row
        if "slot" not in row:
            for child in row.get("children", []):
                if not child.get("perItem"):
                    yield from paired_refs(child)
                else:
                    for key in ("nameSlot", "slot"):
                        if key in child:
                            yield child[key], child

    def fill(cell, key, source, rule):
        pieces, words = cell
        values = {"key": key}
        if "value" in words:
            if source is not None and source[0] in ("list", "record"):
                raise Refused("treeSlotType", type=type_word(source), slot="value")
            values["value"] = slot_scalar_text(source, rule)
        return "".join(piece if isinstance(piece, str) else values[piece[0]] for piece in pieces)

    def visit(row, in_object=False, names=None):
        where = row["_where"]
        rule = row.get("bytes", "base64")
        try:
            source = at(row.get("slot"))
            missing = "slot" in row and source is None
            if missing and row.get("missing") == "omit":
                return None

            key_source = at(row.get("nameSlot"))
            if "nameSlot" in row:
                if key_source is None:
                    if row.get("nameMissing") == "omit":
                        return None
                    raise Refused("treeNameMissing")
                if key_source[0] not in ("text", "bytes"):
                    raise Refused("treeNameType", type=type_word(key_source))
            if in_object and "value" in row["_key"][1] and source is None:
                if row.get("nameMissing") == "omit":
                    return None
                raise Refused("treeNameMissing")
            if missing:
                if row.get("missing") != "null":
                    raise Refused("treeMissing")

            key = None
            if in_object:
                raw_key = ""
                if key_source is not None:
                    try:
                        raw_key = slot_scalar_text(key_source, "text")
                    except Refused as e:
                        if e.name == "treeNotUtf8":
                            raise Refused("treeNameUtf8") from e
                        raise
                key = fill(row["_key"], raw_key, source, rule)
                if key in names:
                    raise Refused("treeNameTwice", name=key, rows=names[key] + ", " + where["row"])
                names[key] = where["row"]

            kind = row["kind"]
            if missing:
                value = Scalar("null")
            elif "slot" in row and row.get("value", "${value}") == "${value}":
                value = slot_json(source, rule)
            elif "slot" in row or kind == "text":
                value = Scalar(quoted(fill(row["_value"], key, source, rule)))
            elif kind in ("object", "array"):
                value = container(row)
            elif kind == "number":
                value = Scalar(row["value"])
            elif kind == "bool":
                value = Scalar("true" if row["value"] else "false")
            else:
                value = Scalar("null")
            return key, value
        except Refused as e:
            if "row" not in e.values and e.name != "listLengths":
                e.values = {**where, **e.values}
            raise

    def container(row):
        children = row.get("children", [])
        if row.get("perItem"):
            paired, count, first = [], None, None
            for index, owner in paired_refs(children[0]):
                source = slots.get(index, ("absent",))
                if source[0] != "list" or index in elems:
                    continue
                length = len(source[2])
                if count is None:
                    count, first = length, owner["_where"]
                elif count != length:
                    second = owner["_where"]
                    raise Refused("listLengths", a=first["row"], aRef=first["rowRef"], aCount=count,
                                  b=second["row"], bRef=second["rowRef"], bCount=length)
                if index not in paired:
                    paired.append(index)
            out = Arr()
            for item in range(1 if count is None else count):
                elems.update(dict.fromkeys(paired, item))
                result = visit(children[0])
                if result is not None:
                    out.items.append(result[1])
            for index in paired:
                elems.pop(index, None)
            return out
        is_object = row["kind"] == "object"
        names = {}
        values = [pair for child in children if (pair := visit(child, is_object, names)) is not None]
        if is_object:
            out = Obj()
            out.pairs = [[quoted(key), key, value] for key, value in values]
        else:
            out = Arr()
            out.items = [value for _, value in values]
        return out

    return visit(tpl["outline"])[1]


# ---- JSONPath, the subset the cases use ------------------------------------------------------------


def path_steps(path):
    """`$`, `.name`, `['name']`, `[n]`, `[*]`, `.*`, `..name`: the segments"""
    assert path[0] == "$"
    i, out = 1, []
    while i < len(path):
        if path.startswith("..", i):
            j = i + 2
            while j < len(path) and (path[j].isalnum() or path[j] == "_"):
                j += 1
            out.append(("desc", path[i + 2 : j]))
            i = j
        elif path[i] == ".":
            j = i + 1
            if path[j] == "*":
                out.append(("wild",))
                i = j + 1
                continue
            while j < len(path) and (path[j].isalnum() or path[j] == "_"):
                j += 1
            out.append(("name", path[i + 1 : j]))
            i = j
        elif path.startswith("['", i):
            j = path.index("']", i)
            out.append(("name", path[i + 2 : j]))
            i = j + 2
        elif path.startswith("[*]", i):
            out.append(("wild",))
            i += 3
        else:
            j = path.index("]", i)
            out.append(("index", int(path[i + 1 : j])))
            i = j + 1
    return out


def children(node):
    """(parent, slot, child) of each child, in order"""
    if isinstance(node, Obj):
        return [(node, k, p[2]) for k, p in enumerate(node.pairs)]
    if isinstance(node, Arr):
        return [(node, k, x) for k, x in enumerate(node.items)]
    return []


def select(root, path):
    """The matches as (parent, slot, node); parent None for the root"""
    nodes = [(None, None, root)]
    for seg in path_steps(path):
        out = []
        for ref in nodes:
            node = ref[2]
            if seg[0] == "name":
                if isinstance(node, Obj):
                    last = None
                    for k, p in enumerate(node.pairs):
                        if p[1] == seg[1]:
                            last = (node, k, p[2])
                    if last:
                        out.append(last)
            elif seg[0] == "index":
                if isinstance(node, Arr):
                    k = seg[1] if seg[1] >= 0 else len(node.items) + seg[1]
                    if 0 <= k < len(node.items):
                        out.append((node, k, node.items[k]))
            elif seg[0] == "wild":
                out.extend(children(node))
            else:
                stack = [ref]
                while stack:
                    cur = stack.pop(0)
                    n = cur[2]
                    if isinstance(n, Obj):
                        last = None
                        for k, p in enumerate(n.pairs):
                            if p[1] == seg[1]:
                                last = (n, k, p[2])
                        if last:
                            out.append(last)
                    stack = children(n) + stack
        nodes = out
    return nodes


def set_at(root, path, value, create):
    matches = select(root, path)
    count = 0
    done = set()
    # Outer first, so a change inside a replaced value is moot (it isn't written)
    replaced = []
    for parent, slot, node in matches:
        if id(node) in done:
            continue
        done.add(id(node))
        replaced.append((parent, slot, node))
    count = len(replaced)
    if any(p is None for p, _, _ in replaced):
        return copy(value), count
    for parent, slot, node in replaced:
        if isinstance(parent, Obj):
            parent.pairs[slot][2] = copy(value)
        else:
            parent.items[slot] = copy(value)
    steps = path_steps(path)
    if create and steps and steps[-1][0] == "name":
        parent_path = path[: len(path) - (len(steps[-1][1]) + 1)] if path.endswith("." + steps[-1][1]) else None
        if parent_path is None:
            parent_path = path[: path.rindex("['")]
        name = steps[-1][1]
        seen = set()
        for _, _, node in select(root, parent_path):
            if isinstance(node, Obj) and id(node) not in seen:
                seen.add(id(node))
                if not any(p[1] == name for p in node.pairs):
                    node.pairs.append([quoted(name), name, copy(value)])
                    count += 1
    return root, count


def delete_at(root, path):
    matches = select(root, path)
    if any(p is None for p, _, _ in matches):
        raise Refused("deleteRoot")
    names, items = {}, {}
    seen = set()
    for parent, slot, node in matches:
        if id(node) in seen:
            continue
        seen.add(id(node))
        if isinstance(parent, Obj):
            names.setdefault(id(parent), (parent, set()))[1].add(parent.pairs[slot][1])
        else:
            items.setdefault(id(parent), (parent, set()))[1].add(slot)
    for parent, gone in names.values():
        parent.pairs = [p for p in parent.pairs if p[1] not in gone]
    for parent, gone in items.values():
        parent.items = [x for k, x in enumerate(parent.items) if k not in gone]
    return root, len(seen)


def kind_word(node):
    if isinstance(node, Obj):
        return "object"
    if isinstance(node, Arr):
        return "array"
    r = node.raw
    if r[0] == '"':
        return "string"
    if r in ("true", "false"):
        return "bool"
    if r == "null":
        return "null"
    return "number"


def merge(a, b, concat, refuse, path="$"):
    if isinstance(a, Obj) and isinstance(b, Obj):
        b_last = {}
        for p in b.pairs:
            b_last[p[1]] = p
        last_of_a = {}
        for k, p in enumerate(a.pairs):
            last_of_a[p[1]] = k
        out = Obj()
        a_names = set()
        for k, p in enumerate(a.pairs):
            a_names.add(p[1])
            if last_of_a[p[1]] == k and p[1] in b_last:
                out.pairs.append([p[0], p[1], merge(p[2], b_last[p[1]][2], concat, refuse, path + normalized_name(p[1]))])
            else:
                out.pairs.append([p[0], p[1], copy(p[2])])
        done = set()
        for p in b.pairs:
            if p[1] in a_names or p[1] in done:
                continue
            done.add(p[1])
            last = b_last[p[1]]
            out.pairs.append([last[0], last[1], copy(last[2])])
        return out
    if isinstance(a, Arr) and isinstance(b, Arr) and concat:
        return Arr([copy(x) for x in a.items] + [copy(x) for x in b.items])
    containers = (Obj, Arr)
    clash = (isinstance(a, containers) or isinstance(b, containers)) and kind_word(a) != kind_word(b)
    if clash and refuse:
        raise Refused("mergeClash", path=path, a=kind_word(a), b=kind_word(b))
    return copy(b)


# ---- the rule on json.loads's tree: the second check ---------------------------------------------


def py_select(root, path):
    """(container, key) of each match on json.loads's tree; (None, None) for the root"""
    refs = [(None, None, root)]
    for seg in path_steps(path):
        out = []
        for _, _, v in refs:
            if seg[0] == "name" and isinstance(v, dict) and seg[1] in v:
                out.append((v, seg[1], v[seg[1]]))
            elif seg[0] == "index" and isinstance(v, list) and -len(v) <= seg[1] < len(v):
                k = seg[1] % len(v)
                out.append((v, k, v[k]))
            elif seg[0] == "wild":
                pairs = v.items() if isinstance(v, dict) else enumerate(v) if isinstance(v, list) else []
                out.extend((v, k, x) for k, x in pairs)
            elif seg[0] == "desc":
                stack = [v]
                while stack:
                    cur = stack.pop(0)
                    if isinstance(cur, dict) and seg[1] in cur:
                        out.append((cur, seg[1], cur[seg[1]]))
                    kids = list(cur.values()) if isinstance(cur, dict) else cur if isinstance(cur, list) else []
                    stack = kids + stack
        refs = out
    return refs


def py_set(root, path, value, create):
    refs = py_select(root, path)
    if any(c is None for c, _, _ in refs):
        return value
    for c, k, _ in refs:
        c[k] = value
    steps = path_steps(path)
    if create and steps[-1][0] == "name":
        parent = path[: len(path) - len(steps[-1][1]) - 1]
        for _, _, v in py_select(root, parent):
            if isinstance(v, dict) and steps[-1][1] not in v:
                v[steps[-1][1]] = value
    return root


def py_merge(a, b, concat):
    if isinstance(a, dict) and isinstance(b, dict):
        out = dict(a)
        for k, v in b.items():
            out[k] = py_merge(a[k], v, concat) if k in a else v
        return out
    if isinstance(a, list) and isinstance(b, list) and concat:
        return a + b
    return b


# ---- the cases -------------------------------------------------------------------------------------


def obj(*children, **kw):
    return {"kind": "object", "children": list(children), **kw}


def arr(*children, **kw):
    return {"kind": "array", "children": list(children), **kw}


def text(value, **kw):
    return {"kind": "text", "value": value, **kw}


def num(value, **kw):
    return {"kind": "number", "value": value, **kw}


def inp(slot, **kw):
    return {"kind": "text", "slot": slot, **kw}


def tree(root):
    return {"treeVersion": 1, "outline": root}


ASCII_ALL = "".join(chr(c) for c in range(0x20)) + '"\\/ \x7f'


def detected_bytes_cases():
    return [
        ("detect writes UTF-8 bytes as text", tree(obj(inp(0, name="b", bytes="detect"))),
         {0: ("bytes", "naïve\tquoted\r\n".encode())}),
        ("detect writes control bytes and invalid UTF-8 as Base64",
         tree(obj(inp(0, name="control", bytes="detect"), inp(1, name="invalid", bytes="detect"))),
         {0: ("bytes", b"A\xc2\x85B"), 1: ("bytes", b"\xe2\x82")}),
        ("detect applies to each paired item",
         tree(arr(inp(0, bytes="detect"), perItem=True)),
         {0: ("list", "bytes", [b"hello", b"\x00\xff", "é".encode()])}),
        ("detect applies within a list and a text slot",
         tree(obj(inp(0, name="list", bytes="detect"),
                  inp(1, name="cell", value="wrapped-${value}", bytes="detect"))),
         {0: ("list", "bytes", [b"one", b"\xff"]), 1: ("bytes", b"\x01")}),
    ]


def build_cases():
    J = lambda t: ("record", "json", t, parse_raw(t))  # noqa: E731
    cases = [
        ("every kind as literals", tree(obj(
            text("hello", name="t"), num("42", name="n"), {"kind": "bool", "value": True, "name": "yes"},
            {"kind": "bool", "value": False, "name": "no"}, {"kind": "null", "name": "nil"},
            obj(name="o"), arr(name="a"))), {}),
        ("an array root", tree(arr(num("1"), text("two"), arr(num("3")))), {}),
        ("an empty object root", tree(obj()), {}),
        ("names that aren't identifiers", tree(obj(text("x", name="a b"), text("y", name="é"), text("z", name=""),
            text("q", name='qu"ote'))), {}),
        ("strings escaped by the engine: every control character, quote, backslash, slash, DEL",
         tree(obj(text(ASCII_ALL, name="all"), text("line\nbreak\ttab", name="lb"), text("😀 ü €  ", name="u"))), {}),
        ("numbers keep every digit", tree(obj(
            num("123456789012345678901234567890", name="big"), num("-18446744073709551617", name="past64"),
            num("0.10000000000000000000000000000001", name="dec"), num("1E+308", name="huge"),
            num("-0", name="negzero"), num("1.5e-7", name="small"))), {}),
        ("a text slot", tree(obj(inp(0, name="t"))), {0: ("text", 'say "hi"\n\\ok')}),
        ("an integer slot", tree(obj(inp(0, name="n"))), {0: ("number", 12345)}),
        ("a negative integer slot", tree(obj(inp(0, name="n"))), {0: ("number", -129)}),
        ("a 128-bit integer slot, past 2^64", tree(obj(inp(0, name="n"))), {0: ("number", (1 << 100) + 7)}),
        ("a 1024-bit integer slot", tree(obj(inp(0, name="n"))), {0: ("number", (1 << 1023) - 1)}),
        ("a float slot", tree(obj(inp(0, name="f"))), {0: ("number", 1.5)}),
        ("a whole float slot keeps its .0", tree(obj(inp(0, name="f"))), {0: ("number", 3.0)}),
        ("a bool slot", tree(obj(inp(0, name="b"), inp(1, name="c"))), {0: ("bool", True), 1: ("bool", False)}),
        ("bytes as Base64 (the default)", tree(obj(inp(0, name="b"))), {0: ("bytes", bytes(range(256)))}),
        ("bytes as Base64, one byte past a group", tree(obj(inp(0, name="b"), inp(1, name="c"))),
         {0: ("bytes", b"\x00\xff\x10\x20"), 1: ("bytes", b"ab")}),
        ("bytes as Hex", tree(obj(inp(0, name="b", bytes="hex"))), {0: ("bytes", bytes(range(256)))}),
        ("bytes as Text", tree(obj(inp(0, name="b", bytes="text"))), {0: ("bytes", "naïve \"quoted\"\n".encode())}),
        ("bytes as Text refused when not UTF-8", tree(obj(inp(0, name="b", bytes="text"))), {0: ("bytes", b"\xff\xfe")}),
        ("empty bytes and empty text", tree(obj(inp(0, name="b"), inp(1, name="t"))), {0: ("bytes", b""), 1: ("text", "")}),
        ("a list of texts as an array", tree(obj(inp(0, name="l"))), {0: ("list", "text", ["a", "b\"", ""])}),
        ("a list of numbers as an array", tree(obj(inp(0, name="l"))), {0: ("list", "number", [1, -2, 1 << 70, 2.5])}),
        ("a list of bools", tree(obj(inp(0, name="l"))), {0: ("list", "bool", [True, False])}),
        ("a list of bytes as Hex", tree(obj(inp(0, name="l", bytes="hex"))), {0: ("list", "bytes", [b"\x01\x02", b""])}),
        ("an empty list", tree(obj(inp(0, name="l"))), {0: ("list", "text", [])}),
        ("a wired JSON record as a subtree, its tokens as written", tree(obj(inp(0, name="r"), text("after", name="z"))),
         {0: J('{"a": [1, 2.50, 1e2], "s": "\\u0041\\n", "n": null, "big": 123456789012345678901234567890}')}),
        ("a wired record with a name twice keeps both", tree(obj(inp(0, name="r"))), {0: J('{"a":1,"a":2,"b":{"c":3,"c":4}}')}),
        ("a wired scalar record", tree(arr(inp(0), inp(1))), {0: J('"just a string"'), 1: J("-7.25")}),
        ("a wired YAML record", tree(obj(inp(0, name="y"))),
         {0: ("record", "yaml", "a: 0x1F\nb: [1000, .5]\nc: ~\nd: 'it''s'\ne: |\n  two\n  lines\n",
              from_py({"a": 31, "b": [1000, 0.5], "c": None, "d": "it's", "e": "two\nlines\n"}))}),
        ("a wired TOML record", tree(obj(inp(0, name="t"))),
         {0: ("record", "toml", 'title = "T"\n[owner]\nname = "Tom"\nids = [1, 2, 3]\nok = true\n',
              from_py(tomllib.loads('title = "T"\n[owner]\nname = "Tom"\nids = [1, 2, 3]\nok = true\n')))}),
        ("a wired JSON5 record", tree(obj(inp(0, name="j"))),
         {0: ("record", "json5", "{a: 0x10, 'b': 'single', c: [.5, +1,], // note\n}",
              parse_raw('{"a":16,"b":"single","c":[0.5,1]}'))}),
        ("a wired XML record by xmltodict's convention", tree(obj(inp(0, name="x"))),
         {0: ("record", "xml", '<r id="7"><a>1</a><a>2</a><b>t</b></r>',
              parse_raw('{"r":{"@id":"7","a":["1","2"],"b":"t"}}'))}),
        ("a name from a text slot", tree(obj({"kind": "text", "value": "v", "nameSlot": 0})), {0: ("text", "wired name")}),
        ("a name from a bytes slot, as UTF-8", tree(obj({"kind": "text", "value": "v", "nameSlot": 0})), {0: ("bytes", "ключ".encode())}),
        ("a name from a number is refused", tree(obj({"kind": "text", "value": "v", "nameSlot": 0})), {0: ("number", 5)}),
        ("a name from a bool is refused", tree(obj({"kind": "null", "nameSlot": 0})), {0: ("bool", True)}),
        ("a name from a record is refused", tree(obj({"kind": "null", "nameSlot": 0})), {0: J("{}")}),
        ("a name from a list is refused", tree(obj({"kind": "null", "nameSlot": 0})), {0: ("list", "text", ["a"])}),
        ("a name from bytes that aren't UTF-8 is refused", tree(obj({"kind": "null", "nameSlot": 0})), {0: ("bytes", b"\xc3")}),
        ("a missing value fails by default, naming the row", tree(obj(obj(inp(0, name="v"), name="deep"))), {}),
        ("a failed source is missing too", tree(obj(inp(0, name="v"))), {0: ("failed",)}),
        ("a missing value as null", tree(obj(inp(0, name="v", missing="null"), text("x", name="w"))), {}),
        ("a missing value left out", tree(obj(text("x", name="w"), inp(0, name="v", missing="omit"))), {}),
        ("a missing array item left out", tree(arr(num("1"), inp(0, missing="omit"), num("3"))), {}),
        ("a missing name left out", tree(obj({"kind": "null", "nameSlot": 0, "nameMissing": "omit"}, num("1", name="k"))), {}),
        ("a missing name fails", tree(obj({"kind": "null", "nameSlot": 0})), {}),
        ("both words in a value with a typed key", tree(obj(inp(
            0, name="t", value="user-${value} (${key})"))), {0: ("number", 42)}),
        ("both words in both cells", tree(obj(inp(
            1, nameSlot=0, name="user-${key}-${value}", value="${key}=${value}"))),
         {0: ("text", "Ann"), 1: ("number", 7)}),
        ("a key word alone in a value uses the key text", tree(obj(text("${key}", name="t"))), {}),
        ("a literal escape and a repeated value word", tree(obj(inp(
            0, name="t", value="$${value} ${value}${value} $$ $ {}"))), {0: ("text", "A")}),
        ("a quote and a line break in a value", tree(obj(inp(0, name="t", value='say: ${value}'))),
         {0: ("text", 'he said "no"\nthen left')}),
        ("text around a bool, float, or hex bytes", tree(obj(
            inp(0, name="bytes", value="bytes=${value}", bytes="hex"),
            inp(1, name="bool", value="bool=${value}"),
            inp(2, name="float", value="float=${value}"))),
         {0: ("bytes", b"\xde\xad"), 1: ("bool", False), 2: ("number", 0.25)}),
        ("a record is refused within value text", tree(obj(inp(0, name="t", value="x${value}"))), {0: J("[1]")}),
        ("a list is refused within value text", tree(obj(inp(0, name="t", value="x${value}"))), {0: ("list", "text", ["a"])}),
        ("a record is refused within key text", tree(obj(inp(0, name="x${value}"))), {0: J("[1]")}),
        ("missing value text as null", tree(obj(inp(0, name="t", value="x${value}", missing="null"))), {}),
        ("a missing value used in a key fails by the key rule", tree(obj(
            inp(0, name="${value}", missing="null"), text("literal", name="null"))), {}),
        ("a missing value used in a key leaves out its member", tree(obj(
            inp(0, name="${value}", missing="null", nameMissing="omit"), text("literal", name="null"))), {}),
        ("a wired value with children is refused", tree(obj(
            arr(text("child"), name="arr", slot=0))), {}),
        ("missing value text left out", tree(obj(inp(0, name="t", value="x${value}", missing="omit"))), {}),
        ("an unclosed word is refused", tree(obj(text("ab ${value", name="t"))), {}),
        ("a free name is refused", tree(obj(text("é ${n}", name="t"))), {}),
        ("a malformed word is refused", tree(obj(text("é ${1x}", name="t"))), {}),
        ("a missing value wire is refused", tree(obj(text("${value}", name="t"))), {}),
        ("a typed key cannot refer to itself", tree(obj(text("x", name="${key}"))), {}),
        ("an array item cannot refer to its key", tree(arr(text("${key}"))), {}),
        ("an escaped word in a key is literal", tree(obj(text("$${value}", name="$${key}"))), {}),
        ("one item per list item: equal lengths", tree(obj(arr(obj(inp(0, name="name"), inp(1, name="id")), name="users", perItem=True))),
         {0: ("list", "text", ["ann", "bob", "cy"]), 1: ("list", "number", [1, 2, 3])}),
        ("one item per list item: a single value applied to all", tree(obj(arr(obj(inp(0, name="name"), inp(1, name="org")), name="users", perItem=True))),
         {0: ("list", "text", ["ann", "bob"]), 1: ("text", "acme")}),
        ("one item per list item: unequal lengths refused", tree(obj(arr(obj(inp(0, name="name"), obj(inp(1, name="id"), name="x")), name="users", perItem=True))),
         {0: ("list", "text", ["ann", "bob"]), 1: ("list", "number", [1, 2, 3])}),
        ("one item per list item: names and text slots from the lists", tree(obj(arr(obj(
            {"kind": "text", "value": "id-${value}", "nameSlot": 0, "slot": 1}), name="m", perItem=True))),
         {0: ("list", "text", ["a", "b"]), 1: ("list", "number", [10, 20])}),
        ("one item per list item: no list gives one item", tree(arr(obj(inp(0, name="v")), perItem=True)), {0: ("text", "only")}),
        ("one item per list item: an empty list gives none", tree(obj(arr(inp(0), name="l", perItem=True))), {0: ("list", "text", [])}),
        ("one item per list item: a scalar template", tree(arr(inp(0, bytes="hex"), perItem=True)), {0: ("list", "bytes", [b"\x01", b"\xff"])}),
        ("one item per list item: nested arrays pair their own lists", tree(arr(obj(inp(0, name="k"), arr(inp(1), name="inner", perItem=True)), perItem=True)),
         {0: ("list", "text", ["x", "y"]), 1: ("list", "number", [7, 8, 9])}),
        ("a name twice from the rows is refused", tree(obj(num("1", name="a"), num("2", name="b"), num("3", name="a"))), {}),
        ("a name twice from a slot is refused", tree(obj(num("1", name="a"), {"kind": "null", "nameSlot": 0})), {0: ("text", "a")}),
        ("a name twice in one per-item object is refused", tree(arr(obj(num("1", name="k"), {"kind": "null", "nameSlot": 0}), perItem=True)),
         {0: ("list", "text", ["j", "k"])}),
        ("the same name in two objects is fine", tree(obj(obj(num("1", name="a"), name="x"), obj(num("2", name="a"), name="y"))), {}),
        ("a number that isn't JSON is refused", tree(obj(num("0x1F", name="n"))), {}),
        ("a typed number past binary64's range is refused", tree(obj(num("1e999", name="n"))), {}),
        ("a typed negative number past the range is refused", tree(arr(num("1"), num("-1E+400"))), {}),
        ("a typed 400-digit integer is refused", tree(obj(num("1" + "0" * 400, name="n"))), {}),
        ("a typed number under the range stays as written (a zero)", tree(obj(num("1e-999", name="n"))), {}),
        ("a typed name twice is refused even when one would be left out",
         tree(obj(num("1", name="a"), inp(0, name="a", missing="omit"))), {}),
        ("a typed name twice is refused before the rows after it are read",
         tree(obj(text("x", name="k"), num("1", name="k"), num("0x1", name="bad"))), {}),
        ("$${ is read leftmost first: $${a}, $$${a}, $$$${a}",
         tree(obj(text("$${a} $$${a} $$$${a}", name="t"))), {}),
        ("a float slot that is infinite is refused", tree(obj(inp(0, name="f"))), {0: ("number", float("inf"))}),
        ("an unknown rows version is refused", {"treeVersion": 2, "outline": obj()}, {}),
        ("an earlier template shape is refused", {"treeVersion": 1, "root": obj()}, {}),
        ("rows that aren't JSON are refused", "{not json", {}),
        ("a slot index past 255 is refused", tree(obj(inp(256, name="x"))), {}),
    ]
    # Nesting to the limit (64 rows deep) and past it
    deep = num("1", name="leaf")
    for _ in range(62):
        deep = obj(deep, name="d")
    cases.append(("rows 64 deep", tree(obj(deep)), {}))
    cases.append(("rows 65 deep are refused", tree(obj(obj(deep, name="d"))), {}))
    # 256 rows, and one more
    cases.append(("256 rows", tree(arr(*[num(str(i)) for i in range(255)])), {}))
    cases.append(("257 rows are refused", tree(arr(*[num(str(i)) for i in range(256)])), {}))
    # 256 slots, every index
    cases.append(("256 slots, every index", tree(obj(*[
        inp(2 * i + 1, nameSlot=2 * i, value="${key}=${value}") for i in range(128)])),
        {i: ("number", i) if i % 2 else ("text", str(i)) for i in range(256)}))
    cases.extend([
        ("a missing value left out skips a missing wired name",
         tree(obj(inp(1, nameSlot=0, nameMissing="fail", missing="omit"))), {}),
        ("a missing name leaves out a member with a value",
         tree(obj(inp(1, nameSlot=0, nameMissing="omit", missing="null"))), {1: ("text", "value")}),
        ("a missing value can be null when a name is wired",
         tree(obj(inp(1, nameSlot=0, nameMissing="omit", missing="null"))), {0: ("text", "key")}),
        ("a name slot refuses a null missing rule",
         tree(obj({"kind": "null", "nameSlot": 0, "nameMissing": "null"})), {}),
        ("a missing name in a nested object identifies its sibling position",
         tree(obj(obj(num("1", name="first"), {"kind": "null", "nameSlot": 0}, name="nested"))), {}),
        *[
            ("missing value in a key: value %s, key %s" % (value_rule, key_rule),
             tree(obj(inp(0, name="id-${value}", missing=value_rule, nameMissing=key_rule),
                      text("kept", name="other"))), {})
            for value_rule in ("omit", "null", "fail") for key_rule in ("fail", "omit")
        ],
        ("one item per list item: three position-paired object members",
         tree(obj(arr(obj(inp(1, nameSlot=0), text("constant", name="label")),
                      name="entries", perItem=True))),
         {0: ("list", "text", ["first", "second", "third"]),
          1: ("list", "text", ["red", "green", "blue"])}),
    ])
    cases.extend(detected_bytes_cases())
    for name, count, suffix in [
        ("a control at the end of the sample selects Base64", BYTE_SAMPLE_SIZE - 1, b"\x0cZ"),
        ("a control beyond the sample keeps the text choice", BYTE_SAMPLE_SIZE, b"\x0c"),
        ("a UTF-8 character can cross the sample boundary", BYTE_SAMPLE_SIZE - 1, "€".encode()),
        ("invalid UTF-8 beyond the sample is refused by the text writer", BYTE_SAMPLE_SIZE, b"\xff"),
    ]:
        cases.append((name, tree(obj(inp(0, name="b", bytes="detect"))),
                      {0: ("bytes", b"A" * count + suffix, count)}))
    return cases


def expected_build(tpl, slots):
    root = {"row": "the root", "rowRef": "1"}
    if isinstance(tpl, str):
        raise Refused("treeTemplate", **root)
    if tpl["treeVersion"] != 1:
        raise Refused("treeVersion", version=tpl["treeVersion"])
    if "outline" not in tpl:
        raise Refused("treeTemplate", **root)
    rows = 0

    def cell(text, row, own_key, where, has_key):
        try:
            pieces, words = text_slots(text)
        except Refused as e:
            raise Refused(e.name, **where, **e.values) from e
        for word in words:
            if word not in ("key", "value"):
                raise Refused("treeSlotWord", **where, keyWord="${key}", valueWord="${value}")
            if word == "value" and "slot" not in row:
                raise Refused("treeSlotUnwired", **where, valueWord="${value}")
            if word == "key" and (not has_key or (own_key and "nameSlot" not in row)):
                raise Refused("treeSlotKey", **where, keyWord="${key}")
        return pieces, words

    def walk(row, path, location, depth, in_object):
        nonlocal rows
        rows += 1
        where = row["_where"] = {"row": location, "rowRef": str(rows)}
        if depth > 64:
            raise Refused("treeDepth", **where, limit=64)
        for key in ("slot", "nameSlot"):
            if key in row and not (0 <= row[key] < 256):
                raise Refused("treeTemplate", **where)
        if in_object:
            row["_key"] = cell(row.get("name", "${key}"), row, True, where, True)
        if "nameMissing" in row and (row["nameMissing"] not in ("fail", "omit") or
            ("nameSlot" not in row and "value" not in row.get("_key", ([], []))[1])):
            raise Refused("treeTemplate", **where)
        if "slot" in row and row.get("children"):
            raise Refused("treeTemplate", **where)
        if row["kind"] == "text" or "slot" in row:
            row["_value"] = cell(row.get("value", "${value}"), row, False, where, in_object)
        if row["kind"] == "number" and "slot" not in row:
            try:
                ok = isinstance(json.loads(row["value"]), (int, float)) and not row["value"].startswith("+")
            except ValueError:
                ok = False
            if not ok:
                raise Refused("treeNumber", **where, text=row["value"][:40])
            if math.isinf(float(row["value"])):
                raise Refused("treeNonFinite", **where)
        obj_ = row["kind"] == "object"
        typed = {}
        for i, child in enumerate(row.get("children", [])):
            cp = ""
            if path:
                if row.get("perItem"):
                    cp = path + "[*]"
                elif not obj_:
                    cp = path + f"[{i}]"
                elif "nameSlot" not in child:
                    try:
                        pieces, words = text_slots(child["name"])
                        if not words:
                            cp = path + member_step("".join(pieces))
                    except Refused:
                        pass
            owner = "the root" if path == "$" else chr(96) + path[2 if path.startswith("$.") else 1:] + chr(96) if path else location
            label = cp or f"row {i + 1} of {owner}"
            walk(child, cp, label, depth + 1, obj_)
            if obj_ and "nameSlot" not in child and not child["_key"][1]:
                key = "".join(child["_key"][0])
                if key in typed:
                    raise Refused("treeNameTwice", **child["_where"], name=key, rows=typed[key] + ", " + label)
                typed[key] = label

    tpl = json.loads(json.dumps(tpl))

    def count(row):
        return 1 + sum(count(child) for child in row.get("children", []))

    if count(tpl["outline"]) > 256:
        raise Refused("treeRows", limit=256)
    walk(tpl["outline"], "$", "the root", 1, False)
    return build(tpl, slots)


# ---- the graphs -------------------------------------------------------------------------------------

PARSE = {"json": ("parse.json.parse", {}), "json5": ("parse.json.parse", {"dialect": "json5"}),
         "jsonc": ("parse.json.parse", {"dialect": "jsonc"}),
         "yaml": ("parse.yaml.parse", {}), "toml": ("parse.toml.parse", {}), "xml": ("parse.xml.parse", {})}


class Graph:
    def __init__(self):
        self.nodes, self.wires, self.steps = {}, [], []
        self.versions = {}

    def op(self, nid, op_id, params=None):
        if op_id not in self.versions:
            self.versions[op_id] = op_version(op_id)
        self.nodes[nid] = {"type": "op", "op": op_id, "opVersion": self.versions[op_id], "params": params or {}}

    def input(self, nid, value):
        self.nodes[nid] = {"type": "input", "value": value}

    def wire(self, a, b):
        self.wires.append({"from": a, "to": b})

    def slot(self, prefix, s):
        """A slot's source node and port"""
        kind = s[0]
        if kind == "text":
            self.input(prefix, {"text": s[1], "valueType": "text"})
        elif kind == "number":
            self.input(prefix, {"hex": number_value(s[1]).hex(), "valueType": "number"})
        elif kind == "bool":
            self.input(prefix, {"hex": "01" if s[1] else "00", "valueType": "bool"})
        elif kind == "bytes":
            if len(s) == 2:
                self.input(prefix, {"hex": s[1].hex()})
            else:
                count = s[2]
                self.op(prefix + "fill", "generate.fill.pattern",
                        {"pattern": {"hex": s[1][:1].hex()}, "size": count})
                self.input(prefix + "end", {"hex": s[1][count:].hex()})
                self.op(prefix, "bytes.join.concat")
                self.wire(prefix + "fill.out", prefix + ".a")
                self.wire(prefix + "end.out", prefix + ".b")
        elif kind == "list":
            def item(v):
                if s[1] == "text":
                    return {"text": v}
                if s[1] == "number":
                    return {"hex": number_value(v).hex()}
                if s[1] == "bool":
                    return {"hex": "01" if v else "00"}
                return {"hex": v.hex()}
            self.input(prefix, {"list": {"type": s[1], "items": [item(v) for v in s[2]]}})
        elif kind == "record":
            op_id, params = PARSE[s[1]]
            self.input(prefix + "t", {"text": s[2], "valueType": "text"})
            self.op(prefix, op_id, params)
            self.wire(prefix + "t.out", prefix + ".in")
        elif kind == "failed":
            self.input(prefix + "t", {"text": "{not json", "valueType": "text"})
            self.op(prefix, "parse.json.parse")
            self.wire(prefix + "t.out", prefix + ".in")
        return prefix + ".out"

    def doc(self, source):
        return {"source": source, "graph": {"nodes": self.nodes, "wires": self.wires}, "steps": self.steps}


def error_step(name, op_id, node, e, values=True):
    expect = {"outcome": "error", "error": op_id + ".errors." + e.name, "errorNode": node}
    if values and e.values:
        expect["errorValues"] = e.values
    return {"name": name, "request": {"node": node}, "expect": expect}


def build_graph():
    g = Graph()
    count = {"value": 0, "error": 0}
    for i, (name, tpl, slots) in enumerate(build_cases()):
        n = "b%d" % i
        params = {"template": tpl if isinstance(tpl, str) else json.dumps(tpl, ensure_ascii=False)}
        g.op(n, "record.tree.build", params)
        for k, s in slots.items():
            if s[0] == "absent" or not (0 <= k < 256):
                continue
            g.wire(g.slot(n + "s%d" % k, s), n + ".slot%d" % (k + 1))
        try:
            want = write(expected_build(tpl, slots))
        except Refused as e:
            # The template's own refusals' words aren't the oracle's (a reason in the engine's words)
            values = e.name not in ("treeTemplate",)
            g.steps.append(error_step(name, "record.tree.build", n, e, values))
            count["error"] += 1
            continue
        json.loads(want)  # the expected text is JSON
        g.op(n + "f", "format.json.format", {"style": "minified"})
        g.wire(n + ".out", n + "f.in")
        encoded = want.encode("utf-8")
        out = {"sha256": hashlib.sha256(encoded).hexdigest()} if len(encoded) > BYTE_SAMPLE_SIZE else {"text": want}
        g.steps.append({"name": name, "request": {"node": n + "f"},
                        "expect": {"outcome": "value", "out": out}})
        count["value"] += 1
    # The same chain definition can render different bytes rules in two instances.
    template = tree(obj(inp(0, name="payload", bytes="detect")))
    body = Graph()
    body.nodes["input"] = {"type": "chainInput", "port": "i1", "valueType": "bytes"}
    body.op("tree", "record.tree.build", {"template": json.dumps(template)})
    body.op("format", "format.json.format", {"style": "minified"})
    body.wire("input.out", "tree.slot1")
    body.wire("tree.out", "format.in")
    chain = "sha256:detect"
    for label, payload in [("plain", b"readable"), ("binary", b"\x00\xff")]:
        instance = label + "Instance"
        g.nodes[instance] = {"type": "chain", "chain": chain, "params": {}}
        value = ("bytes", payload)
        g.wire(g.slot(label + "Data", value), instance + ".i1")
        want = write(expected_build(template, {0: value}))
        g.steps.append({"name": "a chain instance detects " + label + " bytes",
                        "request": {"node": instance, "port": "o1"},
                        "expect": {"outcome": "value", "out": {"text": want}}})
        count["value"] += 1
    doc = g.doc(
        "made (task 180) by scripts/bitsmixer/tree-oracle.py: the Tree node's rows (record.tree.build) "
        "with every kind, slot type, bytes rule and missing rule, text with slots, one item per list item, "
        "the names, the limits and the errors; each value is the record formatted by Format JSON minified, "
        "compared byte for byte with the oracle's own text of the same rows and slot values")
    doc["graph"]["chains"] = {chain: {"nodes": body.nodes, "wires": body.wires,
                                     "outputs": [{"port": "o1", "from": "format.out", "valueType": "text"}],
                                     "params": [], "pair": None}}
    return doc, count


EDIT_DOCS = {
    "small": '{"a": 1, "b": {"c": [1, 2, 3], "d": "x"}, "e": [{"f": 1}, {"f": 2}]}',
    "dups": '{"a": 1, "b": 2, "a": 3, "o": {"k": 1, "k": {"z": 0}}}',
    "raw": '{"s": "\\u0041\\/", "n": 1.50, "big": 123456789012345678901234567890, "e": 1E+2}',
    "arr": '[0, 1, 2, 3, 4]',
}


def edit_cases():
    V = lambda t: ("record", "json", t, parse_raw(t))  # noqa: E731
    sets = [
        ("set a member", "small", "$.a", ("number", 99), False),
        ("set nested", "small", "$.b.d", ("text", 'new "value"'), False),
        ("set an array item", "small", "$.b.c[1]", ("bool", False), False),
        ("set from the end", "small", "$.b.c[-1]", ("number", -5), False),
        ("set every match of a wildcard", "small", "$.e[*].f", ("text", "z"), False),
        ("set every match of a descendant", "small", "$..f", ("number", 0), False),
        ("set the root", "small", "$", V('{"new": true}'), False),
        ("set a record value", "small", "$.b", V('{"x": [1, {"y": null}], "big": 1e400}'), False),
        ("set a list value", "small", "$.a", ("list", "number", [1, 2.5]), False),
        ("set bytes as Base64", "small", "$.a", ("bytes", b"\x00\x01\x02"), False),
        ("set no match: unchanged", "small", "$.nope", ("number", 1), False),
        ("create missing: added at the end", "small", "$.b.new", ("text", "added"), True),
        ("create missing: an existing name is replaced, not added", "small", "$.b.d", ("text", "r"), True),
        ("create missing: every parent the path finds", "small", "$.e[*].g", ("number", 5), True),
        ("create missing: a parent that isn't an object is skipped", "small", "$.a.x", ("number", 5), True),
        ("set a name twice: the last", "dups", "$.a", ("number", 9), False),
        ("set inside a name twice: the last", "dups", "$.o.k.z", ("number", 9), False),
        ("set keeps the other tokens as written", "raw", "$.n", ("number", 2), False),
        ("set an array's items", "arr", "$[*]", ("text", "x"), False),
    ]
    deletes = [
        ("delete a member", "small", "$.a"),
        ("delete nested", "small", "$.b.c"),
        ("delete an array item", "small", "$.b.c[0]"),
        ("delete several array items", "arr", "$[*]"),
        ("delete from the end", "arr", "$[-1]"),
        ("delete every match of a descendant", "small", "$..f"),
        ("delete no match: unchanged", "small", "$.nope"),
        ("delete a name twice: every member of the name", "dups", "$.a"),
        ("delete inside: a shadowed member stays hidden", "dups", "$.o.k"),
        ("delete keeps the other tokens as written", "raw", "$.e"),
        ("delete the root is refused", "small", "$"),
    ]
    merges = [
        ("merge objects deeply", '{"a":1,"b":{"x":1,"y":[1]},"c":"keep"}', '{"b":{"y":[2],"z":3},"d":4}', "replace", "bWins"),
        ("merge arrays concatenated", '{"a":[1,2],"b":{"c":[3]}}', '{"a":[3],"b":{"c":[4,5]}}', "concat", "bWins"),
        ("merge a type clash: B wins", '{"a":{"x":1},"b":[1]}', '{"a":5,"b":{"k":1}}', "replace", "bWins"),
        ("merge a type clash refused", '{"a":{"x":1}}', '{"a":[1]}', "replace", "refuse"),
        ("merge scalars of other kinds: B's", '{"a":1,"b":"s"}', '{"a":"one","b":null}', "replace", "refuse"),
        ("merge with names twice", '{"a":1,"b":2,"a":{"k":1}}', '{"x":0,"a":{"m":2},"x":9,"a":{"n":3}}', "replace", "bWins"),
        ("merge roots of other kinds: B wins", '{"a":1}', '[1,2]', "replace", "bWins"),
        ("merge arrays at the root, concatenated", '[1,{"a":1}]', '[2]', "concat", "bWins"),
        ("merge an empty B", '{"a":1}', '{}', "replace", "bWins"),
        ("merge keeps A's tokens as written", '{"n":1.50,"s":"\\u0041","o":{"k":1E2}}', '{"o":{"j":2}}', "replace", "bWins"),
    ]
    return sets, deletes, merges


def to_py_rule(text):
    return json.loads(text)


def edit_graph():
    g = Graph()
    count = {"value": 0, "error": 0}
    sets, deletes, merges = edit_cases()
    for name, doc in EDIT_DOCS.items():
        g.input("d_" + name + "t", {"text": EDIT_DOCS[name], "valueType": "text"})
        g.op("d_" + name, "parse.json.parse")
        g.wire("d_%st.out" % name, "d_%s.in" % name)
    for i, (name, doc, path, value, create) in enumerate(sets):
        n = "s%d" % i
        g.op(n, "record.path.set", {"path": path, "create": create})
        g.wire("d_%s.out" % doc, n + ".in")
        g.wire(g.slot(n + "v", value), n + ".value")
        root, cnt = set_at(parse_raw(EDIT_DOCS[doc]), path, slot_json(value, "base64"), create)
        want = write(root)
        # The rule on json.loads's tree agrees: a name selector finds the last member, which is
        # the one json.loads keeps
        loaded_value = json.loads(write(slot_json(value, "base64")))
        assert json.loads(want) == py_set(json.loads(EDIT_DOCS[doc]), path, loaded_value, create), name
        g.op(n + "f", "format.json.format", {"style": "minified"})
        g.wire(n + ".out", n + "f.in")
        g.steps.append({"name": name, "request": {"node": n + "f"}, "expect": {"outcome": "value", "out": {"text": want}}})
        g.steps.append({"name": name + ": the count", "request": {"node": n, "port": "count"},
                        "expect": {"outcome": "value", "out": {"hex": number_value(cnt).hex()}}})
        count["value"] += 1
    for i, (name, doc, path) in enumerate(deletes):
        n = "x%d" % i
        g.op(n, "record.path.delete", {"path": path})
        g.wire("d_%s.out" % doc, n + ".in")
        try:
            root, cnt = delete_at(parse_raw(EDIT_DOCS[doc]), path)
        except Refused as e:
            g.steps.append(error_step(name, "record.path.delete", n, e))
            count["error"] += 1
            continue
        want = write(root)
        # The rule on json.loads's tree: the names it found are gone, whatever the duplicates
        loaded = json.loads(EDIT_DOCS[doc])
        if doc == "dups" and path == "$.a":
            loaded.pop("a")
            assert json.loads(want) == loaded
        g.op(n + "f", "format.json.format", {"style": "minified"})
        g.wire(n + ".out", n + "f.in")
        g.steps.append({"name": name, "request": {"node": n + "f"}, "expect": {"outcome": "value", "out": {"text": want}}})
        g.steps.append({"name": name + ": the count", "request": {"node": n, "port": "count"},
                        "expect": {"outcome": "value", "out": {"hex": number_value(cnt).hex()}}})
        count["value"] += 1
    for i, (name, a, b, arrays, clash) in enumerate(merges):
        n = "m%d" % i
        g.input(n + "at", {"text": a, "valueType": "text"})
        g.input(n + "bt", {"text": b, "valueType": "text"})
        g.op(n + "a", "parse.json.parse")
        g.op(n + "b", "parse.json.parse")
        g.wire(n + "at.out", n + "a.in")
        g.wire(n + "bt.out", n + "b.in")
        g.op(n, "record.tree.merge", {"arrays": arrays, "clash": clash})
        g.wire(n + "a.out", n + ".a")
        g.wire(n + "b.out", n + ".b")
        try:
            got = merge(parse_raw(a), parse_raw(b), arrays == "concat", clash == "refuse")
        except Refused as e:
            g.steps.append(error_step(name, "record.tree.merge", n, e))
            count["error"] += 1
            continue
        want = write(got)
        # The rule on json.loads's tree: json.loads keeps a name's last value at its first place
        assert json.loads(want) == py_merge(json.loads(a), json.loads(b), arrays == "concat"), name
        g.op(n + "f", "format.json.format", {"style": "minified"})
        g.wire(n + ".out", n + "f.in")
        g.steps.append({"name": name, "request": {"node": n + "f"}, "expect": {"outcome": "value", "out": {"text": want}}})
        count["value"] += 1
    format_edit_cases(g, count)
    alias_cases(g, count)
    return g.doc(
        "made (task 180) by scripts/bitsmixer/tree-oracle.py: Set at path, Delete at path and Merge on "
        "JSON trees (names twice, tokens as written, every kind of match), each result formatted by Format "
        "JSON minified and compared byte for byte with the oracle's own edit of its raw-preserving tree; "
        "json.loads of each text checked against the same edit on json.loads's tree by the rule in "
        "tree-oracle.py's docstring"), count


# Edits of trees that aren't plain JSON, the refusals and the value types: each expected text by hand
# from the formats' rules (YAML 1.2's core schema, TOML 1.0 by tomllib, JSON5, a Query's matches),
# as Format JSON writes their values
FORMAT_EDITS = [
    # (name, op, input format, input text, params, value slot or None, expected text or Refused)
    ("set on YAML", "record.path.set", "yaml", "a: 1\nb: [x, 0x10]\n", {"path": "$.b[0]"},
     ("text", "z"), '{"a":1,"b":["z",16]}'),
    ("set on TOML", "record.path.set", "toml", 'x = 1\n[t]\ny = "s"\n', {"path": "$.t.y"},
     ("number", 5), '{"x":1,"t":{"y":5}}'),
    ("delete on JSON5", "record.path.delete", "json5", "{a: 1, b: 0x10, // c\n}", {"path": "$.a"},
     None, '{"b":16}'),
    ("delete on YAML: no match, written as JSON", "record.path.delete", "yaml", "k: .5\n",
     {"path": "$.nope"}, None, '{"k":0.5}'),
    ("set on a Query's matches", "record.path.set", "query", '{"e":[{"f":1},{"f":2}]}',
     {"path": "$[0].f"}, ("number", 9), '[{"f":9},{"f":2}]'),
    ("set bytes as Hex", "record.path.set", "json", '{"k":0}', {"path": "$.k", "bytes": "hex"},
     ("bytes", b"\x0a\xff"), '{"k":"0aff"}'),
    ("set bytes as Text", "record.path.set", "json", '{"k":0}', {"path": "$.k", "bytes": "text"},
     ("bytes", "€".encode()), '{"k":"€"}'),
    ("set bytes as Text refused when not UTF-8", "record.path.set", "json", '{"k":0}',
     {"path": "$.k", "bytes": "text"}, ("bytes", b"\x80"), Refused("treeNotUtf8")),
    ("set a YAML tree as the value", "record.path.set", "json", '{"k":0}', {"path": "$.k"},
     ("record", "yaml", "- a\n- {b: ~}\n", None), '{"k":["a",{"b":null}]}'),
    ("set a float and a bool", "record.path.set", "json", '[0,0]', {"path": "$[0]"},
     ("number", -0.5), '[-0.5,0]'),
    ("set with create missing, a bracketed name", "record.path.set", "json", '{"o":{}}',
     {"path": "$.o['new key']", "create": True}, ("text", "v"), '{"o":{"new key":"v"}}'),
    ("an empty path is refused: Set", "record.path.set", "json", '{"a": [1, 2]}',
     {"path": ""}, ("number", 1), Refused("pathEmpty")),
    ("an empty path is refused: Delete", "record.path.delete", "json", '{"a": 1}',
     {"path": ""}, None, Refused("pathEmpty")),
    ("set at $ replaces a YAML tree whole, as JSON", "record.path.set", "yaml", "a: 1\n",
     {"path": "$"}, ("list", "text", ["x"]), '["x"]'),
    ("set on JSONC: comments dropped", "record.path.set", "jsonc",
     '{"a": 1, // one\n "b": [1, /* two */ 2],}', {"path": "$.a"}, ("number", 5), '{"a":5,"b":[1,2]}'),
    ("delete on JSONC: comments dropped", "record.path.delete", "jsonc",
     '// head\n{"a": 1, /* x */ "b": 2}', {"path": "$.a"}, None, '{"b":2}'),
    ("set on JSON5 with comments: names quoted", "record.path.set", "json5",
     "{a: 1, 'b': 0x10, /* c */ c: 'x', // d\n}", {"path": "$.b"}, ("text", "y"), '{"a":1,"b":"y","c":"x"}'),
    ("delete on JSON5 with comments: names quoted", "record.path.delete", "json5",
     "// top\n{a: [1, 2,], 'b': .5}", {"path": "$.a[0]"}, None, '{"a":[2],"b":0.5}'),
    ("set on XML is refused", "record.path.set", "xml", "<a/>", {"path": "$.a"}, ("number", 1),
     Refused("treeXmlRecord")),
    ("delete on XML is refused", "record.path.delete", "xml", "<a/>", {"path": "$.a"}, None,
     Refused("treeXmlRecord")),
    ("a path that isn't JSONPath is refused", "record.path.set", "json", "{}", {"path": "a.b"},
     ("number", 1), Refused("pathRoot")),
    ("set on YAML with a number JSON can't hold is refused", "record.path.set", "yaml",
     "a: .inf\nb: 1\n", {"path": "$.b"}, ("number", 2), Refused("nonFinite", path="$['a']", text=".inf")),
]

# YAML's aliases: the written tree's model, where each position is its own value (an alias is a copy
# of its anchor's value). Python's standard library has no YAML reader, so each text's expansion is
# written out here by hand; the expected text is this oracle's own edit of that expansion
ALIAS_EDITS = [
    # (name, op, YAML, its expansion, params, value slot or None)
    ("an alias of a scalar: Set the alias changes the alias only", "record.path.set",
     "a: &x 1\nb: *x\n", '{"a":1,"b":1}', {"path": "$.b"}, ("number", 9)),
    ("an alias of a scalar: Set the anchor changes the anchor only", "record.path.set",
     "a: &x 1\nb: *x\n", '{"a":1,"b":1}', {"path": "$.a"}, ("number", 9)),
    ("an alias of a scalar: Delete the anchor leaves the alias's copy", "record.path.delete",
     "a: &x 1\nb: *x\n", '{"a":1,"b":1}', {"path": "$.a"}, None),
    ("an alias in a sequence: Delete the alias", "record.path.delete",
     "seq: [&x 1, *x]\n", '{"seq":[1,1]}', {"path": "$.seq[1]"}, None),
    ("an alias of a mapping: Set inside the alias", "record.path.set",
     "a: &m {k: 1}\nb: *m\n", '{"a":{"k":1},"b":{"k":1}}', {"path": "$.b.k"}, ("number", 2)),
    ("an alias of a mapping: Create missing inside the alias", "record.path.set",
     "a: &m {k: 1}\nb: *m\n", '{"a":{"k":1},"b":{"k":1}}', {"path": "$.b.k2", "create": True},
     ("number", 5)),
    ("an alias of a mapping: Delete inside the anchor", "record.path.delete",
     "a: &m {k: 1, j: 2}\nb: *m\n", '{"a":{"k":1,"j":2},"b":{"k":1,"j":2}}', {"path": "$.a.k"}, None),
    ("an alias of a sequence: Delete inside the alias", "record.path.delete",
     "a: &s [1, 2]\nb: *s\n", '{"a":[1,2],"b":[1,2]}', {"path": "$.b[0]"}, None),
    ("nested aliases: Set deep at one position", "record.path.set",
     "base: &b {x: {y: 1}}\nmid: &m {inner: *b}\nall: [*m, *b]\n",
     '{"base":{"x":{"y":1}},"mid":{"inner":{"x":{"y":1}}},"all":[{"inner":{"x":{"y":1}}},{"x":{"y":1}}]}',
     {"path": "$.all[0].inner.x.y"}, ("number", 7)),
    ("nested aliases: a descendant path changes every position", "record.path.set",
     "base: &b {x: {y: 1}}\nmid: &m {inner: *b}\nall: [*m, *b]\n",
     '{"base":{"x":{"y":1}},"mid":{"inner":{"x":{"y":1}}},"all":[{"inner":{"x":{"y":1}}},{"x":{"y":1}}]}',
     {"path": "$..y"}, ("number", 0)),
    ("nested aliases: Delete one position", "record.path.delete",
     "base: &b {x: {y: 1}}\nmid: &m {inner: *b}\nall: [*m, *b]\n",
     '{"base":{"x":{"y":1}},"mid":{"inner":{"x":{"y":1}}},"all":[{"inner":{"x":{"y":1}}},{"x":{"y":1}}]}',
     {"path": "$.mid.inner.x"}, None),
]


def alias_cases(g, count):
    for i, (name, op_id, yaml, expansion, params, value) in enumerate(ALIAS_EDITS):
        n = "y%d" % i
        g.op(n, op_id, params)
        g.wire(g.slot(n + "i", ("record", "yaml", yaml, None)), n + ".in")
        if op_id == "record.path.set":
            g.wire(g.slot(n + "v", value), n + ".value")
            root, cnt = set_at(parse_raw(expansion), params["path"], slot_json(value, "base64"),
                               params.get("create", False))
        else:
            root, cnt = delete_at(parse_raw(expansion), params["path"])
        want = write(root)
        g.op(n + "f", "format.json.format", {"style": "minified"})
        g.wire(n + ".out", n + "f.in")
        g.steps.append({"name": name, "request": {"node": n + "f"},
                        "expect": {"outcome": "value", "out": {"text": want}}})
        g.steps.append({"name": name + ": the count", "request": {"node": n, "port": "count"},
                        "expect": {"outcome": "value", "out": {"hex": number_value(cnt).hex()}}})
        count["value"] += 1
    # Merge reads positions too: B merges into the alias's copy only
    n = "ym"
    g.op(n, "record.tree.merge", {})
    g.wire(g.slot(n + "a", ("record", "yaml", "a: &m {k: 1}\nb: *m\n", None)), n + ".a")
    g.wire(g.slot(n + "b", ("record", "json", '{"b": {"j": 2}}', None)), n + ".b")
    want = write(merge(parse_raw('{"a":{"k":1},"b":{"k":1}}'), parse_raw('{"b":{"j":2}}'), False, False))
    g.op(n + "f", "format.json.format", {"style": "minified"})
    g.wire(n + ".out", n + "f.in")
    g.steps.append({"name": "an aliased YAML tree merged: B merges into the alias's copy only",
                    "request": {"node": n + "f"}, "expect": {"outcome": "value", "out": {"text": want}}})
    count["value"] += 1


MERGE_FORMATS = [
    ("merge YAML into TOML", "toml", '[a]\nx = 1\n', "yaml", "a: {y: 2}\nl: [true]\n", {},
     '{"a":{"x":1,"y":2},"l":[true]}'),
    ("merge XML is refused", "json", "{}", "xml", "<b/>", {}, Refused("treeXmlRecord")),
]


def format_edit_cases(g, count):
    for i, (name, op_id, fmt, text, params, value, want) in enumerate(FORMAT_EDITS):
        n = "f%d" % i
        src = n + "i"
        if fmt == "query":
            g.input(src + "t", {"text": text, "valueType": "text"})
            g.op(src + "p", "parse.json.parse")
            g.wire(src + "t.out", src + "p.in")
            g.op(src, "record.path.query", {"expression": "$.e[*]"})
            g.wire(src + "p.out", src + ".in")
            source = src + ".out"
        else:
            source = g.slot(src, ("record", fmt, text, None))
        g.op(n, op_id, params)
        g.wire(source, n + ".in")
        if value is not None:
            g.wire(g.slot(n + "v", value), n + ".value")
        if isinstance(want, Refused):
            g.steps.append(error_step(name, op_id, n, want))
            count["error"] += 1
            continue
        if fmt == "toml":
            # tomllib's reading agrees
            assert json.loads(want)["x"] == tomllib.loads(text)["x"]
        g.op(n + "f", "format.json.format", {"style": "minified"})
        g.wire(n + ".out", n + "f.in")
        g.steps.append({"name": name, "request": {"node": n + "f"},
                        "expect": {"outcome": "value", "out": {"text": want}}})
        count["value"] += 1
    for i, (name, fa, ta, fb, tb, params, want) in enumerate(MERGE_FORMATS):
        n = "g%d" % i
        g.op(n, "record.tree.merge", params)
        g.wire(g.slot(n + "a", ("record", fa, ta, None)), n + ".a")
        g.wire(g.slot(n + "b", ("record", fb, tb, None)), n + ".b")
        if isinstance(want, Refused):
            g.steps.append(error_step(name, "record.tree.merge", n, want))
            count["error"] += 1
            continue
        g.op(n + "f", "format.json.format", {"style": "minified"})
        g.wire(n + ".out", n + "f.in")
        g.steps.append({"name": name, "request": {"node": n + "f"},
                        "expect": {"outcome": "value", "out": {"text": want}}})
        count["value"] += 1


# ---- every reader of records on a built one -------------------------------------------------------


def readers_graph():
    """A built tree beside the record Parse JSON makes of its expected text: the same bytes, so the
    Tree view reads the same windows, and every reader gives the same output on each"""
    g = Graph()
    rows = tree(obj(
        text("Ann", name="name"), inp(0, name="id"), inp(1, name="key", bytes="hex"),
        arr(obj(inp(2, name="tag"), inp(3, name="n")), name="items", perItem=True),
        obj(inp(4, name="src"), name="nested"),
        inp(0, name="label", value="user-${value}")))
    # TOML holds 64-bit integers: the other cases have the wider ones
    slots = {0: ("number", 1234567890123456789), 1: ("bytes", b"\x01\xab"),
             2: ("list", "text", ["a", "b\"c"]), 3: ("list", "number", [1, 2]),
             4: ("record", "yaml", "k: [1, 2]\ns: it's\n", from_py({"k": [1, 2], "s": "it's"}))}
    want = write(expected_build(rows, slots))
    g.op("b", "record.tree.build", {"template": json.dumps(rows, ensure_ascii=False)})
    for k, s in slots.items():
        g.wire(g.slot("s%d" % k, s), "b.slot%d" % (k + 1))
    g.input("pt", {"text": want, "valueType": "text"})
    g.op("p", "parse.json.parse")
    g.wire("pt.out", "p.in")
    readers = [
        ("Format JSON minified", "format.json.format", {"style": "minified"}, "out"),
        ("Format JSON pretty", "format.json.format", {"style": "pretty", "indent": "four"}, "out"),
        ("Format YAML", "format.yaml.format", {}, "out"),
        ("Format TOML", "format.toml.format", {}, "out"),
        ("a pin's text", "record.path.text", {"path": "$.items[1].tag"}, "out"),
        ("a pin's number", "record.path.number", {"path": "$.id"}, "out"),
        ("a pin's record", "record.path.record", {"path": "$.nested"}, "out"),
        ("Query's matches", "record.path.query", {"expression": "$.items[*].n"}, "out"),
        ("Query's count", "record.path.query", {"expression": "$..*"}, "count"),
        ("Query's values", "record.path.query", {"expression": "$.items[*].tag"}, "values"),
    ]
    g.steps.append({"name": "the built record is the one Parse JSON makes of its text, byte for byte",
                    "request": {"node": "b"}, "expect": {"outcome": "value", "sameAs": {"node": "p"}}})
    for i, (name, op_id, params, port) in enumerate(readers):
        g.op("rb%d" % i, op_id, params)
        g.op("rp%d" % i, op_id, params)
        g.wire("b.out", "rb%d.in" % i)
        g.wire("p.out", "rp%d.in" % i)
        g.steps.append({"name": name + " reads the built record as the parsed one",
                        "request": {"node": "rb%d" % i, "port": port},
                        "expect": {"outcome": "value", "sameAs": {"node": "rp%d" % i, "port": port}}})
    g.steps.append({"name": "Format JSON's text is the oracle's", "request": {"node": "rb0"},
                    "expect": {"outcome": "value", "out": {"text": want}}})
    g.steps.append({"name": "the pin's text", "request": {"node": "rb4"},
                    "expect": {"outcome": "value", "out": {"text": 'b"c'}}})
    return g.doc(
        "made (task 180) by scripts/bitsmixer/tree-oracle.py: every reader of records on a built tree "
        "(Format JSON, YAML and TOML, the pins, Query) gives what it gives on the record Parse JSON makes "
        "of the tree's expected text, which is the built record itself, byte for byte (the Tree view reads "
        "its windows)")


# ---- the ops' vectors ------------------------------------------------------------------------------


def json_oracle():
    import importlib.util

    sys.dont_write_bytecode = True  # no __pycache__ beside the scripts
    spec = importlib.util.spec_from_file_location("json_oracle", os.path.join(os.path.dirname(__file__), "json-oracle.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# A value that carries a record's trailer but that no parser wrote: libFuzzer's bytes for Delete at
# path, a trailer that says JSON with eight items, the items placed past a text that is empty
FORGED = bytes.fromhex(
    "000000000000312c202262223a20322c202261223a20332c20226f223a207b226b223a20312c2022207b6b3a2222"
    "7a223a20307d7d7d0308320000000000010000000000000000000000000000000500000003000000030924000000"
    "000001000000000000000000000000000000050000000300000006002c0000000000080000000000000001000000"
    "00000000050000000300000003090600000000000100000000000000000000000000000005000000030000000308"
    "0e000000000001000012000000000000000000000000050000000300000003081600000003000000060000000000"
    "0000320000000000000004000000030000000000000000000000424d523101000100080000000000000007000000"
    "0000000000000000000000000000f9fffaff0000000000000000000000000000000000000000000000000000")


def parser_record(jo, data):
    """True when `data` is the record a parser writes of its own text: the text before its items,
    read again by json-oracle.py's reader, gives the same bytes"""
    _, items_off, _ = jo.record_parts(data)
    try:
        return jo.record(data[:items_off])[0] == data
    except jo.Refused:
        return False


def forged_cases(jo, op):
    """Delete at path and Set at path on FORGED: not a tree (notRecord). They write the changed tree
    from the input's own text, where its items place the values, and this value's text is empty:
    what they write is no JSON text, so the input wasn't a tree. (Merge isn't here: B's values make a
    JSON text whatever A's items say, so a forged A can come out as a tree.)"""
    assert not parser_record(jo, FORGED), "the forged record reads as a parser's"
    name = "a value with a record's trailer that no parser wrote (its items past an empty text)"
    key = "record.%s.errors.notRecord" % op.replace("-", ".")
    value = {"value": {"hex": "fa"}} if op == "path-set" else {}
    return [{"name": name, "params": {"path": "$"}, "in": {"in": {"hex": FORGED.hex()}, **value}, "error": key}]


def vectors():
    jo = json_oracle()

    def rec(text):
        return {"hex": jo.record(text.encode())[0].hex()}

    out = {}
    cases = []
    for name, tpl, slots in build_cases():
        if slots or isinstance(tpl, str):
            continue
        try:
            want = write(expected_build(tpl, slots))
        except Refused as e:
            cases.append({"name": name, "params": {"template": json.dumps(tpl, ensure_ascii=False)},
                          "in": {}, "error": "record.tree.build.errors." + e.name})
            continue
        loaded = json.loads(want)
        # The vectors compare records as JSON values: only what a reader's doubles hold exactly
        if "big" in want or "1E+400" in want or "-0" in want:
            continue
        cases.append({"name": name, "params": {"template": json.dumps(tpl, ensure_ascii=False)},
                      "in": {}, "out": {"out": {"json": loaded}}})
    byte_cases = []
    for name, tpl, slots in detected_bytes_cases():
        inputs = {}
        for i, slot in slots.items():
            value = ({"list": {"type": "bytes", "items": [{"hex": item.hex()} for item in slot[2]]}}
                     if slot[0] == "list" else {"hex": slot[1].hex()})
            inputs["slot%d" % (i + 1)] = value
        byte_cases.append({"name": name, "params": {"template": json.dumps(tpl, ensure_ascii=False)},
                           "in": inputs, "out": {"out": {"json": json.loads(write(expected_build(tpl, slots)))}}})
    out["tree-build"] = {"source": "made: Tree rows and detected bytes from scripts/bitsmixer/tree-oracle.py; typed slots and sample boundary cases are also checked in graphs/tree-build.json", "made": True, "cases": cases + byte_cases}

    sets, deletes, merges = edit_cases()
    cases = []
    for name, doc, path, value, create in sets:
        if value[0] != "bytes" and value[0] != "number":
            continue
        root, cnt = set_at(parse_raw(EDIT_DOCS[doc]), path, slot_json(("bytes", b"\x00\x01\x02") if value[0] == "bytes" else ("bytes", b"\xfa"), "base64"), create)
        cases.append({"name": name + " (a bytes value, as Base64)", "params": {"path": path, "create": create},
                      "in": {"in": rec(EDIT_DOCS[doc]), "value": {"hex": "000102" if value[0] == "bytes" else "fa"}},
                      "out": {"out": {"json": json.loads(write(root))}, "count": {"hex": number_value(cnt).hex()}}})
    cases += forged_cases(jo, "path-set")
    out["path-set"] = {"source": "made (task 180): JSON records from json-oracle.py's reader, each edit and its count by scripts/bitsmixer/tree-oracle.py on its raw-preserving tree; the other value types are graph scenarios (graphs/tree-edit.json)", "made": True, "cases": cases}
    cases = []
    for name, doc, path in deletes:
        try:
            root, cnt = delete_at(parse_raw(EDIT_DOCS[doc]), path)
        except Refused as e:
            cases.append({"name": name, "params": {"path": path}, "in": {"in": rec(EDIT_DOCS[doc])},
                          "error": "record.path.delete.errors." + e.name})
            continue
        if doc == "raw":
            continue
        cases.append({"name": name, "params": {"path": path}, "in": {"in": rec(EDIT_DOCS[doc])},
                      "out": {"out": {"json": json.loads(write(root))}, "count": {"hex": number_value(cnt).hex()}}})
    cases += forged_cases(jo, "path-delete")
    out["path-delete"] = {"source": "made (task 180): JSON records from json-oracle.py's reader, each edit and its count by scripts/bitsmixer/tree-oracle.py on its raw-preserving tree", "made": True, "cases": cases}
    cases = []
    for name, a, b, arrays, clash in merges:
        try:
            got = merge(parse_raw(a), parse_raw(b), arrays == "concat", clash == "refuse")
        except Refused as e:
            cases.append({"name": name, "params": {"arrays": arrays, "clash": clash},
                          "in": {"a": rec(a), "b": rec(b)}, "error": {"key": "record.tree.merge.errors." + e.name, "values": e.values}})
            continue
        if "\\u" in a:
            continue
        cases.append({"name": name, "params": {"arrays": arrays, "clash": clash}, "in": {"a": rec(a), "b": rec(b)},
                      "out": {"out": {"json": json.loads(write(got))}}})
    out["tree-merge"] = {"source": "made (task 180): JSON records from json-oracle.py's reader, each merge by scripts/bitsmixer/tree-oracle.py on its raw-preserving tree (the rule in its docstring)", "made": True, "cases": cases}
    return out


def json5_name_vectors():
    """Query's and the pins' cases on a JSON5 record whose names are written each way: without
    quotes, in single quotes, in double quotes. The record is json5-oracle.py's; the values are the
    text's own, read by hand from it (below)"""
    import importlib.util

    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(
        "json5_oracle", os.path.join(os.path.dirname(__file__), "json5-oracle.py"))
    j5 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(j5)
    text = ("{plain: 1, 'single': 's', \"double\": true, nested: {'inner': [1, {deep: 'x'}]},"
            " arr: ['a', \"b\"], 'two words': -2}")
    rec = {"hex": j5.record(text.encode(), 2)[0].hex()}
    src = ("made (task 180 fix 1): a JSON5 text whose names are unquoted, single-quoted and "
           "double-quoted, its record from scripts/bitsmixer/json5-oracle.py; each expected value "
           "read from the text by hand: plain 1, single 's', double true, nested.inner [1, {deep: "
           "'x'}], arr ['a', 'b'], 'two words' -2")
    one = lambda name, path, out, **params: {"name": name, "params": {"path": path, **params},  # noqa: E731
                                             "in": {"in": rec}, "out": {"out": out}}
    out = {
        "path-text": [one("an unquoted name", "$.nested.inner[1].deep", {"text": "x"}),
                      one("a single-quoted name", "$.single", {"text": "s"}),
                      one("an unquoted name's item", "$.arr[1]", {"text": "b"})],
        "path-number": [one("an unquoted name", "$.plain", {"hex": number_value(1).hex()}),
                        one("a single-quoted name", "$['two words']", {"hex": number_value(-2).hex()})],
        "path-bool": [one("a double-quoted name", "$.double", {"hex": "01"})],
        "path-record": [one("an unquoted name", "$.nested", {"json": {"inner": [1, {"deep": "x"}]}}),
                        one("a single-quoted name inside", "$.nested.inner", {"json": [1, {"deep": "x"}]})],
        "path-bytes": [one("a single-quoted name: the value as written", "$.single", {"text": "'s'"}),
                       one("an unquoted name", "$.plain", {"text": "1"})],
        "path-list": [one("an unquoted name", "$.arr", {"list": {"type": "text", "items": [
            {"text": "a"}, {"text": "b"}]}}, itemType="text")],
    }
    query = [{"name": n, "params": {"expression": e}, "in": {"in": rec},
              "out": {"out": {"json": j}, "count": {"hex": number_value(c).hex()}}}
             for n, e, j, c in [
                 ("an unquoted name", "$.plain", [1], 1),
                 ("a single-quoted name", "$.single", ["s"], 1),
                 ("a single-quoted name with a space", "$['two words']", [-2], 1),
                 ("names of each kind on the way", "$.nested.inner[1].deep", ["x"], 1),
                 ("every member: names as written", "$.*", None, 6)]]
    query[-1]["out"]["out"] = {"json": [1, "s", True, {"inner": [1, {"deep": "x"}]}, ["a", "b"], -2]}
    vectors = {op: {"source": src, "made": True, "cases": cases} for op, cases in out.items()}
    vectors["path-query"] = {"source": src, "made": True, "cases": query}
    return vectors


def main():
    check = "--check" in sys.argv
    out = {}
    doc, c1 = build_graph()
    out["tree-build.json"] = doc
    doc, c2 = edit_graph()
    out["tree-edit.json"] = doc
    out["tree-readers.json"] = readers_graph()
    for op, v in vectors().items():
        out[os.path.join("..", "record", op, "vectors", "made.json")] = v
    for op, v in json5_name_vectors().items():
        out[os.path.join("..", "record", op, "vectors", "json5-names.json")] = v
    bad = 0
    for name, doc in out.items():
        path = os.path.join(GRAPHS, name)
        text = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
        if check:
            with open(path, encoding="utf-8") as f:
                if json.load(f) != json.loads(text):
                    print("differs:", name)
                    bad += 1
        else:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
    print("build: %(value)d values, %(error)d refusals" % c1)
    print("edit: %(value)d values, %(error)d refusals" % c2)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
