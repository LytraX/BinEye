#!/usr/bin/env python3
"""Filter bytes', Remove ANSI's, Change IP format's and MIME header decode's expected outputs,
outside the engine (the standard library only).

    python -I -B scripts/bitsmixer/filter-ansi-ip-mime-oracle.py [--write] [--check]

This script holds every vector case's parameters and input, and works out each expected output
(or refusal, with its key and the byte offset it names) here, never from the engine:

**Filter bytes** (bytes.filter.filter): each byte tested against the class, kept or removed by a
comprehension over the bytes.

**Remove ANSI** (text.ansi.remove): a scanner of its own, a sequence at a time, written from the
standards' grammar: ECMA-48 (5th edition, 1991) 5.4 for control sequences (CSI, parameter bytes
03/00-03/15, intermediate bytes 02/00-02/15, a final byte 04/00-07/14), 5.6 for control strings
(OSC, DCS, SOS, PM, APC up to ST; BEL also ends an OSC, as xterm reads it), and ECMA-35 (6th
edition, 1994) clause 13 with ECMA-48 5.3 for every other escape sequence (ESC, intermediate bytes,
a final byte 03/00-07/14). A byte the grammar has no room for ends the sequence before it. Every
case is also read by a second, separate reading: one regular expression per kind of sequence,
written here from the same grammar; both readings must agree.

**Change IP format** (text.ip.convert): the lines cut at LF (a CR before it is part of the break),
the address between the spaces and tabs, its form by the C convention (Detect), its value by
Python's ipaddress.IPv4Address (dotted) or int(..., base) (the others), and the refusals by this
script's own reading of the forms. Every dotted address this script accepts, ipaddress accepts, and
every one it refuses, ipaddress refuses too.

**MIME header decode** (encode.mime.decode): RFC 2047's words found by one regular expression of
the section 2 grammar, the white space between two words (section 6.2) by another, B by
base64.b64decode(validate=True) after this script's padding rules (RFC 2045 6.8), Q by this
script's reading of section 4.2, and each run of words with one charset decoded with Python's
incremental decoder for the encoding the charset name means. The names are the engine's table
(src-shared/cpp/bineye/text/charset_names.cpp), read as browsers read them (WHATWG), checked here
name by name against Python's own codec lookup: each one Python knows must mean the same codec, or
the one WHATWG gives the label where Python's differs (WHATWG_READS: ISO-8859-1, latin1 and
US-ASCII as cp1252, TIS-620 and ISO-8859-11 as cp874, ISO-8859-9 as cp1254, UTF-16 as UTF-16LE,
gb2312 as GBK, big5 as Big5-HKSCS, shift_jis as windows-31j, euc-kr as windows-949).
Every case Python's email.header reads under the same rules is also read by
str(make_header(decode_header(...))) and must agree. Python reads more than the rules, and those
cases aren't compared there:
- a charset or encoded text with any byte but "?" (spaces, especials, an empty text);
- B with its padding missing (it adds it), or with characters outside the alphabet (it skips them);
- Q with a "=" not followed by two hex digits (it keeps it as written);
- RFC 2231's *language after the charset (it takes it as part of the name);
- a word with text or another word right next to it (it puts a space between them);
- white space at a line's start (it drops it), line breaks outside two words' gap (it unfolds them);
- words in a row with one encoding under two names (it joins words by the name as written);
- us-ascii words (it spaces them as plain text);
- words whose name WHATWG reads as another encoding than Python does (ISO-8859-1 among them).

Without --write the vectors files must equal what this script makes; --write writes them.
--check also checks the four ops' examples (examples.json): each step's expected text or bytes
must be what this script makes of its graph.
"""
import base64
import binascii
import codecs
import email.header
import hashlib
import ipaddress
import json
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OPS_DIR = os.path.join(REPO, "src-shared", "ops")
FOLDERS = {
    "bytes.filter.filter": os.path.join("bytes", "filter"),
    "text.ansi.remove": os.path.join("text", "ansi-remove"),
    "text.ip.convert": os.path.join("text", "ip-convert"),
    "encode.mime.decode": os.path.join("encode", "mime-decode"),
}
CHARSET_NAMES = os.path.join(REPO, "src-shared", "cpp", "bineye", "text", "charset_names.cpp")
MASK = (1 << 64) - 1
BIG = 1_100_017  # past 1 MiB, so the runner's store holds the input in several chunks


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
    if g["pattern"] == "random":
        return random_bytes(g["size"], g.get("seed", 0))
    if g["pattern"] == "words":
        return words(g["size"], g.get("seed", 0))
    if g["pattern"] == "repeat":
        return repeat(g["text"], g["size"])
    raise ValueError(g["pattern"])


# ---- Filter bytes -------------------------------------------------------------------------------


CLASSES = {
    "whiteSpace": set(b" \t\n\v\f\r"),
    "nul": {0},
    "controls": set(range(0x20)) | {0x7F},
    "nonAscii": set(range(0x80, 0x100)),
}


def filter_bytes(p, data):
    what = p.get("what", "whiteSpace")
    cls = set(bytes.fromhex(p.get("bytes", {}).get("hex", ""))) if what == "these" else CLASSES[what]
    keep = p.get("mode", "remove") == "keep"
    return bytes(b for b in data if (b in cls) == keep)


# ---- Remove ANSI --------------------------------------------------------------------------------

ESC, BEL = 0x1B, 0x07
STRING_OPENERS = {0x5D: "OSC", 0x50: "DCS", 0x58: "SOS", 0x5E: "PM", 0x5F: "APC"}


def sequence_end(d, i):
    """The end of the sequence whose ESC is at i: the index of the first byte that isn't part of
    it (the input's end when the input ends inside it)"""
    n = len(d)
    j = i + 1
    if j == n:
        return n
    c = d[j]
    if c == 0x5B:
        # ECMA-48 5.4: CSI P...P I...I F
        j += 1
        while j < n and 0x30 <= d[j] <= 0x3F:
            j += 1
        while j < n and 0x20 <= d[j] <= 0x2F:
            j += 1
        if j < n and 0x40 <= d[j] <= 0x7E:
            j += 1
        return j
    if c in STRING_OPENERS:
        # ECMA-48 5.6: the opening delimiter, the string, ST (ESC 05/12); BEL ends an OSC too.
        # An ESC that isn't ST's ends the string and starts the next sequence
        osc = c == 0x5D
        j += 1
        while j < n:
            if d[j] == BEL and osc:
                return j + 1
            if d[j] == ESC:
                if j + 1 == n:
                    return n
                return j + 2 if d[j + 1] == 0x5C else j
            j += 1
        return n
    # ECMA-35 13.1: ESC I...I F, F 03/00 to 07/14 (ECMA-48 5.3's Fe, Fp and Fs all among them)
    while j < n and 0x20 <= d[j] <= 0x2F:
        j += 1
    if j < n and 0x30 <= d[j] <= 0x7E:
        j += 1
    return j


