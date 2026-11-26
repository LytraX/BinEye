#!/usr/bin/env python3
"""Parse XML's made vectors (task 125), from Python's standard library only.

    python -I scripts/bitsmixer/xml-oracle.py           # checks the files below
    python -I scripts/bitsmixer/xml-oracle.py --write   # writes them

- src-shared/ops/parse/xml-parse/vectors/made.json: each accepted case's record built from
  expat's events (xml.parsers.expat: where each start tag, end tag, text, CDATA section, comment,
  processing instruction and the doctype begins, CurrentByteIndex), the ends and the attributes'
  places found by scanning from there, laid out as ENGINE.md's "Records" says; each refused case's
  error, its place written by hand (a marker in the case) and its line and column worked out here.
- src-shared/typescript/tools/bitsmixer/record/xml-text-vectors.json: every text, CDATA section,
  attribute, comment and processing instruction of the accepted cases, its raw bytes and the text
  expat gives for it (the references read, the line ends and the attributes' white space
  normalized): both readers (record/xml_text.cpp, record/xml-text.ts) are held to them.

Where expat and the spec differ (expat in Python keeps the fourth edition's name characters), the
cases avoid it; the conformance suite (xml-suite.py) covers the rest.
"""
import argparse
import hashlib
import json
import os
import re
import struct
import sys
import xml.parsers.expat as expat

OP_DIR = "src-shared/ops/parse/xml-parse/vectors"
TEXT_VECTORS = "src-shared/typescript/tools/bitsmixer/record/xml-text-vectors.json"
KEY = "parse.xml.parse.errors."

KIND = {"element": 8, "attribute": 9, "text": 10, "cdata": 11, "comment": 12, "pi": 13,
        "doctype": 14, "document": 15}
S_SPACE, S_DEFAULTED, S_TOKENS, S_NSDECL, S_ID = 1, 2, 4, 8, 32
F_ESCAPES = 4


class Node:
    def __init__(self, kind, start):
        self.kind = kind
        self.start = start  # a character index in the text
        self.end = start
        self.kids = []  # attributes first, then content
        self.attrs = 0
        self.name = (0, 0)  # the name's characters, [from, to)
        self.style = 0
        self.flags = 0
        self.text = None  # what expat gives for it
        self.first = 0
        self.index = 0


def tag_end(t, i):
    """The index after the `>` that ends the tag starting at i, quotes respected"""
    q = None
    while True:
        c = t[i]
        if q:
            if c == q:
                q = None
        elif c in "\"'":
            q = c
        elif c == ">":
            return i + 1
        i += 1


NAME = r"[^\s=/>]+"


