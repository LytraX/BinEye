#!/usr/bin/env python3
"""Parse JSON's JSONC and JSON5 dialects, computed outside the engine: a reader of both,
written here from their specs, with Python's standard library only.

    python -I scripts/bitsmixer/json5-oracle.py [--write] [--report <file.jsonl>]

- **JSON5** is JSON5 1.0 (json5.org/spec): ECMAScript 5.1's IdentifierName for names (Unicode
  letters by unicodedata's categories, as gen-json5-ident.py takes them, and \\uHHHH escapes),
  strings in single or double quotes (\\x, \\0, \\v, line continuations, any character escaped),
  numbers in hex, with a leading or trailing dot, a sign, Infinity and NaN, `//` and `/* */`
  comments, trailing commas, and its white space (VT, FF, NBSP, the BOM, Unicode Zs, U+2028, U+2029).
- **JSONC** is JSON (RFC 8259) with `//` and `/* */` comments and trailing commas.
- **What's layout, not parsing,** is ENGINE.md's ("Records", record.h): the input's bytes, 32 bytes
  an item (each container's children written as it closes, the root last; a name's range is where
  its quotes, or its identifier, are), the comment table (16 bytes a comment, in file order), the
  trailer (the dialect at byte 40, the comments' count at 48, layout version 3 with comments, 2 for
  JSON5, 1 for JSONC). The Comments output is the input, a string item a comment (style kComment,
  its kind), a synthetic array of them and its trailer.
- **The values** are this reader's, written as Format JSON writes them (minified): a JSON5 string
  by its text, re-escaped as JSON; a number as JSON (0x1F 31, +1 1, .5 0.5, 5. 5); Infinity and NaN
  refused; a JSONC tree as written.

Without --write it checks the op's dialect vectors (vectors/dialects.json: each record's sha256,
both outputs; each error refused here too, its line and column from its offset) and the json5-tests
suite's expected file (src-shared/json5/json5-tests/cases.json). --write fills them in. --report
compares the engine's `json5-suite` report lines (tests/suite_tests.cpp) with this reader.
"""
import hashlib
import json
import os
import re
import struct
import sys
import unicodedata

sys.setrecursionlimit(20000)
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OP = os.path.join(REPO, "src-shared", "ops", "parse", "json-parse")
DIALECT_VECTORS = os.path.join(OP, "vectors", "dialects.json")
SUITE = os.path.join(REPO, "src-shared", "json5", "json5-tests")
SUITE_CASES = os.path.join(SUITE, "cases.json")
DIALECTS = {"json": 0, "jsonc": 1, "json5": 2}

KIND = {"null": 0, "false": 1, "true": 2, "number": 3, "string": 4, "array": 5, "object": 6}
DUP, KEY_ESC, VAL_ESC, INTEGER, LONE, KEY_LONE, SYNTHETIC = 1, 2, 4, 8, 16, 32, 64
SINGLE, DOUBLE, NON_FINITE, COMMENT = 1, 2, 1 << 12, 1 << 13
LINE, BLOCK = 1, 2


class Refused(Exception):
    pass


class NonFinite(Exception):
    pass


# ---- characters -------------------------------------------------------------------------------

def ascii_letter(ch):
    return "a" <= ch <= "z" or "A" <= ch <= "Z"


def digit(ch):
    return "0" <= ch <= "9"


def hexdigit(ch):
    return digit(ch) or "a" <= ch <= "f" or "A" <= ch <= "F"


def id_start(ch):
    """ES5.1 7.6 IdentifierStart (without the escape): UnicodeLetter, $, _"""
    if ch in "$_" or ascii_letter(ch):
        return True
    return ord(ch) >= 0x80 and unicodedata.category(ch) in ("Lu", "Ll", "Lt", "Lm", "Lo", "Nl")


def id_part(ch):
    """ES5.1 7.6 IdentifierPart: a start, a combining mark, a digit, connector punctuation, ZWNJ, ZWJ"""
    if id_start(ch) or digit(ch):
        return True
    return ord(ch) >= 0x80 and (unicodedata.category(ch) in ("Mn", "Mc", "Nd", "Pc")
                                or ch in "‌‍")


def white(ch, d):
    if ch in " \t\n\r":
        return True
    if d != 2:
        return False
    # JSON5 8: TAB, VT, FF, SP, NBSP, BOM, USP (Zs), and the line terminators
    return ch in "\v\f ﻿  " or unicodedata.category(ch) == "Zs"


