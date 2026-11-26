#!/usr/bin/env python3
"""Parse HTML's made vectors (task 129): records written from item tables made by hand, in
Python's standard library only, apart from the engine's writer (record/html_index.cpp).

Python's standard library has no HTML parser that follows the WHATWG algorithm (html.parser builds
no tree, and it isn't the standard's), so the trees here are written by hand, from the standard's
steps, for small documents: each case's nodes, their ranges (found in the input by the text they
start with), their flags (implied, moved, a copy), the parse errors with their offsets, and the
trailer's mode and note. This script lays them out as record.h says (items children first, the
parse errors' table, the trailer) and writes src-shared/ops/parse/html-parse/vectors/made.json.
The tree's shape itself is held to the tree construction suite (the engine's runner); these hold
the layout: every field of every item, the table, the trailer, and the refusals' places.

    python -I scripts/bitsmixer/html-records.py            # checks made.json
    python -I scripts/bitsmixer/html-records.py --write    # writes it
"""
import json
import os
import struct
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(REPO, "src-shared", "ops", "parse", "html-parse", "vectors", "made.json")

# record.h's kinds and HTML's style bits
ELEMENT, ATTRIBUTE, TEXT, CDATA, COMMENT, PI, DOCTYPE, DOCUMENT = 8, 9, 10, 11, 12, 13, 14, 15
SPACE, XML_ID = 1, 32
NS_SHIFT = 6
IMPLIED, COPY, MOVED, RAW = 1 << 8, 1 << 9, 1 << 10, 1 << 11
IMPLIED_SHIFT, CASE_SHIFT, TAIL_SHIFT = 12, 12, 3
IMPLIED_CODES = {"html": 1, "head": 2, "body": 3, "tbody": 4, "tr": 5, "colgroup": 6, "p": 7}
NS_HTML, NS_SVG, NS_MATH = 0, 1, 2
QUIRKS, LIMITED = 32, 64
UTF16LE = 4

# html_text.h's Err, in its order: a parse error's code is its place here
ERRORS = """abrupt-closing-of-empty-comment abrupt-doctype-public-identifier
abrupt-doctype-system-identifier absence-of-digits-in-numeric-character-reference
cdata-in-html-content character-reference-outside-unicode-range control-character-in-input-stream
control-character-reference disallowed-processing-instruction-target duplicate-attribute
end-tag-with-attributes end-tag-with-trailing-solidus eof-before-tag-name eof-in-cdata
eof-in-comment eof-in-doctype eof-in-processing-instruction eof-in-script-html-comment-like-text
eof-in-tag incorrectly-closed-comment incorrectly-opened-comment
invalid-character-sequence-after-doctype-name
invalid-first-character-of-processing-instruction-target invalid-first-character-of-tag-name
invalid-processing-instruction-target missing-attribute-value missing-doctype-name
missing-doctype-public-identifier missing-doctype-system-identifier missing-end-tag-name
missing-quote-before-doctype-public-identifier missing-quote-before-doctype-system-identifier
missing-semicolon-after-character-reference missing-whitespace-after-doctype-public-keyword
missing-whitespace-after-doctype-system-keyword missing-whitespace-before-doctype-name
missing-whitespace-between-attributes
missing-whitespace-between-doctype-public-and-system-identifiers nested-comment
non-void-html-element-start-tag-with-trailing-solidus noncharacter-character-reference
noncharacter-in-input-stream null-character-reference surrogate-character-reference
surrogate-in-input-stream unexpected-character-after-doctype-system-identifier
unexpected-character-in-attribute-name unexpected-character-in-unquoted-attribute-value
unexpected-equals-sign-before-attribute-name unexpected-null-character unexpected-solidus-in-tag
unknown-named-character-reference missing-doctype non-conforming-doctype unexpected-doctype
unexpected-start-tag unexpected-end-tag unexpected-character foster-parented
end-tag-with-open-elements eof-with-open-elements misnested-formatting-element
unexpected-in-foreign-content xmlns-mismatch""".split()
CODE = {n: i + 1 for i, n in enumerate(ERRORS)}


class Doc:
    """A case's input and the helpers that find its places"""

    def __init__(self, text):
        self.text = text

    def at(self, s, k=0):
        i = -1
        for _ in range(k + 1):
            i = self.text.index(s, i + 1)
        return i

    def end(self, s, k=0):
        return self.at(s, k) + len(s)