def build(text, encoding="utf-8"):
    """The record (bytes) of a document, and its texts for the text vectors"""
    data = text.encode(encoding)
    bom = 0
    if encoding == "utf-16-le":
        data = b"\xff\xfe" + data
        bom = 2

    # Each character's byte offset, worked out once
    offsets = [0] * (len(text) + 1)
    acc = bom
    for i, ch in enumerate(text):
        offsets[i] = acc
        acc += 2 if encoding == "utf-16-le" else len(ch.encode("utf-8", "surrogatepass"))
    offsets[len(text)] = acc

    def byte(i):
        return offsets[i]

    byte_to_char = {b: i for i, b in enumerate(offsets)}

    # UTF-8 bytes are UTF-8 whatever the declaration says (Parse XML's rule: text from Decode text
    # keeps its old declaration), so expat is told so
    p = expat.ParserCreate("UTF-8" if encoding == "utf-8" else None)
    p.buffer_text = False
    p.ordered_attributes = True
    p.specified_attributes = False
    p.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)

    doc = Node("document", 0)
    doc.end = len(text)
    stack = [doc]
    state = {"text": None, "cdata": None, "dtd": False, "deepest": 1}
    attlist = {}  # (element, attribute) -> (type, default's literal start, end, name start, end)

    def at():
        return byte_to_char[p.CurrentByteIndex]

    def close_text():
        t = state["text"]
        if t is not None:
            t.end = at()
            raw = text[t.start:t.end]
            if raw.strip(" \t\r\n") == "":
                t.style |= S_SPACE
            if "&" in raw or "\r" in raw:
                t.flags |= F_ESCAPES
            state["text"] = None

    def start(name, attrs):
        close_text()
        i = at()
        e = Node("element", i)
        e.name = (i + 1, i + 1 + len(name))
        tend = tag_end(text, i)
        tag = text[i:tend]
        given = {}
        for m in re.finditer(r"(" + NAME + r")\s*=\s*(\"[^\"]*\"|'[^']*')", tag[1 + len(name):]):
            off = i + 1 + len(name)
            given[m.group(1)] = (off + m.start(1), off + m.end(1), off + m.start(2), off + m.end(2))
        pairs = list(zip(attrs[0::2], attrs[1::2]))
        for an, av in pairs:
            a = Node("attribute", 0)
            a.text = av
            decl = attlist.get((name, an))
            if an in given:
                ns, ne, vs, ve = given[an]
            else:
                _, vs, ve, ns, ne = decl
                a.style |= S_DEFAULTED
            a.start, a.end, a.name = vs, ve, (ns, ne)
            raw = text[vs + 1:ve - 1]
            if "&" in raw or "\t" in raw or "\n" in raw or "\r" in raw:
                a.flags |= F_ESCAPES
            if decl and decl[0] != "CDATA":
                a.style |= S_TOKENS
            if decl and decl[0] == "ID":
                a.style |= S_ID
            if an == "xmlns" or an.startswith("xmlns:"):
                a.style |= S_NSDECL
            e.kids.append(a)
        e.attrs = len(e.kids)
        e.tag_end = tend
        stack[-1].kids.append(e)
        stack.append(e)
        state["deepest"] = max(state["deepest"], len(stack))

    def end(name):
        close_text()
        e = stack.pop()
        i = at()
        # An empty-element tag (`<a/>`) is its own end; else the end tag from expat's place
        if text[e.tag_end - 2:e.tag_end] == "/>":
            e.end = e.tag_end
        else:
            e.end = tag_end(text, i)

    def chars(d):
        if state["cdata"] is not None:
            return
        if state["text"] is None:
            t = Node("text", at())
            t.text = ""
            stack[-1].kids.append(t)
            state["text"] = t
        state["text"].text += d

    def cdata_start():
        close_text()
        c = Node("cdata", at())
        c.text = ""
        stack[-1].kids.append(c)
        state["cdata"] = c

    def cdata_end():
        c = state["cdata"]
        c.end = at() + 3
        state["cdata"] = None

    def cdata_chars(d):
        if state["cdata"] is not None:
            state["cdata"].text += d
        else:
            chars(d)

    def comment(d):
        if state["dtd"]:
            return
        close_text()
        i = at()
        c = Node("comment", i)
        c.end = text.index("-->", i + 4) + 3
        c.text = d
        stack[-1].kids.append(c)

    def pi(target, d):
        if state["dtd"]:
            return
        close_text()
        i = at()
        c = Node("pi", i)
        c.end = text.index("?>", i + 2) + 2
        c.name = (i + 2, i + 2 + len(target))
        c.text = d
        stack[-1].kids.append(c)

    def doctype_start(name, sys_id, pub_id, has_internal):
        # expat is past the doctype's header here (at its `[` or `>`)
        i = text.rfind("<!DOCTYPE", 0, at() + 1)
        d = Node("doctype", i)
        k = i + 9
        while text[k] in " \t\r\n":
            k += 1
        d.name = (k, k + len(name))
        d.internal = has_internal
        stack[-1].kids.append(d)
        state["dtd"] = d

    def doctype_end():
        d = state["dtd"]
        # Its `>`: after the internal subset's `]`, if any
        k = at()
        d.end = text.index(">", k) + 1
        state["dtd"] = False

    def attdecl(elname, attname, type_, default, required):
        if (elname, attname) in attlist:
            return
        # expat is inside the declaration here, after the attribute's definition
        i = text.rfind("<!ATTLIST", 0, at() + 1)
        decl = text[i:tag_end(text, i)]
        m = re.search(r"\s" + re.escape(attname) + r"\s", decl)
        ns = i + m.start() + 1
        dv = None
        if default is not None:
            lm = re.search(r"(\"[^\"]*\"|'[^']*')\s*>?\s*$", decl[m.end():])
            # The literal after the type (and #FIXED)
            rest = decl[m.end():]
            q = re.search(r"(\"[^\"]*\"|'[^']*')", rest)
            dv = (i + m.end() + q.start(), i + m.end() + q.end())
        attlist[(elname, attname)] = (type_ if not type_.startswith("(") else "ENUM",
                                      dv[0] if dv else 0, dv[1] if dv else 0, ns, ns + len(attname))

    p.StartElementHandler = start
    p.EndElementHandler = end
    p.CharacterDataHandler = cdata_chars
    p.StartCdataSectionHandler = cdata_start
    p.EndCdataSectionHandler = cdata_end
    p.CommentHandler = comment
    p.ProcessingInstructionHandler = pi
    p.StartDoctypeDeclHandler = doctype_start
    p.EndDoctypeDeclHandler = doctype_end
    p.AttlistDeclHandler = attdecl
    p.Parse(data, True)

    # The items, as the parser writes them: an element's children as one run when it closes
    items = []

    def write_runs(n):
        for k in n.kids:
            if k.kind == "element":
                write_runs(k)
        n.first = len(items) if n.kids else 0
        for k in n.kids:
            k.index = len(items)
            items.append(k)

    write_runs(doc)
    doc.index = len(items)
    items.append(doc)

    out = bytearray(data)
    for n in items:
        off = byte(n.start)
        end_ = byte(n.end)
        if n.kind == "document":
            off, end_ = byte(0) if encoding != "utf-16-le" else 2, len(data)
            if encoding == "utf-8" and text.startswith("﻿"):
                off = 3
        b = bytearray(32)
        b[0] = KIND[n.kind]
        b[1] = n.flags
        b[2:8] = off.to_bytes(6, "little")
        b[8:14] = (end_ - off).to_bytes(6, "little")
        b[14:16] = n.style.to_bytes(2, "little")
        b[16:20] = len(n.kids).to_bytes(4, "little")
        b[20:24] = n.first.to_bytes(4, "little")
        if n.kind == "element":
            b[24:28] = n.attrs.to_bytes(4, "little")
            b[28:32] = (byte(n.name[1]) - byte(n.name[0])).to_bytes(4, "little")
        elif n.kind == "attribute":
            b[24:28] = (off - byte(n.name[0])).to_bytes(4, "little")
            b[28:32] = (byte(n.name[1]) - byte(n.name[0])).to_bytes(4, "little")
        elif n.kind == "pi":
            b[28:32] = (byte(n.name[1]) - byte(n.name[0])).to_bytes(4, "little")
        elif n.kind == "doctype":
            b[24:28] = (byte(n.name[0]) - off).to_bytes(4, "little")
            b[28:32] = (byte(n.name[1]) - byte(n.name[0])).to_bytes(4, "little")
        out += b
    t = bytearray(64)
    t[0:4] = b"BMR1"
    t[4:6] = (2).to_bytes(2, "little")
    t[6:8] = (4).to_bytes(2, "little")
    t[8:16] = len(items).to_bytes(8, "little")
    t[16:24] = doc.index.to_bytes(8, "little")
    t[24:32] = len(data).to_bytes(8, "little")
    t[32:36] = state["deepest"].to_bytes(4, "little")
    t[36:40] = (4 if encoding == "utf-16-le" else 0).to_bytes(4, "little")
    # A declaration of another encoding on UTF-8 bytes with no BOM: the trailer names it (byte 44
    # its length, 45.. its first 19 bytes), for Parse XML's note "Declared …, read as UTF-8"
    m = re.match(r"""<\?xml\s[^?]*?encoding\s*=\s*["']([^"']*)["']""", text)
    if encoding == "utf-8" and not text.startswith("\ufeff") and m and m.group(1).lower() not in ("utf-8", "utf8"):
        name = m.group(1).encode("ascii")
        t[44] = min(len(name), 255)
        t[45:45 + min(len(name), 19)] = name[:19]
    out += t
    texts = []
    for n in items:
        if n.text is None:
            continue
        raw = data[byte(n.start):byte(n.end)].decode(encoding if encoding != "utf-16-le" else "utf-16-le")
        texts.append({"kind": n.kind, "style": n.style, "flags": n.flags, "raw": raw, "text": n.text})
    return bytes(out), texts