# ---- the reader --------------------------------------------------------------------------------

class Node:
    def __init__(self, kind, start, end, **kw):
        self.kind, self.start, self.end = kind, start, end
        self.children = kw.get("children", [])
        self.names = kw.get("names", [])  # (text, start, end, style, escaped) of each member
        self.text = kw.get("text")  # a string's text (lone surrogates kept); a number's JSON
        self.style = kw.get("style", 0)
        self.escaped = kw.get("escaped", False)
        self.integer = kw.get("integer", False)
        self.non_finite = kw.get("non_finite", False)


NUM_JSON = re.compile(r"-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?")
NUM_JSON5 = re.compile(
    r"([-+]?)(?:(Infinity|NaN)|0[xX]([0-9a-fA-F]+)|((?:0|[1-9][0-9]*)?)(?:\.([0-9]*))?([eE][-+]?[0-9]+)?)")


class Reader:
    def __init__(self, text, d, max_depth=512, max_items=16 << 20):
        self.t, self.d, self.i = text, d, 0
        self.max_depth, self.max_items = max_depth, max_items
        self.depth = self.items = 0
        self.comments = []  # (start, end, kind) in characters

    def fail(self, why):
        raise Refused("%s at character %d" % (why, self.i))

    def at(self, k=0):
        j = self.i + k
        return self.t[j] if j < len(self.t) else ""

    def blank(self):
        t, d = self.t, self.d
        while self.i < len(t):
            ch = t[self.i]
            if white(ch, d):
                self.i += 1
            elif ch == "/" and d >= 1 and self.at(1) == "/":
                start = self.i
                ends = "\n\r  " if d == 2 else "\n\r"
                self.i += 2
                while self.i < len(t) and t[self.i] not in ends:
                    self.i += 1
                self.comments.append((start, self.i, LINE))
            elif ch == "/" and d >= 1 and self.at(1) == "*":
                start = self.i
                j = t.find("*/", self.i + 2)
                if j < 0:
                    self.fail("an unclosed comment")
                self.i = j + 2
                self.comments.append((start, self.i, BLOCK))
            else:
                return

    def count(self):
        self.items += 1
        if self.items > self.max_items:
            raise Refused("limitItems")

    def value(self):
        self.blank()
        ch = self.at()
        if ch == "{":
            return self.obj()
        if ch == "[":
            return self.arr()
        if ch == '"' or (ch == "'" and self.d == 2):
            self.count()
            return self.string()
        for word in ("true", "false", "null"):
            if self.t.startswith(word, self.i):
                self.count()
                self.i += len(word)
                return Node(word, self.i - len(word), self.i)
        self.count()
        return self.number()

    def number(self):
        start = self.i
        if self.d != 2:
            m = NUM_JSON.match(self.t, self.i)
            if not m:
                self.fail("no value")
            self.i = m.end()
            raw = m.group(0)
            return Node("number", start, self.i, text=raw,
                        integer=not re.search("[.eE]", raw))
        m = NUM_JSON5.match(self.t, self.i)
        sign, word, hexd, whole, frac, exp = m.groups()
        if word:
            self.i = m.end()
            return Node("number", start, self.i, non_finite=True)
        if hexd:
            self.i = m.end()
            v = int(hexd, 16)
            return Node("number", start, self.i, text=("-" if sign == "-" else "") + str(v),
                        integer=True)
        # A decimal: digits before or after the dot (ES5.1 7.8.3)
        if not whole and not frac:
            self.fail("no value")
        self.i = m.end()
        text = ("-" if sign == "-" else "") + (whole or "0")
        if frac:
            text += "." + frac
        if exp:
            text += exp
        return Node("number", start, self.i, text=text, integer=not frac and not exp)

    def string(self):
        """A string at its quote: (its node)"""
        start = self.i
        q = self.at()
        self.i += 1
        units = []  # code points; a \u escape's surrogates as they are
        escaped = False
        t = self.t
        while True:
            if self.i >= len(t):
                self.fail("an unterminated string")
            ch = t[self.i]
            if ch == q:
                self.i += 1
                break
            if ch == "\\":
                escaped = True
                self.escape(units)
                continue
            if self.d == 2:
                if ch in "\n\r":
                    self.fail("a line break in a string")
            elif ord(ch) < 0x20:
                self.fail("a control character in a string")
            units.append(ord(ch))
            self.i += 1
        style = (SINGLE if q == "'" else DOUBLE) if self.d == 2 else 0
        return Node("string", start, self.i, text=join_units(units), style=style, escaped=escaped)

    def hexes(self, n):
        h = self.t[self.i:self.i + n]
        if len(h) != n or not all(hexdigit(c) for c in h):
            self.fail("a bad hex escape")
        self.i += n
        return int(h, 16)

    def escape(self, units):
        self.i += 1
        e = self.at()
        if e == "":
            self.fail("an unterminated string")
        simple = {'"': 0x22, "\\": 0x5C, "/": 0x2F, "b": 8, "f": 12, "n": 10, "r": 13, "t": 9}
        if self.d != 2:
            if e in simple:
                units.append(simple[e])
                self.i += 1
            elif e == "u":
                self.i += 1
                units.append(("u", self.hexes(4)))
            else:
                self.fail("a bad escape")
            return
        # JSON5 5.1 (ES5.1 7.8.4)
        five = {"'": 0x27, '"': 0x22, "\\": 0x5C, "b": 8, "f": 12, "n": 10, "r": 13, "t": 9, "v": 11}
        if e in five:
            units.append(five[e])
            self.i += 1
        elif e == "0":
            if digit(self.at(1)):
                self.fail("an octal escape")
            units.append(0)
            self.i += 1
        elif digit(e):
            self.fail("a digit escape")
        elif e == "x":
            self.i += 1
            units.append(self.hexes(2))
        elif e == "u":
            self.i += 1
            units.append(("u", self.hexes(4)))
        elif e in "\n  ":
            self.i += 1  # a line continuation
        elif e == "\r":
            self.i += 1
            if self.at() == "\n":
                self.i += 1
        else:
            units.append(ord(e))  # any other character is itself
            self.i += 1

    def name(self):
        """A member's name: (text, start, end, style, escaped)"""
        ch = self.at()
        if ch == '"' or (ch == "'" and self.d == 2):
            n = self.string()
            return n.text, n.start, n.end, n.style, n.escaped
        if self.d != 2:
            self.fail("no name")
        start = self.i
        text = []
        escaped = False
        while True:
            ch = self.at()
            first = self.i == start
            if ch == "\\":
                if self.at(1) != "u":
                    self.fail("a bad escape in a name")
                escaped = True
                self.i += 2
                c = chr(self.hexes(4))
                if not (id_start(c) if first else id_part(c)):
                    self.fail("an escape of no name character")
                text.append(c)
            elif ch and (id_start(ch) if first else id_part(ch)):
                text.append(ch)
                self.i += 1
            else:
                break
        if self.i == start:
            self.fail("no name")
        return "".join(text), start, self.i, 0, escaped

    def open(self):
        self.depth += 1
        if self.depth > self.max_depth:
            raise Refused("limitDepth")
        self.count()

    def obj(self):
        start = self.i
        self.open()
        self.i += 1
        kids, names = [], []
        self.blank()
        if self.at() == "}":
            self.i += 1
            self.depth -= 1
            return Node("object", start, self.i)
        while True:
            self.blank()
            names.append(self.name())
            self.blank()
            if self.at() != ":":
                self.fail("no colon")
            self.i += 1
            kids.append(self.value())
            self.blank()
            ch = self.at()
            if ch == ",":
                self.i += 1
                self.blank()
                if self.at() == "}" and self.d >= 1:  # a trailing comma
                    self.i += 1
                    break
                continue
            if ch == "}":
                self.i += 1
                break
            self.fail("no , or }")
        self.depth -= 1
        return Node("object", start, self.i, children=kids, names=names)

    def arr(self):
        start = self.i
        self.open()
        self.i += 1
        kids = []
        self.blank()
        if self.at() == "]":
            self.i += 1
            self.depth -= 1
            return Node("array", start, self.i)
        while True:
            kids.append(self.value())
            self.blank()
            ch = self.at()
            if ch == ",":
                self.i += 1
                self.blank()
                if self.at() == "]" and self.d >= 1:
                    self.i += 1
                    break
                continue
            if ch == "]":
                self.i += 1
                break
            self.fail("no , or ]")
        self.depth -= 1
        return Node("array", start, self.i, children=kids)

    def document(self):
        self.blank()
        if self.i >= len(self.t):
            raise Refused("empty")
        root = self.value()
        self.blank()
        if self.i != len(self.t):
            self.fail("more after the value")
        return root