def remove_ansi(p, data):
    del p
    out = bytearray()
    i = 0
    while i < len(data):
        if data[i] == ESC:
            i = sequence_end(data, i)
        else:
            out.append(data[i])
            i += 1
    return bytes(out)


# The second reading: one expression per kind, tried in this order at each ESC
ANSI_GRAMMAR = re.compile(
    rb"\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]?"  # CSI
    rb"|\x1b\][^\x1b\x07]*(?:\x07|\x1b\\|\x1b\Z)?"  # OSC
    rb"|\x1b[PX^_][^\x1b]*(?:\x1b\\|\x1b\Z)?"  # DCS, SOS, PM, APC
    rb"|\x1b[\x20-\x2f]*[\x30-\x7e]?"  # the others, and a lone ESC
)


def remove_ansi_grammar(data):
    return ANSI_GRAMMAR.sub(b"", data)


# ---- Change IP format ---------------------------------------------------------------------------

IP_MAX = 0xFFFFFFFF
BASES = {"decimal": 10, "hex": 16, "octal": 8}


def detect_form(tok):
    if b"." in tok:
        return "dotted"
    if tok[:2] in (b"0x", b"0X"):
        return "hex"
    if tok[:1] == b"0":
        return "octal"
    return "decimal"


def dotted_value(tok, at):
    """The address's value, or the first refusal in the byte order"""
    start = 0
    parts = 1
    for k, c in enumerate(tok):
        if c == 0x2E:
            if k == start:
                raise Refused("noDigits", at + k)
            parts += 1
            if parts == 5:
                raise Refused("tooManyParts", at + k)
            start = k + 1
        elif 0x30 <= c <= 0x39:
            if k == start + 1 and tok[start] == 0x30:
                raise Refused("leadingZero", at + start)
            if int(tok[start:k + 1]) > 255:
                raise Refused("partPast255", at + k)
        else:
            raise Refused("notDigit", at + k, form="dotted")
    if start == len(tok):
        raise Refused("noDigits", at + len(tok))
    if parts < 4:
        raise Refused("tooFewParts", at + len(tok), parts=parts)
    return int(ipaddress.IPv4Address(tok.decode("ascii")))


def number_value(tok, at, form):
    base = BASES[form]
    k0 = 2 if form == "hex" and tok[:2] in (b"0x", b"0X") else 0
    digits = "0123456789abcdefABCDEF"[: base if base <= 10 else 22]
    for k in range(k0, len(tok)):
        if chr(tok[k]) not in digits:
            # A hex letter read as decimal: hex written without 0x, its own refusal
            if form == "decimal" and chr(tok[k]) in "abcdefABCDEF":
                raise Refused("hexWithout0x", at + k)
            raise Refused("notDigit", at + k, form=form)
        if int(tok[k0:k + 1], base) > IP_MAX:
            raise Refused("pastMax", at + k)
    if len(tok) == k0:
        raise Refused("noDigits", at + len(tok))
    return int(tok[k0:], base)


def ip_text(v, to):
    if to == "dotted":
        return str(ipaddress.IPv4Address(v)).encode()
    if to == "decimal":
        return str(v).encode()
    if to == "hex":
        return b"0x%08x" % v
    return b"0" + (b"%o" % v if v else b"")


def ip_line(line, at, frm, to):
    sp = b" \t"
    s = 0
    while s < len(line) and line[s] in sp:
        s += 1
    if s == len(line):
        return b""
    e = s
    while e < len(line) and line[e] not in sp:
        e += 1
    tok = line[s:e]
    form = detect_form(tok) if frm == "detect" else frm
    if form == "dotted":
        try:
            v = dotted_value(tok, at + s)
        except Refused:
            # ipaddress refuses it too
            try:
                ipaddress.IPv4Address(tok.decode("latin-1"))
                ok = True
            except ValueError:
                ok = False
            check(not ok, f"ipaddress reads {tok!r}, which this script refuses")
            raise
    else:
        v = number_value(tok, at + s, form)
    for k in range(e, len(line)):
        if line[k] not in sp:
            raise Refused("moreOnLine", at + k)
    return ip_text(v, to)


def change_ip(p, data):
    frm, to = p.get("from", "detect"), p.get("to", "dotted")
    out = bytearray()
    pos = 0
    while pos <= len(data):
        lf = data.find(b"\n", pos)
        if lf < 0:
            out += ip_line(data[pos:], pos, frm, to)
            break
        line, brk = data[pos:lf], b"\n"
        if line.endswith(b"\r"):
            line, brk = line[:-1], b"\r\n"
        out += ip_line(line, pos, frm, to) + brk
        pos = lf + 1
    return bytes(out)


# ---- MIME header decode -------------------------------------------------------------------------

# RFC 2047 section 2: "=?" charset "?" encoding "?" encoded-text "?="; the charset a token (no
# space, controls or especials, but ".": glibc's tools write ANSI_X3.4-1968), the text printable
# ASCII but "?" and space
WORD = re.compile(rb'=\?([^\x00-\x20\x7f-\xff()<>@,;:"/\[\]?=]+)\?([BbQq])\?([\x21-\x3e\x40-\x7e]+)\?=')
# Section 6.2's linear-white-space between two words: spaces and tabs, a line break only before one
GAP = re.compile(rb"(?:[ \t]|\r?\n[ \t])*")

