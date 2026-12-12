#!/usr/bin/env python3
"""The charcode and escape ops' expected outputs, outside the engine (the standard library only).

    python -I -B scripts/bitsmixer/escapes-oracle.py [--write] [--check]

Six ops in src-shared/ops/encode: To Charcode and From Charcode, Escape string and Unescape
string, Escape Unicode and Unescape Unicode. This script holds every vector case's parameters and
input, and works out each expected output (or refusal, with its key and the byte offset it names)
here, never from the engine:

**Charcode.** To Charcode: each code point by `format` in the base, zero-filled to U+10FFFF's width
when there's no delimiter; each code read back with `int(code, base)`. From Charcode: the codes cut
out by the delimiter's rule (the op's description), each read with `int(code, base)` and written
with `chr`; the refusals (a digit not in the base, past U+10FFFF, a surrogate, an empty code, two
codes with no delimiter, a fixed-width code cut short) by this script's reading.

**Escape string.** JSON: `json.dumps` (with `ensure_ascii` for Non-ASCII too), its quotes taken
off. Python: this script's escape by repr()'s and ascii()'s rules, read back by `ast.literal_eval`,
and equal to `ascii()`'s (Non-ASCII too) or `repr()`'s (Needed, printable text) body whenever
those choose the same quote. JavaScript (ECMA-262, 12.9.4 "String Literals") and C (C11 6.4.4.4
"Character constants", 6.4.5 "String literals"): this script's escape by the grammar, read back
by this script's unescape (the round trip).

**Unescape string.** Each style's grammar by this script's scanner, one regular expression per
style. JSON: the text must also be `json.loads` of the body in quotes (strict=False: a raw control
character is kept), and a refusal must be refused by `json.loads` too, or give a lone surrogate
that has no UTF-8. Python: the text must also be `ast.literal_eval` of the body in quotes (with
warnings as errors, so an unknown escape and an octal escape past \\377 are errors, as in Python
3.12 on), and a refusal must be refused there too; \\N{name} is the one exception, refused here by
design (the engine holds no character names) and read by Python. JavaScript (strict mode) and C:
this script's scanner, cross-checked by the escape's round trip.

**Escape Unicode / Unescape Unicode.** HTML/XML: every numeric character reference is read by
`html.unescape` where the HTML Standard and XML agree (not U+0000, U+0080 to U+009F, a surrogate,
a noncharacter or a control the HTML parser drops or replaces: there the value is the code point
as written, XML 1.0 4.1's reading); every escaped text read back by it. The other styles: this
script's own, cross-checked by the round trip.

Without --write the vectors files (and the files their inputs read) must equal what this script
makes; --write writes them. --check also checks the six ops' examples (examples.json): each
step's expected text or bytes must be what this script makes of its graph.
"""
import ast
import hashlib
import html
import json
import os
import re
import string
import sys
import warnings

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ENC = os.path.join(REPO, "src-shared", "ops", "encode")
FOLDERS = {
    "encode.charcode.encode": "charcode-encode",
    "encode.charcode.decode": "charcode-decode",
    "encode.string.escape": "string-escape",
    "encode.string.unescape": "string-unescape",
    "encode.unicode.escape": "unicode-escape",
    "encode.unicode.unescape": "unicode-unescape",
}
MASK = (1 << 64) - 1
BS = "\\"
MAXCP = 0x10FFFF


class Refused(Exception):
    def __init__(self, key, offset, **values):
        super().__init__(key)
        self.key = key
        self.values = {"offset": str(offset), **{k: str(v) for k, v in values.items()}}


class OracleError(Exception):
    """The script's own readings disagree: a bug here, never a vector"""


def check(cond, what):
    if not cond:
        raise OracleError(what)


# ---- the generated inputs (src-shared/cpp/bitsmixer/tests/vectors.cpp's) ------------------------


def random_bytes(size, seed):
    """lib/generate.mjs's and vectors.cpp's `random`: xorshift64* from the seed"""
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & MASK
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & MASK
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & MASK
        out[i:i + 8] = v.to_bytes(8, "little")[: min(8, size - i)]
    return bytes(out)


WORDS = (
    "the of and to in is was that for on with as by at from it an be this are or which have not "
    "had one were all but they their has been more when there can compress decompress stream "
    "block window frame member header check deflate data file bytes text value sheet node wire "
    "output input entropy strings offset chunk piece run slice"
).split()


def words(size, seed):
    """vectors.cpp's `words`: a word by one random byte, a line break after it when the next is
    under 20, else a space"""
    r = random_bytes(size, seed)
    out = bytearray()
    i = 0
    while len(out) < size:
        out += WORDS[r[i % len(r)] % len(WORDS)].encode()
        out.append(10 if r[(i + 1) % len(r)] < 20 else 32)
        i += 2
    return bytes(out[:size])


