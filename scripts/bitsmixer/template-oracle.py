#!/usr/bin/env python3
"""Template's oracle (text.template.fill; ENGINE.md, "Template").

Python's standard library only. Each expected text is made here from the case's own template,
rules and values, by this file's reading of the op's rules, the escapes by the library's own:

- JSON: json.dumps(text, ensure_ascii=False) without its quotes;
- XML text: xml.sax.saxutils.escape(text, {"\r": "&#13;"}) (&, <, >, and CR by its reference);
- XML attribute: xml.sax.saxutils.escape with ", ', TAB, LF and CR as &quot;, &apos;, &#9;, &#10;
  and &#13; (a document's older "xml" reads as this one); for both, a character XML 1.0's Char
  production doesn't hold refused, as Format XML refuses it, and every escaped value is read back
  by xml.etree.ElementTree, as an element's text and as an attribute in either quote, and must be
  the value again;
- URL: urllib.parse.quote(the UTF-8 bytes, safe="-._~"): every byte but RFC 3986's unreserved
  characters (letters, digits and -._~) percent-encoded, upper-case hex;
- none: the text as it is.

A value becomes text first: a text as it is; an integer its decimal digits (str), a float as
repr() lays it out (Number to text's shortest form); a bool true or false; bytes by the slot's
rule: Base64 (base64.b64encode), Hex (bytes.hex), UTF-8 text (refused when it isn't), or detected
per value (text when the first 64 KiB are readable UTF-8, else Base64). A slot with no value
fails naming it, or is written as nothing.

The template's slots are read here too, by the rules written out in record/text_slots.h, in each
syntax: `${name}` (`$${` a literal `${`), the shell's `$name` and `${name}` (`$$` a literal `$`),
`{name}` (`{{` and `}}` literals), Mustache's `{{name}}` (spaces inside trimmed; its other tags
refused) and `%name%` (`%%` a literal `%`), a name [A-Za-z_][A-Za-z0-9_]*; a refusal with the
character's place (from 1). Where the standard library reads the same syntax, it reads every
template too and must agree: string.Template for the shell's (its names, and its fill by
safe_substitute), string.Formatter for the braces' (its fields, and its refusals).

Writes src-shared/ops/text/template/vectors/made.json (the op on its own) and
src-shared/ops/graphs/template-fill.json (lists per item, failed sources, real sources, Parse
JSON and the Tree reading the output, a chain's instances). `--check` compares instead.
"""

import base64
import codecs
import json
import os
import re
import struct
import sys
import urllib.parse
import string
import xml.etree.ElementTree as ET
import xml.sax.saxutils

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OPS = os.path.join(ROOT, "src-shared", "ops")
OP = "text.template.fill"
VECTORS = os.path.join(OPS, "text", "template", "vectors", "made.json")
GRAPH = os.path.join(OPS, "graphs", "template-fill.json")
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\Z")
SAMPLE = 64 * 1024


def op_version(op_id):
    for dirpath, _, files in os.walk(OPS):
        if "op.json" in files:
            with open(os.path.join(dirpath, "op.json"), encoding="utf-8") as f:
                spec = json.load(f)
            if spec["id"] == op_id:
                return spec["version"]
    raise SystemExit("no op " + op_id)


class Refused(Exception):
    def __init__(self, error, **values):
        super().__init__(error)
        self.name = error
        self.values = {k: str(v) for k, v in values.items()}


# ---- the template ---------------------------------------------------------------------------------


SYNTAXES = ("dollar", "shell", "brace", "mustache", "percent")
# What opens a slot, what closes it, and what writes the opener as a literal, as the errors say
MARKS = {"dollar": ("${", "}", "$${"), "shell": ("$", "}", "$$"), "brace": ("{", "}", "{{"),
         "mustache": ("{{", "}}", ""), "percent": ("%", "%", "%%")}
NAME_START = re.compile(r"[A-Za-z_]")
NAME_CHARS = re.compile(r"[A-Za-z0-9_]*")


def slot_word(name, syntax):
    if syntax == "shell":
        return "${" + name + "}"
    return MARKS[syntax][0] + name + MARKS[syntax][1]


def unclosed(syntax, i):
    o, c, e = MARKS[syntax]
    if not e:
        return Refused("slotUnclosedTag", position=i + 1, close=c)
    return Refused("slotUnclosed", position=i + 1, open=o, close=c, escape=e)


def parse(text, syntax="dollar"):
    """The template's pieces (a str, or a slot's index) and its names in first-appearance order"""
    pieces, names, lit, i = [], [], [], 0

    def slot(name):
        if lit:
            pieces.append("".join(lit))
            lit.clear()
        if name not in names:
            names.append(name)
        pieces.append(names.index(name))

    def closed(start, frm, close, trim=False):
        end = text.find(close, frm)
        if end < 0:
            raise unclosed(syntax, start)
        name = text[frm:end]
        if trim:
            name = name.strip(" \t")
        if not NAME.match(name):
            raise Refused("slotName", position=start + 1)
        slot(name)
        return end + len(close)

    while i < len(text):
        c = text[i]
        if syntax == "dollar":
            if text.startswith("$${", i):
                lit.append("${")
                i += 3
            elif text.startswith("${", i):
                i = closed(i, i + 2, "}")
            else:
                lit.append(c)
                i += 1
        elif syntax == "shell":
            if text.startswith("$$", i):
                lit.append("$")
                i += 2
            elif text.startswith("${", i):
                i = closed(i, i + 2, "}")
            elif c == "$" and i + 1 < len(text) and NAME_START.match(text[i + 1]):
                end = NAME_CHARS.match(text, i + 1).end()
                slot(text[i + 1:end])
                i = end
            else:
                lit.append(c)
                i += 1
        elif syntax == "brace":
            if text.startswith("{{", i):
                lit.append("{")
                i += 2
            elif text.startswith("}}", i):
                lit.append("}")
                i += 2
            elif c == "}":
                raise Refused("slotStray", position=i + 1, char="}", escape="}}")
            elif c == "{":
                i = closed(i, i + 1, "}")
            else:
                lit.append(c)
                i += 1
        elif syntax == "mustache":
            if text.startswith("{{{", i):
                raise Refused("slotTag", position=i + 1)
            if text.startswith("{{", i):
                if text[i + 2:].lstrip(" \t")[:1] in tuple("#^/>!=&"):
                    raise Refused("slotTag", position=i + 1)
                i = closed(i, i + 2, "}}", trim=True)
            else:
                lit.append(c)
                i += 1
        else:
            if text.startswith("%%", i):
                lit.append("%")
                i += 2
            elif c == "%":
                i = closed(i, i + 1, "%")
            else:
                lit.append(c)
                i += 1
    if lit:
        pieces.append("".join(lit))
    return pieces, names


