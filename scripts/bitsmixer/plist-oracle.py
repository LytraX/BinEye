#!/usr/bin/env python3
"""Parse P-list's expected records, outside the engine (the standard library only).

    python -I -B scripts/bitsmixer/plist-oracle.py [--write] [--check]

The binary and XML property lists of the vectors are made here, and each expected record (the
runner's "tree" form, vectors.h) is worked out here, never from the engine:

**The files.** Real-shaped files are written by plistlib, Python's own reader and writer of both
formats: an app's Info.plist (XML, and binary), a preferences file (binary), an NSKeyedArchiver
archive with UIDs (binary). Every other binary file is made by this script's own writer, laid out
as CoreFoundation's CFBinaryPList.c (CF-1153.18) says (the header, the objects, the offset table,
the 32-byte trailer), so it can hold what plistlib's writer never makes: each integer width, a
4-byte real, counts written long, a dict with a name twice, and each damage the reader must refuse.
The XML files are written out here as text, in Apple's DTD.

**The records.** This script's own readers of both formats work out each record by the rules of
ENGINE.md's "Parse P-list" (CFBinaryPList.c's and CFPropertyList.c's): the binary reader from the
bytes, the XML reader over expat (xml.parsers.expat) for the elements, their text and their
bytes' offsets. Each accepted case is then read by plistlib.loads too, and its result must give
the same record, but where plistlib reads otherwise by design (a case's `plistlib` note says which):
- a dict's name twice (plistlib keeps the last value, at the first's place);
- a 16-byte integer with its top bit set (plistlib reads it signed; the rule is unsigned);
- an XML integer with white space after its sign (plistlib's int() refuses it; CoreFoundation's
  grammar reads it);
- the refusals, which are this script's own: plistlib accepts some of them (a short date, a set,
  Base64 with characters outside its alphabet) and words none at its place.
A date's fraction of a second is dropped from plistlib's datetime before comparing: the rule is
whole seconds, as CoreFoundation's XML writes a date.

A number's text is the shortest that reads back as the same binary64, laid out as the engine's
floats::shortest (std::to_chars's): fixed or scientific, whichever is shorter, fixed on a tie.

Without --write the vectors, their files and the examples must equal what this script makes;
--write writes them.
"""
import base64
import datetime
import decimal
import hashlib
import json
import math
import os
import plistlib
import struct
import sys
from xml.parsers import expat

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OP_DIR = os.path.join(REPO, "src-shared", "ops", "parse", "plist-parse")
DIR = os.path.join(OP_DIR, "vectors")
OP = "parse.plist.parse"
SOURCE = ("scripts/bitsmixer/plist-oracle.py (task 192): real-shaped files written by Python's plistlib, "
          "the others by the script's own bplist00 writer (CFBinaryPList.c, CF-1153.18) and as XML text in "
          "Apple's plist DTD; each record worked out by the script's own readers, and every accepted case "
          "read by plistlib too")
BIG = 1_100_017  # past 1 MiB, so the runner's store holds the input in several chunks


class Refused(Exception):
    def __init__(self, key, **values):
        super().__init__(key)
        self.key = key
        self.values = {k: str(v) for k, v in values.items()}


# ---- numbers and texts as the record writes them -------------------------------------------------

def shortest(d):
    """floats::shortest: the shortest digits that read back as d (repr's), fixed or scientific,
    whichever is shorter (fixed on a tie)"""
    if d == 0:
        return "-0" if math.copysign(1.0, d) < 0 else "0"
    sign = "-" if d < 0 else ""
    t = decimal.Decimal(repr(abs(d))).as_tuple()
    digits = list(t.digits)
    exp = t.exponent
    while len(digits) > 1 and digits[-1] == 0:
        digits.pop()
        exp += 1
    ds = "".join(map(str, digits))
    n = len(ds)
    e10 = exp + n - 1
    sci = ds[0] + ("." + ds[1:] if n > 1 else "") + "e" + ("+" if e10 >= 0 else "-") + f"{abs(e10):02d}"
    if exp >= 0:
        # Fixed notation writes an integer's exact digits, past the shortest ones
        fixed = str(int(abs(d)))
    else:
        p = n + exp
        fixed = ds[:p] + "." + ds[p:] if p > 0 else "0." + "0" * (-p) + ds
    return sign + (fixed if len(fixed) <= len(sci) else sci)


def real_text(d):
    if math.isnan(d):
        return ".nan"
    if math.isinf(d):
        return "-.inf" if d < 0 else ".inf"
    return shortest(d)


EPOCH = datetime.datetime(2001, 1, 1)


def iso_from_seconds(s):
    """CoreFoundation's absolute time (seconds since 2001-01-01) as ISO 8601 UTC, whole seconds
    (the floor); None outside the years 0001 to 9999 or when it isn't a number"""
    if not math.isfinite(s):
        return None
    whole = math.floor(s)
    try:
        return (EPOCH + datetime.timedelta(seconds=whole)).strftime("%Y-%m-%dT%H:%M:%SZ").rjust(20, "0")
    except OverflowError:
        return None


def number(text):
    return {"number": text}


def obj(*pairs):
    return {"object": [list(p) for p in pairs]}


def mark_shadowed(pairs):
    """A dict's members, each name a later member has too marked "shadowed" (the record's rule)"""
    last = {}
    for i, p in enumerate(pairs):
        last[p[0]] = i
    return [p + ["shadowed"] if last[p[0]] != i else p for i, p in enumerate(pairs)]


# ---- plistlib's reading, as a tree --------------------------------------------------------------