# ---- the cases ----------------------------------------------------------------------------------

def big_xml():
    """About 1.2 MiB: every construct, cut by the runner's chunks anywhere"""
    parts = ['<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE log [\n  <!ATTLIST entry level CDATA "info">\n]>\n<log xmlns="urn:log" xmlns:x="urn:x">\n']
    for i in range(9000):
        parts.append(f'  <entry id="{i}" x:seq="{i * 7 % 1000}"{" level=" + chr(34) + "warn" + chr(34) if i % 5 == 0 else ""}>'
                     f'<msg>café &amp; {i} &#x263A;</msg><!-- n{i} --><![CDATA[<raw>{i}]]>'
                     f'<?mark {i}?><t>日本 {i % 97}</t></entry>\n')
    parts.append("</log>\n")
    return "".join(parts)


# (name, text) accepted
OK = [
    ("an element", "<a/>"),
    ("an element with text", "<a>hi</a>"),
    ("attributes, quoted both ways", "<a x=\"1\" y='two' z = \"3\"/>"),
    ("nested elements and white space text", "<a>\n  <b>1</b>\n  <c/>\n</a>\n"),
    ("the XML declaration, a comment and a PI around the root",
     "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<!-- c1 -->\n<?pi data here?>\n<r/>\n<!-- after -->\n<?end?>"),
    ("references in text", "<a>&lt;&gt;&amp;&apos;&quot; &#65;&#x42;&#x1F600;</a>"),
    ("references and white space in attributes", "<a v=\"x&amp;y\" w=\"a\tb\nc\" n=\"&#10;\"/>"),
    ("line ends: CR LF and CR in text, in an attribute", "<a v=\"1\r\n2\r3\">x\r\ny\rz</a>"),
    ("CDATA sections beside text", "<a>one<![CDATA[<two> & ]]>three<![CDATA[]]></a>"),
    ("a comment and a PI in content", "<a>x<!-- note - no -->y<?target the data?>z<?t?></a>"),
    ("mixed content", "<p>Some <b>bold</b> and <i>italic</i> text.</p>"),
    ("a doctype with an internal subset", "<!DOCTYPE note [\n  <!ELEMENT note (to,from)>\n  <!ELEMENT to (#PCDATA)>\n  <!ELEMENT from (#PCDATA)>\n  <!-- a comment in the DTD -->\n  <?dtd-pi x?>\n]>\n<note><to>A</to><from>B</from></note>"),
    ("a doctype with an external ID (never read)", "<!DOCTYPE html PUBLIC \"-//W3C//DTD XHTML 1.0 Strict//EN\" \"http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd\"><html/>"),
    ("ATTLIST defaults, types and an ID", "<!DOCTYPE d [\n<!ATTLIST e kind (a|b) \"a\" list NMTOKENS #IMPLIED key ID #IMPLIED note CDATA #FIXED 'fixed &amp; set'>\n]>\n<d><e list=\"  x   y  \" key=\" k1 \"/><e kind=\"b\"/></d>"),
    ("namespaces: a default, prefixes, an undeclared default", "<r xmlns=\"urn:d\" xmlns:p=\"urn:p\"><p:a p:x=\"1\" x=\"2\"/><b xmlns=\"\"><c/></b></r>"),
    ("xml: attributes need no declaration", "<a xml:lang=\"en\" xml:space=\"preserve\">t</a>"),
    ("names with Unicode letters", "<café α=\"β\">日本語</café>"),
    ("a UTF-8 BOM", "﻿<a>x</a>"),
    ("an entity declared but not referenced", "<!DOCTYPE a [<!ENTITY e \"text\"><!ENTITY % p \"x\"><!NOTATION n SYSTEM \"x\">]><a/>"),
    ("a predefined entity declared again", "<!DOCTYPE a [<!ENTITY lt \"&#38;#60;\">]><a>&lt;</a>"),
    ("an end tag with white space", "<a>x</a  >"),
    ("an empty element with white space", "<a  />"),
    ("deep nesting", "<a>" * 40 + "</a>" * 40),
    ("XML 1.5 is read as 1.0 (fifth edition)", "<?xml version=\"1.5\"?><a/>"),
    ("a declaration of another encoding on UTF-8 bytes (text from Decode text): read as UTF-8, the trailer names it for the note", "<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><a>café</a>"),
    ("white space text between elements kept", "<a> <b/> <c/>\t</a>"),
]
OK_UTF16 = [("UTF-16LE with a BOM", "<?xml version=\"1.0\" encoding=\"UTF-16\"?>\n<r a=\"é\"><x>日本</x>&amp;</r>")]