def join_units(units):
    """Code points, with \\u escapes' surrogates joined when a high one is right before a low one"""
    out, k = [], 0
    while k < len(units):
        u = units[k]
        if isinstance(u, tuple):
            v = u[1]
            if 0xD800 <= v <= 0xDBFF and k + 1 < len(units) and isinstance(units[k + 1], tuple) \
                    and 0xDC00 <= units[k + 1][1] <= 0xDFFF:
                out.append(chr(0x10000 + ((v - 0xD800) << 10) + (units[k + 1][1] - 0xDC00)))
                k += 2
                continue
            out.append(chr(v))
        else:
            out.append(chr(u))
        k += 1
    return "".join(out)


def lone(s):
    return any(0xD800 <= ord(c) <= 0xDFFF for c in s)


def sniff(data):
    """RFC 8259 8.1, as Parse JSON reads every dialect: UTF-8 only; the bytes a UTF-8 BOM skips"""
    if data[:4] in (b"\xff\xfe\x00\x00", b"\x00\x00\xfe\xff") or data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        raise Refused("a UTF-16 or UTF-32 byte order mark")
    if len(data) >= 4 and data[0] == 0 and data[1] == 0 and data[2] == 0 and data[3] != 0:
        raise Refused("UTF-32 BE zeros")
    if len(data) >= 4 and data[0] != 0 and data[1] == 0 and data[2] == 0 and data[3] == 0:
        raise Refused("UTF-32 LE zeros")
    if len(data) >= 2 and ((data[0] == 0) != (data[1] == 0)):
        raise Refused("UTF-16 zeros")
    return 3 if data[:3] == b"\xef\xbb\xbf" else 0