def library_agrees(text, syntax):
    """Where the standard library reads the syntax, its reading of the template must be this
    file's: the same names, the same refusals"""
    try:
        _, names = parse(text, syntax)
        refused = None
    except Refused as e:
        names, refused = None, e
    if syntax == "shell":
        t = string.Template(text)
        if refused is None:
            assert t.get_identifiers() == names, (text, t.get_identifiers(), names)
        elif refused.name in ("slotUnclosed", "slotName"):
            # The library leaves a bad `${…}` for its own error: never a placeholder of ours
            assert not t.is_valid(), text
    elif syntax == "brace":
        try:
            fields = [(f, spec, conv) for _, f, spec, conv in string.Formatter().parse(text)
                      if f is not None]
        except ValueError:
            fields = None
        if refused is None:
            assert fields is not None and not any(spec or conv for _, spec, conv in fields), text
            assert list(dict.fromkeys(f for f, _, _ in fields)) == names, (text, fields, names)
        elif refused.name in ("slotStray", "slotUnclosed"):
            assert fields is None, text
        else:
            # A field the library takes that isn't a plain name: `{}`, `{0}`, `{a.b}`, `{a:x}`
            assert fields is None or any(not NAME.match(f) or spec or conv
                                         for f, spec, conv in fields), (text, fields)


# ---- a value as text, escaped ---------------------------------------------------------------------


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


def detected(b):
    """Detect encoding's readable-UTF-8 check on the first 64 KiB: text, else Base64"""
    try:
        sample = codecs.getincrementaldecoder("utf-8")().decode(b[:SAMPLE], final=len(b) <= SAMPLE)
    except UnicodeDecodeError:
        return "base64"
    if sample and all(c in "\t\r\n" or 32 <= ord(c) < 127 or ord(c) >= 160 for c in sample):
        return "text"
    return "base64"


def as_text(value, rules, slot):
    """A value's text before its escaping, as UTF-8 bytes"""
    kind = value[0]
    if kind == "text":
        v = value[1]
        return v if isinstance(v, bytes) else v.encode("utf-8")
    if kind == "number":
        x = value[1]
        return (repr(x) if isinstance(x, float) else str(x)).encode("ascii")
    if kind == "bool":
        return b"true" if value[1] else b"false"
    if kind == "bytes":
        b = value[1]
        rule = rules.get("bytes", "base64")
        if rule == "detect":
            rule = detected(b)
        if rule == "hex":
            return b.hex().encode("ascii")
        if rule == "text":
            try:
                b.decode("utf-8")
            except UnicodeDecodeError:
                raise Refused("slotBytesNotUtf8", slot=slot)
            return b
        return base64.b64encode(b)
    raise SystemExit("a slot's value: " + repr(value))


def xml_char(c):
    cp = ord(c)
    return (cp in (0x9, 0xA, 0xD) or 0x20 <= cp <= 0xD7FF or 0xE000 <= cp <= 0xFFFD
            or 0x10000 <= cp <= 0x10FFFF)


XML_TEXT = {"\r": "&#13;"}
XML_ATTRIBUTE = {'"': "&quot;", "'": "&apos;", "\t": "&#9;", "\n": "&#10;", "\r": "&#13;"}


def read_back(text, escaped_text, attribute):
    """An escaped value read by ElementTree must be the value again: as text, or as an attribute
    in double and in single quotes"""
    if attribute:
        for q in "\"'":
            got = ET.fromstring("<a v=" + q + escaped_text + q + "/>").get("v")
            assert got == text, (text, escaped_text, got)
    else:
        got = ET.fromstring("<a>" + escaped_text + "</a>").text or ""
        assert got == text, (text, escaped_text, got)


def escaped(raw, rules, slot):
    how = rules.get("escape", "none")
    if how == "none":
        return raw
    if how == "url":
        return urllib.parse.quote(raw, safe="-._~").encode("ascii")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        raise Refused("slotNotUtf8", slot=slot, escape="JSON" if how == "json" else how.upper()[:3])
    if how == "json":
        return json.dumps(text, ensure_ascii=False)[1:-1].encode("utf-8")
    for c in text:
        if not xml_char(c):
            raise Refused("slotXmlChar", slot=slot, char="U+%04X" % ord(c))
    attribute = how in ("xmlAttribute", "xml")
    out = xml.sax.saxutils.escape(text, XML_ATTRIBUTE if attribute else XML_TEXT)
    read_back(text, out, attribute)
    return out.encode("utf-8")