# (name, text, error, marker (the place: the marker's first index, or an int), values)
ERR = [
    ("empty", "", "empty", None, {}),
    ("only a comment", "<!-- x -->", "empty", None, {}),
    ("UTF-32 BOM", b"\xff\xfe\x00\x00<\x00\x00\x00", "notUtf8Bom", None, {"encoding": "UTF-32LE"}),
    ("UTF-16 without a BOM", b"<\x00a\x00/\x00>\x00", "notUtf8Zeros", None, {"encoding": "UTF-16LE"}),
    ("bytes that aren't UTF-8", b"<a>\xe9</a>", "badUtf8", b"\xe9", {}),
    ("Latin-1 bytes declared", b"<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><a>\xe9</a>", "encodingOther", b"\xe9", {"encoding": "ISO-8859-1"}),
    ("a BOM that disagrees", "﻿<?xml version=\"1.0\" encoding=\"UTF-16\"?><a/>", "encodingMismatch", "UTF-16\"", {"encoding": "UTF-16", "actual": "UTF-8"}),
    ("a control character", "<a>\x01</a>", "notChar", "\x01", {"char": "0x01"}),
    ("a mismatched end tag", "<a><b></a>", "tagMismatch", "</a>", {"name": "a", "open": "b", "openLine": "1", "openColumn": "4"}),
    ("an unclosed element", "<a><b></b>", "unclosed", "<a>", {"name": "a"}),
    ("two roots", "<a/><b/>", "afterRoot", "<b/>", {"found": "`<`"}),
    ("text before the root", "x<a/>", "beforeRoot", "x", {"found": "`x`"}),
    ("an attribute twice", "<a x=\"1\" x=\"2\"/>", "attributeTwice", "x=\"2", {"name": "x"}),
    ("< in an attribute", "<a x=\"<\"/>", "ltInAttribute", "<\"", {}),
    ("an unquoted attribute", "<a x=1/>", "expected", "1/", {"expected": "a quoted value", "found": "`1`"}),
    ("-- in a comment", "<a><!-- a -- b --></a>", "doubleHyphen", "-- b", {}),
    ("]]> in text", "<a>x]]>y</a>", "cdataEnd", "]]>", {}),
    ("an undeclared entity", "<a>&nbsp;</a>", "undeclaredEntity", "&nbsp;", {"name": "nbsp"}),
    ("a bad character reference", "<a>&#0;</a>", "badCharRef", "&#0;", {"text": "&#0;"}),
    ("a reference without its ;", "<a>&amp</a>", "expected", "</a>", {"expected": "`;` to end the entity reference", "found": "`<`"}),
    ("billion laughs", None, "entityNotExpanded", "&lol9;", {"name": "lol9"}),
    ("XXE: an external entity", "<?xml version=\"1.0\"?>\n<!DOCTYPE foo [<!ENTITY xxe SYSTEM \"file:///etc/passwd\">]>\n<foo>&xxe;</foo>", "entityNotExpanded", "&xxe;", {"name": "xxe"}),
    ("an external entity in an attribute", "<!DOCTYPE a [<!ENTITY e SYSTEM \"x.xml\">]><a v=\"&e;\"/>", "externalInAttribute", "&e;", {"name": "e"}),
    ("an unparsed entity", "<!DOCTYPE a [<!NOTATION n SYSTEM \"x\"><!ENTITY e SYSTEM \"x.gif\" NDATA n>]><a>&e;</a>", "unparsedEntity", "&e;", {"name": "e"}),
    ("an entity the external DTD may declare", "<!DOCTYPE a SYSTEM \"a.dtd\"><a>&e;</a>", "entityUnread", "&e;", {"name": "e"}),
    ("a PE reference inside a declaration", "<!DOCTYPE a [<!ENTITY % p \"x\"><!ELEMENT a %p;>]><a/>", "peInMarkup", "%p;>", {}),
    ("a conditional section in the internal subset", "<!DOCTYPE a [<![INCLUDE[<!ELEMENT a ANY>]]>]><a/>", "conditionalSection", "<![", {}),
    ("XML 1.1", "<?xml version=\"1.1\"?><a/>", "xml11", "1.1\"", {}),
    ("a bad version", "<?xml version=\"2.0\"?><a/>", "badVersion", "2.0\"", {"version": "2.0"}),
    ("the XML declaration late", "<a/><?xml version=\"1.0\"?>", "piReserved", "<?xml", {}),
    ("a doctype after the root", "<a/><!DOCTYPE a>", "doctypePlace", "<!DOCTYPE", {}),
    ("an unbound prefix", "<p:a/>", "nsUnbound", "p:a", {"prefix": "p"}),
    ("the xmlns prefix declared", "<a xmlns:xmlns=\"urn:x\"/>", "nsReserved", "xmlns:xmlns", {"name": "xmlns"}),
    ("a prefix undeclared", "<a xmlns:p=\"urn:p\"><b xmlns:p=\"\"/></a>", "nsUndeclare", "xmlns:p=\"\"", {"prefix": "p"}),
    ("two attributes with one expanded name", "<a xmlns:p=\"urn:x\" xmlns:q=\"urn:x\" p:v=\"1\" q:v=\"2\"/>", "nsAttributeTwice", "q:v", {"name": "q:v"}),
    ("a name with two colons", "<a:b:c xmlns:a=\"urn:a\"/>", "nsQName", "a:b:c", {"name": "a:b:c"}),
    ("a colon in a PI target", "<a><?x:y?></a>", "nsColon", "x:y", {"name": "x:y"}),
    ("an unterminated comment", "<a><!-- x</a>", "unterminated", "<!--", {"what": "comment"}),
    ("an unclosed tag", "<a", "unclosedTag", "<a", {"name": "a"}),
    ("nesting past the limit", "<a>" * 513 + "</a>" * 513, "limitDepth", 512 * 3, {"limit": "512"}),
]