def read(data, d):
    """(root, comments, text, byte offsets of each character) of `data`, or Refused"""
    skip = sniff(data)
    try:
        text = data[skip:].decode("utf-8")
    except UnicodeDecodeError as e:
        raise Refused("not UTF-8: " + str(e))
    r = Reader(text, d)
    root = r.document()
    starts = [0] * (len(text) + 1)
    acc = skip
    for i, ch in enumerate(text):
        starts[i] = acc
        acc += len(ch.encode("utf-8"))
    starts[len(text)] = acc
    return root, r.comments, text, starts


# ---- the layout ---------------------------------------------------------------------------------

def item_bytes(kind, flags, offset, length, style, count, first, key_delta, key_length):
    return (bytes([kind, flags]) + offset.to_bytes(6, "little") + length.to_bytes(6, "little")
            + struct.pack("<HIIII", style, count, first, key_delta, key_length))


def trailer(version, count, root, items_offset, depth, flags, dialect, comments):
    t = b"BMR1" + struct.pack("<HHQQQII", version, 1, count, root, items_offset, depth, flags)
    t += bytes([dialect, 0, 0, 0]) + b"\0" * 4 + struct.pack("<Q", comments)
    return t + b"\0" * (64 - len(t))


def depth_of(n):
    if n.kind not in ("array", "object"):
        return 0
    return 1 + max((depth_of(c) for c in n.children), default=0)