def fill(template, rules, values, syntax="dollar"):
    """The expected output's bytes. `rules` by name; `values` by name: ("text", str|bytes),
    ("number", int|float), ("bool", bool), ("bytes", bytes); a name left out has no value"""
    if len(template.encode("utf-8")) > 1 << 20:
        raise Refused("templateSize", limit=str(1 << 20))
    library_agrees(template, syntax)
    pieces, names = parse(template, syntax)
    if len(names) > 256:
        raise Refused("templateSlotsMax", limit="256")
    for name in names:
        if name not in values and rules.get(name, {}).get("missing", "fail") == "fail":
            raise Refused("slotMissing", slot=slot_word(name, syntax))
    out = []
    for p in pieces:
        if isinstance(p, str):
            out.append(p.encode("utf-8"))
            continue
        name = names[p]
        if name not in values:
            continue
        slot = slot_word(name, syntax)
        r = rules.get(name, {})
        out.append(escaped(as_text(values[name], r, slot), r, slot))
    result = b"".join(out)
    # The shell's syntax is string.Template's: its fill of the same texts must be this one
    if syntax == "shell" and all(values[n][0] == "text" and isinstance(values[n][1], str)
                                 and "escape" not in rules.get(n, {}) for n in names if n in values):
        lib = string.Template(template).safe_substitute(
            {n: values[n][1] if n in values else "" for n in names})
        assert lib.encode("utf-8") == result, (template, lib, result)
    return result


def slots_param(template, rules, syntax="dollar"):
    """The slots' rules as the page writes them: the template's slots in order, each rule at its
    default left out, canonical JSON"""
    try:
        _, names = parse(template, syntax)
    except Refused:
        names = []
    return json.dumps([{"name": n, **rules.get(n, {})} for n in names], ensure_ascii=False,
                      separators=(",", ":"), sort_keys=True)


# ---- the cases -------------------------------------------------------------------------------------

CONTROLS = "".join(chr(c) for c in range(0x20))
ALL_ASCII = "".join(chr(c) for c in range(0x80))
URL_RESERVED = ":/?#[]@!$&'()*+,;= %\"<>\\^`{|}"
UNICODE = "é € 😀 Ωmega    \u0085 ﻿"