BILLION = """<?xml version="1.0"?>
<!DOCTYPE lolz [
 <!ENTITY lol "lol">
 <!ELEMENT lolz (#PCDATA)>
 <!ENTITY lol1 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
 <!ENTITY lol2 "&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;">
 <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
 <!ENTITY lol4 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">
 <!ENTITY lol5 "&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;">
 <!ENTITY lol6 "&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;">
 <!ENTITY lol7 "&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;">
 <!ENTITY lol8 "&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;">
 <!ENTITY lol9 "&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;">
]>
<lolz>&lol9;</lolz>
"""


def where(data, offset):
    """The line and column (characters, 1-based) of a byte offset; lines end at LF, CR LF, CR"""
    try:
        t = data[:offset].decode("utf-8")
    except UnicodeDecodeError:
        t = data[:offset].decode("latin-1")
    if t.startswith("﻿"):
        t = t[1:]
    line = 1 + len(re.findall(r"\r\n|\r|\n", t))
    last = max(t.rfind("\n"), t.rfind("\r"))
    return line, len(t) - last


def cases():
    out = []
    texts = []
    for name, text in OK + [(n, t) for n, t in OK_UTF16]:
        enc = "utf-16-le" if (name, text) in OK_UTF16 else "utf-8"
        try:
            rec, tx = build(text, enc)
        except Exception as e:
            raise SystemExit(f"{name}: {e}")
        data = (b"\xff\xfe" if enc == "utf-16-le" else b"") + text.encode(enc)
        out.append({"name": name, "in": {"in": {"hex": data.hex()}}, "out": {"out": {"hex": rec.hex()}}})
        texts += tx
    big = big_xml()
    rec, _ = build(big)
    out.append({"name": "1.2 MiB of every construct, UTF-8, namespaces and a default", "in": {"in": {"file": "big-xml.txt"}},
                "out": {"out": {"sha256": hashlib.sha256(rec).hexdigest()}}})
    for name, text, err, mark, values in ERR:
        if text is None:
            text = BILLION
        data = text if isinstance(text, bytes) else text.encode("utf-8")
        v = {}
        if mark is not None:
            if isinstance(mark, int):
                off = mark
            else:
                off = data.index(mark if isinstance(mark, bytes) else mark.encode("utf-8"))
            line, col = where(data, off)
            v = {"line": str(line), "column": str(col), "offset": str(off)}
        v.update(values)
        if err.startswith("limit"):
            pass
        out.append({"name": name, "in": {"in": {"hex": data.hex()}}, "error": {"key": KEY + err, "values": v}})
    # A text wire (Decode text's output) is the same bytes: one case says so
    return out, texts, big


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--write", action="store_true")
    args = a.parse_args()
    out, texts, big = cases()
    made = {"source": "made (task 125): XML 1.0 fifth edition and Namespaces 1.0. Accepted cases: the record "
                      "from expat's events (scripts/bitsmixer/xml-oracle.py); refused cases: the error and "
                      "its place by hand, the line and column worked out by the script",
            "made": True, "cases": out}
    files = {
        os.path.join(OP_DIR, "made.json"): json.dumps(made, indent=1, ensure_ascii=False) + "\n",
        TEXT_VECTORS: json.dumps({"source": "made (task 125): xml-oracle.py, the texts expat gives",
                                  "cases": texts}, indent=1, ensure_ascii=False) + "\n",
        os.path.join(OP_DIR, "big-xml.txt"): big,
    }
    bad = 0
    for path, text in files.items():
        if args.write:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="") as f:
                f.write(text)
            print(f"{path}: written")
        else:
            now = open(path, encoding="utf-8", newline="").read() if os.path.exists(path) else None
            # A JSON file is compared as values (Prettier lays it out its own way)
            same = now == text or (
                now is not None and path.endswith(".json") and json.loads(now) == json.loads(text))
            if not same:
                print(f"{path} isn't what the oracle writes")
                bad += 1
    if not args.write:
        print(f"{len(out)} cases, {len(texts)} texts: " + ("as written" if not bad else f"{bad} files differ"))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