# Python's codec for each encoding of the engine's table (its id in encodings.json)
CODEC = {
    "utf-8": "utf-8",
    "utf-16le": "utf-16-le",
    "utf-16be": "utf-16-be",
    "utf-32le": "utf-32-le",
    "utf-32be": "utf-32-be",
    "iso-8859-1": "latin-1",
    **{f"iso-8859-{n}": f"iso8859-{n}" for n in (2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16)},
    **{f"windows-{n}": f"cp{n}" for n in range(1250, 1259)},
    "windows-874": "cp874",
    "macintosh": "mac-roman",
    "x-mac-greek": "mac-greek",
    "x-mac-cyrillic": "mac-cyrillic",
    **{f"ibm{n}": f"cp{n}" for n in (437, 737, 850, 852, 866, 869)},
    "koi8-r": "koi8-r",
    "koi8-u": "koi8-u",
    "gbk": "gbk",
    "gb18030": "gb18030",
    "big5": "big5hkscs",
    "euc-jp": "euc-jp",
    "iso-2022-jp": "iso-2022-jp",
    "shift_jis": "cp932",
    "euc-kr": "cp949",
}
# Names read as browsers read them (WHATWG), where Python's lookup gives another codec: Python's
# codec, and the encoding WHATWG gives the label
WHATWG_READS = {
    "latin-1": "windows-1252",       # ISO-8859-1, latin1, l1, cp819...
    "ascii": "windows-1252",         # US-ASCII and its aliases
    "iso8859-9": "windows-1254",     # ISO-8859-9, latin5
    "iso8859-11": "windows-874",     # ISO-8859-11
    "tis-620": "windows-874",
    "utf-16": "utf-16le",            # UTF-16, UCS-2, unicode
    "gb2312": "gbk",
    "big5": "big5",                  # read as Big5-HKSCS
    "cp950": "big5",                 # Microsoft's cp950 and ms950: WHATWG's Big5 holds code page 950
    "shift_jis": "shift_jis",        # read as windows-31j
    "euc_kr": "euc-kr",              # read as windows-949
}


def charset_table():
    """The engine's names (charset_names.cpp's kNames), each checked against Python's lookup: the
    same codec, or the one WHATWG gives the label (WHATWG_READS)"""
    src = open(CHARSET_NAMES, encoding="utf-8").read()
    names = dict(re.findall(r'\{"([^"]+)", "([^"]+)"\}', src))
    check(len(names) > 100, "charset_names.cpp's table wasn't read")
    # Keyed by Python's own name for each codec (latin-1's is iso8859-1)
    reads = {codecs.lookup(py).name: eid for py, eid in WHATWG_READS.items()}
    agree = unknown = 0
    for name, eid in names.items():
        check(name == name.lower(), f"{name}: the table's names are lower case")
        check(eid in CODEC, f"{name}: {eid} has no codec here")
        try:
            py = codecs.lookup(name).name
        except LookupError:
            unknown += 1
            continue
        same = py == codecs.lookup(CODEC[eid]).name
        check(same or reads.get(py) == eid, f"{name}: Python reads it as {py}, the engine as {eid}")
        agree += same
    return names, agree, unknown


CHARSETS, CHARSETS_AGREE, CHARSETS_UNKNOWN = charset_table()