def record(data, d):
    """The main record's bytes and the Comments output's bytes, or Refused"""
    root, comments, text, starts = read(data, d)
    items, dup_any = [], [False]

    def item(n, name=None):
        flags, style, key_delta, key_len = 0, 0, 0, 0
        b, e = starts[n.start], starts[n.end]
        if name is not None:
            ntext, ns, ne, nstyle, nesc = name
            key_delta, key_len = b - starts[ns], starts[ne] - starts[ns]
            if nesc:
                flags |= KEY_ESC
            if lone(ntext):
                flags |= KEY_LONE
            style |= nstyle << 3
        if n.kind == "string":
            if n.escaped:
                flags |= VAL_ESC
            if lone(n.text):
                flags |= LONE
            style |= n.style
        if n.kind == "number":
            if n.non_finite:
                style |= NON_FINITE
            elif n.integer:
                flags |= INTEGER
        return {"kind": KIND[n.kind], "flags": flags, "offset": b, "length": e - b, "style": style,
                "count": len(n.children), "first": 0, "keyDelta": key_delta, "keyLength": key_len}

    def close(n, it):
        kids = []
        for k, c in enumerate(n.children):
            ci = item(c, n.names[k] if n.kind == "object" else None)
            if c.kind in ("array", "object"):
                ci = close(c, ci)
            kids.append(ci)
        if n.kind == "object":
            last = {}
            for k, nm in enumerate(n.names):
                last[nm[0]] = k
            for k, nm in enumerate(n.names):
                if last[nm[0]] != k:
                    kids[k]["flags"] |= DUP
                    dup_any[0] = True
        if kids:
            it["first"] = len(items)
        items.extend(kids)
        return it

    top = item(root)
    if root.kind in ("array", "object"):
        top = close(root, top)
    items.append(top)

    table = [(starts[s], starts[e] - starts[s], k) for s, e, k in comments]
    out = bytearray(data)
    for it in items:
        out += item_bytes(it["kind"], it["flags"], it["offset"], it["length"], it["style"],
                          it["count"], it["first"], it["keyDelta"], it["keyLength"])
    for off, length, k in table:
        out += off.to_bytes(6, "little") + length.to_bytes(6, "little")
        out += bytes([k, 2, 2 if k == BLOCK else 0, 0])
    version = 3 if table else (2 if d == 2 else 1)
    out += trailer(version, len(items), len(items) - 1, len(data), depth_of(root),
                   1 if dup_any[0] else 0, d, len(table))

    # The Comments output
    com = bytearray(data)
    for off, length, k in table:
        com += item_bytes(4, 0, off, length, COMMENT | ((k - 1) << 14), 0, 0, 0, 0)
    com += item_bytes(5, SYNTHETIC, 0, 0, 0, len(table), 0, 0, 0)
    com += trailer(3, len(table) + 1, len(table), len(data), 1, 16, d, 0)
    return bytes(out), bytes(com), (root, text, comments)


# ---- the values, as Format JSON writes them ------------------------------------------------------

def quoted(s):
    """Format JSON's quoting (record/format.cpp jsonQuoted): a lone surrogate is U+FFFD"""
    out = ['"']
    for ch in s:
        o = ord(ch)
        if 0xD800 <= o <= 0xDFFF:
            out.append("�")
        elif ch == '"':
            out.append('\\"')
        elif ch == "\\":
            out.append("\\\\")
        elif ch in "\b\f\n\r\t":
            out.append({"\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t"}[ch])
        elif o < 0x20:
            out.append("\\u%04x" % o)
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def normalized_name(s):
    """RFC 9535 2.7's name selector, for Format's error path"""
    out = ["['"]
    for ch in s:
        if ch in "'\\":
            out.append("\\" + ch)
        elif ch in "\b\f\n\r\t":
            out.append({"\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t"}[ch])
        elif ord(ch) < 0x20:
            out.append("\\u%04x" % ord(ch))
        else:
            out.append(ch)
    return "".join(out) + "']"


def formatted(n, text, d, indent=None, depth=0, path="$"):
    """A tree's JSON: minified (indent None), or pretty (one value a line, `indent` a level, `": "`
    after a name, {} and [] when empty, no line break at the end). JSON and JSONC as written; JSON5's
    values as JSON writes them. NonFinite(path, text) for Infinity and NaN"""
    def wrap(parts, o, c):
        if not parts:
            return o + c
        if indent is None:
            return o + ",".join(parts) + c
        inner = "\n" + indent * (depth + 1)
        return o + inner + ("," + inner).join(parts) + "\n" + indent * depth + c
    if n.kind == "object":
        parts = []
        for k, c in enumerate(n.children):
            nt, ns, ne, _, _ = n.names[k]
            key = text[ns:ne] if d != 2 else quoted(nt)
            sep = ":" if indent is None else ": "
            parts.append(key + sep + formatted(c, text, d, indent, depth + 1,
                                               path + normalized_name(nt)))
        return wrap(parts, "{", "}")
    if n.kind == "array":
        return wrap([formatted(c, text, d, indent, depth + 1, path + "[%d]" % k)
                     for k, c in enumerate(n.children)], "[", "]")
    if d != 2:
        return text[n.start:n.end]
    if n.kind == "string":
        return quoted(n.text)
    if n.kind == "number":
        if n.non_finite:
            raise NonFinite(path, text[n.start:n.end][:40])
        return n.text
    return n.kind