def cases():
    """(name, template, rules by name, values by name); every one an op vector"""
    t = lambda v: ("text", v)  # noqa: E731
    c = [
        ("no slots: the text as it is", "plain text, $ and { and } alone", {}, {}),
        ("an empty template", "", {}, {}),
        ("one text slot", "Hello, ${name}!", {}, {"name": t("world")}),
        ("a slot used twice is one input", "${a}-${b}-${a}", {}, {"a": t("x"), "b": t("y")}),
        ("$${ is a literal ${", "cost: $${price} and ${price}", {}, {"price": t("5")}),
        ("$$${a}: a $ then the literal ${a}", "$$${a}", {}, {}),
        ("$$$${a}: $$ then the literal ${a}", "$$$${a}", {}, {}),
        ("names with digits and underscores", "${_}${a1}${A_9z}", {},
         {"_": t("u"), "a1": t("d"), "A_9z": t("m")}),
        ("the template's own characters are never escaped", '{"q": "${v}" & <x> ${w}}',
         {"v": {"escape": "json"}, "w": {"escape": "xmlText"}}, {"v": t('a"b'), "w": t("<&>")}),
        # JSON
        ("JSON: every control character, quote, backslash, slash, DEL", "${v}",
         {"v": {"escape": "json"}}, {"v": t(CONTROLS + '"\\/\x7f')}),
        ("JSON: short escapes and \\u forms", '"${v}"', {"v": {"escape": "json"}},
         {"v": t("tab\tnl\ncr\rbs\bff\f nul\x00 us\x1f esc\x1b")}),
        ("JSON: a quote and a line break (an Input's text)", '{"user": "${name}", "id": ${id}}',
         {"name": {"escape": "json"}}, {"name": t('Ann "the" O\'Neil\nline two'), "id": ("number", 42)}),
        ("JSON: Unicode stays as it is (U+2028, emoji, BOM)", "${v}", {"v": {"escape": "json"}},
         {"v": t(UNICODE)}),
        ("JSON: a text that isn't UTF-8 is refused", "${v}", {"v": {"escape": "json"}},
         {"v": t(b"ok\xff")}),
        ("JSON: a cut UTF-8 sequence is refused", "${v}", {"v": {"escape": "json"}},
         {"v": t(b"\xe2\x82")}),
        ("JSON: an overlong form is refused", "${v}", {"v": {"escape": "json"}},
         {"v": t(b"\xc0\xaf")}),
        ("JSON: an encoded surrogate is refused", "${v}", {"v": {"escape": "json"}},
         {"v": t(b"\xed\xa0\x80")}),
        ("JSON: past U+10FFFF is refused", "${v}", {"v": {"escape": "json"}},
         {"v": t(b"\xf4\x90\x80\x80")}),
        # XML
        ("XML text: & < > escaped, quotes as they are", "<a>${v}</a>",
         {"v": {"escape": "xmlText"}}, {"v": t("Tom & Jerry <\"quoted\"> O'Neil")}),
        ("XML attribute: & < > \" ' escaped, for either quote", "<a t=\"${v}\" u='${v}'/>",
         {"v": {"escape": "xmlAttribute"}}, {"v": t("Tom & Jerry <\"quoted\"> O'Neil")}),
        ("XML text: tab and line feed kept, CR by its reference", "${v}",
         {"v": {"escape": "xmlText"}}, {"v": t("a\tb\nc\rd\r\ne")}),
        ("XML attribute: tab, line feed and CR by their references", "${v}",
         {"v": {"escape": "xmlAttribute"}}, {"v": t("a\tb\nc\rd\r\ne")}),
        ("XML: a document's older xml reads as XML attribute", "<a t='${v}'>${v}</a>",
         {"v": {"escape": "xml"}}, {"v": t("O'Neil\t\"x\" & <y>\n")}),
        ("XML text: Unicode as it is, U+0085 and U+FFFD too", "${v}", {"v": {"escape": "xmlText"}},
         {"v": t("é € 😀 \u0085 \ufffd \U0010ffff")}),
        ("XML attribute: Unicode as it is", "${v}", {"v": {"escape": "xmlAttribute"}},
         {"v": t("é € 😀 \u0085 \ufffd \U0010ffff")}),
        ("XML text: U+0001 can't be in XML", "${v}", {"v": {"escape": "xmlText"}}, {"v": t("a\x01b")}),
        ("XML attribute: NUL can't be in XML", "${v}", {"v": {"escape": "xmlAttribute"}},
         {"v": t("\x00")}),
        ("XML text: U+FFFE can't be in XML", "${v}", {"v": {"escape": "xmlText"}}, {"v": t("a\ufffe")}),
        ("XML attribute: U+FFFF can't be in XML", "${v}", {"v": {"escape": "xmlAttribute"}},
         {"v": t("\uffff")}),
        ("XML text: a text that isn't UTF-8 is refused", "${v}", {"v": {"escape": "xmlText"}},
         {"v": t(b"\x80")}),
        ("XML attribute: a text that isn't UTF-8 is refused", "${v}", {"v": {"escape": "xmlAttribute"}},
         {"v": t(b"\xc3")}),
        # URL
        ("URL: RFC 3986's reserved characters and others percent-encoded", "${v}",
         {"v": {"escape": "url"}}, {"v": t(URL_RESERVED)}),
        ("URL: the unreserved characters kept", "${v}", {"v": {"escape": "url"}},
         {"v": t("AZaz09-._~")}),
        ("URL: every ASCII character", "${v}", {"v": {"escape": "url"}}, {"v": t(ALL_ASCII)}),
        ("URL: UTF-8's two, three and four bytes", "${v}", {"v": {"escape": "url"}},
         {"v": t("é€😀")}),
        ("URL: a query built from slots", "https://example.org/search?q=${q}&lang=${lang}",
         {"q": {"escape": "url"}, "lang": {"escape": "url"}}, {"q": t("a&b c/d?é"), "lang": t("el-GR")}),
        ("URL: bytes that aren't UTF-8, each percent-encoded", "${v}", {"v": {"escape": "url"}},
         {"v": t(b"\xff\x80a")}),
        ("URL: Base64's + / = percent-encoded", "${v}", {"v": {"escape": "url"}},
         {"v": ("bytes", b"\xfb\xff\xbf")}),
        # none
        ("none: a text as it is, quotes and markup included", "${v}", {},
         {"v": t('"<&>\'\\\n')}),
        ("none: a text that isn't UTF-8 goes as it is", "[${v}]", {}, {"v": t(b"\xff\xfe")}),
        # numbers and bools
        ("a number: an integer's digits", "${n}", {}, {"n": ("number", 12345)}),
        ("a number: a negative integer", "${n}", {}, {"n": ("number", -129)}),
        ("a number: past 2^64", "${n}", {}, {"n": ("number", (1 << 100) + 7)}),
        ("a number: 1024 bits", "${n}", {}, {"n": ("number", (1 << 1023) - 1)}),
        ("a number: a float's shortest digits", "${n}", {}, {"n": ("number", 0.1 + 0.2)}),
        ("a number: a whole float keeps .0", "${n}", {}, {"n": ("number", 3.0)}),
        ("a number: 1e16 and up in exponent form", "${a} ${b}", {},
         {"a": ("number", 1e16), "b": ("number", 1.5e-7)}),
        ("a number: negative zero", "${n}", {}, {"n": ("number", -0.0)}),
        ("a number: infinities and NaN", "${a} ${b} ${c}", {},
         {"a": ("number", float("inf")), "b": ("number", float("-inf")), "c": ("number", float("nan"))}),
        ("a number escaped as JSON and URL", "${a}|${b}", {"a": {"escape": "json"}, "b": {"escape": "url"}},
         {"a": ("number", -1.25), "b": ("number", 1e100)}),
        ("a bool: true and false", "${a}/${b}", {}, {"a": ("bool", True), "b": ("bool", False)}),
        # bytes
        ("bytes as Base64 (the default)", "${b}", {}, {"b": ("bytes", bytes(range(256)))}),
        ("bytes as Base64: one and two left over", "${a} ${b}", {},
         {"a": ("bytes", b"\x01"), "b": ("bytes", b"\x01\x02")}),
        ("bytes as Hex", "${b}", {"b": {"bytes": "hex"}}, {"b": ("bytes", bytes(range(256)))}),
        ("bytes as text", "${b}", {"b": {"bytes": "text"}}, {"b": ("bytes", "naïve €".encode())}),
        ("bytes as text that aren't UTF-8 are refused", "${b}", {"b": {"bytes": "text"}},
         {"b": ("bytes", b"\xff")}),
        ("bytes as text, escaped as JSON", '"${b}"', {"b": {"bytes": "text", "escape": "json"}},
         {"b": ("bytes", b'say "hi"\n')}),
        ("empty bytes", "[${a}][${b}][${c}]", {"b": {"bytes": "hex"}, "c": {"bytes": "text"}},
         {"a": ("bytes", b""), "b": ("bytes", b""), "c": ("bytes", b"")}),
        ("detect: readable UTF-8 goes as text", "${b}", {"b": {"bytes": "detect"}},
         {"b": ("bytes", "naïve\tquoted\r\n".encode())}),
        ("detect: control bytes go as Base64", "${b}", {"b": {"bytes": "detect"}},
         {"b": ("bytes", b"A\x01B")}),
        ("detect: a C1 control goes as Base64", "${b}", {"b": {"bytes": "detect"}},
         {"b": ("bytes", b"A\xc2\x85B")}),
        ("detect: bytes that aren't UTF-8 go as Base64", "${b}", {"b": {"bytes": "detect"}},
         {"b": ("bytes", b"\xe2\x82")}),
        ("detect: empty bytes go as Base64, which is empty", "[${b}]", {"b": {"bytes": "detect"}},
         {"b": ("bytes", b"")}),
        # missing values
        ("a missing value fails, naming the slot", "a ${x} b ${y}", {}, {"x": t("1")}),
        ("a missing value written as nothing", "a ${x} b ${y}", {"y": {"missing": "empty"}},
         {"x": t("1")}),
        ("every slot missing, every one empty", "<${a}${b}>",
         {"a": {"missing": "empty"}, "b": {"missing": "empty"}}, {}),
        # the template refused
        ("an unclosed slot: its character's place", "é€😀 ${name", {}, {}),
        ("a slot with no name", "a ${} b", {}, {}),
        ("a name with a digit first", "${1a}", {}, {}),
        ("a name with a space", "x${a b}", {}, {}),
        ("a name with a dash", "${a-b}", {}, {}),
        ("256 slots", "".join("${s%d}" % k for k in range(256)), {},
         {"s%d" % k: t(chr(65 + k % 26)) for k in range(256)}),
        ("257 slots are refused", "".join("${s%d}" % k for k in range(257)), {}, {}),
        ("names at the text's ends", "${a}middle${b}", {}, {"a": t("<"), "b": t(">")}),
    ]
    c = [(*x, "dollar") for x in c]
    c += [(*x[:4], x[4]) for x in syntax_cases()]
    return c