def el(name, start, end, kids=(), attrs=(), ns=NS_HTML, style=0, name_len=None):
    return {"kind": ELEMENT, "start": start, "end": end, "kids": list(kids), "attrs": list(attrs),
            "style": (ns << NS_SHIFT) | style, "keyLength": len(name) if name_len is None else name_len}


def implied(name, at, kids=()):
    return {"kind": ELEMENT, "start": at, "end": at, "kids": list(kids), "attrs": [],
            "style": IMPLIED | (IMPLIED_CODES[name] << IMPLIED_SHIFT), "keyLength": 0}


def attr(name_at, name_end, val_at, val_end, style=0):
    return {"kind": ATTRIBUTE, "start": val_at, "end": val_end, "keyDelta": val_at - name_at,
            "keyLength": name_end - name_at, "style": style}


def text(start, end, style=0, ws=None):
    return {"kind": TEXT, "start": start, "end": end, "style": style, "ws": ws}


def leaf(kind, start, end, style=0, key_length=0, key_ahead=0):
    return {"kind": kind, "start": start, "end": end, "style": style, "keyLength": key_length,
            "keyAhead": key_ahead}


def comment(start, end, head, tail, style=0):
    return leaf(COMMENT, start, end, style | head | (tail << TAIL_SHIFT))


def item_bytes(kind, offset, length, style=0, count=0, first=0, f24=0, key_length=0):
    return struct.pack("<BB", kind, 0) + offset.to_bytes(6, "little") + \
        length.to_bytes(6, "little") + struct.pack("<HIIII", style, count, first, f24, key_length)


class Writer:
    def __init__(self, src, unit=1, base=0):
        self.src, self.out, self.deepest = src, [], 0
        self.unit, self.base = unit, base

    def pos(self, i):
        return self.base + i * self.unit

    def leaf(self, n):
        o, ln = self.pos(n["start"]), (n["end"] - n["start"]) * self.unit
        if n["kind"] == TEXT:
            st = n["style"]
            chunk = self.src[n["start"]:n["end"]]
            if all(c in " \t\n\r\f" for c in chunk):
                st |= SPACE
            return item_bytes(TEXT, o, ln, st)
        if n["kind"] == ATTRIBUTE:
            return item_bytes(ATTRIBUTE, o, ln, n["style"], f24=n["keyDelta"] * self.unit,
                              key_length=n["keyLength"] * self.unit)
        if n["kind"] == DOCTYPE:
            return item_bytes(DOCTYPE, o, ln, n["style"], f24=n["keyAhead"] * self.unit,
                              key_length=n["keyLength"] * self.unit)
        return item_bytes(n["kind"], o, ln, n["style"], key_length=n["keyLength"] * self.unit)

    def close(self, n, depth):
        kids = []
        for a in n.get("attrs", []):
            kids.append(self.leaf(a))
        for c in n["kids"]:
            if c["kind"] == ELEMENT:
                kids.append(self.close(c, depth + 1))
            else:
                kids.append(self.leaf(c))
        if n["kind"] == ELEMENT:
            self.deepest = max(self.deepest, depth)
        first = len(self.out) if kids else 0
        self.out.extend(kids)
        o = self.pos(n["start"])
        ln = (n["end"] - n["start"]) * self.unit
        if n["kind"] == DOCUMENT:
            return item_bytes(DOCUMENT, o, ln, 0, len(kids), first)
        return item_bytes(ELEMENT, o, ln, n["style"], len(kids), first, len(n.get("attrs", [])),
                          n["keyLength"] * self.unit)


def line_col(text, i):
    line, col = 1, 1
    k = 0
    while k < i:
        c = text[k]
        if c == "\n" or (c == "\r" and not text.startswith("\r\n", k)):
            line, col = line + 1, 1
        elif c != "\r":
            col += 1
        k += 1
    return line, col