def outcome(data, d):
    """What the engine must give: (main sha256, comments sha256, Format's text or None), or Refused"""
    main, com, (root, text, _) = record(data, d)
    try:
        fmt = formatted(root, text, d)
    except NonFinite:
        fmt = None
    return hashlib.sha256(main).hexdigest(), hashlib.sha256(com).hexdigest(), fmt


# ---- the vectors and the suite -----------------------------------------------------------------

def case_bytes(c):
    v = c["in"]["in"]
    return bytes.fromhex(v["hex"]) if "hex" in v else v["text"].encode("utf-8")


def line_column(data, offset):
    line, start = 1, 0
    for i in range(offset):
        if data[i] == 0x0A:
            line += 1
            start = i + 1
    column = 1 + sum(1 for b in data[start:offset] if (b & 0xC0) != 0x80)
    return str(line), str(column)


def check_vectors(write):
    doc = json.load(open(DIALECT_VECTORS, encoding="utf-8"))
    bad = 0
    for c in doc["cases"]:
        data = case_bytes(c)
        d = DIALECTS[c.get("params", {}).get("dialect", "json")]
        try:
            main, com, fmt = outcome(data, d)
            got = {"out": {"sha256": main}, "comments": {"sha256": com}}
        except Refused as e:
            got = None
            why = str(e)
        if "error" in c:
            if got is not None:
                print("ACCEPTED, the case says refused:", c["name"])
                bad += 1
            vals = c["error"]["values"]
            if "offset" in vals:
                line, column = line_column(data, int(vals["offset"]))
                if write:
                    vals["line"], vals["column"] = line, column
                elif (vals.get("line"), vals.get("column")) != (line, column):
                    print("line/column differ from the offset:", c["name"])
                    bad += 1
            continue
        if got is None:
            print("REFUSED here (%s): %s" % (why, c["name"]))
            bad += 1
            continue
        if write:
            c["out"] = got
        elif c.get("out") != got:
            print("DIFFERENT:", c["name"], c.get("out"), got)
            bad += 1
    if write:
        with open(DIALECT_VECTORS, "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
    print("dialects.json: %d cases, %d different" % (len(doc["cases"]), bad))
    return bad


def suite_files():
    out = []
    for dirpath, _, files in os.walk(SUITE):
        for f in sorted(files):
            if f.endswith((".json", ".json5", ".js", ".txt")) and f != "cases.json":
                out.append(os.path.relpath(os.path.join(dirpath, f), SUITE).replace(os.sep, "/"))
    return sorted(out)


def suite_expected():
    cases = []
    for rel in suite_files():
        data = open(os.path.join(SUITE, rel), "rb").read()
        valid = rel.endswith((".json", ".json5"))
        c = {"file": rel, "valid": valid}
        if rel.endswith(".json"):
            # Whether strict JSON reads it too (one .json file has a comment)
            try:
                record(data, 0)
                c["strict"] = True
            except Refused:
                c["strict"] = False
        try:
            main, com, fmt = outcome(data, 2)
            c.update({"record": main, "comments": com, "json": fmt})
        except Refused as e:
            c["refused"] = str(e)
        cases.append(c)
    return cases


def check_suite(write):
    cases = suite_expected()
    bad = 0
    for c in cases:
        if c["valid"] != ("refused" not in c):
            print("json5-tests: %s is %s here, and the suite says %s" % (
                c["file"], "refused (" + c.get("refused", "") + ")" if "refused" in c else "read",
                "valid" if c["valid"] else "invalid"))
            bad += 1
    valid = sum(1 for c in cases if c["valid"])
    print("json5-tests: %d valid, %d read here; %d invalid, %d refused here" % (
        valid, sum(1 for c in cases if c["valid"] and "refused" not in c),
        len(cases) - valid, sum(1 for c in cases if not c["valid"] and "refused" in c)))
    doc = {"source": "json5-tests (SOURCE.md): the expected outcome of each file, from "
                     "scripts/bitsmixer/json5-oracle.py; `valid` is the suite's (its extension)",
           "cases": [{k: v for k, v in c.items() if k != "refused"} | (
               {"refused": True} if "refused" in c else {}) for c in cases]}
    text = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
    if write:
        with open(SUITE_CASES, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    elif json.load(open(SUITE_CASES, encoding="utf-8")) != json.loads(text):
        print("cases.json differs from this reader's: run --write")
        bad += 1
    return bad


def check_report(path):
    want = {c["file"]: c for c in suite_expected()}
    seen = bad = 0
    for line in open(path, encoding="utf-8"):
        r = json.loads(line)
        if r.get("op") != "json5-suite":
            continue
        seen += 1
        rel = r["file"].split("json5-tests/", 1)[1]
        c = want[rel]
        if "refused" in c:
            ok = r["result"].startswith("error ")
        elif c["json"] is None:
            ok = r["result"].startswith("error format nonFinite")
        else:
            ok = r["result"] == c["json"]
        if not ok:
            print("report: %s gives %r, this reader %r" % (rel, r["result"][:120], c.get("json")))
            bad += 1
    print("report: %d json5-suite lines, %d different" % (seen, bad))
    return bad + (0 if seen == len(want) else 1)


# ---- Format JSON from the dialects (format.json.format's vectors/dialects.json) ---------------------

FORMAT_VECTORS = os.path.join(REPO, "src-shared", "ops", "format", "json-format", "vectors",
                              "dialects.json")
INDENTS = {"two": "  ", "four": "    ", "tab": "\t"}
FORMAT_CASES = [
    ("json.org's JSON5 example", "json5", None, """// JSON5
{
  unquoted: 'and you can quote me on that',
  singleQuotes: 'I can use "double quotes" here',
  lineBreaks: "Look, Mom! \\
No \\\\n's!",
  hexadecimal: 0xdecaf,
  leadingDecimalPoint: .8675309, andTrailing: 8675309.,
  positiveSign: +1,
  trailingComma: 'in objects', andIn: ['arrays',],
  "backwardsCompatible": "with JSON",
}"""),
    ("numbers as JSON writes them, a hex past 2^53 exactly", "json5", None,
     "[0x1F, -0x1f, +1, .5, -.5, 5., 5.e3, 1.50, -0, 0x20000000000001, 0xFFFFFFFFFFFFFFFFFFFFFFFF]"),
    ("strings re-escaped as JSON", "json5", None,
     "{'a\"b': 'it\\'s', \\u0063: '\\x41\\0\\v\\t', 'line': 'one\\\ntwo', 'u': '\\u00e9\\ud83d\\ude00'}"),
    ("Infinity refused with its path", "json5", "nonFinite", "{a: [1, {inf: -Infinity}]}"),
    ("NaN refused with its path", "json5", "nonFinite", "[NaN]"),
    ("a JSONC tree is written as written, its comments dropped", "jsonc", None,
     "// c\n{\"a\": /* x */ [1, 2,], \"b\\u0041\": 1e2, // y\n}"),
]


def comments_formatted(text, comments, starts, indent):
    """The Comments output's JSON: an array of the comments' texts"""
    parts = []
    for s, e, k in comments:
        body = text[s + 2:e - (2 if k == BLOCK else 0)]
        parts.append(quoted(body))
    if not parts:
        return "[]"
    if indent is None:
        return "[" + ",".join(parts) + "]"
    return "[\n" + indent + (",\n" + indent).join(parts) + "\n]"


def check_format_vectors(write):
    cases = []
    for name, dialect, error, text in FORMAT_CASES:
        data = text.encode("utf-8")
        d = DIALECTS[dialect]
        main_rec, com_rec, (root, t, comments) = record(data, d)
        for style, indent in (("minified", None), ("pretty", "two"), ("pretty", "tab")):
            params = {"style": style} if style == "minified" else {"style": style, "indent": indent}
            c = {"name": "%s (%s): %s" % (name, dialect, style + ("" if indent is None else ", " + indent)),
                 "params": params, "in": {"in": {"hex": main_rec.hex()}}}
            try:
                out = formatted(root, t, d, INDENTS.get(indent))
                c["out"] = {"out": {"text": out}}
            except NonFinite as e:
                c["error"] = {"key": "format.json.format.errors.nonFinite",
                              "values": {"path": e.args[0], "text": e.args[1]}}
            cases.append(c)
        if dialect == "jsonc":
            cases.append({"name": "%s: its Comments output (%s), minified" % (name, dialect),
                          "params": {"style": "minified"}, "in": {"in": {"hex": com_rec.hex()}},
                          "out": {"out": {"text": comments_formatted(t, comments, None, None)}}})
    doc = {"source": "Made (task 127): JSON5 and JSONC texts read by scripts/bitsmixer/json5-oracle.py "
                     "(a reader of its own from the specs), their records its layout, and every "
                     "expected text its Format JSON (JSON5's values as JSON writes them, a JSONC tree "
                     "as written; Infinity and NaN refused with their path)",
           "made": True, "cases": cases}
    text = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
    if write:
        with open(FORMAT_VECTORS, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        print("json-format dialects.json: %d cases written" % len(cases))
        return 0
    same = os.path.exists(FORMAT_VECTORS) and json.load(open(FORMAT_VECTORS, encoding="utf-8")) == doc
    print("json-format dialects.json: %d cases, %s" % (len(cases), "the same" if same else "DIFFERENT"))
    return 0 if same else 1


# ---- JSON5's texts, for both readers (scalar-text-vectors.json's "json5") -----------------------

SCALARS = os.path.join(REPO, "src-shared", "typescript", "tools", "bitsmixer", "record",
                       "scalar-text-vectors.json")
JSON5_STRINGS = [
    "'plain'", '"double"', "'it\\'s'", '"say \\"hi\\""', "'\\x41\\x7e'", "'\\0'", "'\\v\\b\\f\\n\\r\\t'",
    "'a\\\nb'", "'a\\\r\nb'", "'a\\\rb'", "'a\\ b'", "'a\\ b'", "'\\a\\c\\/\\%'", "'\\é'",
    "'\\u00e9\\u0041'", "'\\ud83d\\ude00'", "'\\ud83d\\\n\\ude00'", "'\\ud800'", "'\\udc00\\ud800'",
    "'raw   line'", "'tab\there'", "''", '""', "'\\\\'", "'ünïcödé'",
]
JSON5_KEYS = ["plain", "$_a1", "\\u0061b", "ünïcödé", "a\\u0301", "_\\u00e9_"]
JSON5_NUMBERS = ["0x1F", "-0x1f", "+0X1F", "0x20000000000001", "0xFFFFFFFFFFFFFFFFFFFF", "+1", "-1",
                 ".5", "-.5", "+.5", "5.", "-5.", "5.e3", "5.E-3", ".5e2", "1.50", "-0", "0", "0.0",
                 "Infinity", "-Infinity", "+Infinity", "NaN", "-NaN"]


def scalar_cases():
    out = []
    for raw in JSON5_STRINGS:
        r = Reader(raw, 2)
        n = r.string()
        assert r.i == len(raw), raw
        out.append({"raw": raw, "text": "".join("�" if 0xD800 <= ord(c) <= 0xDFFF else c
                                                for c in n.text)})
    for raw in JSON5_KEYS:
        r = Reader(raw + ":", 2)
        text = r.name()[0]
        out.append({"raw": raw, "key": True, "style": 0, "text": text})
    for raw in ['"q"', "'q'"]:
        r = Reader(raw + ":", 2)
        nm = r.name()
        out.append({"raw": raw, "key": True, "style": nm[3], "text": nm[0]})
    nums = []
    for raw in JSON5_NUMBERS:
        r = Reader(raw, 2)
        n = r.number()
        assert r.i == len(raw), raw
        nums.append({"raw": raw, "json": None if n.non_finite else n.text})
    return out, nums


def check_scalars(write):
    doc = json.load(open(SCALARS, encoding="utf-8"))
    texts, nums = scalar_cases()
    doc["json5"] = texts
    doc["json5Numbers"] = nums
    text = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
    if write:
        with open(SCALARS, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        print("scalar-text-vectors.json: %d JSON5 texts, %d numbers written" % (len(texts), len(nums)))
        return 0
    same = json.load(open(SCALARS, encoding="utf-8")) == doc
    print("scalar-text-vectors.json: JSON5's %s" % ("the same" if same else "DIFFERENT"))
    return 0 if same else 1


def main():
    write = "--write" in sys.argv
    if "--report" in sys.argv:
        sys.exit(1 if check_report(sys.argv[sys.argv.index("--report") + 1]) else 0)
    bad = (check_vectors(write) + check_suite(write) + check_format_vectors(write)
           + check_scalars(write))
    sys.exit(1 if bad and not write else 0)


if __name__ == "__main__":
    main()