def syntax_cases():
    """(name, template, rules, values, syntax): the other syntaxes' slots, literals and refusals"""
    t = lambda v: ("text", v)  # noqa: E731
    return [
        # the shell's
        ("shell: $name and ${name}", "$greet, ${who}!", {}, {"greet": t("Hello"), "who": t("world")},
         "shell"),
        ("shell: $name ends at the first other character", "$a.$b-$c_d1x $e", {},
         {"a": t("1"), "b": t("2"), "c_d1x": t("3"), "e": t("4")}, "shell"),
        ("shell: $$ is a literal $", "$$a costs $$5 and $$${a}", {}, {"a": t("x")}, "shell"),
        ("shell: a $ before no name is itself", "$5 $ $- ${a}$", {}, {"a": t("x")}, "shell"),
        ("shell: names at the text's ends", "$a middle ${b}", {}, {"a": t("<"), "b": t(">")}, "shell"),
        ("shell: a missing value names the slot", "$x", {}, {}, "shell"),
        ("shell: an unclosed ${", "x ${a", {}, {}, "shell"),
        ("shell: ${} needs a name", "${}", {}, {}, "shell"),
        ("shell: a name with a digit first", "${1a}", {}, {}, "shell"),
        # braces
        ("braces: {name}", "{a} and {b}", {}, {"a": t("x"), "b": t("y")}, "brace"),
        ("braces: {{ and }} are literals (a JSON template)", '{{"k": "{v}", "n": {n}}}',
         {"v": {"escape": "json"}}, {"v": t('say "hi"'), "n": ("number", 7)}, "brace"),
        ("braces: {{{name}}} is a literal brace around a slot", "{{{a}}}", {}, {"a": t("x")}, "brace"),
        ("braces: names at the text's ends", "{a}{b}", {}, {"a": t("<"), "b": t(">")}, "brace"),
        ("braces: a missing value names the slot", "{x}", {}, {}, "brace"),
        ("braces: an unclosed {", "abc {a", {}, {}, "brace"),
        ("braces: a } that closes no slot", "a}b", {}, {}, "brace"),
        ("braces: {} needs a name", "x{}", {}, {}, "brace"),
        ("braces: {0} isn't a name", "{0}", {}, {}, "brace"),
        ("braces: {a.b} isn't a name", "{a.b}", {}, {}, "brace"),
        ("braces: a format spec isn't supported", "{a:>8}", {}, {}, "brace"),
        ("braces: a conversion isn't supported", "{a!r}", {}, {}, "brace"),
        ("braces: spaces aren't trimmed", "{ a }", {}, {}, "brace"),
        # Mustache
        ("mustache: {{name}} and {{ name }}", "Hi {{ name }}, {{name}}!", {}, {"name": t("Ann")},
         "mustache"),
        ("mustache: single braces and a lone }} are text", "{a} }} { {{b}}", {}, {"b": t("x")},
         "mustache"),
        ("mustache: names at the text's ends, tabs trimmed", "{{a}}{{\tb\t}}", {},
         {"a": t("<"), "b": t(">")}, "mustache"),
        ("mustache: a missing value names the slot", "{{x}}", {}, {}, "mustache"),
        ("mustache: a section isn't supported", "{{#items}}x{{/items}}", {}, {}, "mustache"),
        ("mustache: an inverted section isn't supported", "{{^a}}", {}, {}, "mustache"),
        ("mustache: a closing tag isn't supported", "a {{/a}}", {}, {}, "mustache"),
        ("mustache: a partial isn't supported", "{{> part}}", {}, {}, "mustache"),
        ("mustache: a comment isn't supported", "{{! note }}", {}, {}, "mustache"),
        ("mustache: a delimiter change isn't supported", "{{=<% %>=}}", {}, {}, "mustache"),
        ("mustache: & isn't supported", "{{&a}}", {}, {}, "mustache"),
        ("mustache: triple braces aren't supported", "{{{a}}}", {}, {}, "mustache"),
        ("mustache: a tag's mark after spaces", "{{ # a}}", {}, {}, "mustache"),
        ("mustache: an unclosed slot after é€😀", "é€😀 {{name", {}, {}, "mustache"),
        ("mustache: an unclosed slot closed by one brace", "{{a}", {}, {}, "mustache"),
        ("mustache: {{}} needs a name", "{{}}", {}, {}, "mustache"),
        ("mustache: {{ }} needs a name", "{{ }}", {}, {}, "mustache"),
        ("mustache: a dotted name isn't one", "{{a.b}}", {}, {}, "mustache"),
        # percent signs
        ("percent: %name%", "%USER% at %HOST%", {}, {"USER": t("ann"), "HOST": t("box")}, "percent"),
        ("percent: %% is a literal %", "100%% of %a%", {}, {"a": t("x")}, "percent"),
        ("percent: names at the text's ends", "%a%%b%", {}, {"a": t("<"), "b": t(">")}, "percent"),
        ("percent: a missing value names the slot", "%x%", {}, {}, "percent"),
        ("percent: a lone % is refused", "50% off", {}, {}, "percent"),
        ("percent: %%% is a literal % and an unclosed slot", "%%%", {}, {}, "percent"),
        ("percent: a name with a space", "a %b c% d", {}, {}, "percent"),
        ("percent: a name with a digit first", "%1%", {}, {}, "percent"),
    ]