def b_bytes(text, at):
    """RFC 2045 6.8's Base64, refused at the bad character; each byte's offset, the character its
    first bits are in"""
    n = len(text)
    pad = text.find(b"=")
    if pad < 0:
        pad = n
    for i, c in enumerate(text):
        if c == 0x3D:
            continue
        if not (0x41 <= c <= 0x5A or 0x61 <= c <= 0x7A or 0x30 <= c <= 0x39 or c in b"+/"):
            raise Refused("badBase64", at + i)
        if i > pad:
            raise Refused("badBase64", at + pad)
    if n % 4:
        raise Refused("badBase64", at + n)
    if pad < n and (n - pad > 2 or pad % 4 < 2):
        raise Refused("badBase64", at + pad)
    raw = base64.b64decode(text, validate=True)
    offsets = [at + (k // 3) * 4 + k % 3 for k in range(len(raw))]
    return raw, offsets


def q_bytes(text, at):
    """RFC 2047 4.2's Q: "_" a space, "=XX" a byte, anything else itself"""
    out, offsets = bytearray(), []
    i = 0
    while i < len(text):
        c = text[i]
        if c == 0x3D:
            pair = text[i + 1:i + 3]
            if len(pair) < 2 or not all(chr(x) in "0123456789abcdefABCDEF" for x in pair):
                raise Refused("badQ", at + i)
            out.append(int(pair, 16))
            offsets.append(at + i)
            i += 3
            continue
        out.append(0x20 if c == 0x5F else c)
        offsets.append(at + i)
        i += 1
    return bytes(out), offsets


class MimeRun:
    """Words in a row with one charset: an incremental decoder, fed a byte at a time so its error
    names the byte it starts at. ISO-2022-JP's words each end with ESC ( B and the next starts with
    ESC $ B: the engine's decoder (WHATWG's) refuses two escapes side by side, so it's told where a
    word starts; Python's codec has no such rule, and reads the joined bytes as the engine does"""

    def __init__(self, eid, name):
        self.eid, self.name = eid, name
        self.dec = codecs.getincrementaldecoder(CODEC[eid])("strict")
        self.at = []
        self.out = []

    def feed(self, b, at, final=False):
        if b is not None:
            self.at.append(at)
        try:
            self.out.append(self.dec.decode(bytes([b]) if b is not None else b"", final))
        except UnicodeDecodeError as e:
            first = len(self.at) - len(e.object) + e.start
            raise Refused("badBytes", self.at[first], charset=self.name)


def mime_decode(p, data):
    del p
    out = bytearray()
    run = None
    prev_end = None  # the last word's end, while a run may go on
    pos = 0

    def close():
        nonlocal run
        if run:
            run.feed(None, None, final=True)
            out.extend("".join(run.out).encode("utf-8"))
            run = None

    for m in WORD.finditer(data):
        between = data[pos:m.start()]
        if prev_end is None or not GAP.fullmatch(between):
            close()
            out += between
        name = m.group(1).split(b"*")[0]
        eid = CHARSETS.get(name.decode("ascii").lower())
        if eid is None:
            raise Refused("unknownCharset", m.start() + 2, charset=name.decode("ascii"))
        reader = b_bytes if m.group(2) in b"Bb" else q_bytes
        raw, offsets = reader(m.group(3), m.start(3))
        if run and run.eid != eid:
            close()
        if not run:
            run = MimeRun(eid, name.decode("ascii"))
        for b, at in zip(raw, offsets):
            run.feed(b, at)
        prev_end = pos = m.end()
    tail = data[pos:]
    close()
    out += tail
    return bytes(out)


def python_reading(data):
    """str(make_header(decode_header(...))) where Python reads the rules alike; None elsewhere"""
    if any(b >= 0x80 for b in data) or not data or data[:1] in (b" ", b"\t"):
        return None
    ours = list(WORD.finditer(data))
    text = data.decode("ascii")
    if [m.span() for m in email.header.ecre.finditer(text)] != [m.span() for m in ours]:
        return None
    prev = None
    gaps = []
    for m in ours:
        if b"*" in m.group(1) or m.group(1).lower() in (b"us-ascii", b"ascii"):
            return None
        name = m.group(1).decode().lower()
        eid = CHARSETS.get(name)
        if eid is None or codecs.lookup(name).name != codecs.lookup(CODEC[eid]).name:
            return None
        if m.start() > 0 and data[m.start() - 1] not in b" \t\n":
            return None
        if m.end() < len(data) and data[m.end()] not in b" \t\r\n":
            return None
        if prev is not None:
            between = data[prev.end():m.start()]
            if GAP.fullmatch(between):
                if CHARSETS[prev.group(1).decode().lower()] == eid and prev.group(1).lower() != m.group(1).lower():
                    return None
                gaps.append((prev.end(), m.start()))
        if m.group(2) in b"Bb" and len(m.group(3)) % 4:
            return None
        prev = m
    rest = bytearray(data)
    for s, e in reversed(gaps):
        rest[s:e] = b""
    if b"\r" in rest or b"\n" in rest:
        return None
    return str(email.header.make_header(email.header.decode_header(text))).encode("utf-8")


OPS = {
    "bytes.filter.filter": filter_bytes,
    "text.ansi.remove": remove_ansi,
    "text.ip.convert": change_ip,
    "encode.mime.decode": mime_decode,
}

SOURCES = {
    "bytes.filter.filter": "Made: each byte against the class (C's isspace for white space), by "
    "scripts/bitsmixer/filter-ansi-ip-mime-oracle.py",
    "text.ansi.remove": "Made: real output of GNU ls 8.32, git 2.53 and GNU grep 3.0 with colours "
    "on, made in an empty folder and a new repository; the progress bar, the title and the OSC 8 "
    "link written by hand in the forms terminals take; every expected output by the oracle's "
    "scanner of ECMA-48 5.3 to 5.6 and ECMA-35 clause 13, and by its second reading",
    "text.ip.convert": "Made: the values by Python's ipaddress (dotted) and int (the others), the "
    "refusals by the oracle's reading of the forms",
    "encode.mime.decode": "Made: headers in the forms mail programs write them (B and Q words, "
    "folded lines, split characters); the expected text by the oracle's reading of RFC 2047 and "
    "Python's codecs, and by Python's email.header where it reads the rules alike",
}


# ---- the cases ----------------------------------------------------------------------------------


def value_of(data):
    try:
        return {"text": data.decode("utf-8")}
    except UnicodeDecodeError:
        return {"hex": data.hex()}


def value_bytes(v):
    if "text" in v:
        return v["text"].encode("utf-8")
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    raise ValueError(v)


class Cases:
    def __init__(self, op):
        self.op = op
        self.cases = []
        self.python = 0  # cases Python's email.header also read

    def add(self, name, params, data, gen=None):
        fn = OPS[self.op]
        case = {"name": name, "params": params}
        case["in"] = {"in": {"generate": gen}} if gen else {"in": value_of(data)}
        try:
            out = fn(params, data)
            if self.op == "text.ansi.remove":
                check(out == remove_ansi_grammar(data), f"{name}: the two ANSI readings differ")
            if self.op == "encode.mime.decode":
                py = python_reading(data)
                if py is not None:
                    check(py == out, f"{name}: Python reads {py!r}, this script {out!r}")
                    self.python += 1
            if gen:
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

    def same(self, name, params, data, want):
        case = self.add(name, params, data)
        check("out" in case and value_bytes(case["out"]["out"]) == want,
              f"{self.op} / {name}: {want!r} expected, the oracle made {case.get('out') or case.get('error')}")


HEX_DUMP = (b"00000000  48 65 6c 6c 6f 2c 20 57  6f 72 6c 64 21 0a 54 68\n"
            b"00000010  69 73 20 69 73 20 61 20  64 75 6d 70 2e 0a\n")


def filter_cases():
    c = Cases("bytes.filter.filter")
    every = bytes(range(256))
    for mode in ("remove", "keep"):
        for what in ("whiteSpace", "nul", "controls", "nonAscii"):
            c.add(f"{mode} {what}: every byte value", {"mode": mode, "what": what}, every)
    c.same("white space out of a hex dump", {}, b"48 65 6c 6c 6f\n2c 20 57 6f\n", b"48656c6c6f2c20576f")
    c.add("white space out of a dump with offsets", {}, HEX_DUMP)
    c.same("CR LF line breaks out", {}, b"one\r\ntwo\r\n", b"onetwo")
    c.same("VT and FF are white space too", {}, b"a\x0bb\x0cc", b"abc")
    c.same("Unicode's spaces aren't ASCII white space: U+00A0 and U+3000 stay",
           {}, "no break wide　space".encode(), "no breakwide　space".encode())
    c.same("null bytes out of UTF-16LE text", {"what": "nul"}, "Hello".encode("utf-16-le"), b"Hello")
    c.same("null bytes out of a C string table", {"what": "nul"}, b"main\x00printf\x00\x00exit\x00", b"mainprintfexit")
    c.same("controls out: BEL, ESC, DEL, tab, CR and LF", {"what": "controls"},
           b"\x07ding\x1b[0m\tx\x7f\r\n", b"ding[0mx")
    c.same("keep only controls", {"mode": "keep", "what": "controls"}, b"a\tb\r\nc\x00", b"\t\r\n\x00")
    c.same("non-ASCII out of UTF-8 text: every byte of each character", {"what": "nonAscii"},
           "café, naïve, 日本".encode(), b"caf, nave, ")
    c.same("keep only non-ASCII", {"mode": "keep", "what": "nonAscii"}, "aé€b".encode(), "é€".encode())
    c.same("these bytes: CR out of CR LF lines", {"what": "these", "bytes": {"hex": "0d"}},
           b"a\r\nb\r\n", b"a\nb\n")
    c.same("these bytes, in any order and twice: dashes and colons out of a MAC address",
           {"what": "these", "bytes": {"hex": "3a2d3a"}}, b"00:1A-2b:3C:4d:5E", b"001A2b3C4d5E")
    c.same("keep only these: the hex digits of a dump", {"mode": "keep", "what": "these",
           "bytes": {"hex": "30313233343536373839616263646566"}}, b"0x4a, 0x6f; 0x79!", b"04a06f079")
    c.same("these bytes, an empty set, Remove: nothing removed", {"what": "these"}, b"a b\x00", b"a b\x00")
    c.same("these bytes, an empty set, Keep only: nothing kept", {"mode": "keep", "what": "these"},
           b"a b\x00", b"")
    c.same("an empty input", {}, b"", b"")
    c.same("nothing to remove", {}, b"abc", b"abc")
    c.same("all white space", {}, b" \t\r\n ", b"")
    c.add("1.1 MB of words: white space out, across the runner's pieces", {}, words(BIG, 7),
          gen={"pattern": "words", "size": BIG, "seed": 7})
    c.add("1.1 MB of random bytes: keep only non-ASCII", {"mode": "keep", "what": "nonAscii"},
          random_bytes(BIG, 11), gen={"pattern": "random", "size": BIG, "seed": 11})
    c.add("1.1 MB of random bytes: these bytes out", {"what": "these", "bytes": {"hex": "00ff7f80"}},
          random_bytes(BIG, 12), gen={"pattern": "random", "size": BIG, "seed": 12})
    return [c]


# Real output, made in an empty folder and a new repository (the module's docstring)
LS = (b"README.md  \x1b[0m\x1b[01;31marchive.tar.gz\x1b[0m  \x1b[01;32mbuild.sh\x1b[0m  "
      b"\x1b[01;34mdocs\x1b[0m  notes.txt  readme-link  \x1b[01;34msrc\x1b[0m\n")
GIT_GRAPH = (
    b"*   \x1b[33m91fb4ad\x1b[m\x1b[33m (\x1b[m\x1b[1;36mHEAD\x1b[m\x1b[33m -> \x1b[m\x1b[1;32mmain\x1b[m"
    b"\x1b[33m)\x1b[m Merge branch 'feature'\n"
    b"\x1b[31m|\x1b[m\x1b[32m\\\x1b[m  \n"
    b"\x1b[31m|\x1b[m * \x1b[33m45fd203\x1b[m\x1b[33m (\x1b[m\x1b[1;32mfeature\x1b[m\x1b[33m)\x1b[m Add b.txt\n"
    b"* \x1b[32m|\x1b[m \x1b[33m1781929\x1b[m Add c.txt\n"
    b"\x1b[32m|\x1b[m\x1b[32m/\x1b[m  \n"
    b"* \x1b[33m96dabc1\x1b[m\x1b[33m (\x1b[m\x1b[1;33mtag: \x1b[m\x1b[1;33mv1.0\x1b[m\x1b[33m)\x1b[m Add a.txt\n")
GIT_LOG = (
    b"\x1b[33mcommit 91fb4ad1cbf6f43cd384ca692930d20d11ab5466\x1b[m\n"
    b"Merge: 1781929 45fd203\nAuthor: A U Thor <author@example.com>\n"
    b"Date:   Thu Jan 8 10:00:00 2026 +0000\n\n    Merge branch 'feature'\n\n"
    b"\x1b[33mcommit 1781929255b911c6ea5483dff6d2b9797b7d2bcc\x1b[m\n"
    b"Author: A U Thor <author@example.com>\nDate:   Wed Jan 7 10:00:00 2026 +0000\n\n    Add c.txt\n")
GREP = b"warning: \x1b[01;31m\x1b[Kunused\x1b[m\x1b[K variable\n"
PROGRESS = (b"Downloading  10% [==>                       ]\r\x1b[K"
            b"Downloading  55% [=============>           ]\r\x1b[K"
            b"Downloading 100% [=========================]\r\x1b[KDone.\n")
TITLE = b"\x1b]0;user@host: ~/project\x07$ make\n"
OSC8 = b"See \x1b]8;;https://example.com/docs\x1b\\the docs\x1b]8;;\x1b\\ for more.\n"
CUT_AT_EVERY_BYTE = {
    "an SGR colour, CSI 1;31 m": b"\x1b[1;31m",
    "a private mode, CSI ? 25 l": b"\x1b[?25l",
    "an OSC 8 link's opening, ended by ST": b"\x1b]8;id=1;https://example.com\x1b\\",
    "a title, OSC 0, ended by BEL": b"\x1b]0;build\x07",
    "a character set, ESC ( B": b"\x1b(B",
    "a DCS string": b"\x1bP1$r0m\x1b\\",
}


def ansi_cases():
    c = Cases("text.ansi.remove")
    c.add("ls --color, in columns", {}, LS)
    c.add("git log --color --graph --oneline --decorate", {}, GIT_GRAPH)
    c.add("git log --color", {}, GIT_LOG)
    c.add("grep --color: SGR and erase in line", {}, GREP)
    c.same("a progress bar: CR and ESC [K, the CRs kept", {}, PROGRESS,
           b"Downloading  10% [==>                       ]\r"
           b"Downloading  55% [=============>           ]\r"
           b"Downloading 100% [=========================]\rDone.\n")
    c.same("a window title set with OSC 0, ended by BEL", {}, TITLE, b"$ make\n")
    c.same("an OSC 8 link keeps its text", {}, OSC8, b"See the docs for more.\n")
    c.same("an OSC ended by ST, a BEL inside a DCS isn't its end", {},
           b"a\x1b]2;t\x1b\\b\x1bPx\x07y\x1b\\c", b"abc")
    c.same("SOS, PM and APC strings", {}, b"1\x1bXsos\x1b\\2\x1b^pm\x1b\\3\x1b_apc\x1b\\4", b"1234")
    c.same("ESC 7, ESC 8, ESC =, ESC >, ESC c, ESC M", {}, b"a\x1b7b\x1b8c\x1b=d\x1b>e\x1bcf\x1bMg", b"abcdefg")
    c.same("ESC ( B and ESC ) 0, with intermediate bytes", {}, b"x\x1b(By\x1b)0z\x1b$(Dw", b"xyzw")
    c.same("a lone ST", {}, b"a\x1b\\b", b"ab")
    c.same("CSI with intermediate bytes: a cursor style, CSI 2 SP q", {}, b"a\x1b[2 qb", b"ab")
    c.same("CSI with no parameters: cursor home, CSI H", {}, b"\x1b[H\x1b[2Jtop", b"top")
    c.same("a line break inside a CSI ends it there and is kept", {}, b"a\x1b[31\nm", b"a\nm")
    c.same("a parameter byte after an intermediate ends the CSI there", {}, b"a\x1b[1 2m", b"a2m")
    c.same("an ESC inside a CSI starts the next sequence", {}, b"a\x1b[3\x1b[0mb", b"ab")
    c.same("an ESC inside an OSC ends it and starts the next sequence", {}, b"a\x1b]0;t\x1b[31mX", b"aX")
    c.same("ESC ESC: the first is lone, the second starts a sequence", {}, b"a\x1b\x1b[1mb", b"ab")
    c.same("a lone ESC before a control: the control is kept", {}, b"a\x1b\rb", b"a\rb")
    c.same("a lone ESC before UTF-8: the character is kept", {}, "a\x1bé".encode(), "aé".encode())
    c.same("a lone ESC before DEL: DEL is kept", {}, b"a\x1b\x7fb", b"a\x7fb")
    c.same("the 8-bit CSI 9B isn't read: in UTF-8 it's a continuation byte", {},
           "‛quoted›".encode() + b"\x9b31m", "‛quoted›".encode() + b"\x9b31m")
    c.same("other controls are kept: CR, backspace, tab, BEL", {}, b"a\bb\tc\rd\x07", b"a\bb\tc\rd\x07")
    c.same("no sequences", {}, b"plain text\n", b"plain text\n")
    c.same("an empty input", {}, b"", b"")
    c.same("an ESC alone", {}, b"\x1b", b"")
    for label, seq in CUT_AT_EVERY_BYTE.items():
        for k in range(1, len(seq) + 1):
            c.same(f"{label}: the input ends after {k} of its {len(seq)} bytes", {}, b"ab" + seq[:k], b"ab")
    line = "\x1b[1;32mok\x1b[0m test \x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\ \x1b[33m1.5s\x1b[m\r\n"
    c.add("1.1 MB of coloured lines, cut inside a sequence at the end", {}, repeat(line, BIG),
          gen={"pattern": "repeat", "text": line, "size": BIG})
    return [c]


ADDRESSES = ["192.168.1.1", "0.0.0.0", "255.255.255.255", "10.0.0.1", "127.0.0.1", "8.8.8.8", "172.16.254.3"]


def ip_cases():
    c = Cases("text.ip.convert")
    values = [int(ipaddress.IPv4Address(a)) for a in ADDRESSES]
    forms = {f: "\n".join(ip_text(v, f).decode() for v in values) + "\n" for f in ("dotted", "decimal", "hex", "octal")}
    for frm, text in forms.items():
        for to in forms:
            c.add(f"{frm} to {to}", {"from": frm, "to": to}, text.encode())
            c.add(f"{frm} to {to}, detected", {"from": "detect", "to": to}, text.encode())
    c.same("3232235777 to 192.168.1.1", {}, b"3232235777", b"192.168.1.1")
    c.same("192.168.1.1 to 3232235777", {"to": "decimal"}, b"192.168.1.1", b"3232235777")
    c.same("forms mixed, line by line, detected", {"to": "decimal"},
           b"192.168.1.1\n0xc0a80101\n030052000401\n3232235777\n", b"3232235777\n" * 4)
    c.same("CR LF line breaks kept", {"to": "hex"}, b"10.0.0.1\r\n10.0.0.2\r\n", b"0x0a000001\r\n0x0a000002\r\n")
    c.same("blank lines kept, spaces and tabs around an address dropped", {"to": "decimal"},
           b"\n  1.0.0.1 \t\n\t \n1.0.0.2", b"\n16777217\n\n16777218")
    c.same("the last line without a line break", {"to": "octal"}, b"127.0.0.1", b"017700000001")
    c.same("0.0.0.0 in octal is 0", {"to": "octal"}, b"0.0.0.0", b"0")
    c.same("0 alone is 0, read as octal", {"to": "dotted"}, b"0\n00\n0x0", b"0.0.0.0\n0.0.0.0\n0.0.0.0")
    c.same("hex without 0x, From Hex, either case", {"from": "hex"}, b"C0A80101\nc0a80101\n0XC0A80101",
           b"192.168.1.1\n192.168.1.1\n192.168.1.1")
    c.same("octal without its leading 0, From Octal", {"from": "octal"}, b"30052000401", b"192.168.1.1")
    c.same("decimal with leading zeros, From Decimal", {"from": "decimal"}, b"0003232235777", b"192.168.1.1")
    c.same("hex with leading zeros past eight digits", {}, b"0x0000000001", b"0.0.0.1")
    c.same("an empty input", {}, b"", b"")
    c.same("blank lines only", {}, b"\n\r\n \n", b"\n\r\n\n")
    c.refuse("a dotted part with a leading zero", {}, b"010.1.1.1", "leadingZero", 0)
    c.refuse("a leading zero in the last part, on the second line", {}, b"1.1.1.1\n1.1.1.01", "leadingZero", 14)
    c.refuse("a leading zero, From Dotted", {"from": "dotted"}, b"192.168.001.1", "leadingZero", 8)
    c.refuse("a part past 255", {}, b"1.2.3.256", "partPast255", 8)
    c.refuse("a part far past 255", {}, b"1.99999999999.3.4", "partPast255", 4)
    c.refuse("three parts", {}, b"1.2.3\n", "tooFewParts", 5)
    c.refuse("one part, From Dotted", {"from": "dotted"}, b"12", "tooFewParts", 2)
    c.refuse("a decimal value under From Dotted: its first part past 255", {"from": "dotted"}, b"3232235777",
             "partPast255", 2)
    c.refuse("five parts", {}, b"1.2.3.4.5", "tooManyParts", 7)
    c.refuse("a dot at the end", {}, b"1.2.3.", "noDigits", 6)
    c.refuse("two dots", {}, b"1..2.3", "noDigits", 2)
    c.refuse("a decimal value past 2^32 - 1", {}, b"4294967296", "pastMax", 9)
    c.refuse("a hex value past 2^32 - 1", {}, b"0x1ffffffff", "pastMax", 10)
    c.refuse("an octal value past 2^32 - 1", {}, b"040000000000", "pastMax", 11)
    c.refuse("hex without 0x is read as decimal: its letter is refused", {}, b"c0a80101", "hexWithout0x", 0)
    c.refuse("hex without 0x under From Decimal", {"from": "decimal"}, b"3232235777\nc0a80101", "hexWithout0x", 11)
    c.refuse("a hex letter in an octal number: no hint", {}, b"030052000a01", "notDigit", 9)
    c.refuse("an octal digit 8", {}, b"0800", "notDigit", 1)
    c.refuse("0x alone", {}, b"0x", "noDigits", 2)
    c.refuse("0x alone, then a line break", {}, b"0x\r\n", "noDigits", 2)
    c.refuse("a letter in a dotted part", {}, b"1.2.3.a", "notDigit", 6)
    c.refuse("a minus sign", {}, b"1.2.3.-4", "notDigit", 6)
    c.refuse("a dotted address under From Decimal", {"from": "decimal"}, b"1.2.3.4", "notDigit", 1)
    c.refuse("two addresses on a line", {}, b"1.2.3.4 1.2.3.5", "moreOnLine", 8)
    c.refuse("a comment after the address", {}, b"10.0.0.1   # gateway", "moreOnLine", 11)
    c.refuse("a CR not before an LF", {}, b"1.2.3.4\rx", "notDigit", 7)
    c.refuse("IPv6 isn't read", {}, b"::1", "notDigit", 0)
    line = "192.168.1.1\r\n"
    c.add("1.1 MB of addresses, CR LF lines, to decimal", {"to": "decimal"}, repeat(line, 13 * 84617),
          gen={"pattern": "repeat", "text": line, "size": 13 * 84617})
    return [c]


def b_word(charset, data):
    return f"=?{charset}?B?{base64.b64encode(data).decode()}?="


def mime_cases():
    c = Cases("encode.mime.decode")
    greek = "Καλώς ορίσατε στο συνέδριο"
    c.same("a Subject with a UTF-8 B word", {}, b"Subject: " + b_word("UTF-8", greek.encode()).encode(),
           ("Subject: " + greek).encode())
    c.same("a UTF-8 Q word", {}, b"Subject: =?UTF-8?Q?Caf=C3=A9_cr=C3=A8me?=", "Subject: Café crème".encode())
    c.same("Q's hex digits in lower case", {}, b"=?utf-8?q?Caf=c3=a9?=", "Café".encode())
    c.same("an ISO-8859-1 Q word", {}, b"From: =?ISO-8859-1?Q?Andr=E9_Pirard?= <pirard@example.com>",
           "From: André Pirard <pirard@example.com>".encode())
    c.same("windows-1252's euro sign", {}, b"=?windows-1252?Q?Price:_100_=80?=", "Price: 100 €".encode())
    c.same("ISO-8859-1 read as windows-1252 (WHATWG): Outlook's =92, =93 and =94 are quotes", {},
           b"Subject: =?iso-8859-1?Q?It=92s_=93done=94?=", "Subject: It’s “done”".encode())
    c.same("a Greek subject in ISO-8859-7", {}, b"Subject: =?ISO-8859-7?B?" + base64.b64encode(
        "Γειά σου κόσμε".encode("iso8859-7")) + b"?=", "Subject: Γειά σου κόσμε".encode())
    c.same("a two-word ISO-2022-JP subject, folded", {},
           b"Subject: =?ISO-2022-JP?B?GyRCJUYlOSVIGyhC?=\r\n =?ISO-2022-JP?B?GyRCJWEhPCVrGyhC?=",
           "Subject: テストメール".encode())
    # The line length that makes Python's encoder fold the subject into that many words
    subject = "会議の議事録と次回の予定について"
    for words, width in ((2, 60), (3, 50)):
        header = email.header.Header(subject, "iso-2022-jp", maxlinelen=width, header_name="Subject").encode()
        check(header.count("=?iso-2022-jp?") == words, f"Python's encoder wrote {header.count('=?iso-2022-jp?')} words")
        c.same(f"a {words}-word ISO-2022-JP subject from Python's encoder (email.header.Header)", {},
               b"Subject: " + header.encode(), ("Subject: " + subject).encode())
    jp = "日本語のメール"
    c.same("a Japanese subject in ISO-2022-JP", {}, b"Subject: " + b_word("ISO-2022-JP", jp.encode("iso-2022-jp")).encode(),
           ("Subject: " + jp).encode())
    c.same("a word next to plain text", {}, b"Re: =?UTF-8?Q?r=C3=A9sum=C3=A9?= attached",
           "Re: résumé attached".encode())
    c.same("two words with a space between: the space is dropped", {},
           b"=?UTF-8?Q?Hello,?= =?UTF-8?Q?_world?=", b"Hello, world")
    folded = "Συνάντηση την Πέμπτη στις δέκα"
    raw = folded.encode()
    c.same("a folded header: two B words on two lines", {},
           ("Subject: " + b_word("UTF-8", raw[:24]) + "\r\n " + b_word("UTF-8", raw[24:])).encode(),
           ("Subject: " + folded).encode())
    euro = "Total: 30 € paid".encode()
    cut = euro.index(b"\xe2") + 1
    c.same("a word split mid-character: the bytes joined before decoding", {},
           ("=?UTF-8?B?" + base64.b64encode(euro[:cut]).decode() + "?= =?utf-8?B?"
            + base64.b64encode(euro[cut:]).decode() + "?=").encode(), euro)
    c.same("a split character across a folded line, in Q", {}, b"=?UTF-8?Q?caf=C3?=\r\n\t=?UTF-8?Q?=A9?=", "café".encode())
    c.same("words in two charsets: the white space between them dropped too", {},
           b"=?ISO-8859-1?Q?caf=E9?= =?UTF-8?Q?_cr=C3=A8me?=", "café crème".encode())
    c.same("text between two words stays", {}, b"=?UTF-8?Q?a?= - =?UTF-8?Q?b?=", b"a - b")
    c.same("a blank line between two words isn't white space between them", {},
           b"=?UTF-8?Q?a?=\r\n\r\n =?UTF-8?Q?b?=", b"a\r\n\r\n b")
    c.same("a line break not followed by a space ends the header", {},
           b"Subject: =?UTF-8?Q?a?=\r\nFrom: =?UTF-8?Q?b?=", b"Subject: a\r\nFrom: b")
    c.same("RFC 2231's language after the charset is ignored", {}, b"=?UTF-8*en?Q?Hello?=", b"Hello")
    c.same("B and Q in lower case", {}, b"=?utf-8?b?w6k=?= =?utf-8?q?=C3=A9?=", "éé".encode())
    c.same("a UTF-8 BOM in a word is U+FEFF", {}, b"=?UTF-8?B?77u/aGk=?=", "﻿hi".encode())
    c.same("Shift_JIS (as windows-31j)", {}, b_word("Shift_JIS", "テスト".encode("cp932")).encode(), "テスト".encode())
    c.same("GB2312 (as GBK)", {}, b_word("GB2312", "你好".encode("gbk")).encode(), "你好".encode())
    c.same("KS_C_5601-1987 (as windows-949)", {}, b_word("ks_c_5601-1987", "안녕하세요".encode("cp949")).encode(),
           "안녕하세요".encode())
    c.same("Big5", {}, b_word("Big5", "繁體".encode("big5")).encode(), "繁體".encode())
    c.same("KOI8-R", {}, b_word("koi8-r", "Привет".encode("koi8-r")).encode(), "Привет".encode())
    c.same("UTF-16BE with its byte order in the name", {}, b_word("UTF-16BE", "Ωmega".encode("utf-16-be")).encode(),
           "Ωmega".encode())
    c.same("US-ASCII", {}, b"=?US-ASCII?Q?plain_text?=", b"plain text")
    c.same("glibc's name for ASCII, with dots", {}, b"Subject: =?ANSI_X3.4-1968?Q?plain_text?=", b"Subject: plain text")
    c.same("a byte past 7F in US-ASCII: windows-1252's (WHATWG)", {}, b"=?us-ascii?Q?caf=E9?=", "café".encode())
    c.same("UTF-16 without its byte order: UTF-16LE (WHATWG)", {}, b_word("UTF-16", "AB".encode("utf-16-le")).encode(), b"AB")
    c.same("Q writes = as =3D and ? as =3F", {}, b"=?UTF-8?Q?a=3Db=3F?=", b"a=b?")
    c.same("Q's other printable characters are themselves", {}, b"=?UTF-8?Q?(a+b)*c!?=", b"(a+b)*c!")
    c.same("white space at the end stays", {}, b"=?UTF-8?Q?a?= \r\n", b"a \r\n")
    c.same("no words", {}, b"Subject: Hello, world", b"Subject: Hello, world")
    c.same("an empty input", {}, b"", b"")
    for name, text in [
        ("a space inside the encoded text", b"=?UTF-8?Q?a b?="),
        ("an encoding that isn't B or Q", b"=?UTF-8?X?abc?="),
        ("an empty charset", b"=??Q?abc?="),
        ("an empty encoded text", b"=?UTF-8?Q??="),
        ("a word the input ends inside", b"Subject: =?UTF-8?Q?abc"),
        ("a ? not followed by =", b"=?UTF-8?Q?a?b"),
        ("an equals sign and a question mark in text", b"2+2=? and =?"),
        ("raw UTF-8 outside words", "Subject: café =?".encode()),
    ]:
        c.same(f"not a word, kept as written: {name}", {}, text, text)
    c.same("a broken word, then a word", {}, b"=?UTF-8?Q?a b?= =?UTF-8?Q?=C3=A9?=", "=?UTF-8?Q?a b?= é".encode())
    c.same("a word starting inside a broken one", {}, b"=?x=?UTF-8?Q?=C3=A9?=", "=?xé".encode())
    c.refuse("an unknown charset", {}, b"Subject: =?x-unknown?Q?a?=", "unknownCharset", 11)
    c.refuse("UTF-32 without its byte order", {}, b"=?UTF-32?B?QQAAAA==?=", "unknownCharset", 2)
    c.refuse("a character outside Base64's alphabet", {}, b"=?UTF-8?B?w6k*?=", "badBase64", 13)
    c.refuse("Base64 missing its padding", {}, b"=?UTF-8?B?w6k?=", "badBase64", 13)
    c.refuse("Base64 with data after its padding", {}, b"=?UTF-8?B?w6=k?=", "badBase64", 12)
    c.refuse("Base64 with three padding characters", {}, b"=?UTF-8?B?w===?=", "badBase64", 11)
    c.refuse("Q with = and one hex digit", {}, b"=?UTF-8?Q?caf=E?=", "badQ", 13)
    c.refuse("Q with = and no hex digits", {}, b"=?UTF-8?Q?=ZZ?=", "badQ", 10)
    c.refuse("bytes that aren't UTF-8", {}, b"Subject: =?UTF-8?Q?caf=E9?=", "badBytes", 22)
    c.refuse("a UTF-8 character cut short at the word's end", {}, b"=?UTF-8?Q?caf=C3?= x", "badBytes", 13)
    c.refuse("a UTF-8 character cut short, the next word in another charset", {},
             b"=?UTF-8?Q?caf=C3?= =?ISO-8859-1?Q?=A9?=", "badBytes", 13)
    c.refuse("a byte ISO-8859-3 doesn't define", {}, b"=?ISO-8859-3?Q?=A5?=", "badBytes", 15)
    c.refuse("bad Base64 in the second word of a run", {}, b"=?UTF-8?Q?a?= =?UTF-8?B?!!!!?=", "badBase64", 24)
    line = "Subject: " + b_word("UTF-8", greek.encode()) + "\r\n =?UTF-8?Q?=E2=82=AC_10?=\r\n"
    c.add("1.1 MB of folded headers, cut inside a word at the end", {}, repeat(line, BIG),
          gen={"pattern": "repeat", "text": line, "size": BIG})
    check(c.python >= 20, f"only {c.python} cases compared with Python's email.header")
    return [c]


def all_cases():
    return filter_cases() + ansi_cases() + ip_cases() + mime_cases()


# ---- the examples -------------------------------------------------------------------------------


def run_example(ex):
    """Each step's expected value, from the example's graph: inputs, then ops in a line"""
    nodes = ex["graph"]["nodes"]
    src = {w["to"].split(".")[0]: w["from"].split(".")[0] for w in ex["graph"]["wires"]}
    cache = {}

    def val(n):
        if n not in cache:
            node = nodes[n]
            if node["type"] == "input":
                cache[n] = value_bytes(node["value"])
            else:
                cache[n] = OPS[node["op"]](node.get("params", {}), val(src[n]))
        return cache[n]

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
    return bad


def check_examples():
    ok = True
    for op, folder in FOLDERS.items():
        path = os.path.join(OPS_DIR, folder, "examples.json")
        if not os.path.exists(path):
            print("filter-ansi-ip-mime-oracle: no", os.path.relpath(path, REPO))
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
    bad = False
    groups = all_cases()
    print(f"filter-ansi-ip-mime-oracle: charset names: {len(CHARSETS)}, {CHARSETS_AGREE} the same codec in "
          f"Python, {CHARSETS_UNKNOWN} unknown to Python, the others read as WHATWG reads them")
    for c in groups:
        names = [x["name"] for x in c.cases]
        check(len(names) == len(set(names)), f"{c.op}: case names once each")
        doc = {"source": SOURCES[c.op], "made": True, "cases": c.cases}
        path = os.path.join(OPS_DIR, FOLDERS[c.op], "vectors", "made.json")
        want = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
        extra = f", {c.python} also read by Python's email.header" if c.op == "encode.mime.decode" else ""
        if write:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(want)
            print("wrote", os.path.relpath(path, REPO), len(doc["cases"]), "cases" + extra)
            continue
        have = open(path, encoding="utf-8").read() if os.path.exists(path) else ""
        if have != want:
            print("DIFFERENT:", os.path.relpath(path, REPO), "isn't what filter-ansi-ip-mime-oracle.py makes (--write)")
            bad = True
        else:
            print("filter-ansi-ip-mime-oracle:", os.path.relpath(path, REPO), len(doc["cases"]),
                  "cases, 0 different" + extra)
    if "--check" in args:
        if check_examples():
            print("filter-ansi-ip-mime-oracle: the examples' results are the oracle's")
        else:
            bad = True
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