def record(text, kids, errors=(), flags=0, declared="", encoding="utf-8"):
    raw = text.encode("utf-8") if encoding == "utf-8" else b"\xff\xfe" + text.encode("utf-16-le")
    unit, base = (1, 0) if encoding == "utf-8" else (2, 2)
    if encoding != "utf-8":
        flags |= UTF16LE
    w = Writer(text, unit, base)
    doc = {"kind": DOCUMENT, "start": 0, "end": len(text), "kids": kids}
    root = w.close(doc, 0)
    w.out.append(root)
    table = b""
    for name, at in sorted(errors, key=lambda e: e[1]):
        line, col = line_col(text, at)
        table += w.pos(at).to_bytes(6, "little") + struct.pack("<HII", CODE[name], line, col)
    items = b"".join(w.out)
    if encoding == "utf-8":
        # Offsets above are characters: the cases' texts are ASCII but where they say
        assert len(raw) == len(text), "an ASCII case"
    tr = b"BMR1" + struct.pack("<HH", 2, 5) + struct.pack("<QQQ", len(w.out), len(w.out) - 1, len(raw))
    tr += struct.pack("<II", w.deepest, flags) + struct.pack("<I", len(errors))
    name = declared.encode("ascii")
    tr += bytes([len(name)]) + name[:19].ljust(19, b"\0")
    assert len(tr) == 64
    return raw, raw + items + table + tr


def comments_record(raw, comments, flags=0):
    items = b""
    for start, end, head, tail in comments:
        items += item_bytes(COMMENT, start, end - start, head | (tail << TAIL_SHIFT))
    items += item_bytes(5, 0, 0, 0, len(comments), 0)
    items = items[:-31] + bytes([64]) + items[-30:]  # the root's flag: synthetic
    tr = b"BMR1" + struct.pack("<HH", 2, 5) + struct.pack("<QQQ", len(comments) + 1, len(comments), len(raw))
    tr += struct.pack("<II", 1, flags) + b"\0" * 24
    return raw + items + tr