def tree_of_plistlib(v):
    if isinstance(v, bool):
        return v
    if isinstance(v, int):
        return number(str(v))
    if isinstance(v, float):
        return number(real_text(v))
    if isinstance(v, str):
        return v
    if isinstance(v, bytes):
        return {"data": base64.b64encode(v).decode()}
    if isinstance(v, datetime.datetime):
        return {"date": v.replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ").rjust(20, "0")}
    if isinstance(v, plistlib.UID):
        return obj(["CF$UID", number(str(v.data))])
    if isinstance(v, list):
        return [tree_of_plistlib(x) for x in v]
    if isinstance(v, dict):
        if list(v.keys()) == ["CF$UID"] and isinstance(v["CF$UID"], int):
            return obj(["CF$UID", number(str(v["CF$UID"]))])
        return obj(*[[k, tree_of_plistlib(x)] for k, x in v.items()])
    raise TypeError(type(v))


# ---- binary: this script's own writer -----------------------------------------------------------

def be(v, width):
    return v.to_bytes(width, "big")


def count_bytes(marker_hi, n, long=False):
    """A marker with its count: the low nibble, or 0xF and an integer object after it"""
    if n < 15 and not long:
        return bytes([marker_hi << 4 | n])
    w = 1 if n < 256 else 2 if n < 65536 else 4 if n < 1 << 32 else 8
    return bytes([marker_hi << 4 | 15, 0x10 | {1: 0, 2: 1, 4: 2, 8: 3}[w]]) + be(n, w)


class O:
    """An object to lay out: raw bytes, or a container whose references are laid out with the
    file's reference size"""

    def __init__(self, raw=b"", kind=None, refs=(), long=False):
        self.raw, self.kind, self.refs, self.long = raw, kind, list(refs), long

    def encode(self, ref_size):
        if self.kind == "array":
            return count_bytes(0xA, len(self.refs), self.long) + b"".join(be(r, ref_size) for r in self.refs)
        if self.kind == "dict":
            n = len(self.refs) // 2
            return count_bytes(0xD, n, self.long) + b"".join(be(r, ref_size) for r in self.refs)
        return self.raw


def o_int(v, width):
    log = {1: 0, 2: 1, 4: 2, 8: 3, 16: 4}[width]
    return O(bytes([0x10 | log]) + (v % (1 << (8 * width))).to_bytes(width, "big"))


def o_real(d, width=8):
    return O(bytes([0x22]) + struct.pack(">f", d) if width == 4 else bytes([0x23]) + struct.pack(">d", d))


def o_date(s):
    return O(bytes([0x33]) + struct.pack(">d", s))


def o_data(b, long=False):
    return O(count_bytes(0x4, len(b), long) + b)


def o_ascii(s, long=False):
    b = s.encode("ascii") if isinstance(s, str) else s
    return O(count_bytes(0x5, len(b), long) + b)


def o_utf16(units, long=False):
    if isinstance(units, str):
        b = units.encode("utf-16-be")
    else:
        b = b"".join(be(u, 2) for u in units)
    return O(count_bytes(0x6, len(b) // 2, long) + b)


def o_uid(v, width):
    return O(bytes([0x80 | (width - 1)]) + be(v, width))


def o_raw(b):
    return O(b)


def o_array(refs, long=False):
    return O(kind="array", refs=refs, long=long)


def o_dict(keys, values, long=False):
    return O(kind="dict", refs=list(keys) + list(values), long=long)


def bplist(objects, top=0, ref_size=None, off_size=None, version=b"00", gap=b"", trailer=None):
    """The file: bplist + version, the objects, the offset table, the trailer. `gap`: bytes
    before the first object (an object no reference reaches); `trailer`: fields to write in place
    of the right ones"""
    ref_size = ref_size or (1 if len(objects) < 256 else 2)
    out = bytearray(b"bplist" + version + gap)
    offsets = []
    for o in objects:
        offsets.append(len(out))
        out += o.encode(ref_size)
    table = len(out)
    off_size = off_size or (1 if table < 256 else 2 if table < 65536 else 4)
    for off in offsets:
        out += be(off, off_size)
    t = {"offSize": off_size, "refSize": ref_size, "count": len(objects), "top": top, "table": table}
    t.update(trailer or {})
    out += bytes(6) + bytes([t["offSize"], t["refSize"]]) + be(t["count"], 8) + be(t["top"], 8) + be(t["table"], 8)
    return bytes(out)


# ---- binary: this script's own reader -----------------------------------------------------------

class Binary:
    def __init__(self, data, max_depth=512, max_items=16777216):
        self.d, self.max_depth, self.max_items = data, max_depth, max_items
        self.items = 0
        # Objects written so far, and what writing one again (a shared reference's copy) has cost
        self.written, self.copies, self.copied_text = set(), 0, 0

    def read(self):
        d, n = self.d, len(self.d)
        if n < 41:
            raise Refused("binaryShort", size=n)
        if d[6:8] != b"00":
            v = "".join(chr(c) if 0x20 <= c < 0x7F else f"\\x{c:02X}" for c in d[6:8])
            raise Refused("binaryVersion", version=v, offset=6)
        t = n - 32
        self.off_size, self.ref_size = d[t + 6], d[t + 7]
        self.count = int.from_bytes(d[t + 8:t + 16], "big")
        self.top = int.from_bytes(d[t + 16:t + 24], "big")
        self.table = int.from_bytes(d[t + 24:t + 32], "big")
        if not (1 <= self.off_size <= 8 and 1 <= self.ref_size <= 8):
            raise Refused("trailerSizes", offsetSize=self.off_size, refSize=self.ref_size, offset=t + 6)
        if self.count < 1 or self.top >= self.count:
            raise Refused("trailerCount", count=self.count, top=self.top, offset=t + 8)
        if self.table < 9 or self.table + self.count * self.off_size != t:
            raise Refused("trailerTable", table=self.table, count=self.count, offsetSize=self.off_size,
                          end=t, offset=t + 24)
        self.offsets = []
        for i in range(self.count):
            at = self.table + i * self.off_size
            off = int.from_bytes(d[at:at + self.off_size], "big")
            if off < 8 or off >= self.table:
                raise Refused("offsetPast", index=i, value=off, end=self.table - 1, offset=at)
            self.offsets.append(off)
        return self.value(self.top, set(), 0, 0)

    def ref(self, at):
        r = int.from_bytes(self.d[at:at + self.ref_size], "big")
        if r >= self.count:
            raise Refused("refPast", ref=r, count=self.count, offset=at)
        return r

    def past(self, off):
        raise Refused("objectPast", end=self.table, offset=off)

    def object(self, index):
        """(marker, offset, body, count, end)"""
        d = self.d
        off = self.offsets[index]
        m = d[off]
        hi, lo = m >> 4, m & 15
        body, count, size = off + 1, 0, 0
        if hi == 0x0:
            if m not in (0x08, 0x09):
                raise Refused("unknownMarker", marker=f"{m:02X}", offset=off)
        elif hi == 0x1:
            if lo > 4:
                raise Refused("unknownMarker", marker=f"{m:02X}", offset=off)
            size = 1 << lo
        elif hi == 0x2:
            if lo not in (2, 3):
                raise Refused("unknownMarker", marker=f"{m:02X}", offset=off)
            size = 1 << lo
        elif hi == 0x3:
            if m != 0x33:
                raise Refused("unknownMarker", marker=f"{m:02X}", offset=off)
            size = 8
        elif hi == 0x8:
            size = lo + 1
        elif hi in (0x4, 0x5, 0x6, 0xA, 0xD):
            count = lo
            if lo == 15:
                at = off + 1
                if at >= self.table:
                    self.past(off)
                cm = d[at]
                if cm >> 4 != 0x1 or cm & 15 > 3:
                    raise Refused("badCount", marker=f"{cm:02X}", offset=at)
                w = 1 << (cm & 15)
                if at + 1 + w > self.table:
                    self.past(off)
                count = int.from_bytes(d[at + 1:at + 1 + w], "big")
                body = at + 1 + w
            unit = {0x4: 1, 0x5: 1, 0x6: 2, 0xA: self.ref_size, 0xD: 2 * self.ref_size}[hi]
            size = count * unit
        elif hi in (0xB, 0xC):
            raise Refused("binarySet", marker=f"{m:02X}", offset=off)
        else:
            raise Refused("unknownMarker", marker=f"{m:02X}", offset=off)
        if body > self.table or size > self.table - body:
            self.past(off)
        return m, off, body, count, body + size

    def text(self, o):
        m, off, body, count, end = o
        d = self.d
        if m >> 4 == 0x5:
            for i in range(body, end):
                if d[i] >= 0x80:
                    raise Refused("notAscii", byte=f"{d[i]:02X}", offset=i)
            return d[body:end].decode("ascii")
        units = [int.from_bytes(d[i:i + 2], "big") for i in range(body, end, 2)]
        out, i = [], 0
        while i < len(units):
            u = units[i]
            if 0xD800 <= u <= 0xDBFF and i + 1 < len(units) and 0xDC00 <= units[i + 1] <= 0xDFFF:
                out.append(chr(0x10000 + ((u - 0xD800) << 10) + (units[i + 1] - 0xDC00)))
                i += 2
                continue
            if 0xD800 <= u <= 0xDFFF:
                raise Refused("loneSurrogate", unit=f"{u:04X}", offset=body + 2 * i)
            out.append(chr(u))
            i += 1
        return "".join(out)

    def too_many_copies(self, at):
        raise Refused("tooManyCopies", offset=at, values=16 * len(self.d) + 4096, bytes=16 * len(self.d) + 65536)

    def copy(self, index, at):
        """Whether the object was written before; a copy counts against 16 values for each byte of
        the file and 4096 more"""
        if index not in self.written:
            self.written.add(index)
            return False
        self.copies += 1
        if self.copies > 16 * len(self.d) + 4096:
            self.too_many_copies(at)
        return True

    def copied(self, text, at):
        """A copy's text counts against 16 bytes for each byte of the file and 64 KiB more"""
        self.copied_text += len(text.encode("utf-8"))
        if self.copied_text > 16 * len(self.d) + 65536:
            self.too_many_copies(at)

    def value(self, index, path, depth, at):
        o = self.object(index)
        m, off, body, count, end = o
        d = self.d
        self.items += 1
        if self.items > self.max_items:
            raise Refused("limitItems", limit=self.max_items, offset=off)
        is_copy = self.copy(index, at)
        hi = m >> 4
        if hi == 0x0:
            return m == 0x09
        if hi == 0x1:
            w = end - body
            v = int.from_bytes(d[body:end], "big", signed=(w == 8))
            return number(str(v))
        if hi == 0x2:
            v = struct.unpack(">f" if end - body == 4 else ">d", d[body:end])[0]
            return number(real_text(v))
        if hi == 0x3:
            s = struct.unpack(">d", d[body:end])[0]
            iso = iso_from_seconds(s)
            if iso is None:
                raise Refused("binaryDate", seconds=real_text(s), offset=off)
            if is_copy:
                self.copied(iso, at)
            return {"date": iso}
        if hi == 0x4:
            b64 = base64.b64encode(d[body:end]).decode()
            if is_copy:
                self.copied(b64, at)
            return {"data": b64}
        if hi in (0x5, 0x6):
            t = self.text(o)
            if is_copy:
                self.copied(t, at)
            return t
        if hi == 0x8:
            v = int.from_bytes(d[body:end], "big")
            if v > 0xFFFFFFFF:
                raise Refused("uidRange", offset=off)
            if depth + 1 > self.max_depth:
                raise Refused("limitDepth", limit=self.max_depth, offset=off)
            self.items += 1
            if self.items > self.max_items:
                raise Refused("limitItems", limit=self.max_items, offset=off)
            return obj(["CF$UID", number(str(v))])
        if off in path:
            raise Refused("cycle", index=index, offset=off)
        if hi == 0xD:
            names = []
            for i in range(count):
                key_at = body + i * self.ref_size
                ki = self.ref(key_at)
                k = self.object(ki)
                if k[0] >> 4 not in (0x5, 0x6):
                    raise Refused("keyNotString", marker=f"{k[0]:02X}", dict=off, offset=k[1])
                names.append(self.text(k))
                if ki in self.written:
                    self.copied(names[-1], key_at)
                else:
                    self.written.add(ki)
        if depth + 1 > self.max_depth:
            raise Refused("limitDepth", limit=self.max_depth, offset=off)
        path = path | {off}
        if hi == 0xA:
            return [self.value(self.ref(body + i * self.ref_size), path, depth + 1, body + i * self.ref_size)
                    for i in range(count)]
        pairs = []
        for i in range(count):
            at = body + (count + i) * self.ref_size
            pairs.append([names[i], self.value(self.ref(at), path, depth + 1, at)])
        return {"object": mark_shadowed(pairs)}


# ---- XML: this script's own reader over expat -----------------------------------------------------

XML_HEAD = ('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" '
            '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n')
XML_TAIL = "</plist>\n"


# The engine's XML reader stops past 4098 levels of elements (Deepest nesting's largest value, the
# plist element and a value's own element), before the values are walked
XML_DEEPEST = 4096 + 2


class TooDeep(Exception):
    def __init__(self, offset):
        super().__init__(offset)
        self.offset = offset


class BadXml(Exception):
    def __init__(self, offset):
        super().__init__(offset)
        self.offset = offset


class Node:
    def __init__(self, name, offset):
        self.name, self.offset = name, offset
        self.children = []  # Node, or ("text", offset, text)


def xml_tree(data):
    """The document's root element, each element with its byte offset and its content: elements and
    runs of character data (each run with its first byte), comments and processing instructions
    dropped"""
    p = expat.ParserCreate()
    p.buffer_text = False
    stack, root = [], []
    run = {"open": False}

    def flush():
        run["open"] = False

    def start(name, attrs):
        flush()
        if len(stack) + 1 > XML_DEEPEST:
            raise TooDeep(p.CurrentByteIndex)
        n = Node(name, p.CurrentByteIndex)
        (stack[-1].children if stack else root).append(n)
        stack.append(n)

    def end(name):
        flush()
        stack.pop()

    def chars(text):
        if not stack:
            return
        kids = stack[-1].children
        if run["open"] and kids and isinstance(kids[-1], list):
            kids[-1][2] += text
        else:
            kids.append(["text", p.CurrentByteIndex, text])
            run["open"] = True

    p.StartElementHandler = start
    p.EndElementHandler = end
    p.CharacterDataHandler = chars
    try:
        p.Parse(data, True)
    except expat.ExpatError:
        raise BadXml(p.ErrorByteIndex)
    return root[0]


def line_column(data, offset, utf16=None):
    """The line and column (in characters) of a byte, as the engine counts them: LF, CR LF and CR
    end a line; a byte order mark isn't a character"""
    if utf16:
        text = data[2:offset].decode("utf-16-be" if utf16 == "be" else "utf-16-le", errors="surrogatepass")
    else:
        head = data[:offset]
        if head.startswith(b"\xef\xbb\xbf"):
            head = head[3:]
        text = head.decode("utf-8", errors="replace")
    line, col, i = 1, 1, 0
    while i < len(text):
        c = text[i]
        if c == "\r" and i + 1 < len(text) and text[i + 1] == "\n":
            i += 1
            continue
        if c in "\r\n":
            line, col = line + 1, 1
        elif not 0xDC00 <= ord(c) <= 0xDFFF:
            col += 1
        i += 1
    return line, col


class Xml:
    def __init__(self, data, max_depth=512, max_items=16777216, utf16=None):
        self.data, self.max_depth, self.max_items, self.utf16 = data, max_depth, max_items, utf16
        self.items = 0

    def refuse(self, key, offset, **more):
        line, col = line_column(self.data, offset, self.utf16)
        raise Refused(key, line=line, column=col, offset=offset, **more)

    def read(self):
        try:
            root = xml_tree(self.data)
        except TooDeep as e:
            raise Refused("limitDepth", limit=self.max_depth, offset=e.offset)
        except BadXml as e:
            # expat's place: where it found the document wrong (the engine's is checked by hand)
            self.refuse("badXml", e.offset)
        if root.name != "plist":
            self.refuse("notPlistXml", root.offset, name=root.name)
        values = self.content(root, False)
        if not values:
            self.refuse("emptyPlist", root.offset)
        if len(values) > 1:
            self.refuse("plistTwo", values[1].offset)
        return self.value(values[0], 0)

    def content(self, el, in_dict):
        out = []
        for c in el.children:
            if isinstance(c, Node):
                if not in_dict and c.name == "key":
                    self.refuse("keyOutside", c.offset)
                out.append(c)
            elif c[2].strip(" \t\r\n"):
                self.refuse("strayText", c[1], name=el.name)
        return out

    def text(self, el):
        out = []
        for c in el.children:
            if isinstance(c, Node):
                self.refuse("textOnly", c.offset, name=el.name, child=c.name)
            out.append(c[2])
        return "".join(out)

    def value(self, el, depth):
        self.items += 1
        if self.items > self.max_items:
            raise Refused("limitItems", limit=self.max_items, offset=el.offset)
        n = el.name
        if n in ("dict", "array"):
            items = self.content(el, n == "dict")
            if depth + 1 > self.max_depth:
                raise Refused("limitDepth", limit=self.max_depth, offset=el.offset)
            if n == "array":
                return [self.value(c, depth + 1) for c in items]
            pairs = []
            for i in range(0, len(items), 2):
                if items[i].name != "key":
                    self.refuse("keyMissing", items[i].offset, name=items[i].name)
                if i + 1 >= len(items) or items[i + 1].name == "key":
                    self.refuse("valueMissing", items[i].offset)
                pairs.append([self.text(items[i]), items[i + 1]])
            # The names are all read before a value is
            return {"object": mark_shadowed([[k, self.value(v, depth + 1)] for k, v in pairs])}
        if n == "string":
            return self.text(el)
        if n == "integer":
            t = self.text(el)
            v = xml_integer(t)
            if v is None:
                self.refuse("badInteger", el.offset, text=quoted(t))
            if not -(1 << 63) <= v <= (1 << 64) - 1:
                self.refuse("integerRange", el.offset, text=quoted(t))
            return number(str(v))
        if n == "real":
            t = self.text(el)
            v = xml_real(t)
            if v is None:
                self.refuse("badReal", el.offset, text=quoted(t))
            return number(real_text(v))
        if n in ("true", "false"):
            if self.text(el).strip(" \t\r\n"):
                self.refuse("notEmpty", el.offset, name=n)
            return n == "true"
        if n == "date":
            t = self.text(el)
            if not xml_date(t):
                self.refuse("badDate", el.offset, text=quoted(t))
            return {"date": t}
        if n == "data":
            b = xml_base64(self.text(el))
            if b is None:
                self.refuse("badBase64", el.offset)
            return {"data": base64.b64encode(b).decode()}
        if n == "key":
            self.refuse("keyOutside", el.offset)
        self.refuse("unknownElement", el.offset, name=n)


SPACE = " \t\r\n"


def quoted(t):
    """A value's text as a refusal quotes it: past 64 bytes, its first 60 (whole characters) and an
    ellipsis"""
    b = t.encode("utf-8")
    if len(b) <= 64:
        return t
    return b[:60].decode("utf-8", errors="ignore") + chr(0x2026)


def xml_integer(t):
    """CoreFoundation's <integer> grammar (CFPropertyList.c, parseIntegerTag): white space, a sign,
    white space, decimal digits or 0x and hex digits; white space after them too. The value, or None"""
    s = t.strip(SPACE)
    neg = False
    if s[:1] in ("-", "+"):
        neg = s[0] == "-"
        s = s[1:].lstrip(SPACE)
    base = 10
    if len(s) > 2 and s[0] == "0" and s[1] in "xX":
        base, s = 16, s[2:]
    digits = "0123456789abcdefABCDEF" if base == 16 else "0123456789"
    if not s or any(c not in digits for c in s):
        return None
    v = int(s, base)
    return -v if neg else v


def xml_real(t):
    """CoreFoundation's <real>: its words for NaN and the infinities in any case, else a decimal
    number; white space around it. None when it isn't one, or binary64 can't hold it"""
    s = t.strip(SPACE)
    low = s.lower()
    if low == "nan":
        return float("nan")
    if low in ("inf", "infinity", "+inf", "+infinity"):
        return float("inf")
    if low in ("-inf", "-infinity"):
        return float("-inf")
    body = s[1:] if s[:1] in "+-" else s
    i = digits = 0
    while i < len(body) and body[i].isdigit() and body[i].isascii():
        i, digits = i + 1, digits + 1
    if i < len(body) and body[i] == ".":
        i += 1
        while i < len(body) and body[i].isdigit() and body[i].isascii():
            i, digits = i + 1, digits + 1
    if not digits:
        return None
    if i < len(body) and body[i] in "eE":
        i += 1
        if i < len(body) and body[i] in "+-":
            i += 1
        e = 0
        while i < len(body) and body[i].isdigit() and body[i].isascii():
            i, e = i + 1, e + 1
        if not e:
            return None
    if i != len(body):
        return None
    v = float(s)
    if math.isinf(v) or (v == 0 and any(c in "123456789" for c in body.split("e")[0].split("E")[0])):
        return None
    return v


def xml_date(t):
    """YYYY-MM-DDTHH:MM:SSZ, a real date and time of the years 0001 to 9999"""
    if len(t) != 20 or t[4] != "-" or t[7] != "-" or t[10] != "T" or t[13] != ":" or t[16] != ":" or t[19] != "Z":
        return False
    parts = [t[0:4], t[5:7], t[8:10], t[11:13], t[14:16], t[17:19]]
    if not all(p.isdigit() and p.isascii() for p in parts):
        return False
    try:
        datetime.datetime(*map(int, parts))
        return True
    except ValueError:
        return False


B64 = set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/")


def xml_base64(t):
    """Base64 with white space anywhere, in groups of four, = padding the last (at most two)"""
    s = "".join(c for c in t if c not in SPACE)
    if len(s) % 4:
        return None
    pad = len(s) - len(s.rstrip("="))
    if pad > 2 or any(c not in B64 for c in s[:len(s) - pad]):
        return None
    if pad and len(s) < 4:
        return None
    body = s[:len(s) - pad]
    # Decoded six bits at a time; bits past the last byte are dropped, as the engine does
    acc = bits = 0
    out = bytearray()
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    for c in body:
        acc = (acc << 6 | alphabet.index(c)) & 0xFFFFFF
        bits += 6
        if bits >= 8:
            bits -= 8
            out.append(acc >> bits & 0xFF)
    return bytes(out)


# ---- the cases ----------------------------------------------------------------------------------

FILES = {}
BY_HASH = {}


def slug(name):
    out = "".join(ch if ch.isalnum() else "-" for ch in name.lower())
    while "--" in out:
        out = out.replace("--", "-")
    return out.strip("-")[:48].strip("-")


def file_value(name, data, ext):
    h = hashlib.sha256(data).hexdigest()
    if h not in BY_HASH:
        f = f"{slug(name)}-{h[:8]}.{ext}"
        BY_HASH[h] = f
        FILES[f] = data
    return {"file": BY_HASH[h]}


def read_own(data, params):
    md = params.get("maxDepth", 512)
    mi = params.get("maxItems", 16777216)
    if not data:
        raise Refused("empty")
    if data[:6] == b"bplist":
        return Binary(data, md, mi).read()
    utf16 = None
    head = data
    if head[:2] in (b"\xfe\xff", b"\xff\xfe"):
        utf16 = "be" if head[:2] == b"\xfe\xff" else "le"
        head = head[2:].decode("utf-16-" + utf16, errors="replace").encode("utf-8")
    elif head[:3] == b"\xef\xbb\xbf":
        head = head[3:]
    if head.lstrip(b" \t\r\n")[:1] == b"<":
        return Xml(data, md, mi, utf16).read()
    within = xml_within(data)
    if within is not None:
        raise Refused("plistAt", offset=within[0], end=within[1])
    raise Refused("notPlist", head=" ".join(f"{b:02X}" for b in data[:16]))


def xml_within(data):
    """An XML P-list's range further in, among the first 64 KiB, as (start, end): an XML declaration
    whose document, after white space and comments, starts with the plist DOCTYPE or a plist
    element, to just past its </plist> and the line break after it. A binary one inside other bytes
    gives none (its offsets are its own; bplist00 turns up by chance in images and archives)."""
    head = data[:64 * 1024]
    at = head.find(b"<?xml", 1)
    while at >= 0:
        decl = head.find(b"?>", at + 5)
        if decl < 0:
            break
        i = decl + 2
        rest = head[i:].lstrip(b" \t\r\n")
        i = len(head) - len(rest)
        while rest.startswith(b"<!--"):
            close = rest.find(b"-->", 4)
            if close < 0:
                break
            rest = rest[close + 3:].lstrip(b" \t\r\n")
            i = len(head) - len(rest)
        if rest.startswith((b"<!DOCTYPE plist", b"<plist>", b"<plist ")):
            close = head.find(b"</plist>", i)
            if close < 0:
                return None
            past = close + 8
            if head[past:past + 2] == b"\r\n":
                past += 2
            elif head[past:past + 1] in (b"\n", b"\r"):
                past += 1
            return at, past
        at = head.find(b"<?xml", at + 1)
    return None


CASES = []


def tree_sha256(tree):
    """The tree's SHA-256, minified as the runner writes it (its "treeSha256" form): a long
    array stays one line in the vectors"""
    text = json.dumps(tree, separators=(",", ":"), ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def case(name, data, params=None, plistlib_note=None, ext=None, value=None, expect=None, plistlib_input=None,
         by_hash=False):
    """A case: the input, and the record or the refusal this script's reader works out; an accepted
    case is read by plistlib too (`plistlib_input` in its place when plistlib needs the bytes laid out
    otherwise), unless `plistlib_note` says why it reads otherwise"""
    params = params or {}
    try:
        tree = read_own(data, params)
        if expect is not None:
            assert expect == "tree", f"{name}: expected {expect}, got a record"
        if plistlib_note is None:
            theirs = tree_of_plistlib(plistlib.loads(data if plistlib_input is None else plistlib_input))
            assert theirs == tree, f"{name}: plistlib reads\n{json.dumps(theirs)}\nthe script\n{json.dumps(tree)}"
        out = {"out": {"out": {"treeSha256": tree_sha256(tree)} if by_hash else {"tree": tree}}}
    except Refused as r:
        assert expect in (None, r.key), f"{name}: expected {expect}, refused {r.key} {r.values}"
        assert plistlib_note is None or plistlib_note.startswith("refused"), name
        out = {"error": {"key": f"{OP}.errors.{r.key}", "values": r.values}}
    if value is None:
        value = file_value(name, data, ext) if ext else {"hex": data.hex()}
    c = {"name": name}
    if params:
        c["params"] = params
    c["in"] = {"in": value}
    c.update(out)
    if plistlib_note:
        c["plistlib"] = plistlib_note
    CASES.append(c)


def xml_doc(body):
    return (XML_HEAD + body + XML_TAIL).encode("utf-8")


def real_files():
    info = {
        "CFBundleDevelopmentRegion": "en",
        "CFBundleDisplayName": "Field Notes",
        "CFBundleExecutable": "FieldNotes",
        "CFBundleIdentifier": "com.example.fieldnotes",
        "CFBundleInfoDictionaryVersion": "6.0",
        "CFBundleName": "Field Notes",
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": "2.4.1",
        "CFBundleSupportedPlatforms": ["MacOSX"],
        "CFBundleVersion": "241",
        "CFBundleDocumentTypes": [
            {"CFBundleTypeName": "Field Notes Document", "CFBundleTypeRole": "Editor",
             "LSHandlerRank": "Owner", "LSItemContentTypes": ["com.example.fieldnotes.note"]},
        ],
        "LSApplicationCategoryType": "public.app-category.productivity",
        "LSMinimumSystemVersion": "12.0",
        "NSHighResolutionCapable": True,
        "NSHumanReadableCopyright": "Copyright © 2026 Example Ltd. All rights reserved.",
        "NSPrincipalClass": "NSApplication",
        "NSSupportsAutomaticTermination": True,
        "NSSupportsSuddenTermination": False,
        "UTExportedTypeDeclarations": [
            {"UTTypeConformsTo": ["public.data", "public.content"], "UTTypeDescription": "Field Notes note",
             "UTTypeIdentifier": "com.example.fieldnotes.note",
             "UTTypeTagSpecification": {"public.filename-extension": ["fnote"]}},
        ],
    }
    case("an app's Info.plist, XML (plistlib's writer)",
         plistlib.dumps(info, fmt=plistlib.FMT_XML, sort_keys=False), ext="plist")
    case("the same Info.plist, binary (plistlib's writer: the copyright's UTF-16)",
         plistlib.dumps(info, fmt=plistlib.FMT_BINARY, sort_keys=False), ext="plist")
    prefs = {
        "NSWindow Frame MainWindow": "120 340 960 640 0 0 1728 1079 ",
        "LastLaunch": datetime.datetime(2026, 11, 30, 18, 42, 7),
        "LaunchCount": 57,
        "PlaybackVolume": 0.75,
        "ShowSidebar": True,
        "SidebarWidth": 248,
        "RecentDocuments": ["~/Documents/Trip to Delphi.fnote", "~/Documents/Groceries.fnote"],
        "SecurityBookmark": bytes(range(0x30, 0x30 + 48)) + b"\x00\xff\x10\x80",
        "SyncAccount": {"Enabled": True, "Interval": 900, "Server": "sync.example.com", "LastError": -1},
        "TimeZoneOffset": -18000,
        "ThumbnailScale": 1.5,
    }
    case("a preferences file, binary (plistlib's writer): a date, data, reals, a negative integer",
         plistlib.dumps(prefs, fmt=plistlib.FMT_BINARY, sort_keys=False), ext="plist")
    U = plistlib.UID
    archive = {
        "$version": 100000,
        "$archiver": "NSKeyedArchiver",
        "$top": {"root": U(1)},
        "$objects": [
            "$null",
            {"NS.keys": [U(2), U(3), U(4)], "NS.objects": [U(5), U(6), U(7)], "$class": U(9)},
            "title", "pages", "tags",
            "Trip to Delphi", 12,
            {"NS.objects": [U(8)], "$class": U(10)},
            "travel",
            {"$classname": "NSDictionary", "$classes": ["NSDictionary", "NSObject"]},
            {"$classname": "NSArray", "$classes": ["NSArray", "NSObject"]},
        ],
    }
    case("an NSKeyedArchiver archive, binary (plistlib's writer): UIDs as CF$UID",
         plistlib.dumps(archive, fmt=plistlib.FMT_BINARY, sort_keys=False), ext="plist")
    shared = {"name": "shared", "size": 3}
    case("a dict referenced twice (plistlib's writer shares it): it appears in both places",
         plistlib.dumps({"first": shared, "second": shared, "list": [shared, "x"]}, fmt=plistlib.FMT_BINARY,
                        sort_keys=False), ext="plist")
    # Repeated values, as CoreFoundation's writer and plistlib's store them: each equal scalar
    # once, every place a reference to it. Each is read, far below the copies' bound.
    flags = [i % 3 == 0 for i in range(20000)]
    case("20,000 booleans (plistlib's writer: true and false stored once each)",
         plistlib.dumps(flags, fmt=plistlib.FMT_BINARY), ext="plist", by_hash=True)
    grid = [[(x * 7 + y * 3) % 5 // 4 for x in range(100)] for y in range(100)]
    case("a 100 by 100 grid of 0 and 1 (plistlib's writer: 0 and 1 stored once each)",
         plistlib.dumps(grid, fmt=plistlib.FMT_BINARY), ext="plist", by_hash=True)
    levels = [(i * 37 + i // 256) % 256 for i in range(65536)]
    case("65,536 values of 0 to 255 (plistlib's writer: each value stored once)",
         plistlib.dumps(levels, fmt=plistlib.FMT_BINARY), ext="plist", by_hash=True)


def binary_types():
    # Each integer width: 1, 2 and 4 bytes unsigned, 8 signed, 16 unsigned
    objs = [o_array(list(range(1, 15))),
            o_int(0, 1), o_int(255, 1), o_int(65535, 2), o_int(4294967295, 4),
            o_int(-1, 8), o_int(-(1 << 63), 8), o_int((1 << 63) - 1, 8),
            o_int(0x0123456789ABCDEF, 16), o_int(1 << 64, 16),
            o_int(7, 8), o_int(300, 4), o_int(5, 16), o_int(0, 16)]
    case("integers of each width: 1, 2, 4 unsigned, 8 signed, 16 unsigned", bplist(objs))
    case("a 16-byte integer with its top bit set: unsigned, 2^128 - 1",
         bplist([o_array([1, 2]), o_int((1 << 128) - 1, 16), o_int(1 << 127, 16)]),
         plistlib_note="plistlib reads a 16-byte integer signed: -1 and -2^127")
    reals = [0.1, 0.75, -2.5, 1e16, 1e-05, 123456789012345680000.0, 1000000.0, 5.0, -0.0,
             5e-324, 1.7976931348623157e308, float("nan"), float("inf"), float("-inf")]
    objs = [o_array(list(range(1, len(reals) + 3)))] + [o_real(r) for r in reals] + [o_real(0.1, 4), o_real(3.5, 4)]
    case("reals: 8 bytes, the shortest text that reads back; NaN and the infinities; 4-byte reals as binary64",
         bplist(objs))
    objs = [o_array([1, 2, 3, 4, 5]), o_date(0.0), o_date(786225727.25), o_date(-978307200.0),
            o_date(-63113904000.0), o_date(252423993599.9)]
    case("dates: seconds from 2001-01-01, whole seconds, 1970, the years 0001 and 9999", bplist(objs))
    objs = [o_array([1, 2, 3, 4, 5, 6]), o_data(b""), o_data(b"\x00"), o_data(b"\xff\xfe"),
            o_data(b"abc"), o_data(bytes(range(40))), o_data(b"xyz", long=True)]
    case("data: empty, short, a long count, a count written long", bplist(objs))
    objs = [o_array([1, 2, 3, 4, 5, 6, 7, 8]), o_ascii(""), o_ascii("plain ASCII"), o_ascii("x" * 20),
            o_utf16("été"), o_utf16("\U0001F600 grin"), o_utf16("中文" * 10),
            o_ascii("\"quoted\"\t\\\n\x00", long=True), o_utf16("")]
    case("strings: ASCII and UTF-16 (a surrogate pair), long counts, escapes and NUL", bplist(objs))
    objs = [o_array([1, 2, 3, 4]), o_uid(0, 1), o_uid(258, 2), o_uid(0xFFFFFFFF, 4), o_uid(7, 8)]
    case("UIDs of 1, 2, 4 and 8 bytes", bplist(objs))
    objs = [o_dict([1, 2, 3, 4], [5, 6, 7, 8]), o_ascii("t"), o_ascii("f"), o_ascii("empty array"),
            o_ascii("empty dict"), o_raw(b"\x09"), o_raw(b"\x08"), o_array([]), o_dict([], [])]
    case("true, false, an empty array, an empty dict", bplist(objs))
    objs = [o_dict([1, 2, 1], [3, 4, 5]), o_ascii("a"), o_ascii("b"), o_int(1, 1), o_int(2, 1), o_int(3, 1)]
    case("a dict with a name twice: both kept, the first shadowed", bplist(objs),
         plistlib_note="plistlib keeps the last value, at the first name's place")
    objs = [o_ascii("only a string")]
    case("a top object that isn't a container", bplist(objs))
    objs = [o_array([1, 1, 1]), o_dict([2], [3]), o_ascii("k"), o_array([4, 4]), o_int(9, 1)]
    case("an object referenced from several places: each place has it", bplist(objs))
    objs = [o_array([1]), o_ascii("x"), o_ascii("unreferenced")]
    case("an object no reference reaches, and the top object not first", bplist(objs, top=0))
    # Deepest nesting's default, 512 arrays, is read; 513 are refused
    for n in (512, 513):
        deep = [o_array([i + 1]) for i in range(n)] + [o_ascii("bottom")]
        case(f"{n} arrays inside each other", bplist(deep, ref_size=2),
             expect="tree" if n == 512 else "limitDepth")
    # Past 1 MiB: an object no reference reaches holds a megabyte, the rest are small
    head = b"bplist00" + bytes([0x4F, 0x12]) + be(BIG, 4)
    gap_end = len(head) + BIG
    rest = [o_dict([1, 2], [3, 4]), o_ascii("name"), o_ascii("size"), o_ascii("big file"), o_int(BIG, 4)]
    body = bytearray()
    offsets = []
    for o in rest:
        offsets.append(gap_end + len(body))
        body += o.encode(1)
    table = gap_end + len(body)
    tail = bytes(body) + b"".join(be(o, 4) for o in offsets) + bytes(6) + bytes([4, 1]) + be(len(rest), 8) + \
        be(0, 8) + be(table, 8)
    data = head + bytes(i & 0xFF for i in range(BIG)) + tail
    value = {"concat": [{"hex": head.hex()}, {"generate": {"pattern": "counter", "size": BIG}}, {"hex": tail.hex()}]}
    case("past 1 MiB: a megabyte of data no reference reaches, before the objects", data, value=value)


def binary_refusals():
    ok = [o_array([1]), o_ascii("x")]
    good = bplist(ok)
    case("binary: shorter than a header, an object and a trailer", b"bplist00" + bytes(20), expect="binaryShort")
    case("binary: bplist15, a version Parse P-list doesn't read", b"bplist15" + good[8:], expect="binaryVersion")
    case("binary: offsets of 0 bytes", bplist(ok, trailer={"offSize": 0}), expect="trailerSizes")
    case("binary: references of 9 bytes", bplist(ok, trailer={"refSize": 9}), expect="trailerSizes")
    case("binary: no objects", bplist(ok, trailer={"count": 0}), expect="trailerCount")
    case("binary: the top object past the objects", bplist(ok, trailer={"top": 2}), expect="trailerCount")
    case("binary: the offset table past the file", bplist(ok, trailer={"table": 400}), expect="trailerTable")
    case("binary: the offset table not ending at the trailer", bplist(ok, trailer={"count": 1}),
         expect="trailerTable")
    case("binary: an offset into the offset table",
         bplist([o_array([1]), o_ascii("x")], off_size=1)[:-34] + bytes([14]) + bplist(ok)[-33:],
         expect="offsetPast")
    case("binary: a reference past the objects", bplist([o_array([1, 7]), o_ascii("x")]), expect="refPast")
    case("binary: a string running into the offset table", bplist([o_array([1]), o_raw(b"\x5a" + b"abc")]),
         expect="objectPast")
    case("binary: a count that isn't an integer", bplist([o_array([1]), o_raw(b"\x5f\x5a" + b"x")]),
         expect="badCount")
    case("binary: a count of 16 bytes", bplist([o_array([1]), o_raw(b"\x4f\x14" + bytes(16))]),
         expect="badCount")
    for marker, what in ((0x00, "null (bplist0? only)"), (0x0F, "fill"), (0x0C, "a URL"), (0x15, "a 32-byte integer"),
                         (0x24, "a 16-byte real"), (0x34, "a date of another size"), (0x71, "a UTF-8 string"),
                         (0x90, "an unused marker"), (0xE0, "an unused marker"), (0xF5, "an unused marker")):
        case(f"binary: {what}, marker {marker:02X}", bplist([o_array([1]), o_raw(bytes([marker]) + bytes(40))]),
             expect="unknownMarker")
    case("binary: a set", bplist([o_array([1]), o_raw(b"\xc1\x02"), o_ascii("x")]), expect="binarySet")
    case("binary: an ordered set", bplist([o_array([1]), o_raw(b"\xb1\x02"), o_ascii("x")]), expect="binarySet")
    case("binary: an ASCII string with a byte past ASCII", bplist([o_array([1]), o_ascii(b"caf\xe9")]),
         expect="notAscii")
    case("binary: a UTF-16 string with a lone high surrogate", bplist([o_array([1]), o_utf16([0x41, 0xD800, 0x42])]),
         expect="loneSurrogate")
    case("binary: a UTF-16 string ending in a high surrogate", bplist([o_array([1]), o_utf16([0x41, 0xDBFF])]),
         expect="loneSurrogate")
    case("binary: a UTF-16 string with a lone low surrogate", bplist([o_array([1]), o_utf16([0xDC00])]),
         expect="loneSurrogate")
    case("binary: a date that isn't a number", bplist([o_array([1]), o_date(float("nan"))]), expect="binaryDate")
    case("binary: a date past the year 9999", bplist([o_array([1]), o_date(1e12)]), expect="binaryDate")
    case("binary: a UID past 32 bits", bplist([o_array([1]), o_uid(1 << 32, 5)]), expect="uidRange")
    case("binary: a dict's key that's an integer",
         bplist([o_dict([1], [2]), o_int(1, 1), o_ascii("v")]), expect="keyNotString")
    case("binary: a dict's key that's a dict",
         bplist([o_dict([2], [1]), o_ascii("v"), o_dict([], [])]), expect="keyNotString")
    case("binary: an array that contains itself", bplist([o_array([1, 0]), o_ascii("x")]), expect="cycle")
    case("binary: two arrays that contain each other",
         bplist([o_dict([1], [2]), o_ascii("a"), o_array([3]), o_array([2])]), expect="cycle")
    # A small forged file: 24 arrays of two references to the next, 2^24 values in all
    objs = [o_array([i + 1, i + 1]) for i in range(24)] + [o_ascii("leaf")]
    case("binary: 24 arrays each referring twice to the next stops at Most items", bplist(objs),
         params={"maxItems": 1000}, expect="limitItems")
    # The same, 25 deep: 2^25 values and about 0.5 GiB of record from 146 bytes, stopped by its copies
    objs = [o_array([i + 1, i + 1]) for i in range(25)] + [o_ascii("leaf")]
    case("binary: 25 arrays each referring twice to the next copies too often", bplist(objs),
         expect="tooManyCopies")
    # One 4 KiB string, and an array of 400 references to it
    objs = [o_array([1] * 400), o_ascii("x" * 4096)]
    case("binary: an array of 400 references to one 4 KiB string copies too much text", bplist(objs),
         expect="tooManyCopies")
    # A dict whose 300 keys are one 2 KiB string (a name 300 times), each with the integer 1
    objs = [o_dict([1] * 300, [2] * 300), o_ascii("k" * 2048), o_int(1, 1)]
    case("binary: a dict's 300 keys all one 2 KiB string copy too much text", bplist(objs),
         plistlib_note="refused: plistlib keeps one member of a name given 300 times",
         expect="tooManyCopies")
    objs = [o_array([i + 1]) for i in range(10)] + [o_ascii("bottom")]
    case("binary: nesting past Deepest nesting", bplist(objs), params={"maxDepth": 8}, expect="limitDepth")
    case("binary: a UID counts as its object and its number", bplist([o_array([1]), o_uid(3, 1)]),
         params={"maxItems": 2}, expect="limitItems")


def xml_cases():
    body = ("<dict>\n\t<key>CFBundleIdentifier</key>\n\t<string>com.example.fieldnotes</string>\n"
            "\t<key>Count</key>\n\t<integer>42</integer>\n\t<key>Ratio</key>\n\t<real>0.25</real>\n"
            "\t<key>Created</key>\n\t<date>2026-12-04T09:30:00Z</date>\n"
            "\t<key>Icon</key>\n\t<data>\n\tiVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ\n\tAAAADUlEQVR42mNk\n\t</data>\n"
            "\t<key>Enabled</key>\n\t<true/>\n\t<key>Hidden</key>\n\t<false/>\n"
            "\t<key>Tags</key>\n\t<array>\n\t\t<string>a</string>\n\t\t<string>b</string>\n\t</array>\n"
            "\t<key>Empty</key>\n\t<array/>\n\t<key>Nested</key>\n\t<dict/>\n</dict>\n")
    case("XML: every element", xml_doc(body))
    body = ("<array>\n<integer>0x1F</integer>\n<integer>-42</integer>\n<integer>+7</integer>\n"
            "<integer> 12 </integer>\n<integer>- 5</integer>\n<integer>0X00ff</integer>\n"
            "<integer>18446744073709551615</integer>\n<integer>-9223372036854775808</integer>\n"
            "<integer>000</integer>\n<integer>-0</integer>\n</array>\n")
    case("XML: integers in CoreFoundation's grammar (hex, signs, white space, 2^64 - 1)", xml_doc(body),
         plistlib_note="plistlib's int() refuses white space after the sign (- 5), which CoreFoundation reads")
    body = ("<array>\n<real>0.1</real>\n<real>1e16</real>\n<real>5</real>\n<real>-0.0</real>\n<real>.5</real>\n"
            "<real>2.</real>\n<real>1E-5</real>\n<real>+3.25</real>\n<real>nan</real>\n<real>NaN</real>\n"
            "<real>inf</real>\n<real>+infinity</real>\n<real>-INF</real>\n<real>-infinity</real>\n"
            "<real> 6.5 </real>\n<real>123456789012345678901234567890</real>\n</array>\n")
    case("XML: reals, NaN and the infinities in CoreFoundation's words", xml_doc(body))
    body = ("<array>\n<string>&lt;tag&gt; &amp; &quot;q&quot; &apos;a&apos; &#x263A; &#233;</string>\n"
            "<string><![CDATA[<raw> & text]]></string>\n<string>a<!-- a comment -->b</string>\n"
            "<string>line one\r\nline two\rline three</string>\n<string>  spaces kept  </string>\n"
            "<string></string>\n<string/>\n<string>café 中文 \U0001F600</string>\n</array>\n")
    case("XML: strings with references, CDATA, a comment between, line ends, spaces, empty", xml_doc(body))
    body = ("<array>\n<date>2026-12-04T09:30:00Z</date>\n<date>0001-01-01T00:00:00Z</date>\n"
            "<date>9999-12-31T23:59:59Z</date>\n<date>2024-02-29T12:00:00Z</date>\n"
            "<data></data>\n<data>AA==</data>\n<data>  QU  JD\n  RA==  </data>\n<data>/+8=</data>\n</array>\n")
    case("XML: dates and data", xml_doc(body))
    body = ("<dict>\n<key>a</key><integer>1</integer>\n<key>b</key><integer>2</integer>\n"
            "<key>a</key><integer>3</integer>\n</dict>\n")
    case("XML: a dict with a name twice: both kept, the first shadowed", xml_doc(body),
         plistlib_note="plistlib keeps the last value, at the first name's place")
    body = ("<dict>\n<key>$top</key>\n<dict><key>root</key><dict><key>CF$UID</key><integer>1</integer></dict></dict>\n"
            "</dict>\n")
    case("XML: a UID as Apple's XML writes it, a CF$UID dict", xml_doc(body))
    case("XML: a plist of one string, no declaration", b'<plist version="1.0"><string>alone</string></plist>')
    case("XML: UTF-16 with a byte order mark",
         "\ufeff".encode("utf-16-le") + (XML_HEAD.replace("UTF-8", "UTF-16") +
                                          "<dict><key>näme</key><string>中</string></dict>\n" +
                                          XML_TAIL).encode("utf-16-le"))
    case("XML: a UTF-8 byte order mark and white space first, no declaration",
         b"\xef\xbb\xbf\n  <plist version=\"1.0\"><array><true/></array></plist>\n",
         plistlib_input=b"<plist version=\"1.0\"><array><true/></array></plist>")
    # Past 1 MiB: a comment of a megabyte before the dict
    head = (XML_HEAD + "<!-- ").encode()
    tail = (" -->\n<dict><key>after</key><string>the comment</string></dict>\n" + XML_TAIL).encode()
    text = ("plist " * (BIG // 6 + 1))[:BIG].encode()
    data = head + text + tail
    value = {"concat": [{"hex": head.hex()}, {"generate": {"pattern": "repeat", "text": "plist ", "size": BIG}},
                        {"hex": tail.hex()}]}
    case("XML past 1 MiB: a megabyte's comment before the dict", data, value=value)


def xml_refusals():
    def doc(body):
        return xml_doc(body)

    data = doc("<dict><key>a</key><string>x</string>\n")
    case("XML: not well-formed (the plist's end tag closes the dict)", data, expect="badXml")
    CASES[-1]["error"]["values"] = dict(zip(("line", "column", "offset"),
                                            map(str, line_column(data, data.index(b"</plist>")) +
                                                (data.index(b"</plist>"),))))
    data = b'<?xml version="1.0"?>\n<dict><key>a</key><string>x</string></dict>\n'
    case("XML: a root element that isn't plist", data, expect="notPlistXml")
    case("XML: an empty plist", doc(""), expect="emptyPlist")
    case("XML: two values in the plist", doc("<string>a</string>\n<string>b</string>\n"), expect="plistTwo")
    case("XML: a key in an array", doc("<array><key>k</key></array>\n"), expect="keyOutside")
    case("XML: a key in the plist", doc("<key>k</key>\n"), expect="keyOutside")
    case("XML: text in a dict", doc("<dict>\n  stray\n</dict>\n"), expect="strayText")
    case("XML: an element in a string", doc("<string>a<b/>c</string>\n"), expect="textOnly")
    case("XML: a dict's value with no key", doc("<dict><string>v</string></dict>\n"), expect="keyMissing")
    case("XML: a key with no value", doc("<dict><key>a</key><string>v</string><key>b</key></dict>\n"),
         expect="valueMissing")
    case("XML: two keys in a row", doc("<dict><key>a</key><key>b</key><string>v</string></dict>\n"),
         expect="valueMissing")
    for t in ("12a", "", "0x", "1.5", "- ", "0xG1", "1 2"):
        case(f"XML: <integer>{t}</integer>", doc(f"<integer>{t}</integer>\n"), expect="badInteger")
    for t in ("18446744073709551616", "-9223372036854775809", "0x10000000000000000"):
        case(f"XML: <integer>{t}</integer>, out of range", doc(f"<integer>{t}</integer>\n"), expect="integerRange")
    for t in ("1.2.3", "", "e5", "1e", "0x10", "infinite", "+nan", "1e999", "1,5"):
        case(f"XML: <real>{t}</real>", doc(f"<real>{t}</real>\n"), expect="badReal")
    case("XML: a long <integer> is quoted in part", doc("<integer>" + "7" * 58 + chr(0xE9) * 4 + "x</integer>\n"),
         expect="badInteger")
    case("XML: <true> with text", doc("<true>yes</true>\n"), expect="notEmpty")
    for t in ("2024-02-30T00:00:00Z", "2024-01-02", "2024-01-02T03:04:05", "0000-01-01T00:00:00Z",
              "2024-01-02T24:00:00Z", " 2024-01-02T03:04:05Z", "2024-1-02T03:04:05Z"):
        case(f"XML: <date>{t}</date>", doc(f"<date>{t}</date>\n"), expect="badDate")
    for t in ("AB$=", "ABC", "A===", "AB=C", "=AAA"):
        case(f"XML: <data>{t}</data>", doc(f"<data>{t}</data>\n"), expect="badBase64")
    case("XML: an element a P-list hasn't", doc("<dict><key>a</key><set/></dict>\n"), expect="unknownElement")
    case("XML: nesting past Deepest nesting", doc("<array>" * 10 + "</array>" * 10 + "\n"),
         params={"maxDepth": 8}, expect="limitDepth")
    case("XML: elements nested past what the XML reader holds", doc("<array>" * 4100 + "</array>" * 4100 + "\n"),
         expect="limitDepth")
    case("XML: more values than Most items", doc("<array>" + "<true/>" * 20 + "</array>\n"),
         params={"maxItems": 10}, expect="limitItems")


def der(tag, body):
    """A DER element: its tag, its length (short or long form) and its body"""
    n = len(body)
    if n < 0x80:
        return bytes([tag]) + bytes([n]) + body
    size = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([tag, 0x80 | len(size)]) + size + body


def signed_profile():
    """A provisioning profile's shape: CMS SignedData (RFC 5652) around an XML P-list, its content an
    OCTET STRING; no certificates and no signer, which the bytes before the P-list don't need"""
    profile = {
        "AppIDName": "Field Notes",
        "CreationDate": datetime.datetime(2026, 12, 4, 9, 30),
        "ExpirationDate": datetime.datetime(2027, 12, 4, 9, 30),
        "Name": "Field Notes Development",
        "Platform": ["iOS"],
        "TeamIdentifier": ["A1B2C3D4E5"],
        "TimeToLive": 365,
        "UUID": "6f1c2a9e-3b7d-4e2a-9c51-0d8e7f4b2a16",
        "Version": 1,
    }
    content = der(0x30, der(0x06, bytes.fromhex("2a864886f70d010701")) +
                  der(0xA0, der(0x04, plistlib.dumps(profile, fmt=plistlib.FMT_XML))))
    sha256 = der(0x30, der(0x06, bytes.fromhex("608648016503040201")) + der(0x05, b""))
    signed = der(0x30, der(0x02, b"\x01") + der(0x31, sha256) + content + der(0x31, b""))
    return der(0x30, der(0x06, bytes.fromhex("2a864886f70d010702")) + der(0xA0, signed))


def other_refusals():
    case("empty", b"", expect="empty")
    case("not a P-list: text", b"hello, world\n", expect="notPlist")
    case("not a P-list: old-style text P-list", b'{ key = "value"; }\n', expect="notPlist")
    data = signed_profile()
    case("not a P-list: a signed provisioning profile, its XML P-list inside CMS", data,
         ext="mobileprovision", expect="plistAt")
    # The P-list's range: its declaration to just past </plist> and its line break, before the
    # SignedData's last two bytes (an empty signer set)
    assert CASES[-1]["error"]["values"] == {"offset": str(data.index(b"<?xml")),
                                            "end": str(data.index(b"</plist>") + 9)}
    assert data.index(b"</plist>") + 9 == len(data) - 2
    # An iPhone photo's shape: Exif in APP1, its maker note (Apple's) a binary P-list; Detect
    # format's words, since a binary P-list's offsets are its own
    maker = b"Apple iOS\x00\x00\x01MM" + plistlib.dumps({"HDRGain": 0.5, "Orientation": 1},
                                                          fmt=plistlib.FMT_BINARY)
    exif = b"Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08" + maker
    jpeg = (b"\xff\xd8" + b"\xff\xe1" + (len(exif) + 2).to_bytes(2, "big") + exif +
            b"\xff\xdb\x00\x43\x00" + bytes(range(1, 65)) + b"\xff\xd9")
    case("not a P-list: a JPEG whose Exif holds a binary P-list, named by Detect format", jpeg,
         expect="notPlist")
    CASES[-1]["error"] = {"key": f"{OP}.errors.notPlistIs", "values": {"format": "JPEG image"}}
    png = bytes.fromhex("89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C489")
    case("not a P-list: a PNG, named by Detect format", png, expect="notPlist")
    CASES[-1]["error"] = {"key": f"{OP}.errors.notPlistIs", "values": {"format": "PNG image"}}


def cases():
    CASES.clear()
    FILES.clear()
    BY_HASH.clear()
    real_files()
    binary_types()
    binary_refusals()
    xml_cases()
    xml_refusals()
    other_refusals()
    return list(CASES)


# ---- the examples -------------------------------------------------------------------------------

EXAMPLE_INFO = (XML_HEAD + "<dict>\n\t<key>CFBundleIdentifier</key>\n\t<string>com.example.fieldnotes</string>\n"
                "\t<key>CFBundleShortVersionString</key>\n\t<string>2.4.1</string>\n</dict>\n" + XML_TAIL)


def example_binary():
    objs = [o_dict([1, 2, 3], [4, 5, 6]), o_ascii("name"), o_ascii("modified"), o_ascii("thumbnail"),
            o_ascii("notes.txt"), o_date(786225727.0), o_data(b"\x89PNG\r\n")]
    return bplist(objs)


def example_archive():
    U = plistlib.UID
    return plistlib.dumps({"$top": {"root": U(1)}, "$objects": ["$null", "Delphi"]}, fmt=plistlib.FMT_BINARY,
                          sort_keys=False)


def json_text(tree, indent):
    """Format JSON's text of a tree: dates and data as strings"""
    def plain(t):
        if isinstance(t, dict) and "object" in t:
            return {k: plain(v) for k, v, *_ in t["object"]}
        if isinstance(t, dict) and "number" in t:
            return json.loads(t["number"])
        if isinstance(t, dict):
            return next(iter(t.values()))
        if isinstance(t, list):
            return [plain(x) for x in t]
        return t
    if indent:
        return json.dumps(plain(tree), indent=2, ensure_ascii=False)
    return json.dumps(plain(tree), separators=(",", ":"), ensure_ascii=False)


def op_version(op_id):
    """An op's version, from its op.json: the examples run each op at the version it has"""
    for root, _dirs, files in os.walk(os.path.join(REPO, "src-shared", "ops")):
        if "op.json" in files:
            with open(os.path.join(root, "op.json"), encoding="utf-8") as f:
                spec = json.load(f)
            if spec.get("id") == op_id:
                return spec["version"]
    raise KeyError(op_id)


def examples():
    info = Xml(EXAMPLE_INFO.encode()).read()
    bundle = dict((k, v) for k, v, *_ in info["object"])["CFBundleIdentifier"]
    binary = example_binary()
    archive = example_archive()
    src = "written by hand; the expected text from scripts/bitsmixer/plist-oracle.py"
    parse = {"type": "op", "op": OP, "opVersion": op_version(OP)}
    json_version = op_version("format.json.format")
    return {
        "$schema": "../../examples.schema.json",
        "examples": [
            {
                "id": "info-plist-bundle-id",
                "source": src,
                "graph": {
                    "nodes": {
                        "plist": {"type": "input", "value": {"text": EXAMPLE_INFO, "valueType": "text"}},
                        "parse": parse,
                        "bundleId": {"type": "op", "op": "record.path.text",
                                     "opVersion": op_version("record.path.text"),
                                     "params": {"path": "$.CFBundleIdentifier"}},
                    },
                    "wires": [{"from": "plist.out", "to": "parse.in"}, {"from": "parse.out", "to": "bundleId.in"}],
                },
                "steps": [{"name": "The bundle id, pinned", "request": {"node": "bundleId"},
                           "expect": {"outcome": "value", "out": {"text": bundle}}}],
            },
            {
                "id": "binary-date-data",
                "source": src,
                "graph": {
                    "nodes": {
                        "plist": {"type": "input", "value": {"hex": binary.hex()}},
                        "parse": parse,
                        "json": {"type": "op", "op": "format.json.format", "opVersion": json_version},
                    },
                    "wires": [{"from": "plist.out", "to": "parse.in"}, {"from": "parse.out", "to": "json.in"}],
                },
                "steps": [{"name": "The date in ISO 8601 and the data in Base64, as JSON strings",
                           "request": {"node": "json"},
                           "expect": {"outcome": "value",
                                      "out": {"text": json_text(Binary(binary).read(), True)}}}],
            },
            {
                "id": "keyed-archive-uid",
                "source": src,
                "graph": {
                    "nodes": {
                        "plist": {"type": "input", "value": {"hex": archive.hex()}},
                        "parse": parse,
                        "json": {"type": "op", "op": "format.json.format", "opVersion": json_version,
                                 "params": {"style": "minified"}},
                    },
                    "wires": [{"from": "plist.out", "to": "parse.in"}, {"from": "parse.out", "to": "json.in"}],
                },
                "steps": [{"name": "A keyed archive's UID as CF$UID", "request": {"node": "json"},
                           "expect": {"outcome": "value",
                                      "out": {"text": json_text(Binary(archive).read(), False)}}}],
            },
        ],
    }


def write_json(path, value):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(value, indent=2, ensure_ascii=False) + "\n")


def main():
    sys.setrecursionlimit(20000)
    args = sys.argv[1:]
    cs = cases()
    doc = {"source": SOURCE, "made": "python -I -B scripts/bitsmixer/plist-oracle.py --write", "cases": cs}
    ex = examples()
    made = os.path.join(DIR, "made.json")
    ex_path = os.path.join(OP_DIR, "examples.json")
    if "--write" in args:
        os.makedirs(DIR, exist_ok=True)
        for f in os.listdir(DIR):
            if f != "made.json" and f not in FILES:
                os.remove(os.path.join(DIR, f))
        for f, data in FILES.items():
            with open(os.path.join(DIR, f), "wb") as out:
                out.write(data)
        write_json(made, doc)
        write_json(ex_path, ex)
        print(f"made.json: {len(cs)} cases; {len(FILES)} files, {sum(map(len, FILES.values())):,} bytes; "
              f"examples.json: {len(ex['examples'])} examples")
        return 0
    bad = 0
    if json.load(open(made, encoding="utf-8")) != json.loads(json.dumps(doc)):
        bad += 1
        print("made.json isn't what --write writes")
    if json.load(open(ex_path, encoding="utf-8")) != json.loads(json.dumps(ex)):
        bad += 1
        print("examples.json isn't what --write writes")
    on_disk = {f for f in os.listdir(DIR) if f != "made.json"}
    if on_disk != set(FILES):
        bad += 1
        print("the files aren't the ones --write writes")
    for f in on_disk & set(FILES):
        with open(os.path.join(DIR, f), "rb") as x:
            if x.read() != FILES[f]:
                bad += 1
                print(f"{f} isn't what --write writes")
    accepted = sum(1 for c in cs if "out" in c)
    with_plistlib = sum(1 for c in cs if "out" in c and "plistlib" not in c)
    print(f"plist-oracle: {len(cs)} cases ({accepted} accepted, {with_plistlib} of them read by plistlib alike; "
          f"{len(cs) - accepted} refused), {len(FILES)} files, {len(ex['examples'])} examples, {bad} different")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