def rule_cases():
    """(name, template, slots parameter): rules that don't fit the template"""
    return [
        ("the rules name another slot", "${a}", '[{"name":"b"}]'),
        ("a rule too few", "${a}${b}", '[{"name":"a"}]'),
        ("a rule too many", "${a}", '[{"name":"a"},{"name":"b"}]'),
        ("the rules in another order", "${a}${b}", '[{"name":"b"},{"name":"a"}]'),
        ("an unknown escaping", "${a}", '[{"escape":"html","name":"a"}]'),
        ("an unknown bytes rule", "${a}", '[{"bytes":"base32","name":"a"}]'),
        ("an unknown missing rule", "${a}", '[{"missing":"null","name":"a"}]'),
        ("an unknown field", "${a}", '[{"name":"a","quote":true}]'),
        ("rules that aren't JSON", "${a}", "[{"),
        ("rules that aren't an array", "${a}", '{"name":"a"}'),
    ]


def slot_input(value):
    kind = value[0]
    if kind == "text":
        v = value[1]
        return ({"hex": v.hex()} if isinstance(v, bytes) else {"text": v}), "text"
    if kind == "number":
        return {"hex": number_value(value[1]).hex()}, "number"
    if kind == "bool":
        return {"hex": "01" if value[1] else "00"}, "bool"
    return {"hex": value[1].hex()}, "bytes"


def out_value(b):
    try:
        return {"text": b.decode("utf-8")}
    except UnicodeDecodeError:
        return {"hex": b.hex()}


def vectors():
    out = []
    for name, template, rules, values, syntax in cases():
        try:
            _, names = parse(template, syntax)
        except Refused:
            names = []
        params = {"template": template}
        if syntax != "dollar":
            params["syntax"] = syntax
        params["slots"] = slots_param(template, rules, syntax)
        case = {"name": name, "params": params, "in": {}, "types": {}}
        for k, n in enumerate(names[:256]):
            if n in values:
                v, ty = slot_input(values[n])
                case["in"]["slot%d" % (k + 1)] = v
                case["types"]["slot%d" % (k + 1)] = ty
        if not case["types"]:
            del case["types"]
        try:
            case["out"] = {"out": out_value(fill(template, rules, values, syntax))}
        except Refused as e:
            case["error"] = {"key": OP + ".errors." + e.name, "values": e.values}
        out.append(case)
    for name, template, slots in rule_cases():
        out.append({"name": name, "params": {"template": template, "slots": slots}, "in": {},
                    "error": OP + ".errors.templateSlots"})
    return {"source": "made by scripts/bitsmixer/template-oracle.py: each text from the case's "
                      "template, rules and values by the oracle's own reading (string.Template and "
                      "string.Formatter agreeing where they read the syntax), the escapes by "
                      "Python's json.dumps, xml.sax.saxutils.escape (read back by "
                      "xml.etree.ElementTree) and urllib.parse.quote",
            "made": True, "cases": out}


# ---- graph scenarios --------------------------------------------------------------------------------


class Graph:
    def __init__(self):
        self.nodes, self.wires, self.steps = {}, [], []
        self.versions = {}

    def op(self, nid, op_id, params=None):
        if op_id not in self.versions:
            self.versions[op_id] = op_version(op_id)
        self.nodes[nid] = {"type": "op", "op": op_id, "opVersion": self.versions[op_id],
                           "params": params or {}}

    def input(self, nid, value):
        self.nodes[nid] = {"type": "input", "value": value}

    def wire(self, a, b):
        self.wires.append({"from": a, "to": b})

    def template(self, nid, template, rules, syntax="dollar"):
        params = {"template": template, "slots": slots_param(template, rules, syntax)}
        if syntax != "dollar":
            params["syntax"] = syntax
        self.op(nid, OP, params)

    def value_step(self, name, node, b, port=None):
        request = {"node": node, **({"port": port} if port else {})}
        self.steps.append({"name": name, "request": request,
                           "expect": {"outcome": "value", "out": out_value(b)}})

    def list_step(self, name, node, items):
        self.steps.append({"name": name, "request": {"node": node},
                           "expect": {"outcome": "value",
                                      "list": {"type": "text", "items": [out_value(b) for b in items]}}})

    def error_step(self, name, node, error, values=None):
        expect = {"outcome": "error", "error": error, "errorNode": node}
        if values:
            expect["errorValues"] = values
        self.steps.append({"name": name, "request": {"node": node}, "expect": expect})