def cases():
    out = []

    def add(name, src, kids, errors=(), flags=0, declared="", params=None, comments=None,
            encoding="utf-8"):
        raw, rec = record(src, kids, errors, flags, declared, encoding)
        c = {"name": name, "in": {"in": {"hex": raw.hex()}}, "out": {"out": {"hex": rec.hex()}}}
        if comments is not None:
            c["out"]["comments"] = {"hex": comments_record(raw, comments, flags & UTF16LE).hex()}
        if params:
            c["params"] = params
        out.append(c)

    # Nothing: the three implied elements, and the missing doctype
    add("an empty input", "", [implied("html", 0, [implied("head", 0), implied("body", 0)])],
        [("missing-doctype", 0)], QUIRKS)

    # A doctype, an implied html, head and body; RCDATA with a reference; three attributes
    d = Doc("<!DOCTYPE html><title>A &amp; B</title><p class=x id=\"y\" hidden>Hi")
    t = d.text
    p_at = d.at("<p")
    add("implied elements, attributes three ways", t, [
        leaf(DOCTYPE, 0, d.at("<title>"), key_length=4, key_ahead=10),
        implied("html", d.at("<title>"), [
            implied("head", d.at("<title>"), [
                el("title", d.at("<title>"), d.end("</title>"),
                   [text(d.end("<title>"), d.at("</title>"))]),
            ]),
            implied("body", p_at, [
                el("p", p_at, len(t), [text(d.end("hidden>"), len(t))], [
                    attr(d.at("class"), d.end("class"), d.end("class="), d.end("class=x")),
                    attr(d.at("id="), d.at("id=") + 2, d.at("\"y\""), d.end("\"y\""), XML_ID),
                    attr(d.at("hidden"), d.end("hidden"), d.end("hidden"), d.end("hidden")),
                ]),
            ]),
        ]),
    ])

    # A table without tbody, and text foster-parented before it
    d = Doc("<table>x<tr><td>1</table>")
    t = d.text
    add("a table: an implied tbody, foster-parented text", t, [
        implied("html", 0, [implied("head", 0), implied("body", 0, [
            text(d.at("x"), d.end("x"), MOVED),
            el("table", 0, len(t), [
                implied("tbody", d.at("<tr>"), [
                    el("tr", d.at("<tr>"), d.at("</table>"), [
                        el("td", d.at("<td>"), d.at("</table>"), [text(d.at("1"), d.end("1"))]),
                    ]),
                ]),
            ]),
        ])]),
    ], [("missing-doctype", 0), ("foster-parented", d.at("x"))], QUIRKS)

    # Comments with each kind of marker, a processing instruction, a bogus comment
    d = Doc("<!DOCTYPE html><body><!--a--><!x><?php echo 1?><?a$b></3><!-->")
    t = d.text
    b = d.at("<body>")
    cms = [(d.at("<!--a"), d.end("<!--a-->"), 4, 3), (d.at("<!x>"), d.end("<!x>"), 2, 1),
           (d.at("<?a$"), d.end("<?a$b>"), 1, 1), (d.at("</3>"), d.end("</3>"), 2, 1),
           (d.at("<!-->"), d.end("<!-->"), 4, 1)]
    kids = [comment(s, e, h, tl) for s, e, h, tl in cms]
    kids.insert(2, leaf(PI, d.at("<?php"), d.end("echo 1?>"), key_length=3))
    add("comments, a processing instruction", t, [
        leaf(DOCTYPE, 0, b, key_length=4, key_ahead=10),
        implied("html", b, [implied("head", b), el("body", b, len(t), kids)]),
    ], [("incorrectly-opened-comment", d.at("x>")),
        ("invalid-processing-instruction-target", d.at("$")),
        ("invalid-first-character-of-tag-name", d.at("3>")),
        ("abrupt-closing-of-empty-comment", d.end("<!--", 1))],
        comments=cms)

    # SVG: names with their case fixed, a CDATA section at an HTML integration point
    d = Doc("<!DOCTYPE html><svg viewbox=\"0 0 1 1\"><foreignobject><![CDATA[x<y]]>"
            "</foreignobject><path/></svg>")
    t = d.text
    s = d.at("<svg")
    fo = d.at("<foreignobject>")
    add("svg: case fixed names, CDATA", t, [
        leaf(DOCTYPE, 0, s, key_length=4, key_ahead=10),
        implied("html", s, [implied("head", s), implied("body", s, [
            el("svg", s, d.end("</svg>"), [
                el("foreignobject", fo, d.end("</foreignobject>"),
                   [leaf(CDATA, d.at("<![CDATA["), d.end("]]>"))], ns=NS_SVG),
                el("path", d.at("<path/>"), d.end("<path/>"), ns=NS_SVG),
            ], [attr(d.at("viewbox"), d.end("viewbox"), d.at("\"0"), d.end("1 1\""),
                     1 << CASE_SHIFT)], ns=NS_SVG),
        ])]),
    ])

    # A <meta> naming another encoding on UTF-8 bytes: read as UTF-8, the name kept
    d = Doc("<!DOCTYPE html><meta charset=windows-1252><p>x")
    t = d.text
    m = d.at("<meta")
    p = d.at("<p>")
    add("a meta charset naming another encoding", t, [
        leaf(DOCTYPE, 0, m, key_length=4, key_ahead=10),
        implied("html", m, [
            implied("head", m, [el("meta", m, p, [], [
                attr(d.at("charset"), d.end("charset"), d.end("charset="), p - 1)])]),
            implied("body", p, [el("p", p, len(t), [text(d.end("<p>"), len(t))])]),
        ]),
    ], declared="windows-1252")

    # An old doctype: quirks mode
    d = Doc("<!DOCTYPE HTML PUBLIC \"-//W3C//DTD HTML 4.0 Transitional//EN\"><p>x")
    t = d.text
    p = d.at("<p>")
    add("a quirks-mode doctype", t, [
        leaf(DOCTYPE, 0, p, key_length=4, key_ahead=10),
        implied("html", p, [implied("head", p), implied("body", p, [
            el("p", p, len(t), [text(d.end("<p>"), len(t))])])]),
    ], [("non-conforming-doctype", 0)], QUIRKS)

    # The adoption agency: <b><p>x</b>y
    d = Doc("<!DOCTYPE html><b><p>x</b>y")
    t = d.text
    b = d.at("<b>")
    p = d.at("<p>")
    add("misnested tags: the adoption agency's copy", t, [
        leaf(DOCTYPE, 0, b, key_length=4, key_ahead=10),
        implied("html", b, [implied("head", b), implied("body", b, [
            # The b the adoption agency closes ends with its own end tag
            el("b", b, d.end("</b>")),
            el("p", p, len(t), [
                el("b", b, d.end("<b>"), [text(d.at("x"), d.end("x"), MOVED)], style=COPY),
                text(d.at("y"), d.end("y")),
            ], style=MOVED),
        ])]),
    ], [("misnested-formatting-element", d.at("</b>"))])

    # UTF-16 with a byte order mark: ranges of its UTF-16 bytes
    d = Doc("<p>hi")
    t = d.text
    add("UTF-16 with a byte order mark", t, [
        implied("html", 0, [implied("head", 0), implied("body", 0, [
            el("p", 0, len(t), [text(3, len(t))])])]),
    ], [("missing-doctype", 0)], QUIRKS, encoding="utf-16")

    # Script data: raw text, no references read
    d = Doc("<!DOCTYPE html><script>a&amp;<b></script>")
    t = d.text
    sc = d.at("<script>")
    add("script data: no reference read", t, [
        leaf(DOCTYPE, 0, sc, key_length=4, key_ahead=10),
        implied("html", sc, [implied("head", sc, [
            el("script", sc, len(t), [text(d.end("<script>"), d.at("</script>"), RAW)])]),
            implied("body", len(t))]),
    ])
    return out