def repeat(text, size):
    unit = text.encode("ascii")
    return (unit * (size // len(unit) + 1))[:size]


def generated(g):
    if g["pattern"] == "words":
        return words(g["size"], g.get("seed", 0))
    if g["pattern"] == "repeat":
        return repeat(g["text"], g["size"])
    raise ValueError(g["pattern"])


# ---- text --------------------------------------------------------------------------------------


def utf8(data, base=0):
    """The bytes as text; the first byte of the first sequence that isn't UTF-8 refused"""
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError as e:
        raise Refused("badUtf8", base + e.start)


def bad_lead(b):
    """A byte that can't start a UTF-8 sequence (the reader refuses it on its own)"""
    return 0x80 <= b <= 0xC1 or b >= 0xF5


# ---- Charcode -----------------------------------------------------------------------------------

BASES = {"dec": 10, "hex": 16, "bin": 2, "oct": 8}
FORMATS = {"dec": "d", "hex": "x", "bin": "b", "oct": "o"}
# U+10FFFF's width in each base
WIDTHS = {b: len(format(MAXCP, f)) for b, f in FORMATS.items()}
DELIMS = {"space": " ", "comma": ",", "semicolon": ";", "lineBreak": "\n", "none": ""}
WS = b" \t\r\n\f\v"


def to_charcode(p, data):
    base, delim = p.get("base", "dec"), p.get("delimiter", "space")
    codes = []
    for c in utf8(data):
        code = format(ord(c), FORMATS[base])
        if delim == "none":
            code = code.zfill(WIDTHS[base])
        check(int(code, BASES[base]) == ord(c), "int() reads the code back")
        codes.append(code)
    return DELIMS[delim].join(codes).encode("ascii")


DIGITS = {2: b"01", 8: b"01234567", 10: b"0123456789", 16: b"0123456789abcdefABCDEF"}


def is_digit(b, base):
    return b in DIGITS[base]


def code_value(tok, at, base):
    v = int(tok.decode("ascii"), base)
    if v > MAXCP:
        raise Refused("pastMax", at)
    if 0xD800 <= v <= 0xDFFF:
        raise Refused("surrogate", at)
    return v


def from_charcode(p, data):
    bname, delim = p.get("base", "dec"), p.get("delimiter", "space")
    base = BASES[bname]
    # White space at the very end, as pasted text has it, is ignored with every delimiter; a
    # refusal at the end still names the text's end
    size = len(data)
    data = data.rstrip(b" \t\r\n\f\v")

    def first_bad(tok, at):
        for i, b in enumerate(tok):
            if not is_digit(b, base):
                raise Refused("badDigit", at + i, base=base)

    out = []
    if delim == "none":
        w = WIDTHS[bname]
        for at in range(0, len(data), w):
            tok = data[at:at + w]
            first_bad(tok, at)
            if len(tok) < w:
                raise Refused("cutShort", at, width=w)
            out.append(code_value(tok, at, base))
        return "".join(map(chr, out)).encode("utf-8")
    if delim == "space":
        for m in re.finditer(rb"[^ \t\r\n\f\v]+", data):
            first_bad(m.group(), m.start())
            out.append(code_value(m.group(), m.start(), base))
        return "".join(map(chr, out)).encode("utf-8")
    sep = DELIMS[delim].encode()
    fields, at = [], 0
    while True:
        k = data.find(sep, at)
        if k < 0:
            fields.append((at, data[at:], None))
            break
        fields.append((at, data[at:k], k))
        at = k + 1
    for start, field, end in fields:
        toks = [(start + m.start(), m.group()) for m in re.finditer(rb"[^ \t\r\n\f\v]+", field)]
        if not toks:
            if end is not None:
                raise Refused("emptyCode", end)
            if len(fields) > 1 and delim != "lineBreak":
                raise Refused("emptyCode", size)
            continue
        for i, (t_at, tok) in enumerate(toks):
            if i and is_digit(tok[0], base):
                raise Refused("noDelimiter", t_at)
            first_bad(tok, t_at)
            out.append(code_value(tok, t_at, base))
    return "".join(map(chr, out)).encode("utf-8")


# ---- Escape string ------------------------------------------------------------------------------

JS_SIMPLE = {"\b": "b", "\t": "t", "\n": "n", "\v": "v", "\f": "f", "\r": "r"}
PY_SIMPLE = {"\t": "t", "\n": "n", "\r": "r"}
C_SIMPLE = {7: "a", 8: "b", 12: "f", 10: "n", 13: "r", 9: "t", 11: "v"}
QUOTES = {"double": '"', "single": "'"}


def escape_js(s, non_ascii, q):
    out = []
    for c in s:
        o = ord(c)
        if c in (q, BS):
            out.append(BS + c)
        elif o < 0x20 or o == 0x7F:
            out.append(BS + JS_SIMPLE[c] if c in JS_SIMPLE else "\\x%02x" % o)
        elif not non_ascii or o < 0x80:
            out.append(c)
        elif o < 0x100:
            out.append("\\x%02x" % o)
        elif o < 0x10000:
            out.append("\\u%04x" % o)
        else:
            out.append("\\u{%x}" % o)
    return "".join(out)


def escape_py(s, non_ascii, q):
    out = []
    for c in s:
        o = ord(c)
        if c in (q, BS):
            out.append(BS + c)
        elif o < 0x20 or o == 0x7F:
            out.append(BS + PY_SIMPLE[c] if c in PY_SIMPLE else "\\x%02x" % o)
        elif not non_ascii or o < 0x80:
            out.append(c)
        elif o < 0x100:
            out.append("\\x%02x" % o)
        elif o < 0x10000:
            out.append("\\u%04x" % o)
        else:
            out.append("\\U%08x" % o)
    return "".join(out)


def escape_c(data, non_ascii, q):
    out, after_hex, after_q = bytearray(), False, False
    qb = ord(q)
    for b in data:
        was_hex, after_hex = after_hex, False
        was_q, after_q = after_q, b == 0x3F
        if b in (qb, 0x5C):
            out += bytes([0x5C, b])
        elif b in C_SIMPLE:
            out += (BS + C_SIMPLE[b]).encode()
        elif b < 0x20 or b == 0x7F or (non_ascii and b >= 0x80):
            out += ("\\x%02x" % b).encode()
            after_hex = True
        elif was_q and b == 0x3F:
            # 5.2.1.1: ?? begins a trigraph where a compiler reads them; \? is a ? either way
            out += b"\\?"
        elif was_hex and b in DIGITS[16]:
            # 6.4.4.4: a hex escape takes every hex digit after it; an octal one at most three
            out += ("\\%03o" % b).encode()
        else:
            out.append(b)
    return bytes(out)


def literal_eval(body, q):
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        return ast.literal_eval(q + body + q)


def escape_string(p, data):
    style = p.get("style", "json")
    non_ascii = p.get("what", "needed") == "nonAscii"
    q = '"' if style == "json" else QUOTES[p.get("quote", "double")]
    if style == "c":
        out = escape_c(data, non_ascii, q)
        check(unescape_c(out) == data, "C: the escape reads back")
        return out
    s = utf8(data)
    if style == "json":
        out = json.dumps(s, ensure_ascii=non_ascii)[1:-1]
        check(json.loads('"' + out + '"') == s, "json.loads reads json.dumps")
    elif style == "python":
        out = escape_py(s, non_ascii, q)
        check(literal_eval(out, q) == s, "literal_eval reads the escape back")
        ref = ascii(s) if non_ascii else repr(s)
        if ref[0] == q and (non_ascii or all(c.isprintable() or ord(c) < 0x80 for c in s)):
            check(ref[1:-1] == out, "ascii()/repr() write the same")
    else:
        out = escape_js(s, non_ascii, q)
        check(unescape_js(out.encode("utf-8")) == data, "JavaScript: the escape reads back")
    if non_ascii:
        check(all(ord(c) < 0x7F for c in out), "the output is ASCII")
    return out.encode("utf-8")


# ---- Unescape string ----------------------------------------------------------------------------

HEX = rb"[0-9a-fA-F]"
JSON_ESC = re.compile(rb'\\(?:(["\\/bfnrt])|u(' + HEX + rb"{4}))")
JS_ESC = re.compile(
    rb"\\(?:u\{(" + HEX + rb"+)\}|u(" + HEX + rb"{4})|x(" + HEX + rb"{2})|(0)(?![0-9])"
    rb"|(\r\n|\r|\n|\xe2\x80\xa8|\xe2\x80\xa9)|([^0-9xu\x80-\xff])|([\xc2-\xf4][\x80-\xbf]+))"
)
PY_ESC = re.compile(
    rb"\\(?:([\\'\"abfnrtv])|([0-7]{1,3})|x(" + HEX + rb"{2})|u(" + HEX + rb"{4})|U(" + HEX
    + rb"{8})|(\r\n|\r|\n))"
)
C_ESC = re.compile(
    rb"\\(?:([\\'\"?abfnrtv])|([0-7]{1,3})|x(" + HEX + rb"+)|u(" + HEX + rb"{4})|U(" + HEX
    + rb"{8})|(\r\n|\r|\n))"
)
SIMPLE = {b"b": 8, b"f": 12, b"n": 10, b"r": 13, b"t": 9, b"v": 11, b"a": 7}


def char_after(data, k):
    """The escape's text for a refusal: the backslash and the whole character after it"""
    if k + 1 >= len(data):
        return BS
    b = data[k + 1]
    if b < 0x80:
        return BS + chr(b)
    n = 2 if b < 0xE0 else 3 if b < 0xF0 else 4
    return BS + data[k + 1:k + 1 + n].decode("utf-8")


def refuse_escape(style, data, k):
    """Why the escape at data[k] (a backslash) isn't one"""
    nxt = data[k + 1:k + 2]
    if not nxt:
        raise Refused("cutShort", k, escape=BS)
    if style == "javascript":
        if data[k + 1:k + 3] == b"u{":
            raise Refused("cutShort", k, escape=BS + "u{")
        if nxt in b"123456789" or nxt == b"0":
            raise Refused("legacyOctal", k)
    if style == "python" and nxt == b"N":
        raise Refused("pythonName", k)
    intro = {"json": b"u", "javascript": b"xu", "c": b"xuU", "python": b"xuU"}[style]
    if nxt in intro:
        raise Refused("cutShort", k, escape=BS + nxt.decode())
    if style != "c" and nxt[0] >= 0x80:
        try:
            esc = char_after(data, k)
        except UnicodeDecodeError:
            raise Refused("badUtf8", k + 1)
        raise Refused("unknownEscape", k, escape=esc)
    if nxt[0] >= 0x80:
        raise Refused("unknownEscape", k, escape=BS + "\\x%02x" % nxt[0])
    raise Refused("unknownEscape", k, escape=BS + nxt.decode("latin-1"))


def scan(style, data):
    """A body's pieces in order: ("raw", offset, bytes) and ("esc", offset, kind, value, end)"""
    rx = {"json": JSON_ESC, "javascript": JS_ESC, "c": C_ESC, "python": PY_ESC}[style]
    at = 0
    while True:
        k = data.find(b"\\", at)
        if k < 0:
            yield ("raw", at, data[at:])
            return
        yield ("raw", at, data[at:k])
        m = rx.match(data, k)
        if not m:
            # raw bytes up to here first: an incomplete sequence before the backslash
            refuse_escape(style, data, k)
        yield ("esc", k, m)
        at = m.end()


def units(style, data, unit_of):
    """Code points from a scan; JSON's and JavaScript's UTF-16 units paired"""
    out = bytearray()
    high = None  # (value, offset)
    for piece in scan(style, data):
        if piece[0] == "raw":
            _, at, raw = piece
            if high and raw:
                # The reader refuses a byte that can't start a character before it looks for
                # the pair
                if style != "c" and bad_lead(raw[0]):
                    raise Refused("badUtf8", at)
                raise Refused("loneSurrogate", high[1])
            if style != "c":
                utf8(raw, at)
            out += raw
            continue
        _, k, m = piece
        kind, v = unit_of(m)
        if kind == "bytes":
            if high:
                raise Refused("loneSurrogate", high[1])
            out += v
            continue
        if kind == "none":
            if high:
                raise Refused("loneSurrogate", high[1])
            continue
        if v > MAXCP:
            raise Refused("pastMax", k)
        if style in ("json", "javascript") and 0xD800 <= v <= 0xDFFF:
            if v < 0xDC00:
                if high:
                    raise Refused("loneSurrogate", high[1])
                high = (v, k)
                continue
            if not high:
                raise Refused("loneSurrogate", k)
            v = 0x10000 + ((high[0] - 0xD800) << 10) + (v - 0xDC00)
            high = None
        elif high:
            raise Refused("loneSurrogate", high[1])
        if style == "python" and 0xD800 <= v <= 0xDFFF:
            raise Refused("pythonSurrogate", k)
        out += chr(v).encode("utf-8")
    if high:
        raise Refused("loneSurrogate", high[1])
    return bytes(out)


def unescape_json(data):
    def unit(m):
        if m.group(1):
            c = m.group(1)
            return "cp", SIMPLE[c] if c in SIMPLE else c[0]
        return "cp", int(m.group(2), 16)

    return units("json", data, unit)


def unescape_js(data):
    def unit(m):
        brace, u4, x2, zero, cont, other, wide = m.groups()
        if brace is not None:
            v = int(brace, 16)
            # the value decides past U+10FFFF however many digits
            return "cp", v if v <= MAXCP else MAXCP + 1
        if u4 is not None:
            return "cp", int(u4, 16)
        if x2 is not None:
            return "cp", int(x2, 16)
        if zero is not None:
            return "cp", 0
        if cont is not None:
            return "none", None
        if wide is not None:
            utf8(wide, m.start() + 1)
            return "bytes", wide
        if other in SIMPLE and other != b"a":
            return "cp", SIMPLE[other]
        return "bytes", other

    return units("javascript", data, unit)


def unescape_py(data):
    def unit(m):
        simple, octal, x2, u4, u8, cont = m.groups()
        if simple is not None:
            return "cp", SIMPLE.get(simple, simple[0])
        if octal is not None:
            v = int(octal, 8)
            if v > 0xFF:
                raise Refused("octalRange", m.start())
            return "cp", v
        if cont is not None:
            return "none", None
        return "cp", int(x2 or u4 or u8, 16)

    return units("python", data, unit)


def unescape_c(data):
    def unit(m):
        simple, octal, xh, u4, u8, cont = m.groups()
        if simple is not None:
            return "bytes", bytes([SIMPLE.get(simple, simple[0])])
        if octal is not None:
            v = int(octal, 8)
            if v > 0xFF:
                raise Refused("octalRange", m.start())
            return "bytes", bytes([v])
        if xh is not None:
            v = int(xh, 16)
            if v > 0xFF:
                raise Refused("hexRange", m.start())
            return "bytes", bytes([v])
        if cont is not None:
            return "none", None
        v = int(u4 or u8, 16)
        if v > MAXCP:
            raise Refused("pastMax", m.start())
        # 6.4.3p2: no surrogate, nothing under U+00A0 but $ @ `
        if 0xD800 <= v <= 0xDFFF or (v < 0xA0 and v not in (0x24, 0x40, 0x60)):
            raise Refused("cUniversal", m.start())
        return "cp", v

    return units("c", data, unit)


def unescape_string(p, data):
    style = p.get("style", "json")
    fn = {"json": unescape_json, "javascript": unescape_js, "c": unescape_c, "python": unescape_py}
    try:
        out = fn[style](data)
    except Refused as r:
        cross_refusal(style, data, r)
        raise
    cross_text(style, data, out)
    return out


def body_text(data):
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return None


def cross_text(style, data, out):
    """JSON's and Python's readings by the standard library must give the same text"""
    body = body_text(data)
    if body is None:
        return
    if style == "json" and '"' not in body.replace('\\\\', "").replace('\\"', ""):
        check(json.loads('"' + body + '"', strict=False).encode("utf-8") == out, "json.loads agrees")
    if style == "python":
        body = python_source(body)
        plain = body.replace("\\\\", "")
        if "\r" in body or "\n" in plain.replace("\\\n", ""):
            return  # a raw line break: no one-line literal holds it
        for q in ('"', "'"):
            if q not in plain.replace("\\" + q, ""):
                check(literal_eval(body, q).encode("utf-8") == out, "literal_eval agrees")
                break


def python_source(body):
    """A line continuation as a source file has it: Python reads CRLF and CR as LF"""
    return body.replace("\\\r\n", "\\\n").replace("\\\r", "\\\n")


def cross_refusal(style, data, r):
    """A refusal by JSON's and Python's own readers too (a lone surrogate: no UTF-8)"""
    body = body_text(data)
    if body is None or style not in ("json", "python"):
        return
    if style == "python" and r.key == "pythonName":
        return  # Python reads character names; the engine holds none
    try:
        if style == "json":
            got = json.loads('"' + body + '"', strict=False)
        else:
            got = literal_eval(python_source(body), '"')
        got.encode("utf-8")
    except (ValueError, SyntaxError, UnicodeEncodeError):
        return
    raise OracleError(f"{style}: the standard library reads what the oracle refuses ({r.key})")


# ---- Escape Unicode / Unescape Unicode ----------------------------------------------------------


def html_plain(v):
    """A reference html.unescape reads as the code point itself"""
    return html.unescape("&#x%X;" % v) == chr(v) if v <= MAXCP and not 0xD800 <= v <= 0xDFFF else False


def reads_as_itself(style, data):
    """Text with none of the style's escapes in it: Non-ASCII only's escape of it reads back"""
    try:
        return unescape_unicode({"style": style}, data) == data
    except Refused:
        return False


def escape_unicode(p, data):
    style = p.get("style", "backslash")
    every = p.get("what", "nonAscii") == "everything"
    lower = p.get("lowerCase", False)
    s = utf8(data)
    x4, x = ("%04x", "%x") if lower else ("%04X", "%X")
    out = []
    kept = lambda c: ord(c) < 0x80 and not every
    for i, c in enumerate(s):
        o = ord(c)
        if kept(c):
            out.append(c)
        elif style == "uPlus":
            # No end mark: before a hex digit kept as written, six digits so it isn't read on
            after = s[i + 1] if i + 1 < len(s) else ""
            six = after != "" and kept(after) and after in string.hexdigits
            out.append("U+" + ((x4.replace("4", "6") if six else x4) % o))
        elif style == "html":
            out.append("&#x" + x % o + ";")
        else:
            lead = (BS if style == "backslash" else "%") + "u"
            if o < 0x10000:
                out.append(lead + x4 % o)
            else:
                v = o - 0x10000
                out.append(lead + x4 % (0xD800 + (v >> 10)) + lead + x4 % (0xDC00 + (v & 0x3FF)))
    text = "".join(out)
    if style == "html" and html.unescape(s) == s and all(html_plain(ord(c)) for c in s):
        check(html.unescape(text) == s, "html.unescape reads the references back")
    if every or reads_as_itself(style, data):
        check(unescape_unicode({"style": style}, text.encode("utf-8")) == data, "the escape reads back")
    return text.encode("utf-8")


UNI = {
    # \uXXXX, or JavaScript's code point form \u{X...} with 1 to 6 digits
    "backslash": re.compile(rb"\\u(" + HEX + rb"{4})|\\u\{(" + HEX + rb"{1,6})\}"),
    "percent": re.compile(rb"%u(" + HEX + rb"{4})"),
    "uPlus": re.compile(rb"U\+(" + HEX + rb"{4,6})"),
    "html": re.compile(rb"&#[xX](" + HEX + rb"+);|&#([0-9]+);"),
}


def unescape_unicode(p, data):
    style = p.get("style", "backslash")
    pairs = style in ("backslash", "percent")
    out, at, high = bytearray(), 0, None
    for m in UNI[style].finditer(data):
        raw = data[at:m.start()]
        if high and raw:
            if bad_lead(raw[0]):
                raise Refused("badUtf8", at)
            raise Refused("loneSurrogate", high[1])
        utf8(raw, at)
        out += raw
        at = m.end()
        brace = style == "backslash" and m.group(2) is not None
        hexd = m.group(2) if brace else m.group(1)
        dec = m.group(2) if style == "html" else None
        v = int(hexd, 16) if hexd is not None else int(dec)
        if v > MAXCP:
            raise Refused("pastMax", m.start())
        if brace:
            # A code point, never half of a pair; JavaScript's form read by the string oracle agrees
            if high:
                raise Refused("loneSurrogate", high[1])
            if 0xD800 <= v <= 0xDFFF:
                raise Refused("loneSurrogate", m.start())
            check(unescape_string({"style": "javascript"}, m.group()) == chr(v).encode("utf-8"),
                  "the string oracle reads the same code point as JavaScript")
            out += chr(v).encode("utf-8")
            continue
        if style == "html" and html_plain(v):
            check(html.unescape(m.group().decode()) == chr(v), "html.unescape agrees")
        if 0xD800 <= v <= 0xDFFF:
            if not pairs:
                raise Refused("loneSurrogate", m.start())
            if v < 0xDC00:
                if high:
                    raise Refused("loneSurrogate", high[1])
                high = (v, m.start())
                continue
            if not high:
                raise Refused("loneSurrogate", m.start())
            v = 0x10000 + ((high[0] - 0xD800) << 10) + (v - 0xDC00)
            high = None
        elif high:
            raise Refused("loneSurrogate", high[1])
        out += chr(v).encode("utf-8")
    raw = data[at:]
    if high and raw:
        if bad_lead(raw[0]):
            raise Refused("badUtf8", at)
        raise Refused("loneSurrogate", high[1])
    utf8(raw, at)
    if high:
        raise Refused("loneSurrogate", high[1])
    out += raw
    return bytes(out)


OPS = {
    "encode.charcode.encode": to_charcode,
    "encode.charcode.decode": from_charcode,
    "encode.string.escape": escape_string,
    "encode.string.unescape": unescape_string,
    "encode.unicode.escape": escape_unicode,
    "encode.unicode.unescape": unescape_unicode,
}


# ---- the cases ----------------------------------------------------------------------------------

# Real text: ASCII, Latin-1, the BMP (Greek, CJK, €) and past it (emoji)
SAMPLES = {
    "ASCII": "Hello, World!",
    "Latin-1": "café crème, naïve, Ærø",
    "Greek": "Οδυσσεύς",
    "CJK": "日本語のテキスト",
    "euro and BMP symbols": "€ 9,99 — ½ ✓",
    "emoji, past U+FFFF": "😀 👍🏽 🇬🇷",
    "mixed": "Zoë said “hi” 👋 at 5 €",
}
CONTROLS = "tab\there, line\nbreak, cr\rlf, bell\x07, nul\x00, esc\x1b, del\x7f, ff\x0c, vt\x0b, bs\x08"
QUOTE_TEXT = "He said \"it's\" and \\ left"
BIG = 1_100_000  # past 1 MiB: the store's chunks
MIX_FILE = "mixed-text.txt"


def mixed_text():
    """About 12 KB of real text in several scripts with controls, quotes and backslashes: units
    of several bytes split by the runner's 1-byte, 7-byte and 4 KiB pieces"""
    parts = list(SAMPLES.values()) + [CONTROLS, QUOTE_TEXT, "C:\\path\\to\\file.txt", "U+0041 &amp; %41"]
    out, i = [], 0
    while sum(len(x.encode()) for x in out) < 12000:
        out.append(parts[i % len(parts)])
        out.append("\n" if i % 3 == 2 else " ")
        i += 1
    return "".join(out).encode("utf-8")


def value_of(data):
    t = body_text(data)
    if t is not None and t.encode("utf-8") == data:
        return {"text": t}
    return {"hex": data.hex()}


class Cases:
    def __init__(self, op):
        self.op = op
        self.cases = []

    def add(self, name, params, data, gen=None, file=None, big=False):
        fn = OPS[self.op]
        case = {"name": name, "params": params}
        if gen:
            case["in"] = {"in": {"generate": gen}}
        elif file:
            case["in"] = {"in": {"file": file}}
        else:
            case["in"] = {"in": value_of(data)}
        try:
            out = fn(params, data)
            if big:
                case["out"] = {"out": {"sha256": hashlib.sha256(out).hexdigest()}}
            else:
                case["out"] = {"out": value_of(out)}
        except Refused as r:
            case["error"] = {"key": f"{self.op}.errors.{r.key}", "values": r.values}
        self.cases.append(case)
        return case

    def refuse(self, name, params, data, key, offset):
        case = self.add(name, params, data)
        got = case.get("error", {})
        check(got.get("key") == f"{self.op}.errors.{key}" and got["values"]["offset"] == str(offset),
              f"{self.op} / {name}: refused as {key} at {offset}, not {got or case['out']}")


def b(s):
    return s.encode("utf-8")


def charcode_cases(mixed):
    enc, dec = Cases("encode.charcode.encode"), Cases("encode.charcode.decode")
    for base in BASES:
        for delim in DELIMS:
            p = {"base": base, "delimiter": delim}
            for label in ("ASCII", "Latin-1", "emoji, past U+FFFF"):
                text = b(SAMPLES[label])
                c = enc.add(f"{label}, base {BASES[base]}, {delim}", p, text)
                dec.add(f"round trip: {label}, base {BASES[base]}, {delim}", p, value_bytes(c["out"]["out"]))
    p16 = {"base": "hex", "delimiter": "space"}
    enc.add("Hello", {}, b"Hello")
    enc.add("the first and last code points: U+0000 and U+10FFFF", {}, b"\x00\xf4\x8f\xbf\xbf")
    enc.add("U+10FFFF with no delimiter is the widest code, base 2", {"base": "bin", "delimiter": "none"},
            b"\xf4\x8f\xbf\xbf")
    enc.add("controls and white space are characters too", p16, b("a\tb\nc\r\x00 "))
    enc.add("an empty text", {}, b"")
    enc.add("12 KB of mixed text, base 16, across the runner's pieces", p16, mixed, file=MIX_FILE)
    enc.add("12 KB of mixed text, no delimiter, base 8", {"base": "oct", "delimiter": "none"}, mixed,
            file=MIX_FILE)
    enc.add("1.1 MB of words, base 10", {}, words(BIG, 31), gen={"pattern": "words", "size": BIG, "seed": 31},
            big=True)
    enc.refuse("a byte that isn't UTF-8", {}, b"ab\xffc", "badUtf8", 2)
    enc.refuse("a surrogate's bytes (CESU-8) aren't UTF-8", {}, b"x\xed\xa0\xbd\xed\xb8\x80", "badUtf8", 1)
    enc.refuse("a character cut short at the end", {}, b"caf\xc3", "badUtf8", 3)
    enc.refuse("an overlong form", {}, b"\xc0\xaf", "badUtf8", 0)

    dec.add("72 101 108 108 111 is Hello", {}, b"72 101 108 108 111")
    dec.add("runs of white space are one delimiter, and white space at the ends is skipped", {},
            b"  72\t\t101 \r\n108\n\n108   111 \n")
    dec.add("leading zeros, as many as written", {}, b"0000000000000000000000072 00101")
    dec.add("hex digits in either case", p16, b"1F600 1f44d 00e9 C9")
    dec.add("comma with spaces around the codes", {"base": "dec", "delimiter": "comma"}, b"72, 101 ,108,\t108 , 111")
    dec.add("semicolons across lines", {"base": "hex", "delimiter": "semicolon"}, b"48;\n65;\n6c")
    dec.add("line breaks, CRLF and LF, one after the last", {"base": "dec", "delimiter": "lineBreak"},
            b"72\r\n101\n 108 \r\n108\n111\n")
    dec.add("binary, no delimiter, two codes", {"base": "bin", "delimiter": "none"},
            b"000000000000001001000000000000000001101001")
    dec.add("an empty text", {}, b"")
    dec.add("only white space", {}, b" \n\t ")
    for name, p, data in [
        ("no delimiter: a line break at the end", {"base": "dec", "delimiter": "none"}, b"00000720000101\n"),
        ("no delimiter: CRLF and spaces at the end", {"base": "hex", "delimiter": "none"}, b"00004800006901f600  \r\n"),
        ("line break: two line breaks at the end", {"base": "dec", "delimiter": "lineBreak"}, b"72\n101\n\n"),
        ("line break: blank lines and spaces at the end", {"base": "dec", "delimiter": "lineBreak"},
         b"72\r\n101\r\n\r\n  \t\n"),
        ("comma: a line break at the end", {"base": "dec", "delimiter": "comma"}, b"72, 101, 108\r\n"),
        ("semicolon: spaces at the end", {"base": "hex", "delimiter": "semicolon"}, b"48;65   "),
        ("space: a tab and a line break at the end", {}, b"72 101\t\n"),
        ("no delimiter: only a line break", {"base": "dec", "delimiter": "none"}, b"\n"),
    ]:
        dec.add(f"white space at the end is ignored, {name}", p, data)
    dec.add("U+0000 and U+10FFFF", p16, b"0 10ffff")
    dec.add("U+D7FF and U+E000, either side of the surrogates", p16, b"d7ff e000")
    for name, p, data, key, at in [
        ("a digit not in base 8", {"base": "oct", "delimiter": "space"}, b"110 101 18", "badDigit", 9),
        ("a digit not in base 2", {"base": "bin", "delimiter": "space"}, b"1001 1021", "badDigit", 7),
        ("a hex digit in base 10", {}, b"72 1e1", "badDigit", 4),
        ("a 0x prefix isn't read", p16, b"0x48", "badDigit", 1),
        ("a minus sign", {}, b"72 -1", "badDigit", 3),
        ("a non-ASCII digit", {}, b("72 \u0661\u0660"), "badDigit", 3),
        ("a comma when the delimiter is Space", {}, b"72,101", "badDigit", 2),
        ("past U+10FFFF", {}, b"72 1114112", "pastMax", 3),
        ("past U+10FFFF by far, with many digits", p16, b"48 " + b"f" * 40, "pastMax", 3),
        ("a high surrogate", p16, b"48 d83d de00", "surrogate", 3),
        ("a low surrogate", {}, b"57344 56320", "surrogate", 6),
        ("two commas with nothing between", {"base": "dec", "delimiter": "comma"}, b"72,,101", "emptyCode", 3),
        ("a comma at the start", {"base": "dec", "delimiter": "comma"}, b",72", "emptyCode", 0),
        ("a comma at the end", {"base": "dec", "delimiter": "comma"}, b"72,101,", "emptyCode", 7),
        ("only white space between two semicolons", {"base": "dec", "delimiter": "semicolon"}, b"72; ;101",
         "emptyCode", 4),
        ("an empty line", {"base": "dec", "delimiter": "lineBreak"}, b"72\n\n101", "emptyCode", 3),
        ("a comma at the end, a line break after it", {"base": "dec", "delimiter": "comma"}, b"72,101,\n",
         "emptyCode", 8),
        ("no delimiter: white space inside the codes", {"base": "dec", "delimiter": "none"},
         b"0000072\n0000101\n", "badDigit", 7),
        ("two codes with only a space between, comma delimited", {"base": "dec", "delimiter": "comma"},
         b"72,101 108", "noDelimiter", 7),
        ("no delimiter: the last code cut short", {"base": "dec", "delimiter": "none"}, b"000007200001",
         "cutShort", 7),
        ("no delimiter: a space isn't a digit", {"base": "hex", "delimiter": "none"}, b"000048 000065",
         "badDigit", 6),
    ]:
        dec.refuse(name, p, data, key, at)
    dec.add("12 KB of mixed text's codes, base 16", p16, to_charcode(p16, mixed))
    unit = "72 101 108 108 111 128512\n"
    big = repeat(unit, BIG // len(unit) * len(unit))
    dec.add("1.1 MB of codes, base 10", {}, big,
            gen={"pattern": "repeat", "text": unit, "size": len(big)}, big=True)
    return enc, dec


def value_bytes(v):
    return v["text"].encode("utf-8") if "text" in v else bytes.fromhex(v["hex"])


def string_cases(mixed):
    esc, une = Cases("encode.string.escape"), Cases("encode.string.unescape")
    texts = dict(SAMPLES)
    texts["controls"] = CONTROLS
    texts["quotes and a backslash"] = QUOTE_TEXT
    texts["a Windows path"] = "C:\\Users\\me\\file.txt"
    texts["U+2028 and U+2029 (line and paragraph separators)"] = "a\u2028b\u2029c"
    texts["C1 controls (U+0085, U+009F)"] = "a\u0085b\u009fc"
    texts["hex digits after a non-ASCII character"] = "é1 éa ÿF Ā0"
    for style in ("json", "javascript", "c", "python"):
        for what in ("needed", "nonAscii"):
            for quote in (("double", "single") if style != "json" else ("double",)):
                p = {"style": style, "what": what}
                if style != "json":
                    p["quote"] = quote
                for label, text in texts.items():
                    c = esc.add(f"{style}, {what}, {quote} quote: {label}", p, b(text))
                    if "out" in c:
                        une.add(f"round trip: {style}, {what}, {quote} quote: {label}", {"style": style},
                                value_bytes(c["out"]["out"]))
        p = {"style": style, "what": "nonAscii"}
        esc.add(f"{style}, Non-ASCII too: 12 KB of mixed text", p, mixed, file=MIX_FILE)
        out = escape_string(p, mixed)
        une.add(f"round trip: {style}: 12 KB of mixed text, escaped", {"style": style}, out)
        esc.add(f"{style}: 1.1 MB of words", {"style": style}, words(BIG, 40),
                gen={"pattern": "words", "size": BIG, "seed": 40}, big=True)
    # C on bytes: any bytes, never refused
    for what in ("needed", "nonAscii"):
        p = {"style": "c", "what": what}
        c = esc.add(f"c, {what}: bytes that aren't UTF-8", p, b"\xff\xfe\x00A\x80z")
        une.add(f"round trip: c, {what}: bytes that aren't UTF-8", {"style": "c"}, value_bytes(c["out"]["out"]))
    esc.add("c: a hex digit after \\xff is written in octal", {"style": "c", "what": "nonAscii"}, b"\xffabc")
    esc.add("c: an F after \\x7f, a 9 after a tab", {"style": "c"}, b"\x7fF\t9")
    for what in ("needed", "nonAscii"):
        c = esc.add(f"c, {what}: a ? after a ? (a trigraph's start)", {"style": "c", "what": what},
                    b"What??! Really??? ??=")
        une.add(f"round trip: c, {what}: a ? after a ?", {"style": "c"}, value_bytes(c["out"]["out"]))
    for style in ("json", "javascript", "python"):
        esc.refuse(f"{style}: a byte that isn't UTF-8", {"style": style}, b"ok \xc3\x28", "badUtf8", 3)
        esc.refuse(f"{style}: a character cut short at the end", {"style": style}, b"ok \xf0\x9f\x98", "badUtf8", 3)

    J, JS, C, PY = ({"style": s} for s in ("json", "javascript", "c", "python"))
    for name, p, body in [
        ("json: every escape", J, b'\\" \\\\ \\/ \\b \\f \\n \\r \\t \\u00e9 \\u20AC \\ud83d\\ude00'),
        ("json: a line break and an emoji", J, b"Hi\\nthere \\ud83d\\ude00"),
        ("json: raw text is kept, a raw line break too", J, b("caf\u00e9\n\u2603 \\u0041")),
        ("json: a raw tab and an unescaped quote are kept, as a log line has them", J,
         b'level=warn\tmsg="disk \\u00e9 full"\\n'),
        ("javascript: a raw tab, line break and quote are kept", JS, b'a\tb\n"c" \\x41'),
        ("json: \\u0000", J, b"a\\u0000b"),
        ("javascript: every escape", JS,
         b"\\' \\\" \\\\ \\b \\f \\n \\r \\t \\v \\0 \\x41 \\u00e9 \\u{1F600} \\u{0000041} \\uD83D\\uDE00"),
        ("javascript: \\0 then a letter", JS, b"\\0a"),
        ("javascript: a backslash before any other character is that character", JS, b("\\q\\%\\ \\é")),
        ("javascript: line continuations: LF, CR, CRLF, U+2028, U+2029", JS,
         b("a\\\nb\\\rc\\\r\nd\\\u2028e\\\u2029f")),
        ("javascript: a pair from \\u{...} escapes", JS, b"\\u{D83D}\\u{DE00}"),
        ("c: every simple escape", C, b"\\' \\\" \\? \\\\ \\a \\b \\f \\n \\r \\t \\v"),
        ("c: octal, one to three digits", C, b"\\0\\7\\101\\1012\\377"),
        ("c: \\x takes every hex digit", C, b"\\x41\\x000041\\xff\\x9z"),
        ("c: \\u and \\U as UTF-8", C, b"\\u00e9\\U0001F600\\u0024\\u0040\\u0060"),
        ("c: raw bytes are kept", C, b"\xff\xfe\\n"),
        ("c: a backslash before a line break (line splicing)", C, b"a\\\nb\\\r\nc"),
        ("python: every escape", PY,
         b"\\\\ \\' \\\" \\a \\b \\f \\n \\r \\t \\v \\0 \\101 \\x41 \\u00e9 \\U0001F600"),
        ("python: octal \\377 is U+00FF", PY, b"\\377\\1234"),
        ("python: line continuations", PY, b"a\\\nb\\\r\nc\\\rd"),
    ]:
        une.add(name, p, body)
    for name, p, body, key, at in [
        ("json: \\q isn't an escape", J, b"ab\\q", "unknownEscape", 2),
        ("json: \\x isn't an escape", J, b"\\x41", "unknownEscape", 0),
        ("json: \\' isn't an escape", J, b"it\\'s", "unknownEscape", 2),
        ("json: \\v isn't an escape", J, b"\\v", "unknownEscape", 0),
        ("json: a backslash before a line break", J, b"a\\\nb", "unknownEscape", 1),
        ("json: \\u12, cut short", J, b"x\\u12", "cutShort", 1),
        ("json: \\u12 then a letter that isn't hex", J, b"\\u12zz", "cutShort", 0),
        ("json: a backslash at the end", J, b"abc\\", "cutShort", 3),
        ("json: a lone high surrogate", J, b"a\\ud83d b", "loneSurrogate", 1),
        ("json: a lone high surrogate at the end", J, b"\\ud83d", "loneSurrogate", 0),
        ("json: a lone low surrogate", J, b"a\\ude00", "loneSurrogate", 1),
        ("json: two high surrogates", J, b"\\ud83d\\ud83d\\ude00", "loneSurrogate", 0),
        ("json: a high surrogate then another escape", J, b"\\ud83d\\n", "loneSurrogate", 0),
        ("json: bytes that aren't UTF-8", J, b"ok \xff", "badUtf8", 3),
        ("json: a non-ASCII character after a backslash", J, b("\\é"), "unknownEscape", 0),
        ("javascript: \\x4 at the end", JS, b"ab\\x4", "cutShort", 2),
        ("javascript: \\u12z", JS, b"\\u12z", "cutShort", 0),
        ("javascript: \\u{} has no digits", JS, b"\\u{}", "cutShort", 0),
        ("javascript: \\u{41 isn't closed", JS, b"x\\u{41", "cutShort", 1),
        ("javascript: \\u{110000} is past U+10FFFF", JS, b"\\u{110000}", "pastMax", 0),
        ("javascript: \\1 is a legacy octal escape", JS, b"a\\1", "legacyOctal", 1),
        ("javascript: \\8 isn't in strict mode", JS, b"\\8", "legacyOctal", 0),
        ("javascript: \\0 before a digit", JS, b"\\07", "legacyOctal", 0),
        ("javascript: a lone surrogate", JS, b"\\uD83Dx", "loneSurrogate", 0),
        ("javascript: a lone low surrogate in braces", JS, b"\\u{DE00}", "loneSurrogate", 0),
        ("javascript: a high surrogate before an escaped non-ASCII character", JS, b("\\uD83D\\é"),
         "loneSurrogate", 0),
        ("c: \\q isn't an escape", C, b"\\q", "unknownEscape", 0),
        ("c: \\x with no digit", C, b"a\\xg", "cutShort", 1),
        ("c: \\x at the end", C, b"a\\x", "cutShort", 1),
        ("c: \\x100 is past a byte", C, b"\\x100", "hexRange", 0),
        ("c: \\400 is past a byte", C, b"\\400", "octalRange", 0),
        ("c: \\u0041 names a character C11 doesn't allow", C, b"\\u0041", "cUniversal", 0),
        ("c: \\ud800 names a surrogate", C, b"\\ud800", "cUniversal", 0),
        ("c: \\U00110000 is past U+10FFFF", C, b"\\U00110000", "pastMax", 0),
        ("c: \\u12 cut short", C, b"\\u12", "cutShort", 0),
        ("c: a backslash before a byte that isn't ASCII", C, b"\\\xff", "unknownEscape", 0),
        ("python: \\q isn't an escape", PY, b"\\q", "unknownEscape", 0),
        ("python: \\x4 at the end", PY, b"\\x4", "cutShort", 0),
        ("python: \\u12", PY, b"\\u12", "cutShort", 0),
        ("python: \\U0001F60 cut short", PY, b"\\U0001F60x", "cutShort", 0),
        ("python: \\U00110000 is past U+10FFFF", PY, b"\\U00110000", "pastMax", 0),
        ("python: \\400 is past \\377", PY, b"\\400", "octalRange", 0),
        ("python: \\N{name} isn't read", PY, b"caf\\N{LATIN SMALL LETTER E WITH ACUTE}", "pythonName", 3),
        ("python: a surrogate", PY, b"\\ud83d\\ude00", "pythonSurrogate", 0),
        ("python: bytes that aren't UTF-8", PY, b"\xe2\x82", "badUtf8", 0),
    ]:
        une.refuse(name, p, body, key, at)
    big = repeat("\\u00e9\\ud83d\\ude00 \\x41\\n", 1_100_000 // 23 * 23)
    une.add("javascript: 1.1 MB of escapes", JS, big,
            gen={"pattern": "repeat", "text": "\\u00e9\\ud83d\\ude00 \\x41\\n", "size": len(big)}, big=True)
    big = repeat("\\u00e9\\ud83d\\ude00 \\n", 1_100_000 // 19 * 19)
    une.add("json: 1.1 MB of escapes", J, big,
            gen={"pattern": "repeat", "text": "\\u00e9\\ud83d\\ude00 \\n", "size": len(big)}, big=True)
    return esc, une


def unicode_cases(mixed):
    esc, une = Cases("encode.unicode.escape"), Cases("encode.unicode.unescape")
    texts = dict(SAMPLES)
    texts["é"] = "é"
    texts["a character before hex digits"] = "é1F café"
    texts["U+0000 to U+001F and U+007F"] = "a\x00\x1f\x7fb"
    texts["the last code point, U+10FFFF"] = "\U0010ffff"
    texts["escape-like text"] = "\\u12z U+12 %u &#x; &amp;"
    texts["r\u00e9alit\u00e9, a hex letter after an escape"] = "r\u00e9alit\u00e9"
    texts["\u00e91, a digit after an escape"] = "\u00e91"
    texts["\U0001f600A, a hex letter after a character past U+FFFF"] = "\U0001f600A"
    for style in ("backslash", "uPlus", "percent", "html"):
        for what in ("nonAscii", "everything"):
            for lower in (False, True):
                p = {"style": style, "what": what, "lowerCase": lower}
                for label, text in texts.items():
                    c = esc.add(f"{style}, {what}{', lower case' if lower else ''}: {label}", p, b(text))
                    if what == "everything" or reads_as_itself(style, b(text)):
                        une.add(f"round trip: {style}, {what}{', lower case' if lower else ''}: {label}",
                                {"style": style}, value_bytes(c["out"]["out"]))
        esc.add(f"{style}: 12 KB of mixed text", {"style": style}, mixed, file=MIX_FILE)
        esc.add(f"{style}, everything: 1.1 MB of words", {"style": style, "what": "everything"}, words(BIG, 50),
                gen={"pattern": "words", "size": BIG, "seed": 50}, big=True)
        esc.refuse(f"{style}: bytes that aren't UTF-8", {"style": style}, b"ab\x80", "badUtf8", 2)
    B, P, U, H = ({"style": s} for s in ("backslash", "percent", "uPlus", "html"))
    for name, p, body in [
        ("\\u: café 😀", B, b"caf\\u00E9 \\uD83D\\uDE00"),
        ("\\u: lower-case hex", B, b"\\u00e9\\ud83d\\ude00"),
        ("\\u: a form that doesn't match stays", B, b"\\u12z \\u \\x41 \\\\u0041 \\U00E9"),
        ("\\u: text with no escapes", B, b("café 😀")),
        ("\\u: the code point form, past U+FFFF", B, b"\\u{1F302} umbrella"),
        ("\\u: the code point form, two digits", B, b"caf\\u{e9}"),
        ("\\u: the code point form, six digits", B, b"caf\\u{0000E9}"),
        ("\\u: the code point form beside \\uXXXX and a pair", B, b"\\u{1F600}\\u00E9\\uD83D\\uDE00"),
        ("\\u: the code point form cut short stays", B, b"\\u{12 and \\u{} and \\u{1F3O2}"),
        ("\\u: the code point form with seven digits stays", B, b"\\u{01F3020}"),
        ("%u: café 😀", P, b"caf%u00E9 %uD83D%uDE00"),
        ("%u: percent-encoding stays", P, b"%41%u00E9%2"),
        ("U+: four, five and six digits", U, b"U+00E9 U+1F600 U+10FFFF"),
        ("U+: as many digits as there are, up to six", U, b"U+0041BC U+00E9A"),
        ("U+: fewer than four digits stays", U, b"U+12 U+ u+00E9"),
        ("HTML/XML: hex and decimal references", H, b"caf&#xE9; &#233; &#x1F600; &#128512;"),
        ("HTML/XML: &#X, lower-case hex, leading zeros", H, b"&#X41;&#xe9;&#x0000041;&#00065;"),
        ("HTML/XML: named references and references without ; stay", H, b"&amp; &#65 &#x41 &#; &#x;"),
        ("HTML/XML: &#x80; is U+0080, as XML reads it", H, b"&#x80;&#128;"),
        ("HTML/XML: &#0; is U+0000", H, b"a&#0;b"),
    ]:
        une.add(name, p, body)
    for name, p, body, key, at in [
        ("\\u: a lone high surrogate", B, b"x\\uD83D y", "loneSurrogate", 1),
        ("\\u: a lone high surrogate at the end", B, b"\\uD83D", "loneSurrogate", 0),
        ("\\u: a lone low surrogate", B, b"\\uDE00", "loneSurrogate", 0),
        ("\\u: a high surrogate before a form that doesn't match", B, b"\\uD83D\\u12z", "loneSurrogate", 0),
        ("%u: a lone surrogate", P, b"%uD83D%u0041", "loneSurrogate", 0),
        ("U+: a surrogate", U, b"ok U+D800", "loneSurrogate", 3),
        ("U+: past U+10FFFF", U, b"U+110000", "pastMax", 0),
        ("HTML/XML: past U+10FFFF", H, b"x&#x110000;", "pastMax", 1),
        ("HTML/XML: a decimal reference past U+10FFFF, many digits", H, b"&#99999999999999999999;", "pastMax", 0),
        ("HTML/XML: a surrogate", H, b"&#xD83D;&#xDE00;", "loneSurrogate", 0),
        ("\\u: bytes that aren't UTF-8", B, b"\\u0041\xc3", "badUtf8", 6),
        ("\\u: the code point form past U+10FFFF", B, b"ok \\u{110000}", "pastMax", 3),
        ("\\u: a surrogate in the code point form", B, b"ok \\u{D800}", "loneSurrogate", 3),
        ("\\u: a high surrogate before the code point form", B, b"\\uD83D\\u{DE00}", "loneSurrogate", 0),
    ]:
        une.refuse(name, p, body, key, at)
    big = repeat("caf\\u00E9 \\uD83D\\uDE00 \\u12z\n", 1_100_000 // 28 * 28)
    une.add("\\u: 1.1 MB of text with escapes", B, big,
            gen={"pattern": "repeat", "text": "caf\\u00E9 \\uD83D\\uDE00 \\u12z\n", "size": len(big)}, big=True)
    return esc, une


SOURCES = {
    "encode.charcode.encode": "Made: the text's code points by Python's format() in the base, zero-filled to "
    "U+10FFFF's width with no delimiter, each read back with int(code, base); the refusals are UTF-8's "
    "(the Encoding Standard's decoder, as Python's names the first bad byte)",
    "encode.charcode.decode": "Made: the codes cut out by the delimiter's rule, each read with int(code, base) "
    "and written with chr(); the round trips are To Charcode's outputs read back; the refusals by "
    "the oracle's reading of the rule",
    "encode.string.escape": "Made from RFC 8259 7, ECMA-262 12.9.4, C11 6.4.4.4 and Python's str "
    "literal: JSON by json.dumps (ensure_ascii for Non-ASCII too); Python by the oracle's escape, "
    "read back by ast.literal_eval and equal to ascii()/repr() where they choose the same quote; "
    "JavaScript and C by the oracle's escape, read back by its unescape",
    "encode.string.unescape": "Made from RFC 8259 7, ECMA-262 12.9.4 (strict mode), C11 6.4.4.4 and "
    "6.4.3, and Python's str literal: the oracle's scanner per style; JSON's texts also json.loads' "
    "and Python's ast.literal_eval's (warnings as errors), their refusals refused there too "
    "(\\N{name} excepted); the round trips are Escape string's outputs read back",
    "encode.unicode.escape": "Made: the oracle's escape per style (\\uXXXX and %uXXXX with surrogate "
    "pairs, U+ with 4 to 6 digits, HTML/XML's &#x...;), read back by its unescape; HTML/XML's also "
    "by html.unescape",
    "encode.unicode.unescape": "Made: the oracle's reading per style; HTML/XML's numeric references "
    "also by html.unescape where HTML and XML agree (XML 1.0 4.1's code point elsewhere); the round "
    "trips are Escape Unicode's outputs read back",
}


def all_cases():
    mixed = mixed_text()
    groups = []
    groups += charcode_cases(mixed)
    groups += string_cases(mixed)
    groups += unicode_cases(mixed)
    return mixed, groups


def vectors_doc(c):
    names = [x["name"] for x in c.cases]
    check(len(names) == len(set(names)), f"{c.op}: case names once each")
    return {"source": SOURCES[c.op], "made": True, "cases": c.cases}


# ---- the examples -------------------------------------------------------------------------------


def run_example(ex):
    """Each step's expected value, from the example's graph: an input, then ops in a line"""
    nodes, wires = ex["graph"]["nodes"], ex["graph"]["wires"]
    src = {w["to"].split(".")[0]: w["from"].split(".")[0] for w in ex["graph"]["wires"]}
    cache = {}

    def val(n):
        if n in cache:
            return cache[n]
        node = nodes[n]
        if node["type"] == "input":
            v = node["value"]
            got = value_bytes(v) if ("text" in v or "hex" in v) else None
        else:
            got = OPS[node["op"]](node.get("params", {}), val(src[n]))
        cache[n] = got
        return got

    bad = []
    for st in ex["steps"]:
        n = st["request"]["node"]
        want = st["expect"]
        try:
            got = val(n)
        except Refused as r:
            if want.get("error") != f"{nodes[n]['op']}.errors.{r.key}" or want.get("errorValues") != r.values:
                bad.append(f"{st['name']}: refused {r.key} {r.values}")
            continue
        if "out" not in want or value_bytes(want["out"]) != got:
            bad.append(f"{st['name']}: {got[:60]!r}")
    del wires
    return bad


def check_examples():
    ok = True
    for op, folder in FOLDERS.items():
        path = os.path.join(ENC, folder, "examples.json")
        if not os.path.exists(path):
            print("escapes-oracle: no", os.path.relpath(path, REPO))
            ok = False
            continue
        for ex in json.load(open(path, encoding="utf-8"))["examples"]:
            for b_ in run_example(ex):
                print(f"DIFFERENT example {op}/{ex['id']}: {b_}")
                ok = False
    return ok


def main():
    args = sys.argv[1:]
    write = "--write" in args
    mixed, groups = all_cases()
    bad = False
    files = [(os.path.join(ENC, FOLDERS[c.op], "vectors", "made.json"), vectors_doc(c)) for c in groups]
    inputs = [(os.path.join(ENC, FOLDERS[c.op], "vectors", MIX_FILE), mixed)
              for c in groups if any(x["in"]["in"].get("file") == MIX_FILE for x in c.cases)]
    for path, data in inputs:
        have = open(path, "rb").read() if os.path.exists(path) else None
        if write and have != data:
            with open(path, "wb") as f:
                f.write(data)
            print("wrote", os.path.relpath(path, REPO))
        elif have != data:
            print("DIFFERENT:", os.path.relpath(path, REPO), "isn't what escapes-oracle.py makes (--write)")
            bad = True
    for path, doc in files:
        want = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
        if write:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(want)
            print("wrote", os.path.relpath(path, REPO), len(doc["cases"]), "cases")
            continue
        have = open(path, encoding="utf-8").read() if os.path.exists(path) else ""
        if have != want:
            print("DIFFERENT:", os.path.relpath(path, REPO), "isn't what escapes-oracle.py makes (--write)")
            bad = True
        else:
            print("escapes-oracle:", os.path.relpath(path, REPO), len(doc["cases"]), "cases, 0 different")
    if "--check" in args:
        if check_examples():
            print("escapes-oracle: the examples' results are the oracle's")
        else:
            bad = True
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