def text_input(text):
    return {"text": text, "valueType": "text"}


def graph():
    g = Graph()
    n = 0

    def node():
        nonlocal n
        n += 1
        return "t%d" % n

    # A list of texts: the op per item, a list of texts out
    t = node()
    g.template(t, "<li>${item}</li>", {"item": {"escape": "xmlText"}})
    items = ["one", "a & b", "<three>"]
    g.input(t + "l", {"list": {"type": "text", "items": [{"text": v} for v in items]}})
    g.wire(t + "l.out", t + ".slot1")
    g.list_step("a list of texts: one text per item", t,
                [fill("<li>${item}</li>", {"item": {"escape": "xmlText"}}, {"item": ("text", v)}) for v in items])

    # Two lists pair by position; a single value applies to every item
    t = node()
    tpl = "${k}=${v}${sep}"
    g.template(t, tpl, {"v": {"escape": "url"}})
    ks, vs = ["a", "b", "c"], ["1 2", "é", "&"]
    g.input(t + "k", {"list": {"type": "text", "items": [{"text": v} for v in ks]}})
    g.input(t + "v", {"list": {"type": "text", "items": [{"text": v} for v in vs]}})
    g.input(t + "s", text_input(";"))
    g.wire(t + "k.out", t + ".slot1")
    g.wire(t + "v.out", t + ".slot2")
    g.wire(t + "s.out", t + ".slot3")
    g.list_step("two lists pair by position, a single value goes with each", t,
                [fill(tpl, {"v": {"escape": "url"}}, {"k": ("text", a), "v": ("text", b), "sep": ("text", ";")})
                 for a, b in zip(ks, vs)])

    # Lists of different lengths: the lifting rule's refusal
    t = node()
    g.template(t, "${a}${b}", {})
    g.input(t + "a", {"list": {"type": "text", "items": [{"text": "x"}, {"text": "y"}]}})
    g.input(t + "b", {"list": {"type": "text", "items": [{"text": "1"}, {"text": "2"}, {"text": "3"}]}})
    g.wire(t + "a.out", t + ".slot1")
    g.wire(t + "b.out", t + ".slot2")
    g.error_step("lists of different lengths are refused", t, "engine.errors.listLengths",
                 {"a": "slot1", "aCount": "2", "b": "slot2", "bCount": "3"})

    # A list of numbers and a list of bytes (detected per item)
    t = node()
    tpl = "${n}:${b}"
    rules = {"b": {"bytes": "detect"}}
    nums = [1, -2, 3.5]
    bs = [b"text", b"\x00\xff", "é".encode()]
    g.input(t + "n", {"list": {"type": "number", "items": [{"hex": number_value(x).hex()} for x in nums]}})
    g.input(t + "b", {"list": {"type": "bytes", "items": [{"hex": x.hex()} for x in bs]}})
    g.template(t, tpl, rules)
    g.wire(t + "n.out", t + ".slot1")
    g.wire(t + "b.out", t + ".slot2")
    g.list_step("a list of numbers and a list of bytes, each item detected", t,
                [fill(tpl, rules, {"n": ("number", a), "b": ("bytes", b)}) for a, b in zip(nums, bs)])

    # A source that fails: the slot's missing rule
    for rule in ("fail", "empty"):
        t = node()
        rules = {"x": {"missing": rule}} if rule != "fail" else {}
        g.template(t, "[${x}]", rules)
        g.input(t + "j", text_input("{not json"))
        g.op(t + "p", "parse.json.parse")
        g.op(t + "f", "format.json.format", {"style": "minified"})
        g.wire(t + "j.out", t + "p.in")
        g.wire(t + "p.out", t + "f.in")
        g.wire(t + "f.out", t + ".slot1")
        if rule == "fail":
            g.error_step("a failed source fails the slot, naming it", t, OP + ".errors.slotMissing",
                         {"slot": "${x}"})
        else:
            g.value_step("a failed source written as nothing", t, b"[]")

    # A slot nothing's wired into: absent
    t = node()
    g.template(t, "a${x}b", {"x": {"missing": "empty"}})
    g.value_step("an unwired slot written as nothing", t, b"ab")

    # The brief's JSON: a quote and a line break from an Input, a Number, read back by Parse JSON
    t = node()
    tpl = '{"user": "${name}", "id": ${id}}'
    rules = {"name": {"escape": "json"}}
    name = 'Ann "the" O\'Neil\nline two'
    g.template(t, tpl, rules)
    g.input(t + "n", text_input(name))
    g.input(t + "i", {"hex": number_value(42).hex(), "valueType": "number"})
    g.wire(t + "n.out", t + ".slot1")
    g.wire(t + "i.out", t + ".slot2")
    g.op(t + "p", "parse.json.parse")
    g.op(t + "f", "format.json.format", {"style": "minified"})
    g.wire(t + ".out", t + "p.in")
    g.wire(t + "p.out", t + "f.in")
    filled = fill(tpl, rules, {"name": ("text", name), "id": ("number", 42)})
    g.value_step("JSON built by a template, read by Parse JSON", t, filled)
    g.value_step("Parse JSON reads the template's JSON back", t + "f",
                 json.dumps(json.loads(filled), ensure_ascii=False, separators=(",", ":")).encode())

    # Python's braces: JSON written with {{ and }}, read back by Parse JSON
    t = node()
    tpl = '{{"user": "{name}", "tags": [{tag}]}}'
    rules = {"name": {"escape": "json"}}
    g.template(t, tpl, rules, "brace")
    g.input(t + "n", text_input('O"Neil'))
    g.input(t + "g", text_input('"a", "b"'))
    g.wire(t + "n.out", t + ".slot1")
    g.wire(t + "g.out", t + ".slot2")
    g.op(t + "p", "parse.json.parse")
    g.op(t + "f", "format.json.format", {"style": "minified"})
    g.wire(t + ".out", t + "p.in")
    g.wire(t + "p.out", t + "f.in")
    filled = fill(tpl, rules, {"name": ("text", 'O"Neil'), "tag": ("text", '"a", "b"')}, "brace")
    g.value_step("JSON from a braces template, read by Parse JSON", t + "f",
                 json.dumps(json.loads(filled), ensure_ascii=False, separators=(",", ":")).encode())

    # A number from an op (Length), a bool from an op (Is empty is not here: Equal)
    t = node()
    tpl = "${n} bytes"
    g.template(t, tpl, {})
    g.input(t + "d", {"hex": "00010203"})
    g.op(t + "len", "bytes.measure.size")
    g.wire(t + "d.out", t + "len.in")
    g.wire(t + "len.out", t + ".slot1")
    g.value_step("a number from Length", t, b"4 bytes")

    # A record through Format JSON (the wire's JSON chip): its JSON text into the slot
    t = node()
    tpl = "payload=${r}"
    rules = {"r": {"escape": "url"}}
    g.template(t, tpl, rules)
    g.input(t + "j", text_input('{"a": [1, 2], "b": "c d"}'))
    g.op(t + "p", "parse.json.parse")
    g.op(t + "f", "format.json.format", {"style": "minified"})
    g.wire(t + "j.out", t + "p.in")
    g.wire(t + "p.out", t + "f.in")
    g.wire(t + "f.out", t + ".slot1")
    g.value_step("a record's JSON into a slot, URL-escaped", t,
                 fill(tpl, rules, {"r": ("text", '{"a":[1,2],"b":"c d"}')}))

    # Template into a Tree's value: the text as a JSON string in the record
    t = node()
    tpl = "${first} ${last} <${email}>"
    vals = {"first": ("text", "Ada"), "last": ("text", "Lovelace"), "email": ("text", "ada@example.org")}
    g.template(t, tpl, {})
    for k, name in enumerate(["first", "last", "email"]):
        g.input(t + name, text_input(vals[name][1]))
        g.wire(t + name + ".out", t + ".slot%d" % (k + 1))
    tree = {"treeVersion": 1, "outline": {"kind": "object", "children": [
        {"kind": "text", "name": "to", "slot": 0}]}}
    g.op(t + "tree", "record.tree.build", {"template": json.dumps(tree)})
    g.op(t + "f", "format.json.format", {"style": "minified"})
    g.wire(t + ".out", t + "tree.slot1")
    g.wire(t + "tree.out", t + "f.in")
    g.value_step("a template's text as a Tree's value", t + "f",
                 json.dumps({"to": fill(tpl, {}, vals).decode()}, ensure_ascii=False,
                            separators=(",", ":")).encode())

    # A chain's definition with a pending bytes rule: each instance detects its own value
    body = Graph()
    body.nodes["input"] = {"type": "chainInput", "port": "i1", "valueType": "bytes"}
    rules = {"b": {"bytes": "detect"}}
    body.template("tpl", "<${b}>", rules)
    body.wire("input.out", "tpl.slot1")
    chain = "sha256:template-detect"
    for label, payload in [("plain", b"readable"), ("binary", b"\x00\xff")]:
        instance = label + "Instance"
        g.nodes[instance] = {"type": "chain", "chain": chain, "params": {}}
        g.input(label + "Data", {"hex": payload.hex()})
        g.wire(label + "Data.out", instance + ".i1")
        g.value_step("a chain instance detects " + label + " bytes", instance,
                     fill("<${b}>", rules, {"b": ("bytes", payload)}), port="o1")

    doc = {"source": "made by scripts/bitsmixer/template-oracle.py: Template (text.template.fill) "
                     "on lists per item, failed and unwired sources, real ops' values, a record's "
                     "JSON, read back by Parse JSON and a Tree, and a chain's instances; each text "
                     "by the oracle's own reading",
           "graph": {"nodes": g.nodes, "wires": g.wires,
                     "chains": {chain: {"nodes": body.nodes, "wires": body.wires,
                                        "outputs": [{"port": "o1", "from": "tpl.out", "valueType": "text"}],
                                        "params": [], "pair": None}}},
           "steps": g.steps}
    return doc


def main():
    check = "--check" in sys.argv
    files = {VECTORS: vectors(), GRAPH: graph()}
    bad = 0
    for path, doc in files.items():
        text = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
        if check:
            with open(path, encoding="utf-8") as f:
                if json.load(f) != json.loads(text):
                    print("differs:", os.path.relpath(path, ROOT))
                    bad += 1
        else:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
    v = files[VECTORS]["cases"]
    print("vectors: %d values, %d refusals; graph: %d steps" % (
        sum(1 for c in v if "out" in c), sum(1 for c in v if "error" in c), len(files[GRAPH]["steps"])))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