def refusals():
    out = []

    def bad(name, raw, error, values, params=None):
        c = {"name": name, "in": {"in": {"hex": raw.hex()}},
             "error": {"key": "parse.html.parse.errors." + error, "values": values}}
        if params:
            c["params"] = params
        out.append(c)

    bad("a UTF-32 byte order mark", b"\xff\xfe\x00\x00<\x00\x00\x00", "notUtf8Bom",
        {"encoding": "UTF-32LE"})
    bad("UTF-16 with no byte order mark", "<p>x".encode("utf-16-le"), "notUtf8Zeros",
        {"encoding": "UTF-16LE"})
    bad("bytes that aren't UTF-8", b"<p>caf\xe9</p>", "badUtf8",
        {"line": "1", "column": "7", "offset": "6"})
    bad("windows-1252 declared, the bytes not UTF-8", b"<meta charset=\"windows-1252\"><p>caf\xe9",
        "encodingOther",
        {"line": "1", "column": "36", "offset": "35", "encoding": "windows-1252"})
    # html is at 1, body at 2: the second div is the fourth level
    bad("deeper than Deepest nesting", b"<div><div><div>x", "limitDepth",
        {"line": "1", "column": "6", "offset": "5", "limit": "3"}, {"maxDepth": 3})
    return out


# ---- the texts both readers decode (record.cpp's htmlText and htmlKey; html-text.ts) ---------------

TEXTS = os.path.join(REPO, "src-shared", "typescript", "tools", "bitsmixer", "record", "html-text-vectors.json")

# A text's references, read by Python's html.unescape (the HTML Standard's algorithm and table)
TEXT_CASES = [
    "A &amp; B", "&amp", "&ampx;", "&AMP", "&AMP;", "&lt&gt", "I'm &notit; I tell you",
    "I'm &notin; I tell you", "&frac12;&frac12", "&ThickSpace;", "&NotEqualTilde;",
    "&CounterClockwiseContourIntegral;", "&#x26;", "&#38", "&#X41;&#65", "&#x80;&#x9F;",
    "&#x81;", "&#0;", "&#x110000;", "&#xD800;", "&#9999999999;", "&#13;", "&unknown;", "& ",
    "&#", "&#x;", "&#xZ", "&;", "a\r\nb\rc\nd", "x\0y", "&am\0p;", "é&eacute;☺",
    "&Aacute;&aacute;&Aacute", "&nbsp&nbsp;", "&copy2026", "&semi;&colon;",
]
# Where html.unescape and the standard differ, the standard's text, by hand: it drops the
# controls and noncharacters a reference names, which the standard keeps (a parse error only)
SPEC_TEXTS = {
    "&#1;": "\x01", "&#x7F;": "\x7f", "&#xFDD0;": "﷐", "&#xFFFF;": "￿",
}


def html_text(raw):
    import html as _html
    raw = raw.replace("\r\n", "\n").replace("\r", "\n").replace("\0", "�")
    return _html.unescape(raw)


def text_vectors():
    out = []
    for r in TEXT_CASES:
        out.append({"kind": "text", "style": 0, "raw": r, "text": html_text(r)})
    for r, t in SPEC_TEXTS.items():
        out.append({"kind": "text", "style": 0, "raw": r, "text": t, "source": "the standard"})
    # Raw text: no reference read, the line ends and NUL still
    for r, t in [("a&amp;b<c", "a&amp;b<c"), ("x\r\ny\0", "x\ny�")]:
        out.append({"kind": "text", "style": RAW, "raw": r, "text": t})
    # Attributes (13.2.5.78's rule for a name with no `;` before `=` or a letter or digit), by hand
    for r, t in [("\"&amp=1\"", "&amp=1"), ("\"&ampx\"", "&ampx"), ("\"&amp;x\"", "&x"),
                 ("\"&amp x\"", "& x"), ("x&notit", "x&notit"), ("\"a&notin;b\"", "a∉b"),
                 ("'&lt;&gt'", "<>"), ("\"&gt\"", ">"), ("\"\"", ""), ("", ""),
                 ("\"a\r\nb\"", "a\nb"), ("v&#x41;", "vA"), ("'&copy2026'", "&copy2026"),
                 ("\"&copy,2026\"", "©,2026")]:
        out.append({"kind": "attribute", "style": 0, "raw": r, "text": t})
    # Comments by their markers' style, a PI, a CDATA section
    for r, head, tail, t in [("<!--a-->", 4, 3, "a"), ("<!---->", 4, 3, ""), ("<!-->", 4, 1, ""),
                             ("<!--->", 4, 2, ""), ("<!x>", 2, 1, "x"), ("</3 >", 2, 1, "3 "),
                             ("<?a$>", 1, 1, "?a$"), ("<!--a--!>", 4, 4, "a"), ("<!--a\r\nb", 4, 0,
                                                                                 "a\nb")]:
        out.append({"kind": "comment", "style": head | (tail << TAIL_SHIFT), "raw": r, "text": t})
    for r, t in [("<?php echo 1?>", "echo 1"), ("<?x?>", ""), ("<?x  y??>", "y?"), ("<?x y>", "y")]:
        out.append({"kind": "pi", "style": 0, "raw": r, "text": t})
    for r, t in [("<![CDATA[a<b]]>", "a<b"), ("<![CDATA[x]]", "x]]"), ("<![CDATA[\0]]>", "�")]:
        out.append({"kind": "cdata", "style": 0, "raw": r, "text": t})
    # Names
    names = [("element", NS_HTML << NS_SHIFT, "DIV", "div"),
             ("element", NS_SVG << NS_SHIFT, "FOREIGNOBJECT", "foreignObject"),
             ("element", NS_SVG << NS_SHIFT, "Path", "path"),
             ("element", NS_HTML << NS_SHIFT, "IMAGE", "img"),
             ("element", NS_SVG << NS_SHIFT, "image", "image"),
             ("element", NS_MATH << NS_SHIFT, "MI", "mi"),
             ("element", IMPLIED | (IMPLIED_CODES["tbody"] << IMPLIED_SHIFT), "", "tbody"),
             ("element", IMPLIED | (IMPLIED_CODES["p"] << IMPLIED_SHIFT), "", "p"),
             ("attribute", 0, "CLASS", "class"),
             ("attribute", 1 << CASE_SHIFT, "VIEWBOX", "viewBox"),
             ("attribute", (1 << CASE_SHIFT) | (1 << NS_SHIFT), "XLINK:HREF", "xlink:href"),
             ("attribute", 2 << CASE_SHIFT, "DEFINITIONURL", "definitionURL"),
             ("attribute", 0, "VIEWBOX", "viewbox"),
             ("attribute", 0, "a\0b", "a�b"),
             ("doctype", 0, "HTML", "html"),
             ("pi", 0, "Php", "Php")]
    for kind, style, raw, t in names:
        out.append({"kind": kind, "name": True, "style": style, "raw": raw, "text": t})
    return {"source": "made (task 129): the texts and names both readers decode from an item's "
                      "bytes; a text's references read by Python's html.unescape (the HTML "
                      "Standard's algorithm and table), the rest by hand from the standard "
                      "(scripts/bitsmixer/html-records.py)",
            "cases": out}


def main():
    data = {"source": "made (task 129): records written from item tables made by hand "
                      "(scripts/bitsmixer/html-records.py), and the refusals with their places",
            "made": True, "cases": cases() + refusals()}
    text = json.dumps(data, indent=2) + "\n"
    texts = json.dumps(text_vectors(), indent=1, ensure_ascii=False) + "\n"
    if "--write" in sys.argv:
        with open(OUT, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        with open(TEXTS, "w", encoding="utf-8", newline="\n") as f:
            f.write(texts)
        print("html made vectors: %d cases; texts: %d" % (len(data["cases"]),
                                                          len(json.loads(texts)["cases"])))
        return 0
    with open(OUT, encoding="utf-8") as f:
        if f.read() != text:
            print("made.json differs from what this writes (--write)")
            return 1
    with open(TEXTS, encoding="utf-8") as f:
        if f.read() != texts:
            print("html-text-vectors.json differs from what this writes (--write)")
            return 1
    print("html made vectors: %d cases, as written" % len(data["cases"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
