#!/usr/bin/env python3
"""Keys and certificates: the expected outputs of PEM, OID, Parse ASN.1, Parse X.509 and Public
key, worked out outside the engine (the standard library only).

    python -I -B scripts/bitsmixer/pki-oracle.py [--write] [--check]

The fixtures (certificates, keys, a CRL, a CSR, a hand-built certificate) are made once by
scripts/bitsmixer/pki-fixtures.py with Git's openssl.exe; this script only reads them.

- **DER.** This script's own reader (X.690) walks each input and builds the Parse ASN.1 tree by
  ENGINE.md's "Parse ASN.1" rules: each element's class, tag, type, offsets and lengths, its value
  by type, an OCTET STRING's or a BIT STRING's elements nested, BER's indefinite lengths, the
  limits and the trailing bytes. An OID's name is OpenSSL's long name, from Python's own OpenSSL
  (ssl._ssl.txt2obj), so a name only one of the two OpenSSL versions knows is listed in NAMES.
- **PEM.** RFC 7468's text read by this script's own lines; each decoded block is checked with
  base64 and ssl.PEM_cert_to_DER_cert, each encoded one with ssl.DER_cert_to_PEM_cert.
- **OIDs.** Encoded and decoded by hand (X.690 8.19) with Python's integers: arcs of any size.
- **X.509.** Each certificate, CRL and CSR read from its DER by this script's reader into the
  record ENGINE.md names; names as OpenSSL's RFC 2253 text; the extensions decoded by hand. Each
  certificate is read by ssl._ssl._test_decode_cert too (from a temporary file), and its subject,
  issuer, dates, serial and SAN must agree. A self-signed certificate's signature (RSA PKCS #1
  v1.5, Ed25519) and a CSR's (ECDSA P-384) are verified here by hand.
- **Public keys.** The expected SubjectPublicKeyInfo of each key is openssl.exe's (the fixtures'
  .pub.pem files, from `openssl pkey -pubout`); its record is read here from the DER.

A refusal whose words quote OpenSSL (notPki, notKind, badKey, notKey) is checked by its key alone
when OpenSSL's reason is in it; with the ops' own reason (bytes left over) its values are checked too:
OpenSSL's packed error code isn't something this script can work out.

Without --write the vectors, examples, round trips and the graph scenario must hold what this
script makes (as JSON values: check-format lays them out); --write writes them.
"""
import base64
import hashlib
import ipaddress
import json
import os
import ssl
import sys
import tempfile

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OPS = os.path.join(REPO, "src-shared", "ops")
X509_DIR = os.path.join(OPS, "pki", "x509-parse", "vectors")
KEY_DIR = os.path.join(OPS, "pki", "public-key", "vectors")
# Files of nothing but PEM blocks, as openssl writes them (pki-fixtures.py)
PEM_DIR = os.path.join(OPS, "encode", "pem-encode", "vectors")
MADE = "python -I -B scripts/bitsmixer/pki-oracle.py --write"
SOURCE = ("scripts/bitsmixer/pki-oracle.py: fixtures made by scripts/bitsmixer/pki-fixtures.py with "
          "openssl.exe; each expected output worked out by the script's own DER, PEM and OID readers, "
          "checked with Python's ssl module")

# OIDs whose OpenSSL long name differs between Python's OpenSSL (3.0) and the engine's (3.6)
NAMES = {}


class Refused(Exception):
    def __init__(self, key, **values):
        super().__init__(key)
        self.key = key
        self.values = {k: str(v) for k, v in values.items()}


def fixture(folder, name):
    with open(os.path.join(folder, name), "rb") as f:
        return f.read()


def num(n):
    return {"number": str(n)}


def obj(*members):
    return {"object": [list(m) for m in members]}


# ---- DER (X.690) ---------------------------------------------------------------------------------

def header(d, at, end, parent):
    """An element's header at `at` within [at, end): (cls, constructed, tag, headerLength,
    indefinite, length). Refused with ENGINE.md's words"""
    i = at
    if i >= end:
        raise Refused("headerCut", offset=at)
    b = d[i]
    i += 1
    cls, cons, tag = b >> 6, bool(b & 0x20), b & 0x1F
    if tag == 0x1F:
        tag = 0
        while True:
            if i >= end:
                raise Refused("headerCut", offset=at)
            t = d[i]
            i += 1
            if tag >> 57:
                raise Refused("tagHuge", offset=at)
            tag = (tag << 7) | (t & 0x7F)
            if not t & 0x80:
                break
    if i >= end:
        raise Refused("headerCut", offset=at)
    first = d[i]
    i += 1
    indefinite, length = False, 0
    if first == 0x80:
        if not cons:
            raise Refused("indefinitePrimitive", offset=at)
        indefinite = True
    elif first & 0x80:
        k = first & 0x7F
        if k == 0x7F:
            raise Refused("lengthReserved", offset=at)
        if end - i < k:
            raise Refused("headerCut", offset=at)
        for j in range(k):
            if length >> 56:
                raise Refused("lengthHuge", offset=at)
            length = (length << 8) | d[i + j]
        i += k
    else:
        length = first
    hl = i - at
    if not indefinite and length > end - i:
        raise Refused("lengthPastParent" if parent else "lengthPastEnd", offset=at, length=length, end=end)
    return cls, cons, tag, hl, indefinite, length


UNIVERSAL = {0: "END-OF-CONTENTS", 1: "BOOLEAN", 2: "INTEGER", 3: "BIT STRING", 4: "OCTET STRING", 5: "NULL",
             6: "OBJECT IDENTIFIER", 7: "ObjectDescriptor", 8: "EXTERNAL", 9: "REAL", 10: "ENUMERATED",
             11: "EMBEDDED PDV", 12: "UTF8String", 13: "RELATIVE-OID", 14: "TIME", 16: "SEQUENCE", 17: "SET",
             18: "NumericString", 19: "PrintableString", 20: "TeletexString", 21: "VideotexString",
             22: "IA5String", 23: "UTCTime", 24: "GeneralizedTime", 25: "GraphicString", 26: "VisibleString",
             27: "GeneralString", 28: "UniversalString", 29: "CHARACTER STRING", 30: "BMPString", 31: "DATE",
             32: "TIME-OF-DAY", 33: "DATE-TIME", 34: "DURATION", 35: "OID-IRI", 36: "RELATIVE-OID-IRI"}
CLASSES = ["universal", "application", "context", "private"]


def type_name(cls, tag):
    if cls == 0:
        return UNIVERSAL.get(tag, f"[UNIVERSAL {tag}]")
    if cls == 2:
        return f"[{tag}]"
    return f"[APPLICATION {tag}]" if cls == 1 else f"[PRIVATE {tag}]"


def integer_decimal(c):
    if not c or len(c) > 4096:
        return None
    return str(int.from_bytes(c, "big", signed=True))


def oid_decode(c, relative=False):
    """X.690 8.19: content to dotted text. Refused: empty, nonMinimal {offset}, truncated {offset}"""
    if not c:
        raise Refused("empty")
    arcs, i = [], 0
    while i < len(c):
        start = i
        if c[i] == 0x80:
            raise Refused("nonMinimal", offset=i)
        v = 0
        while i < len(c) and c[i] & 0x80:
            v = (v << 7) | (c[i] & 0x7F)
            i += 1
        if i == len(c):
            raise Refused("truncated", offset=start)
        v = (v << 7) | c[i]
        i += 1
        if not relative and not arcs:
            arcs += [v // 40, v % 40] if v < 80 else [2, v - 80]
        else:
            arcs.append(v)
    return ".".join(map(str, arcs))


def oid_encode(text):
    """X.690 8.19: dotted text to content. Refused: empty, oneArc, badDotted, firstArc, secondArc"""
    t = text.strip(" \t\r\n")
    if not t:
        raise Refused("empty")
    parts = t.split(".")
    for p in parts:
        if any(ch not in "0123456789" for ch in p):
            raise Refused("badDotted", text=t)
    for p in parts:
        if not p or (len(p) > 1 and p[0] == "0"):
            raise Refused("badDotted", text=t)
    if len(parts) < 2:
        raise Refused("oneArc")
    if len(parts[0]) != 1 or parts[0] > "2":
        raise Refused("firstArc", arc=parts[0])
    first, second = int(parts[0]), int(parts[1])
    if first < 2 and second > 39:
        raise Refused("secondArc", first=parts[0], arc=parts[1])
    out = bytearray()
    for v in [first * 40 + second] + [int(p) for p in parts[2:]]:
        groups = [v & 0x7F]
        v >>= 7
        while v:
            groups.append(0x80 | (v & 0x7F))
            v >>= 7
        out += bytes(reversed(groups))
    return bytes(out)


def der_length(n):
    if n < 0x80:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def tlv(tag, content):
    """A DER element: its identifier byte(s), the length, the content"""
    tag = bytes([tag]) if isinstance(tag, int) else tag
    return tag + der_length(len(content)) + content


def seq(*parts):
    return tlv(0x30, b"".join(parts))


def openssl_name(dotted):
    """OpenSSL's long name for an OID, or None"""
    if dotted in NAMES:
        return NAMES[dotted]
    try:
        return ssl._ssl.txt2obj(dotted)[2]
    except ValueError:
        return None


def openssl_short(dotted):
    try:
        return ssl._ssl.txt2obj(dotted)[1]
    except ValueError:
        return None


def month_days(y, m):
    if m == 2 and ((y % 4 == 0 and y % 100 != 0) or y % 400 == 0):
        return 29
    return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]


def time_iso(tag, c):
    """A UTCTime's or GeneralizedTime's text as an ISO 8601 date-time (ENGINE.md): UTCTime's years
    1950-2049, its seconds optional and its zone required; GeneralizedTime's minutes, seconds, a
    fraction after the seconds and a zone optional (no zone: a local time, written without one)"""
    s = c.decode("latin-1")
    dig = str.isdigit

    def digits(x):
        return len(x) > 0 and all("0" <= ch <= "9" for ch in x)
    if len(s) < 10 or not digits(s[:10]):
        return None
    if tag == 23:
        yy = int(s[:2])
        year, i = (1900 + yy if yy >= 50 else 2000 + yy), 2
    elif tag == 24:
        year, i = int(s[:4]), 4
    else:
        return None
    month, day, hour = int(s[i:i + 2]), int(s[i + 2:i + 4]), int(s[i + 4:i + 6])
    i += 6
    minute = second = 0
    fraction = ""
    has_minute = False
    if i + 2 <= len(s) and digits(s[i:i + 2]):
        minute, i, has_minute = int(s[i:i + 2]), i + 2, True
    if tag == 23 and not has_minute:
        return None
    if has_minute and i + 2 <= len(s) and digits(s[i:i + 2]):
        second, i = int(s[i:i + 2]), i + 2
        if tag == 24 and i < len(s) and s[i] in ".,":
            i += 1
            f = i
            while i < len(s) and "0" <= s[i] <= "9":
                i += 1
            if i == f:
                return None
            fraction = s[f:i].rstrip("0")
            if len(fraction) > 9:
                return None
    rest = s[i:]
    local = False
    if rest == "":
        if tag == 23:
            return None
        local = True
        zone = ""
    elif rest == "Z":
        zone = "Z"
    elif rest[0] in "+-" and len(rest) in (3, 5) and digits(rest[1:]):
        if tag == 23 and len(rest) != 5:
            return None
        oh, om = int(rest[1:3]), int(rest[3:5]) if len(rest) == 5 else 0
        if oh > 23 or om > 59:
            return None
        zone = "Z" if oh == 0 and om == 0 else f"{rest[0]}{oh:02d}:{om:02d}"
    else:
        return None
    del dig
    if not (1 <= month <= 12) or day < 1 or day > month_days(year, month) or hour > 23 or minute > 59 \
            or second > 59:
        return None
    out = f"{year:04d}-{month:02d}-{day:02d}T{hour:02d}:{minute:02d}:{second:02d}"
    if fraction:
        out += "." + fraction
    return out if local else out + zone


STRING_TAGS = {7, 12, 18, 19, 20, 21, 22, 25, 26, 27, 28, 30}


def string_text(tag, c):
    """A string type's characters as text, or None when the bytes aren't that type's"""
    try:
        if tag == 12:
            return c.decode("utf-8")
        if tag == 20:
            return c.decode("latin-1")
        if tag == 30:
            if len(c) % 2:
                return None
            return c.decode("utf-16-be")
        if tag == 28:
            if len(c) % 4:
                return None
            out = []
            for k in range(0, len(c), 4):
                u = int.from_bytes(c[k:k + 4], "big")
                if u > 0x10FFFF or 0xD800 <= u <= 0xDFFF:
                    return None
                out.append(chr(u))
            return "".join(out)
        if tag in STRING_TAGS:
            if any(b >= 0x80 for b in c):
                return None
            return c.decode("ascii")
    except UnicodeDecodeError:
        return None
    return None


# ---- Parse ASN.1 ---------------------------------------------------------------------------------

MAX_DEPTH = 64
MAX_ELEMENTS = 1_000_000
MAX_HEX = 65536
TRAILING_WHY = {
    "headerCut": "the input ends inside an element's header",
    "tagHuge": "a tag number is past 2^64",
    "lengthReserved": "a length's first byte is FF, which X.690 reserves",
    "lengthHuge": "a length is past 2^64",
    "indefinitePrimitive": "a primitive element has an indefinite length",
    "lengthPastEnd": "an element's length runs past the input's end",
    "lengthPastParent": "an element's length runs past its parent's end",
    "eocMissing": "an indefinite length has no end-of-contents",
    "depth": "elements nest deeper than 64 levels",
    "limitElements": "the element limit is reached",
}


class Asn1:
    """ENGINE.md's "Parse ASN.1": the record tree of BER or DER bytes"""

    def __init__(self, d, nested=True):
        self.d, self.nested = d, nested

    def span(self, at, end, parent, depth, count):
        """The element at `at` checked whole: its size. `count` is a one-item list"""
        d = self.d
        if depth > MAX_DEPTH:
            raise Refused("depth", offset=at)
        count[0] += 1
        if count[0] > MAX_ELEMENTS:
            raise Refused("limitElements", offset=at)
        cls, cons, tag, hl, indef, length = header(d, at, end, parent)
        c = at + hl
        if indef:
            pos = c
            while True:
                if pos + 2 <= end and d[pos] == 0 and d[pos + 1] == 0:
                    return pos + 2 - at
                if pos >= end:
                    raise Refused("eocMissing", offset=at)
                pos += self.span(pos, end, True, depth + 1, count)
        ce = c + length
        if cons:
            pos = c
            while pos < ce:
                pos += self.span(pos, ce, True, depth + 1, count)
        else:
            frm = self.nested_from(cls, cons, tag, c, ce)
            if frm:
                inner = [0]
                if self.nested_seq(frm, ce, depth + 1, inner):
                    count[0] += inner[0]
                    if count[0] > MAX_ELEMENTS:
                        raise Refused("limitElements", offset=at)
        return hl + length

    def nested_seq(self, at, end, depth, count):
        c = [count[0]]
        try:
            pos = at
            while pos < end:
                pos += self.span(pos, end, True, depth, c)
        except Refused:
            return False
        count[0] = c[0]
        return True

    def nested_from(self, cls, cons, tag, c, ce):
        if not self.nested or cls != 0 or cons:
            return 0
        if tag == 4 and ce > c:
            return c
        if tag == 3 and ce > c + 1 and self.d[c] == 0:
            return c + 1
        return 0

    def root(self):
        d = self.d
        if not d:
            raise Refused("empty")
        items, count, at = [], 0, 0
        while at < len(d):
            c = [count]
            try:
                total = self.span(at, len(d), False, 1, c)
            except Refused as e:
                if at == 0:
                    raise
                items.append(obj(("trailing", True), ("offset", num(at)), ("length", num(len(d) - at)),
                                 ("note", "These bytes after the last whole element don't parse as ASN.1: "
                                  + TRAILING_WHY[e.key]), *self.hex_of(d[at:])))
                break
            count = c[0]
            items.append(self.write(at, len(d), False, 1)[0])
            at += total
        return items

    @staticmethod
    def hex_of(b):
        m = [("hex", b[:MAX_HEX].hex())]
        if len(b) > MAX_HEX:
            m.append(("hexCut", True))
        return m

    def write(self, at, end, parent, depth):
        d = self.d
        cls, cons, tag, hl, indef, length = header(d, at, end, parent)
        c = at + hl
        if indef:
            total = self.span(at, end, parent, depth, [0])
            length = total - hl - 2
        else:
            total = hl + length
        ce = c + length
        m = [("class", CLASSES[cls]), ("tag", num(tag)), ("type", type_name(cls, tag)), ("constructed", cons),
             ("offset", num(at)), ("headerLength", num(hl)), ("length", num(length))]
        if indef:
            m.append(("indefinite", True))
        if cons:
            kids, pos = [], c
            while pos < ce:
                item, size = self.write(pos, ce, True, depth + 1)
                kids.append(item)
                pos += size
            m.append(("children", kids))
        else:
            m += self.value(cls, cons, tag, at, c, ce, depth)
        return obj(*m), total

    def value(self, cls, cons, tag, at, c, ce, depth):
        p = self.d[c:ce]
        n = len(p)
        if cls != 0:
            return self.hex_of(p)
        if tag == 1:
            return [("value", p[0] != 0)] if n == 1 else self.hex_of(p) + [("note", "A BOOLEAN's content is one byte")]
        if tag == 5:
            return [("value", None)] if n == 0 else self.hex_of(p) + [("note", "A NULL has no content")]
        if tag in (2, 10):
            m = []
            dec = integer_decimal(p)
            if dec is not None:
                m.append(("value", dec))
            m += self.hex_of(p)
            if n == 0:
                m.append(("note", "An integer's content is at least one byte"))
            if n > 4096:
                m.append(("note", "Its decimal is left out: it is longer than 4,096 bytes"))
            return m
        if tag in (6, 13):
            if n > 4096:
                return self.hex_of(p) + [("note", "Its dotted form is left out: it is longer than 4,096 bytes")]
            try:
                dotted = oid_decode(p, tag == 13)
            except Refused as e:
                return self.hex_of(p) + [("note", {
                    "empty": "An OID's content is at least one byte",
                    "nonMinimal": "An arc starts with 0x80, which DER doesn't allow",
                    "truncated": "Its last arc is cut"}[e.key])]
            m = [("value", dotted)]
            if tag == 6:
                name = openssl_name(dotted)
                if name:
                    m.append(("name", name))
            return m
        if tag in (23, 24):
            if any(b < 0x20 or b > 0x7E for b in p):
                return self.hex_of(p) + [("note", "Not a time: its bytes aren't printable ASCII")]
            iso = time_iso(tag, p)
            return [("value", p.decode("ascii"))] + ([("date", iso)] if iso else [("note", "Not a time this type allows")])
        if tag == 3:
            if n == 0:
                return [("hex", ""), ("note", "A BIT STRING's content starts with its unused-bits byte")]
            m = [("unusedBits", num(p[0]))] + self.hex_of(p[1:])
            if p[0] > 7:
                m.append(("note", "More than 7 unused bits"))
            return m + self.nested_children(cls, cons, tag, c, ce, depth)
        if tag == 4:
            return self.hex_of(p) + self.nested_children(cls, cons, tag, c, ce, depth)
        if tag in STRING_TAGS:
            t = string_text(tag, p)
            if t is not None:
                return [("value", t)]
            return self.hex_of(p) + [("note", f"Not {UNIVERSAL[tag]}'s characters")]
        return self.hex_of(p)

    def nested_children(self, cls, cons, tag, c, ce, depth):
        frm = self.nested_from(cls, cons, tag, c, ce)
        if not frm or not self.nested_seq(frm, ce, depth + 1, [0]):
            return []
        kids, pos = [], frm
        while pos < ce:
            item, size = self.write(pos, ce, True, depth + 1)
            kids.append(item)
            pos += size
        return [("encapsulates", True), ("children", kids)]


# ---- a DER structure reader (X.509) --------------------------------------------------------------

class Tlv:
    def __init__(self, d, at, end):
        cls, cons, tag, hl, indef, length = header(d, at, end, True)
        if indef:
            raise Refused("indefiniteDer", offset=at)
        self.cls, self.cons, self.tag = cls, cons, tag
        self.at, self.start, self.end = at, at + hl, at + hl + length
        self.d = d

    @property
    def content(self):
        return self.d[self.start:self.end]

    @property
    def whole(self):
        return self.d[self.at:self.end]

    def kids(self):
        out, pos = [], self.start
        while pos < self.end:
            t = Tlv(self.d, pos, self.end)
            out.append(t)
            pos = t.end
        return out

    def is_(self, tag, cons=None, cls=0):
        return self.cls == cls and self.tag == tag and (cons is None or self.cons == cons)


def parse(d):
    t = Tlv(d, 0, len(d))
    if t.end != len(d):
        raise Refused("notWhole")
    return t


def expect(t, tag, cons):
    if not t.is_(tag, cons):
        raise Refused("badStructure")
    return t


# ---- names, keys, extensions ----------------------------------------------------------------------

ESC_2253 = set(',+"\\<>;')


def rfc2253_value(s):
    """OpenSSL's RFC 2253 escaping (ASN1_STRFLGS_ESC_2253 and ESC_CTRL, UTF-8 left as it is)"""
    out = []
    for k, ch in enumerate(s):
        o = ord(ch)
        if ch in ESC_2253 or (k == 0 and ch in "# ") or (k == len(s) - 1 and ch == " "):
            out.append("\\" + ch)
        elif o < 0x20 or o == 0x7F:
            out.append("\\%02X" % o)
        else:
            out.append(ch)
    return "".join(out)


def name_record(t):
    """A Name: {text, attributes}, its RDNs as written; the text the last RDN first"""
    rdns = []
    for rdn in expect(t, 16, True).kids():
        atvs = []
        for atv in expect(rdn, 17, True).kids():
            oid_t, val = expect(atv, 16, True).kids()[:2]
            atvs.append((oid_decode(expect(oid_t, 6, False).content), val))
        rdns.append(atvs)
    attrs, parts = [], []
    for atvs in rdns:
        texts = []
        for dotted, val in atvs:
            m = [("oid", dotted)]
            name, short = openssl_name(dotted), openssl_short(dotted)
            if name:
                m.append(("name", name))
            if short:
                m.append(("short", short))
            text = string_text(val.tag, val.content) if val.cls == 0 else None
            m.append(("value", text) if text is not None else ("hex", val.content.hex()))
            attrs.append(obj(*m))
            texts.append(f"{short or dotted}={rfc2253_value(text) if text is not None else '#' + val.whole.hex().upper()}")
        parts.append("+".join(texts))
    return obj(("text", ",".join(reversed(parts))), ("attributes", attrs)), t.whole


def pem_text(label, der, crlf=False):
    b = base64.b64encode(der).decode()
    lines = [b[i:i + 64] for i in range(0, len(b), 64)]
    eol = "\r\n" if crlf else "\n"
    return f"-----BEGIN {label}-----{eol}" + "".join(x + eol for x in lines) + f"-----END {label}-----{eol}"


CURVES = {"1.2.840.10045.3.1.7": ("P-256", 256), "1.3.132.0.34": ("P-384", 384), "1.3.132.0.35": ("P-521", 521),
          "1.3.132.0.10": ("secp256k1", 256)}
KEY_TYPES = {"1.2.840.113549.1.1.1": "RSA", "1.2.840.113549.1.1.10": "RSA-PSS", "1.2.840.10045.2.1": "EC",
             "1.3.101.110": "X25519", "1.3.101.111": "X448", "1.3.101.112": "ED25519", "1.3.101.113": "ED448"}
ED_BITS = {"1.3.101.110": 253, "1.3.101.111": 448, "1.3.101.112": 256, "1.3.101.113": 456}


def spki_info(spki):
    """A SubjectPublicKeyInfo's (algorithm type, OID, bits, curve, key bytes, curve OID)"""
    alg, bits_t = expect(spki, 16, True).kids()
    a = expect(alg, 16, True).kids()
    dotted = oid_decode(expect(a[0], 6, False).content)
    key = expect(bits_t, 3, False).content[1:]
    curve, bits, curve_oid = None, None, None
    if dotted in ("1.2.840.113549.1.1.1", "1.2.840.113549.1.1.10"):
        n_t = expect(parse(key), 16, True).kids()[0]
        bits = int.from_bytes(n_t.content, "big").bit_length()
    elif dotted == "1.2.840.10045.2.1":
        curve_oid = oid_decode(expect(a[1], 6, False).content)
        curve, bits = CURVES[curve_oid]
    else:
        bits = ED_BITS[dotted]
    return KEY_TYPES.get(dotted), dotted, bits, curve, key, curve_oid


def public_key_record(spki):
    kind, dotted, bits, curve, _key, _c = spki_info(spki)
    m = [("algorithm", kind), ("oid", dotted)]
    if openssl_name(dotted):
        m.append(("name", openssl_name(dotted)))
    m.append(("bits", num(bits)))
    if curve:
        m.append(("curve", curve))
    m.append(("pem", pem_text("PUBLIC KEY", spki.whole)))
    return obj(*m)


def oid_members(dotted):
    m = [("oid", dotted)]
    name = openssl_name(dotted)
    if name:
        m.append(("name", name))
    return m


KEY_USAGE = ["digitalSignature", "nonRepudiation", "keyEncipherment", "dataEncipherment", "keyAgreement",
             "keyCertSign", "cRLSign", "encipherOnly", "decipherOnly"]
REASONS = ["unspecified", "keyCompromise", "cACompromise", "affiliationChanged", "superseded",
           "cessationOfOperation", "certificateHold", None, "removeFromCRL", "privilegeWithdrawn", "aACompromise"]
REASON_FLAGS = ["unused", "keyCompromise", "cACompromise", "affiliationChanged", "superseded",
                "cessationOfOperation", "certificateHold", "privilegeWithdrawn", "aACompromise"]


def bit_names(content, names):
    if len(content) <= 1:
        return []
    bits = (len(content) - 1) * 8 - (content[0] & 7)
    return [names[i] for i in range(min(bits, len(names))) if content[1 + i // 8] & (0x80 >> (i % 8))]


def ip_text(b):
    if len(b) == 4:
        return str(ipaddress.IPv4Address(b))
    if len(b) == 16:
        return str(ipaddress.IPv6Address(b))
    return b.hex()


def general_name(t):
    if t.cls != 2:
        return obj(("type", "unknown"), ("hex", t.content.hex()))
    kinds = {1: "email", 2: "dns", 6: "uri"}
    if t.tag in kinds:
        s = string_text(22, t.content)
        return obj(("type", kinds[t.tag]), ("value", s) if s is not None else ("hex", t.content.hex()))
    if t.tag == 7:
        return obj(("type", "ip"), ("value", ip_text(t.content)))
    if t.tag == 4:
        return obj(("type", "directoryName"), ("value", name_record(parse(t.content))[0]["object"][0][1]))
    if t.tag == 8:
        return obj(("type", "registeredId"), ("value", oid_decode(t.content)))
    if t.tag == 0:
        k = t.kids()
        return obj(("type", "otherName"), ("typeId", oid_decode(k[0].content)),
                   ("hex", t.d[k[0].end:t.end].hex()))
    return obj(("type", "x400Address" if t.tag == 3 else "ediPartyName"), ("hex", t.content.hex()))


def decode_extension(dotted, v):
    top = parse(v)
    if dotted in ("2.5.29.17", "2.5.29.18"):
        return [("names", [general_name(k) for k in expect(top, 16, True).kids()])]
    if dotted == "2.5.29.15":
        return [("usages", bit_names(expect(top, 3, False).content, KEY_USAGE))]
    if dotted == "2.5.29.37":
        return [("usages", [obj(*oid_members(oid_decode(expect(k, 6, False).content)))
                            for k in expect(top, 16, True).kids()])]
    if dotted == "2.5.29.19":
        ca, path = False, None
        for k in expect(top, 16, True).kids():
            if k.is_(1) and len(k.content) == 1:
                ca = k.content[0] != 0
            elif k.is_(2):
                path = integer_decimal(k.content)
            else:
                raise Refused("badStructure")
        return [("ca", ca)] + ([("pathLength", path)] if path is not None else [])
    if dotted == "2.5.29.14":
        return [("keyId", expect(top, 4, False).content.hex())]
    if dotted == "2.5.29.35":
        m = []
        for k in expect(top, 16, True).kids():
            if k.cls != 2:
                raise Refused("badStructure")
            if k.tag == 0:
                m.append(("keyId", k.content.hex()))
            elif k.tag == 1:
                m.append(("issuer", [general_name(x) for x in k.kids()]))
            elif k.tag == 2:
                m.append(("serial", k.content.hex()))
            else:
                raise Refused("badStructure")
        return m
    if dotted in ("2.5.29.31", "2.5.29.46"):
        points = []
        for dp in expect(top, 16, True).kids():
            m = []
            for k in expect(dp, 16, True).kids():
                if k.tag == 0:
                    name = k.kids()[0]
                    if name.tag == 0:
                        m.append(("names", [general_name(x) for x in name.kids()]))
                    else:
                        m.append(("relativeName", name.content.hex()))
                elif k.tag == 1:
                    m.append(("reasons", bit_names(k.content, REASON_FLAGS)))
                elif k.tag == 2:
                    m.append(("crlIssuer", [general_name(x) for x in k.kids()]))
            points.append(obj(*m))
        return [("points", points)]
    if dotted in ("1.3.6.1.5.5.7.1.1", "1.3.6.1.5.5.7.1.11"):
        access = []
        for ad in expect(top, 16, True).kids():
            method, loc = ad.kids()[:2]
            access.append(obj(("method", obj(*oid_members(oid_decode(expect(method, 6, False).content)))),
                              ("location", [general_name(loc)])))
        return [("access", access)]
    if dotted == "2.5.29.32":
        policies = []
        for pi in expect(top, 16, True).kids():
            k = pi.kids()
            m = oid_members(oid_decode(expect(k[0], 6, False).content))
            if len(k) > 1:
                quals = []
                for qi in k[1].kids():
                    q = qi.kids()
                    qo = oid_decode(expect(q[0], 6, False).content)
                    qm = oid_members(qo)
                    if len(q) > 1:
                        text = string_text(22, q[1].content) if qo == "1.3.6.1.5.5.7.2.1" and q[1].tag == 22 else None
                        qm.append(("cps", text) if text is not None else ("hex", q[1].whole.hex()))
                    quals.append(obj(*qm))
                m.append(("qualifiers", quals))
            policies.append(obj(*m))
        return [("policies", policies)]
    if dotted in ("2.5.29.20", "2.5.29.27"):
        return [("number", integer_decimal(expect(top, 2, False).content))]
    raise Refused("unknown")


KNOWN_EXTENSIONS = {"2.5.29.17", "2.5.29.18", "2.5.29.15", "2.5.29.37", "2.5.29.19", "2.5.29.14", "2.5.29.35",
                    "2.5.29.31", "2.5.29.46", "1.3.6.1.5.5.7.1.1", "1.3.6.1.5.5.7.1.11", "2.5.29.32", "2.5.29.20",
                    "2.5.29.27", "2.5.29.21", "2.5.29.24"}


def extensions_record(exts):
    out = []
    for e in exts:
        k = expect(e, 16, True).kids()
        dotted = oid_decode(expect(k[0], 6, False).content)
        critical = len(k) == 3 and k[1].is_(1) and k[1].content != b"\x00"
        v = k[-1].content
        m = oid_members(dotted) + [("critical", critical), ("hex", v.hex())]
        if dotted in KNOWN_EXTENSIONS:
            try:
                m.append(("value", obj(*decode_extension(dotted, v))))
            except (Refused, IndexError, KeyError):
                m.append(("note", "Its value isn't this extension's structure"))
        out.append(obj(*m))
    return out


def time_of(t):
    return time_iso(t.tag, t.content) or t.content.decode("latin-1")


def integer_record(t):
    m = [("hex", t.content.hex())]
    dec = integer_decimal(t.content)
    if dec is not None:
        m.append(("decimal", dec))
    return obj(*m)


# ---- signatures, by hand ------------------------------------------------------------------------

def rsa_verify(spki_key, msg, sig, digest):
    n_t, e_t = parse(spki_key).kids()
    n, e = int.from_bytes(n_t.content, "big"), int.from_bytes(e_t.content, "big")
    k = (n.bit_length() + 7) // 8
    infos = {"sha256": bytes.fromhex("3031300d060960864801650304020105000420")}
    want = infos[digest] + hashlib.new(digest, msg).digest()
    em = b"\x00\x01" + b"\xff" * (k - 3 - len(want)) + b"\x00" + want
    return len(sig) == k and pow(int.from_bytes(sig, "big"), e, n).to_bytes(k, "big") == em


# P-384 (FIPS 186-4, D.1.2.4)
P384 = dict(
    p=2 ** 384 - 2 ** 128 - 2 ** 96 + 2 ** 32 - 1, a=-3,
    n=0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973,
    gx=0xaa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7,
    gy=0x3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f)


def ec_add(c, P, Q):
    p = c["p"]
    if P is None:
        return Q
    if Q is None:
        return P
    if P[0] == Q[0] and (P[1] + Q[1]) % p == 0:
        return None
    if P == Q:
        lam = (3 * P[0] * P[0] + c["a"]) * pow(2 * P[1], -1, p) % p
    else:
        lam = (Q[1] - P[1]) * pow(Q[0] - P[0], -1, p) % p
    x = (lam * lam - P[0] - Q[0]) % p
    return x, (lam * (P[0] - x) - P[1]) % p


def ec_mul(c, k, P):
    R = None
    while k:
        if k & 1:
            R = ec_add(c, R, P)
        P = ec_add(c, P, P)
        k >>= 1
    return R


def ecdsa_verify(c, point, msg, sig, digest):
    size = (c["p"].bit_length() + 7) // 8
    Q = (int.from_bytes(point[1:1 + size], "big"), int.from_bytes(point[1 + size:], "big"))
    r_t, s_t = parse(sig).kids()
    r, s = int.from_bytes(r_t.content, "big"), int.from_bytes(s_t.content, "big")
    n = c["n"]
    if not (0 < r < n and 0 < s < n):
        return False
    e = int.from_bytes(hashlib.new(digest, msg).digest(), "big")
    w = pow(s, -1, n)
    X = ec_add(c, ec_mul(c, e * w % n, (c["gx"], c["gy"])), ec_mul(c, r * w % n, Q))
    return X is not None and X[0] % n == r


# Ed25519 (RFC 8032 5.1.7)
ED_P = 2 ** 255 - 19
ED_D = -121665 * pow(121666, -1, ED_P) % ED_P
ED_Q = 2 ** 252 + 27742317777372353535851937790883648493


def ed_add(P, Q):
    A = (P[1] - P[0]) * (Q[1] - Q[0]) % ED_P
    B = (P[1] + P[0]) * (Q[1] + Q[0]) % ED_P
    C = 2 * P[3] * Q[3] * ED_D % ED_P
    D = 2 * P[2] * Q[2] % ED_P
    E, F, G, H = B - A, D - C, D + C, B + A
    return E * F % ED_P, G * H % ED_P, F * G % ED_P, E * H % ED_P


def ed_mul(s, P):
    Q = (0, 1, 1, 0)
    while s:
        if s & 1:
            Q = ed_add(Q, P)
        P = ed_add(P, P)
        s >>= 1
    return Q


def ed_equal(P, Q):
    return (P[0] * Q[2] - Q[0] * P[2]) % ED_P == 0 and (P[1] * Q[2] - Q[1] * P[2]) % ED_P == 0


def ed_decompress(b):
    y = int.from_bytes(b, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    if y >= ED_P:
        return None
    x2 = (y * y - 1) * pow(ED_D * y * y + 1, -1, ED_P) % ED_P
    if x2 == 0:
        if sign:
            return None
        x = 0
    else:
        x = pow(x2, (ED_P + 3) // 8, ED_P)
        if (x * x - x2) % ED_P:
            x = x * pow(2, (ED_P - 1) // 4, ED_P) % ED_P
        if (x * x - x2) % ED_P:
            return None
        if (x & 1) != sign:
            x = ED_P - x
    return x, y, 1, x * y % ED_P


ED_G = ed_decompress((4 * pow(5, -1, ED_P) % ED_P).to_bytes(32, "little"))


def ed25519_verify(pub, msg, sig):
    A, R = ed_decompress(pub), ed_decompress(sig[:32])
    if A is None or R is None or len(sig) != 64:
        return False
    s = int.from_bytes(sig[32:], "little")
    if s >= ED_Q:
        return False
    h = int.from_bytes(hashlib.sha512(sig[:32] + pub + msg).digest(), "little") % ED_Q
    return ed_equal(ed_mul(s, ED_G), ed_add(R, ed_mul(h, A)))


SIG_ALGS = {"1.2.840.113549.1.1.11": "sha256", "1.2.840.10045.4.3.3": "sha384", "1.3.101.112": None}


def verify(spki, alg_oid, tbs, sig):
    kind, _dotted, _bits, _curve, key, curve_oid = spki_info(spki)
    digest = SIG_ALGS.get(alg_oid, "unknown")
    if kind == "RSA" and digest == "sha256":
        return rsa_verify(key, tbs, sig, digest)
    if kind == "ED25519" and alg_oid == "1.3.101.112":
        return ed25519_verify(key, tbs, sig)
    if kind == "EC" and curve_oid == "1.3.132.0.34" and digest == "sha384":
        return ecdsa_verify(P384, key, tbs, sig, digest)
    raise ValueError(f"no verifier for {kind} with {alg_oid}")


# ---- Parse X.509's records ------------------------------------------------------------------------

def signature_parts(top):
    tbs, alg, sig = expect(top, 16, True).kids()
    expect(tbs, 16, True)
    alg_oid = oid_decode(expect(alg, 16, True).kids()[0].content)
    return tbs, alg_oid, expect(sig, 3, False).content[1:]


def certificate_record(der):
    top = parse(der)
    tbs, alg_oid, sig = signature_parts(top)
    k = tbs.kids()
    version = 1
    if k[0].cls == 2 and k[0].tag == 0:
        version = int.from_bytes(k[0].kids()[0].content, "big") + 1
        k = k[1:]
    serial, _alg, issuer, validity, subject, spki = k[:6]
    exts = []
    for x in k[6:]:
        if x.cls == 2 and x.tag == 3:
            exts = x.kids()[0].kids()
    issuer_rec, issuer_der = name_record(issuer)
    subject_rec, subject_der = name_record(subject)
    nb, na = validity.kids()
    self_signed = issuer_der == subject_der and verify(spki, alg_oid, tbs.whole, sig)
    return obj(("kind", "certificate"), ("version", num(version)), ("serial", integer_record(serial)),
               ("signatureAlgorithm", obj(*oid_members(alg_oid))), ("issuer", issuer_rec),
               ("subject", subject_rec), ("validity", obj(("notBefore", time_of(nb)), ("notAfter", time_of(na)))),
               ("publicKey", public_key_record(spki)), ("extensions", extensions_record(exts)),
               ("signature", sig.hex()),
               ("fingerprints", obj(("sha1", hashlib.sha1(der).hexdigest()),
                                    ("sha256", hashlib.sha256(der).hexdigest()))),
               ("selfSigned", self_signed))


def crl_record(der):
    top = parse(der)
    tbs, alg_oid, sig = signature_parts(top)
    k = tbs.kids()
    version = 1
    if k[0].is_(2):
        version = int.from_bytes(k[0].content, "big") + 1
        k = k[1:]
    _alg, issuer = k[:2]
    k = k[2:]
    this_update = k.pop(0)
    m = [("kind", "crl"), ("version", num(version)), ("signatureAlgorithm", obj(*oid_members(alg_oid))),
         ("issuer", name_record(issuer)[0]), ("thisUpdate", time_of(this_update))]
    if k and k[0].cls == 0 and k[0].tag in (23, 24):
        m.append(("nextUpdate", time_of(k.pop(0))))
    revoked_t = k.pop(0) if k and k[0].is_(16) else None
    exts = k[0].kids()[0].kids() if k and k[0].cls == 2 and k[0].tag == 0 else []
    m.append(("extensions", extensions_record(exts)))
    revoked = []
    for r in (revoked_t.kids() if revoked_t else []):
        rk = r.kids()
        rm = [("serial", integer_record(rk[0])), ("date", time_of(rk[1]))]
        if len(rk) > 2:
            for e in rk[2].kids():
                ek = e.kids()
                dotted, v = oid_decode(ek[0].content), ek[-1].content
                if dotted == "2.5.29.21" and len(v) == 3 and v[0] == 0x0A and v[1] == 1 and v[2] <= 10 \
                        and REASONS[v[2]]:
                    rm.append(("reason", REASONS[v[2]]))
                elif dotted == "2.5.29.24" and len(v) > 2 and v[0] == 0x18 and v[1] == len(v) - 2:
                    iso = time_iso(24, v[2:])
                    if iso:
                        rm.append(("invalidityDate", iso))
        revoked.append(obj(*rm))
    m += [("revoked", revoked), ("signature", sig.hex())]
    return obj(*m)


def csr_record(der):
    top = parse(der)
    info, alg_oid, sig = signature_parts(top)
    k = info.kids()
    version = int.from_bytes(k[0].content, "big") + 1
    subject, spki = k[1], k[2]
    exts = []
    if len(k) > 3:
        for attr in k[3].kids():
            a = attr.kids()
            if oid_decode(a[0].content) in ("1.2.840.113549.1.9.14", "1.3.6.1.4.1.311.2.1.14"):
                exts = a[1].kids()[0].kids()
    return obj(("kind", "csr"), ("version", num(version)), ("signatureAlgorithm", obj(*oid_members(alg_oid))),
               ("subject", name_record(subject)[0]), ("publicKey", public_key_record(spki)),
               ("extensions", extensions_record(exts)), ("signature", sig.hex()),
               ("signatureValid", verify(spki, alg_oid, info.whole, sig)))


# ---- PEM (RFC 7468) ------------------------------------------------------------------------------

def lines(text, base, first):
    """(line, offset, number) for each line of text, without its CR LF, LF or CR"""
    at, n, number = 0, len(text), first
    if n == 0:
        yield b"", base, number
        return
    while at < n:
        i = at
        while i < n and text[i] not in b"\r\n":
            i += 1
        yield text[at:i], base + at, number
        number += 1
        if i == n:
            return
        at = i + (2 if text[i:i + 2] == b"\r\n" else 1)


def trimmed(s):
    return s.strip(b" \t\r\n")


def marker_at(s, at, kind):
    """A marker's (label, end past its closing dashes) at `at`: the label runs to the first "-----"
    after the marker; None when none follows"""
    close = s.find(b"-----", at + len(kind))
    if close < 0:
        return None
    return s[at + len(kind):close], close + 5


def good_label(lab):
    """RFC 7468's label: printable ASCII, not empty, no two hyphens together"""
    return bool(lab) and b"--" not in lab and all(0x20 <= c <= 0x7E for c in lab)


def find_begin(s):
    """The first BEGIN marker with a good label: (position, label, end), or None"""
    at = s.find(b"-----BEGIN ")
    while at >= 0:
        m = marker_at(s, at, b"-----BEGIN ")
        if m and good_label(m[0]):
            return at, m[0].decode(), m[1]
        at = s.find(b"-----BEGIN ", at + 1)
    return None


def pem_blocks(text):
    """The blocks: dicts of label, beginLine, lines [(segment, number)] between the markers,
    encrypted. Markers may stand anywhere in a line, several to a line"""
    out, cur, data = [], None, False
    for line, _off, number in lines(text, 0, 1):
        t = line[3:] if number == 1 and line.startswith(b"\xef\xbb\xbf") else line
        while True:
            if cur is None:
                found = find_begin(t)
                if found is None:
                    break
                _pos, lab, end = found
                cur = {"label": lab, "beginLine": number, "encrypted": lab == "ENCRYPTED PRIVATE KEY", "lines": []}
                data = False
                t = t[end:]
                if not trimmed(t):
                    break
                continue
            e = t.find(b"-----END ")
            before = trimmed(t if e < 0 else t[:e])
            if find_begin(before) is not None:
                raise Refused("noEnd", label=cur["label"], line=cur["beginLine"])
            cur["lines"].append((before, number))
            if before:
                if not data and b":" in before:
                    if before.startswith(b"Proc-Type:") and b"ENCRYPTED" in before:
                        cur["encrypted"] = True
                else:
                    data = True
            if e < 0:
                break
            rest = t[e:]
            m = marker_at(rest, 0, b"-----END ")
            if m:
                lab, length = m
            else:
                lab = trimmed(rest[9:])
                length = len(rest[:9]) + (len(rest[9:]) - len(rest[9:].lstrip(b" \t\r\n"))) + len(lab)
            if lab.decode("latin-1") != cur["label"]:
                raise Refused("endMismatch", label=cur["label"], end=lab.decode("latin-1"), line=number)
            out.append(cur)
            cur = None
            t = rest[length:]
    if cur is not None:
        raise Refused("noEnd", label=cur["label"], line=cur["beginLine"])
    if not out:
        # BEGIN markers only of labels that aren't one: the first one's line
        at = text.find(b"-----BEGIN ")
        while at >= 0:
            m = marker_at(text, at, b"-----BEGIN ")
            if m and not good_label(m[0]):
                before = text[:at].replace(b"\r\n", b"\n").replace(b"\r", b"\n")
                raise Refused("badLabel", line=before.count(b"\n") + 1)
            at = text.find(b"-----BEGIN ", at + 1)
        raise Refused("noBegin")
    return out


B64 = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"


def pem_decode_block(b):
    if b["encrypted"]:
        raise Refused("encrypted")
    data, chars, count, pad, last = False, [], 0, 0, b["beginLine"]
    for t, number in b["lines"]:
        if not t:
            continue
        if not data and b":" in t:
            continue
        data, last = True, number
        for k, c in enumerate(t):
            if c in b" \t":
                continue
            if c == ord("="):
                pad += 1
                if pad > 2:
                    raise Refused("badPadding", line=number)
                continue
            if c == 0x5C and k + 1 < len(t) and t[k + 1] in b"nr":
                raise Refused("escapedLineEnd", line=number)
            if c not in B64:
                raise Refused("badBase64", line=number, char=f'"{chr(c)}"' if 0x20 < c < 0x7F else "0x%02X" % c)
            if pad:
                raise Refused("badPadding", line=number)
            count += 1
            chars.append(c)
    if (count + pad) % 4:
        raise Refused("badLength", line=last)
    s = bytes(chars)
    full = len(s) // 4 * 4
    out = base64.b64decode(s[:full]) if full else b""
    rest = s[full:]
    if len(rest) >= 2:
        v = 0
        for c in rest:
            v = (v << 6) | B64.index(c)
        v <<= 6 * (4 - len(rest))
        out += v.to_bytes(3, "big")[:len(rest) - 1]
    return out


def holds_any_pem(text):
    at = text.find(b"-----BEGIN ")
    while at >= 0:
        i = start = at + 11
        while i < len(text) and 0x20 <= text[i] <= 0x7E and text[i] != ord("-"):
            i += 1
        if i > start and text[i:i + 5] == b"-----":
            return True
        at = text.find(b"-----BEGIN ", at + 1)
    return False


def read_items(data):
    """Parse X.509's and Public key's items: (label, block, encrypted, der)"""
    # holds_any_pem misses a label with a hyphen; pem_blocks reads it, or names a label that isn't
    # one (badLabel); DER, starting 30, keeps its own reading
    marker = bool(data) and data[0] != 0x30 and b"-----BEGIN " in data
    if holds_any_pem(data) or marker:
        try:
            blocks = pem_blocks(data)
        except Refused as e:
            if holds_any_pem(data) or e.key != "noBegin":
                raise
            blocks = []
        if blocks:
            return [(b["label"], k + 1, b["encrypted"], None if b["encrypted"] else pem_decode_block(b))
                    for k, b in enumerate(blocks)]
    if data and data[0] != 0x30:
        raise Refused("notDer", byte="%02X" % data[0])
    items, at = [], 0
    while at < len(data):
        total = len(data) - at
        try:
            _c, _k, _t, hl, indef, length = header(data, at, len(data), False)
            if not indef:
                total = hl + length
        except Refused as e:
            if at > 0:
                raise Refused("trailingBytes", offset=at)
            if e.key != "lengthPastEnd":
                raise Refused("derHeader", offset=0)
            hdr = 2 + (data[1] & 0x7F) if len(data) > 1 and data[1] >= 0x80 else 2
            raise Refused("derCut", offset=0, length=e.values["length"], have=len(data) - hdr)
        items.append(("", len(items) + 1, False, data[at:at + total]))
        at += total
    return items


LABEL_SHAPE = {"CERTIFICATE": "a certificate", "TRUSTED CERTIFICATE": "a certificate",
               "X509 CERTIFICATE": "a certificate", "X509 CRL": "a CRL", "CERTIFICATE REQUEST": "a CSR",
               "NEW CERTIFICATE REQUEST": "a CSR", "PRIVATE KEY": "a private key",
               "RSA PRIVATE KEY": "a private key", "EC PRIVATE KEY": "a private key",
               "PUBLIC KEY": "a public key", "RSA PUBLIC KEY": "a public key",
               "ENCRYPTED PRIVATE KEY": "an encrypted private key"}
KIND_OF = {"a certificate": "certificate", "a CRL": "crl", "a CSR": "csr"}
KIND_WORD = {"certificate": "a certificate", "crl": "a CRL", "csr": "a CSR"}


def shape_of(d):
    """What DER holds by the outer SEQUENCE's layout (the ops' words), or None"""
    def is_(x, tag):
        return x.cls == 0 and x.tag == tag
    try:
        outer = Tlv(d, 0, len(d))
        if not is_(outer, 16):
            return None
        c = outer.kids()
        if len(c) == 3 and is_(c[0], 16) and is_(c[1], 16) and is_(c[2], 3):
            f = c[0].kids()
            if not f:
                return None
            if f[0].cls == 2 and f[0].tag == 0:
                return "a certificate"
            # a time right after the issuer's Name (an OCSP response's follows its [1] or [2] responder)
            if any((is_(f[i], 23) or is_(f[i], 24)) and is_(f[i - 1], 16) for i in range(1, len(f))):
                return "a CRL"
            if len(f) == 4 and is_(f[0], 2) and f[3].cls == 2 and f[3].tag == 0:
                return "a CSR"
            if len(f) >= 6 and is_(f[0], 2):
                return "a certificate"
            return None
        if len(c) == 2 and is_(c[0], 16) and is_(c[1], 3):
            return "a public key"
        if len(c) == 2 and is_(c[0], 16) and is_(c[1], 4):
            return "an encrypted private key"
        if len(c) >= 3 and is_(c[0], 2) and is_(c[1], 16) and is_(c[2], 4):
            return "a private key"
        if len(c) >= 2 and is_(c[0], 2) and is_(c[1], 4):
            return "a private key"
        if c and all(is_(x, 2) for x in c):
            if len(c) >= 9:
                return "a private key"
            if len(c) == 2:
                # an RSA modulus (positive, odd, 512 bits or more), then an odd exponent above 1:
                # not DH parameters (a prime, then 2), nor an ECDSA signature
                m, e = c[0].content, c[1].content
                mv, ev = int.from_bytes(m, "big"), int.from_bytes(e, "big")
                if m and m[0] < 0x80 and mv % 2 == 1 and mv.bit_length() >= 512 \
                        and e and e[0] < 0x80 and ev % 2 == 1 and ev > 1:
                    return "a public key"
    except (Refused, IndexError, ValueError):
        return None
    return None


def trust_record(aux):
    """A TRUSTED CERTIFICATE's X509_CERT_AUX (OpenSSL's): the uses trusted and rejected, the alias"""
    trusted, rejected, alias = [], [], None
    if aux:
        for k in expect(parse(aux), 16, True).kids():
            if k.is_(16):
                trusted = [obj(*oid_members(oid_decode(o.content))) for o in k.kids()]
            elif k.cls == 2 and k.tag == 0:
                rejected = [obj(*oid_members(oid_decode(o.content))) for o in k.kids()]
            elif k.is_(12):
                alias = string_text(12, k.content)
    m = [("trusted", trusted), ("rejected", rejected)]
    if alias:
        m.append(("alias", alias))
    return obj(*m)


# ---- the cases ------------------------------------------------------------------------------------

def refused(key, values=None):
    e = {"key": key}
    if values is not None:
        e["values"] = values
    return e


def run_case(fn, name, ins, params=None, op=None):
    case = {"name": name}
    if params:
        case["params"] = params
    case["in"] = ins
    try:
        case["out"] = fn()
    except Refused as e:
        case["error"] = refused(f"{op}.errors.{e.key}", e.values)
    return case


def as_input(v):
    if isinstance(v, dict):
        return v
    if isinstance(v, str):
        return {"text": v}
    return {"hex": v.hex()}


def pem_decode_cases():
    op = "encode.pem.decode"
    leaf_pem = fixture(X509_DIR, "leaf-ec.pem")
    bundle = fixture(X509_DIR, "bundle.pem")
    cases = []

    def case(name, text, block=None, file=None):
        ins = {"in": {"file": file} if file else {"text": text.decode("utf-8")}}
        params = {"block": block} if block else None

        def out():
            blocks = pem_blocks(text)
            k = block or 1
            if k > len(blocks):
                raise Refused("noBlock", block=k, count=len(blocks))
            der = pem_decode_block(blocks[k - 1])
            o = {"out": {"hex": der.hex()}, "label": {"text": blocks[k - 1]["label"]},
                 "labels": {"list": {"type": "text", "items": [{"text": b["label"]} for b in blocks]}}}
            # A block that can't be read fails Blocks alone (graphs/pki.json shows its error)
            try:
                o["blocks"] = {"list": {"type": "bytes", "items": [{"hex": pem_decode_block(b).hex()} for b in blocks]}}
            except Refused:
                pass
            return o
        cases.append(run_case(out, name, ins, params, op))

    der = ssl.PEM_cert_to_DER_cert(leaf_pem.decode())
    assert pem_decode_block(pem_blocks(leaf_pem)[0]) == der, "PEM decode disagrees with ssl.PEM_cert_to_DER_cert"
    case("a certificate (openssl's PEM)", leaf_pem, file="../../../pki/x509-parse/vectors/leaf-ec.pem")
    for k in (1, 2, 3):
        case(f"block {k} of a bundle with openssl's subject= and issuer= lines", bundle, k,
             "../../../pki/x509-parse/vectors/bundle.pem")
    case("block 4 of a bundle of 3: refused", bundle, 4, "../../../pki/x509-parse/vectors/bundle.pem")
    for name in ("rsa-pkcs8.pem", "ec-p256-traditional.pem", "ed25519.pub.pem", "rsa-pkcs1.pub.pem"):
        case(f"{name}: its label", fixture(KEY_DIR, name), file=f"../../../pki/public-key/vectors/{name}")
    case("an encrypted PKCS #8 key: refused", fixture(KEY_DIR, "rsa-encrypted-pkcs8.pem"),
         file="../../../pki/public-key/vectors/rsa-encrypted-pkcs8.pem")
    case("a traditional key with Proc-Type: 4,ENCRYPTED: refused", fixture(KEY_DIR, "ec-p256-encrypted-traditional.pem"),
         file="../../../pki/public-key/vectors/ec-p256-encrypted-traditional.pem")
    body = leaf_pem.decode().split("\n")
    crlf = "\r\n".join(body).encode()
    case("CR LF line ends", crlf)
    case("a byte order mark first", b"\xef\xbb\xbf" + leaf_pem)
    case("PKCS #12's Bag Attributes and text before the block",
         b"Bag Attributes\n    localKeyID: 01 00 00 00\n    friendlyName: leaf\nsubject=/CN=leaf\n" + leaf_pem)
    case("indented lines and blank lines inside", ("\n".join("   " + x + "\t" if x else "" for x in body[:3]) +
                                                    "\n\n" + "\n".join(body[3:])).encode())
    case("Base64 run together on one line", (body[0] + "\n" + "".join(body[1:-2]) + "\n" + body[-2] + "\n").encode())
    case("a small block, padding of one", b"-----BEGIN X-----\nAAE=\n-----END X-----\n")
    case("a small block, padding of two", b"-----BEGIN X-----\nAA==\n-----END X-----")
    case("an empty block", b"-----BEGIN NOTHING-----\n-----END NOTHING-----\n")
    case("CR line ends alone", b"-----BEGIN A-----\rAAEC\r-----END A-----\r")
    case("RFC 1421's headers before the Base64", b"-----BEGIN DATA-----\nComment: made by hand\n\nAAEC\n-----END DATA-----\n")
    case("no BEGIN line: refused", b"just text\n")
    case("the empty text: refused", b"")
    case("a BEGIN marker inside a sentence starts a block: no END, refused", b"see -----BEGIN X----- here\n")
    one = "".join(leaf_pem.decode().split("\n")).encode()
    case("a whole PEM on one line", one)
    case("two PEMs on one line, the second picked", b"-----BEGIN A-----AAEC-----END A----------BEGIN B-----AAED-----END B-----", 2)
    case("a BEGIN marker after text on its line, the END marker before text on its line",
         b"key: -----BEGIN A-----\nAAEC\nAAED-----END A----- (end)\n")
    case("a PEM whose line breaks are \\n, two characters: refused",
         "\\n".join(leaf_pem.decode().rstrip("\n").split("\n")).encode())
    case("a PEM whose line breaks are \\r\\n: refused", b"-----BEGIN A-----\\r\\nAAEC\\r\\n-----END A-----")
    case("a BEGIN label with two hyphens together isn't one: refused", b"-----BEGIN A--B-----\nAAEC\n-----END A--B-----\n")
    case("the END marker's own label, read to its dashes, of another label: refused",
         b"-----BEGIN A-----AAEC-----END B-----\n")
    case("no END line: refused", b"-----BEGIN CERTIFICATE-----\nAAEC\n")
    case("a second BEGIN before the END: refused", b"-----BEGIN A-----\nAAEC\n-----BEGIN B-----\nAAEC\n-----END B-----\n")
    case("an END of another label: refused", b"intro\n-----BEGIN CERTIFICATE-----\nAAEC\n-----END PRIVATE KEY-----\n")
    case("a character outside Base64: refused", b"-----BEGIN A-----\nAAEC\nAA*C\n-----END A-----\n")
    case("a byte outside ASCII: refused", "-----BEGIN A-----\nAAEC\nAé==\n-----END A-----\n".encode())
    case("padding in the middle: refused", b"-----BEGIN A-----\nAA==AAEC\n-----END A-----\n")
    case("three padding characters: refused", b"-----BEGIN A-----\nA===\n-----END A-----\n")
    case("Base64 not a multiple of four: refused", b"-----BEGIN A-----\nAAEC\nAAE\n\n-----END A-----\n")
    case("the second block's error, the first fine: refused", b"-----BEGIN A-----\nAAEC\n-----END A-----\n"
         b"-----BEGIN B-----\nAA!C\n-----END B-----\n", 2)
    case("the first block picked, the second unreadable: Bytes, Label and Labels stay",
         b"-----BEGIN A-----\nAAEC\n-----END A-----\n-----BEGIN B-----\nAA!C\n-----END B-----\n")
    # Lists: every block and every label, in the text's order
    key = fixture(KEY_DIR, "rsa-pkcs8.pem")
    pub = fixture(KEY_DIR, "ed25519.pub.pem")
    pair = (key + leaf_pem).replace(b"\n", b"\r\n")
    case("a key and a certificate, CR LF: two blocks, two labels", pair)
    case("a key and a certificate, CR LF: the second picked", pair, 2)
    case("three blocks of three labels", key + leaf_pem + pub, 3)
    case("a bundle of three certificates: one label three times", bundle, file="../../../pki/x509-parse/vectors/bundle.pem")
    for name in ("key-and-cert.pem", "key-and-cert-crlf.pem", "chain.pem", "chain-crlf.pem"):
        case(f"{name}, openssl's blocks alone: Blocks and Labels", fixture(PEM_DIR, name),
             file=f"../../pem-encode/vectors/{name}")
    case("an encrypted key among the blocks, a certificate picked: Blocks fails alone",
         leaf_pem + fixture(KEY_DIR, "rsa-encrypted-pkcs8.pem"))
    return cases


def pem_encode_cases():
    op = "encode.pem.encode"
    cases = []

    def case(name, data, label=None, wired=None, crlf=False):
        # A wired label wins over the typed one
        lab = wired if wired is not None else "CERTIFICATE" if label is None else label
        ins = {"in": as_input(data)}
        if wired is not None:
            ins["label"] = {"text": wired}
        params = {}
        if label is not None:
            params["label"] = label
        if crlf:
            params["lineEnds"] = "crlf"

        def out():
            if not lab or lab[0] == " " or lab[-1] == " " or "  " in lab or \
                    any(not (ch.isascii() and (ch.isalnum() or ch == " ")) for ch in lab):
                raise Refused("badLabelWired" if wired is not None else "badLabel", label=lab)
            return {"out": {"text": pem_text(lab, data if isinstance(data, bytes) else b"", crlf)}}
        cases.append(run_case(out, name, ins, params or None, op))

    leaf = fixture(X509_DIR, "leaf-ec.der")
    assert pem_text("CERTIFICATE", leaf) == ssl.DER_cert_to_PEM_cert(leaf), "PEM encode disagrees with ssl"
    assert pem_text("CERTIFICATE", leaf).encode() == fixture(X509_DIR, "leaf-ec.pem"), "openssl's PEM differs"
    cases.append({"name": "a certificate: openssl's own PEM", "in": {"in": {"file": "../../../pki/x509-parse/vectors/leaf-ec.der"}},
                  "out": {"out": {"file": "../../../pki/x509-parse/vectors/leaf-ec.pem"}}})
    crl = fixture(X509_DIR, "crl.der")
    assert pem_text("X509 CRL", crl).encode() == fixture(X509_DIR, "crl.pem")
    cases.append({"name": "a CRL as X509 CRL: openssl's own PEM", "params": {"label": "X509 CRL"},
                  "in": {"in": {"file": "../../../pki/x509-parse/vectors/crl.der"}},
                  "out": {"out": {"file": "../../../pki/x509-parse/vectors/crl.pem"}}})
    for n in (0, 1, 2, 3, 47, 48, 49):
        case(f"{n} bytes", bytes(range(n)))
    case("a lower-case label with digits", b"\x01\x02", "my data 2")
    for bad in ("", " LEADING", "TRAILING ", "TWO  SPACES", "DASH-ED", "ÉLAN", "TAB\tBED"):
        case(f"the label {json.dumps(bad, ensure_ascii=False)}: refused", b"\x01", bad)
    # The label from a port
    case("a wired label, nothing typed", leaf, wired="PRIVATE KEY")
    case("a wired label wins over the typed one", b"\x01\x02\x03", "TYPED", wired="PUBLIC KEY")
    case("a typed label, nothing wired", b"\x01\x02\x03", "TYPED")
    for bad in ("", "DASH-ED", "TWO  SPACES", "ENCRYPTED\nKEY"):
        case(f"the wired label {json.dumps(bad, ensure_ascii=False)}: refused, the port named", b"\x01", "GOOD", wired=bad)
    # CR LF: every line, the last one too
    for n in (0, 1, 47, 48, 49, 96):
        case(f"{n} bytes, CR LF", bytes(range(n)), crlf=True)
    case("CR LF with a wired label", b"\x30\x00", wired="PRIVATE KEY", crlf=True)
    # Round trips: openssl's PEM, decoded and encoded again, byte for byte in LF and in CR LF
    key_pem = fixture(KEY_DIR, "rsa-pkcs8.pem")
    key_der = pem_decode_block(pem_blocks(key_pem)[0])
    assert pem_text("PRIVATE KEY", key_der).encode() == key_pem, "openssl's key PEM differs"
    case("a key's DER back to openssl's PEM, LF", key_der, "PRIVATE KEY")
    crlf_pem = key_pem.replace(b"\n", b"\r\n")
    assert pem_text("PRIVATE KEY", key_der, True).encode() == crlf_pem
    assert pem_decode_block(pem_blocks(crlf_pem)[0]) == key_der
    case("a key's DER back to the same PEM written with CR LF", key_der, "PRIVATE KEY", crlf=True)

    # Lists: Bytes as one block or a list of blocks, Label as one label or a list of labels
    def blocks_in(ders):
        return {"list": {"type": "bytes", "items": [{"hex": d.hex()} for d in ders]}}

    def labels_in(labs):
        return {"list": {"type": "text", "items": [{"text": x} for x in labs]}}

    def good(lab):
        return lab and lab[0] != " " and lab[-1] != " " and "  " not in lab and \
            all(ch.isascii() and (ch.isalnum() or ch == " ") for ch in lab)

    def lcase(name, data, labels=None, typed=None, crlf=False, out_file=None):
        """data: bytes (one block) or a list of bytes; labels: a wired list, a wired str or None"""
        ins = {"in": blocks_in(data) if isinstance(data, list) else as_input(data)}
        if isinstance(labels, list):
            ins["label"] = labels_in(labels)
        elif labels is not None:
            ins["label"] = {"text": labels}
        params = {}
        if typed is not None:
            params["label"] = typed
        if crlf:
            params["lineEnds"] = "crlf"

        def out():
            one = labels if isinstance(labels, str) else typed if typed is not None else "CERTIFICATE"
            if isinstance(labels, list):
                for k, lab in enumerate(labels):
                    if not good(lab):
                        raise Refused("badLabelItem", position=k + 1, label=lab)
            elif not good(one):
                raise Refused("badLabelWired" if labels is not None else "badLabel", label=one)
            if not isinstance(data, list):
                if isinstance(labels, list):
                    raise Refused("labelsForOne", labels=len(labels))
                return {"out": {"text": pem_text(one, data, crlf)}}
            if isinstance(labels, list) and len(labels) != len(data):
                raise Refused("countMismatch", blocks=len(data), labels=len(labels))
            text = "".join(pem_text(labels[k] if isinstance(labels, list) else one, d, crlf)
                           for k, d in enumerate(data))
            return {"out": {"file": out_file} if out_file else {"text": text}}
        cases.append(run_case(out, name, ins, params or None, op))

    small = [bytes([1, 2, 3]), bytes(range(48)), bytes(range(49))]
    lcase("two blocks, two labels, paired in order", [leaf, key_der], ["CERTIFICATE", "PRIVATE KEY"])
    lcase("three blocks of mixed labels, CR LF", small, ["A", "B C", "X509 CRL"], crlf=True)
    lcase("three blocks, one typed label for all", small, typed="DATA")
    lcase("three blocks, one wired label for all", small, "PUBLIC KEY", typed="UNUSED")
    lcase("a list of labels wins over the typed one", small[:2], ["ONE", "TWO"], typed="TYPED")
    lcase("an empty list of blocks: an empty text", [], typed="CERTIFICATE")
    lcase("an empty list of blocks and an empty list of labels: an empty text", [], [])
    lcase("two blocks, three labels: refused with both counts", small[:2], ["A", "B", "C"])
    lcase("three blocks, one label in a list: refused with both counts", small, ["A"])
    lcase("one block and a list of labels: refused", leaf, ["CERTIFICATE", "PRIVATE KEY"])
    lcase("a bad label in a list: refused, named by its place", small, ["GOOD", "BAD-ONE", "FINE"])
    lcase("a typed label that isn't one, with a list of blocks: refused", small, typed="NO--NO")
    cases.append({"name": "a list of texts into Bytes: refused, with the item",
                  "in": {"in": {"list": {"type": "text", "items": [{"text": "MIIB"}, {"text": "MIIC"}]}}},
                  "error": refused(f"{op}.errors.bytesItemType", {"position": "1", "type": "text"})})
    cases.append({"name": "a list of numbers into Label: refused, with the item",
                  "in": {"in": blocks_in(small[:2]),
                         "label": {"list": {"type": "number", "items": [{"int": "1"}, {"int": "2"}]}}},
                  "error": refused(f"{op}.errors.labelItemType", {"position": "1", "type": "number"})})
    # Back byte for byte: files of nothing but blocks, as openssl writes them, LF and CR LF, from
    # their blocks and labels (PEM decode's Blocks and Labels)
    for name in ("key-and-cert", "chain"):
        for crlf in (False, True):
            fname = f"{name}{'-crlf' if crlf else ''}.pem"
            data = fixture(PEM_DIR, fname)
            bl = pem_blocks(data)
            ders = [pem_decode_block(b) for b in bl]
            labs = [b["label"] for b in bl]
            assert "".join(pem_text(l, d, crlf) for l, d in zip(labs, ders)).encode() == data, fname
            lcase(f"{fname}'s blocks and labels: the file again, byte for byte", ders, labs, crlf=crlf,
                  out_file=fname)
    return cases


def oid_cases():
    enc, dec = [], []
    texts = ["1.2.840.113549.1.1.11", "2.5.4.3", "0.0", "0.39", "1.39", "2.0", "2.39", "2.40", "2.47", "2.48",
             "2.999", "2.999.3", "1.3.6.1.4.1.55555.1.1", "2.25.329800735698586629295641978511506172918",
             "1.2." + "9" * 40, "2." + "1" * 30 + ".5", "  1.2.3\n", "2.16.840.1.101.3.4.2.1"]
    for t in texts:
        content = oid_encode(t)
        assert oid_decode(content) == t.strip(), t
        enc.append({"name": f"{t.strip()}", "in": {"in": {"text": t}}, "out": {"out": {"hex": content.hex()}}})
        enc.append({"name": f"{t.strip()}, with tag", "params": {"withTag": True}, "in": {"in": {"text": t}},
                    "out": {"out": {"hex": (b"\x06" + der_length(len(content)) + content).hex()}}})
        dec.append({"name": f"{t.strip()}", "in": {"in": {"hex": content.hex()}}, "out": {"out": {"text": t.strip()}}})
        dec.append({"name": f"{t.strip()}, a whole element: Auto", "in": {"in": {"hex": (b"\x06" + der_length(len(content)) + content).hex()}},
                    "out": {"out": {"text": t.strip()}}})
        dec.append({"name": f"{t.strip()}, Element only", "params": {"form": "element"},
                    "in": {"in": {"hex": (b"\x06" + der_length(len(content)) + content).hex()}},
                    "out": {"out": {"text": t.strip()}}})
    long_oid = "1.2." + ".".join(str(k * 7919) for k in range(200))
    content = oid_encode(long_oid)
    assert len(content) > 127
    dec.append({"name": "200 arcs, Element only (a long-form length)", "params": {"form": "element"},
                "in": {"in": {"hex": (b"\x06" + der_length(len(content)) + content).hex()}},
                "out": {"out": {"text": long_oid}}})
    # Bytes that read both ways (06, then a length covering the rest): Auto reads the element
    for hexs, auto, content in (("060105", "0.5", "0.6.1.5"), ("06012a", "1.2", "0.6.1.42"),
                                ("06092a864886f70d01010b", "1.2.840.113549.1.1.11", "0.6.9.42.840.113549.1.1.11")):
        assert oid_decode(bytes.fromhex(hexs)) == content and oid_decode(bytes.fromhex(hexs)[2:]) == auto
        dec.append({"name": f"{hexs}: Auto reads the element", "in": {"in": {"hex": hexs}}, "out": {"out": {"text": auto}}})
        dec.append({"name": f"{hexs}: Content only reads the content", "params": {"form": "content"},
                    "in": {"in": {"hex": hexs}}, "out": {"out": {"text": content}}})
    for hexs, name in (("0601", "06 and a length past the end"), ("06022a", "06 and a length past the end, one byte"),
                       ("06012a03", "06 and bytes after the element")):
        try:
            text = oid_decode(bytes.fromhex(hexs))
            dec.append({"name": f"{name}: Auto reads the content", "in": {"in": {"hex": hexs}}, "out": {"out": {"text": text}}})
        except Refused as e:
            dec.append({"name": f"{name}: Auto reads the content, refused",
                        "in": {"in": {"hex": hexs}}, "error": refused(f"encode.oid.decode.errors.{e.key}", e.values)})
    for bad, name in (("", "empty"), ("   ", "white space alone"), ("1", "one arc"), ("1.", "a trailing dot"),
                      (".1.2", "a leading dot"), ("1..2", "two dots"), ("1.02", "a leading zero"),
                      ("1.2.x", "a letter"), ("1.2.-3", "a sign"), ("1.2 .3", "inner white space"),
                      ("3.1", "first arc 3"), ("10.1", "first arc 10"), ("0.40", "0.40"), ("1.99999999999999999999", "1.(2^66)"),
                      ("1٫2", "an Arabic decimal separator")):
        try:
            oid_encode(bad)
            raise AssertionError(bad)
        except Refused as e:
            enc.append({"name": f"{name}: refused", "in": {"in": {"text": bad}},
                        "error": refused(f"encode.oid.encode.errors.{e.key}", e.values)})
    for hexs, name in (("", "empty"), ("2a8048", "a non-minimal arc"), ("2a86", "a cut last arc"),
                       ("80", "a non-minimal first arc"), ("2a864886f70d01010b8a", "a cut arc after many")):
        try:
            oid_decode(bytes.fromhex(hexs))
            raise AssertionError(hexs)
        except Refused as e:
            dec.append({"name": f"{name}: refused", "in": {"in": {"hex": hexs}},
                        "error": refused(f"encode.oid.decode.errors.{e.key}", e.values)})
    # With tag: the element's offsets count its header
    dec.append({"name": "an element, a non-minimal arc: its offset counts the header", "params": {"form": "element"},
                "in": {"in": {"hex": "06032a8048"}}, "error": refused("encode.oid.decode.errors.nonMinimal", {"offset": "3"})})
    for hexs, key, values, name in (
            ("", "empty", None, "Element only, empty"),
            ("0403010203", "notOidTag", {"byte": "04"}, "Element only, an OCTET STRING"),
            ("06", "headerCut", None, "Element only, the tag alone"),
            ("0681", "headerCut", None, "Element only, a cut long length"),
            ("06ff", "lengthUnread", None, "Element only, the reserved length FF"),
            ("06052a03", "elementLength", {"length": "5", "rest": "2"}, "Element only, a length past the end"),
            ("06012a03", "elementLength", {"length": "1", "rest": "2"}, "Element only, bytes after the element"),
            ("0600", "elementLength", {"length": "0", "rest": "0"}, "Element only, a length of 0")):
        dec.append({"name": f"{name}: refused", "params": {"form": "element"}, "in": {"in": {"hex": hexs}},
                    "error": refused(f"encode.oid.decode.errors.{key}", values)})
    # One element by its header, whose content the element's reading refuses: Auto keeps the
    # element's refusal, though Content only reads the same bytes
    hexs = "0681808001" + "01" * 126
    content = oid_decode(bytes.fromhex(hexs))
    dec.append({"name": "06 81 80 and a content starting 80: Auto gives the element's refusal",
                "in": {"in": {"hex": hexs}}, "error": refused("encode.oid.decode.errors.nonMinimal", {"offset": "3"})})
    dec.append({"name": "06 81 80 and a content starting 80: Content only reads it", "params": {"form": "content"},
                "in": {"in": {"hex": hexs}}, "out": {"out": {"text": content}}})
    dec.append({"name": "an element with a long-form length (BER, still read): Auto", "in": {"in": {"hex": "068200022a03"}},
                "out": {"out": {"text": "1.2.3"}}})
    dec.append({"name": "Element only, a long-form length (BER, still read)", "params": {"form": "element"},
                "in": {"in": {"hex": "068200022a03"}}, "out": {"out": {"text": "1.2.3"}}})
    return enc, dec


def asn1_inputs():
    """(name, input value, bytes, params) for Parse ASN.1"""
    out = []

    def add(name, data, params=None, value=None):
        out.append((name, value or {"hex": data.hex()}, data, params))

    for f in ("leaf-ec.der", "hand.der", "csr-ec.der", "crl.der"):
        data = fixture(X509_DIR, f)
        add(f"{f} (openssl's; the hand-built one with a long-form length and a GeneralizedTime past 2050)"
            if f == "hand.der" else f"{f} (openssl's)", data, value={"file": f"../../../pki/x509-parse/vectors/{f}"})
    add("leaf-ec.der, nested off", fixture(X509_DIR, "leaf-ec.der"), {"nested": False},
        {"file": "../../../pki/x509-parse/vectors/leaf-ec.der"})
    ca = ssl.PEM_cert_to_DER_cert(fixture(X509_DIR, "ca-rsa.pem").decode())
    add("ca-rsa (an RSA key nested in a BIT STRING)", ca)
    add("two certificates one after another", fixture(X509_DIR, "leaf-ec.der") + fixture(X509_DIR, "hand.der"),
        value={"concat": [{"file": "../../../pki/x509-parse/vectors/leaf-ec.der"},
                          {"file": "../../../pki/x509-parse/vectors/hand.der"}]})
    add("every universal primitive",
        seq(tlv(1, b"\xff"), tlv(1, b"\x00"), tlv(1, b""), tlv(1, b"\x01\x02"), tlv(5, b""), tlv(5, b"\x00"),
            tlv(2, b"\x00"), tlv(2, b"\x7f"), tlv(2, b"\x00\x80"), tlv(2, b"\x80"), tlv(2, b"\xff\xff"),
            tlv(2, b""), tlv(2, bytes([1]) + bytes(20)), tlv(10, b"\x05"),
            tlv(6, oid_encode("1.2.840.113549.1.1.11")), tlv(6, oid_encode("1.3.6.1.4.1.55555.9")),
            tlv(6, b""), tlv(6, b"\x2a\x80\x01"), tlv(6, b"\x2a\x86"), tlv(13, b"\x03\x81\x00"),
            tlv(9, b"\x80\x01\x01"), tlv(14, b"x")))
    add("strings", seq(tlv(12, "Ωμέγα ✓".encode()), tlv(12, b"\xc3"), tlv(19, b"Printable"), tlv(19, b"\xe9"),
                       tlv(22, b"ia5@example.test"), tlv(20, b"T\xe9l\xe9tex"), tlv(30, "BMP Ω 𝄞".encode("utf-16-be")),
                       tlv(30, b"\x00"), tlv(30, b"\xd8\x00\x00\x41"), tlv(28, "U€".encode("utf-32-be")),
                       tlv(28, b"\x00\x11\x00\x00"), tlv(26, b"Visible"), tlv(18, b"123 456"), tlv(7, b"desc"),
                       tlv(21, b"vid"), tlv(25, b"gr"), tlv(27, b"gen")))
    add("times", seq(*(tlv(23, t.encode()) for t in (
        "260101000000Z", "4912312359Z", "500101000000Z", "260101000000+0230", "260101000000-0000",
        "2601010000Z", "260101000000", "261301000000Z", "260230000000Z", "260101000000+02")),
        *(tlv(24, t.encode()) for t in (
            "20991231235959Z", "20240229120000.5Z", "20240229120000,250Z", "2024022912Z", "202402291230Z",
            "20240229120000", "20240229120000-0130", "20240229120000+05", "20240229120000.Z",
            "20240229120000.1234567891Z", "20240229120000.000Z", "20230229120000Z", "1900022912Z")),
        tlv(23, b"26\x01")))
    add("bit strings", seq(tlv(3, b"\x00"), tlv(3, b"\x03\xa8"), tlv(3, b""), tlv(3, b"\x08\xff"),
                           tlv(3, b"\x00" + tlv(5, b"")), tlv(3, b"\x01" + tlv(5, b"")),
                           tlv(4, b""), tlv(4, tlv(2, b"\x05") + tlv(5, b"")), tlv(4, b"\x30\x05\x00")))
    add("tags of every class and the high-tag-number form",
        seq(tlv(0x80, b"\x01"), tlv(0xA0, tlv(2, b"\x01")), tlv(0x41, b"app"), tlv(0xC2, b"priv"),
            tlv(b"\x9f\x81\x00", b"\x01"), tlv(b"\x1f\x7f", b"\x02"),
            tlv(b"\xbf\x82\x80\x00", tlv(5, b"")), tlv(0x30 | 0x00, b""), tlv(0x31, b"")))
    add("BER: indefinite lengths, a constructed OCTET STRING",
        b"\x30\x80" + tlv(2, b"\x01") + b"\x24\x80" + tlv(4, b"ab") + tlv(4, b"cd") + b"\x00\x00"
        + b"\x30\x80\x00\x00" + b"\x00\x00")
    add("BER: a long-form length where a short one would do", b"\x30\x81\x03" + tlv(2, b"\x01"))
    add("an OCTET STRING holding DER, and one holding a BIT STRING holding DER",
        seq(tlv(4, seq(tlv(6, oid_encode("2.5.29.19")), tlv(1, b"\xff"))),
            tlv(4, tlv(3, b"\x00" + seq(tlv(2, b"\x2a"))))))
    deep = tlv(5, b"")
    for _ in range(63):
        deep = seq(deep)
    add("64 levels deep: the limit", deep)
    near = tlv(4, seq(tlv(5, b"")))
    for _ in range(63):
        near = seq(near)
    add("an OCTET STRING at level 64 holding a SEQUENCE: not nested, as that would be 65", near)
    add("a whole element, then bytes that aren't one", seq(tlv(2, b"\x01")) + b"\x30\x05\x02")
    add("a whole element, then an indefinite primitive", tlv(5, b"") + b"\x04\x80\x00\x00")
    big = b"\x04\x83\x01\x11\x70"
    add("an OCTET STRING of 70,000 bytes: its hex cut at 65,536", big + b"A" * 70000, None,
        {"concat": [{"hex": big.hex()}, {"generate": {"pattern": "repeat", "text": "A", "size": 70000}}]})
    huge_int = b"\x02\x82\x10\x01" + b"\x01" * 4097
    add("an INTEGER of 4,097 bytes: no decimal", huge_int, None,
        {"concat": [{"hex": huge_int[:4].hex()}, {"generate": {"pattern": "repeat", "text": "\u0001", "size": 4097}}]})
    refusals = [
        ("an element cut in its header: refused", b"\x30"),
        ("a high tag number cut: refused", b"\x1f\x81"),
        ("a tag number past 2^64: refused", b"\x1f" + b"\xff" * 9 + b"\x7f\x00"),
        ("a length starting FF: refused", b"\x30\xff" + b"\x00" * 4),
        ("a length past 2^64: refused", b"\x04\x89\x01" + bytes(8)),
        ("a length cut: refused", b"\x04\x84\x00\x00"),
        ("an indefinite primitive: refused", b"\x04\x80\x00\x00"),
        ("a length past the input's end: refused", b"\x30\x10\x02\x01\x05"),
        ("a length past the parent's end: refused", b"\x30\x03\x04\x05\x00\x00\x00"),
        ("an indefinite length without end-of-contents: refused", b"\x30\x80\x02\x01\x05"),
        ("an indefinite length inside a definite one, its end-of-contents outside: refused",
         b"\x30\x04\x30\x80\x05\x00\x00\x00"),
    ]
    for name, data in refusals:
        add(name, data)
    deeper = tlv(5, b"")
    for _ in range(64):
        deeper = seq(deeper)
    add("65 levels deep: refused", deeper)
    add("the empty input: refused", b"", None, {"hex": ""})
    many = b"\x30\x84" + (3_000_000).to_bytes(4, "big")
    add("1,000,001 elements: refused", many + b"\x13\x01A" * 1_000_000, None,
        {"concat": [{"hex": many.hex()}, {"generate": {"pattern": "repeat", "text": "\u0013\u0001A", "size": 3_000_000}}]})
    return out


def tree_sha256(tree):
    text = json.dumps(tree, separators=(",", ":"), ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def record_out(tree, limit=6000):
    text = json.dumps(tree, ensure_ascii=False)
    return {"treeSha256": tree_sha256(tree)} if len(text) > limit else {"tree": tree}


def asn1_cases():
    op = "parse.asn1.parse"
    cases = []
    for name, value, data, params in asn1_inputs():
        nested = (params or {}).get("nested", True)

        def out():
            return {"out": record_out(Asn1(data, nested).root())}
        cases.append(run_case(out, name, {"in": value}, params, op))
    return cases


def check_with_ssl(der, rec):
    """ssl._ssl._test_decode_cert's reading of a certificate must agree with the record"""
    fd, path = tempfile.mkstemp(suffix=".pem")
    try:
        with os.fdopen(fd, "w", encoding="ascii", newline="\n") as f:
            f.write(ssl.DER_cert_to_PEM_cert(der))
        got = ssl._ssl._test_decode_cert(path)
    finally:
        os.remove(path)
    m = dict(rec["object"])

    def names(member):
        return tuple((a["name"], a["value"]) for a in (dict(x["object"]) for x in dict(m[member]["object"])["attributes"]))
    assert tuple(x[0] for x in got["subject"]) == names("subject"), "subject"
    assert tuple(x[0] for x in got["issuer"]) == names("issuer"), "issuer"
    v = dict(m["validity"]["object"])
    import datetime
    for k in ("notBefore", "notAfter"):
        when = datetime.datetime.strptime(got[k], "%b %d %H:%M:%S %Y %Z").strftime("%Y-%m-%dT%H:%M:%SZ")
        assert when == v[k], k
    serial = dict(m["serial"]["object"])["hex"]
    if serial.startswith("00") and len(serial) > 2:
        serial = serial[2:]
    assert got["serialNumber"].lower() == serial, "serial"
    sans = []
    for e in m["extensions"]:
        e = dict(e["object"])
        if e["oid"] == "2.5.29.17":
            for nm in dict(e["value"]["object"])["names"]:
                nm = dict(nm["object"])
                kind = {"dns": "DNS", "ip": "IP Address", "email": "email", "uri": "URI"}[nm["type"]]
                value = nm["value"]
                sans.append((kind, value))
    want = []
    for kind, value in got.get("subjectAltName", ()):
        if kind == "IP Address":
            value = str(ipaddress.ip_address(value)) if ":" not in value else \
                str(ipaddress.IPv6Address(":".join(g.rjust(4, "0") for g in value.split(":"))))
        want.append((kind, value))
    assert tuple(sans) == tuple(want), f"SAN {sans} {want}"


OPENSSL = "(OpenSSL's words)"


def x509_cases():
    op = "pki.x509.parse"
    cases = []
    readers = {"certificate": certificate_record, "crl": crl_record, "csr": csr_record}
    label_kind = {"CERTIFICATE": "certificate", "TRUSTED CERTIFICATE": "certificate", "X509 CERTIFICATE": "certificate",
                  "X509 CRL": "crl", "CERTIFICATE REQUEST": "csr", "NEW CERTIFICATE REQUEST": "csr"}

    def read(k, label, der):
        """(record, reason): a kind read from an item's bytes, or None and why"""
        first = Tlv(der, 0, len(der))
        if k == "certificate" and label == "TRUSTED CERTIFICATE":
            rec = certificate_record(der[:first.end])
            return obj(*([tuple(m) for m in rec["object"]] + [("trust", trust_record(der[first.end:]))])), None
        if first.end != len(der):
            return None, f"it ends at byte {first.end} of the item's {len(der)}"
        try:
            return readers[k](der), None
        except (Refused, ValueError, IndexError, KeyError):
            return None, OPENSSL

    def records(data, kind="auto"):
        if not data:
            raise Refused("empty")
        items = read_items(data)
        skipped = set()
        if kind == "auto" and items[0][0]:
            if any(LABEL_SHAPE.get(it[0]) in KIND_OF for it in items):
                skipped = {it[1] for it in items if LABEL_SHAPE.get(it[0]) not in KIND_OF}
        recs = []
        for label, block, encrypted, der in items:
            if block in skipped:
                continue
            shape = LABEL_SHAPE.get(label) if label else None
            if encrypted or shape == "an encrypted private key":
                raise Refused("encrypted")
            if shape in ("a private key", "a public key"):
                raise Refused("isKey", block=block, what=shape)
            said = {}

            def refuse(wanted, any_kind):
                is_ = shape if label else shape_of(der)
                if is_ in ("a private key", "a public key"):
                    raise Refused("isKey", block=block, what=is_)
                if is_ == "an encrypted private key":
                    raise Refused("encrypted")
                k = KIND_OF.get(is_)
                if any_kind and k:
                    raise Refused("notKind", block=block, kind=KIND_WORD[k], reason=said[k])
                if k and k != wanted:
                    raise Refused("otherKind", block=block, what=is_,
                                  how=f"its PEM label says {label}" if label else "by its DER's layout",
                                  kind=KIND_WORD[wanted])
                if any_kind:
                    raise Refused("notPki", block=block, reason=said["certificate"])
                raise Refused("notKind", block=block, kind=KIND_WORD[wanted], reason=said[wanted])

            rec = None
            if kind == "auto":
                if label:
                    if KIND_OF.get(shape) is None:
                        raise Refused("otherLabel", block=block, label=label)
                    k = KIND_OF[shape]
                    rec, said[k] = read(k, label, der)
                    if rec is None:
                        raise Refused("notKind", block=block, kind=KIND_WORD[k], reason=said[k])
                else:
                    for k in ("certificate", "crl", "csr"):
                        rec, said[k] = read(k, label, der)
                        if rec is not None:
                            break
                    else:
                        refuse("certificate", True)
            else:
                if label and KIND_OF.get(shape) and KIND_OF[shape] != kind:
                    refuse(kind, False)
                rec, said[kind] = read(kind, label, der)
                if rec is None:
                    refuse(kind, False)
            recs.append(rec)
        if skipped:
            first = [tuple(m) for m in recs[0]["object"]]
            first.append(("skipped", [obj(("block", num(it[1])), ("label", it[0]))
                                      for it in items if it[1] in skipped]))
            recs[0] = obj(*first)
        return recs[0] if len(recs) == 1 else recs

    def case(name, value, data, kind=None, limit=6000):
        params = {"kind": kind} if kind else None

        def out():
            return {"out": record_out(records(data, kind or "auto"), limit)}
        c = run_case(out, name, {"in": value}, params, op)
        if "error" in c and OPENSSL in c["error"].get("values", {}).values():
            del c["error"]["values"]
        cases.append(c)
        return c

    def f(name):
        return {"file": f"{name}"}, fixture(X509_DIR, name)

    for der_name in ("leaf-ec.der", "hand.der"):
        der = fixture(X509_DIR, der_name)
        check_with_ssl(der, certificate_record(der))
    for pem_name in ("ca-rsa.pem", "ed25519.pem"):
        der = ssl.PEM_cert_to_DER_cert(fixture(X509_DIR, pem_name).decode())
        check_with_ssl(der, certificate_record(der))
    leaf_rec = certificate_record(fixture(X509_DIR, "leaf-ec.der"))
    cases.append({"name": "the EC leaf, PEM: every member", "in": {"in": {"file": "leaf-ec.pem"}},
                  "out": {"out": {"tree": leaf_rec}}})
    case("the EC leaf, DER", *f("leaf-ec.der"))
    case("the RSA CA, self-signed", *f("ca-rsa.pem"))
    case("an Ed25519 certificate, self-signed", *f("ed25519.pem"))
    case("the hand-built certificate: a BMPString name, UTCTime 2049 and GeneralizedTime 2099, private extensions",
         *f("hand.der"), limit=60000)
    case("a CSR, PEM", *f("csr-ec.pem"))
    case("a CSR, DER", *f("csr-ec.der"))
    case("a CRL, PEM", *f("crl.pem"))
    case("a CRL, DER", *f("crl.der"))
    case("a bundle of three, with openssl's subject= lines", *f("bundle.pem"))
    case("the bundle as Certificate", *f("bundle.pem"), kind="certificate")
    mixed = fixture(X509_DIR, "crl.pem") + fixture(X509_DIR, "csr-ec.pem") + fixture(X509_DIR, "ed25519.pem")
    case("a CRL, a CSR and a certificate in one text", {"text": mixed.decode()}, mixed)
    two = fixture(X509_DIR, "leaf-ec.der") + fixture(X509_DIR, "hand.der")
    case("two DER certificates one after another", {"concat": [{"file": "leaf-ec.der"}, {"file": "hand.der"}]}, two)
    ed = bytearray(ssl.PEM_cert_to_DER_cert(fixture(X509_DIR, "ed25519.pem").decode()))
    ed[-1] ^= 1
    case("a self-issued certificate whose signature doesn't verify: not self-signed", {"hex": bytes(ed).hex()}, bytes(ed))
    csr = bytearray(fixture(X509_DIR, "csr-ec.der"))
    csr[-3] ^= 1
    case("a CSR whose signature doesn't verify", {"hex": bytes(csr).hex()}, bytes(csr))
    case("the empty input: refused", {"hex": ""}, b"")
    case("a certificate read as a CRL: refused", *f("leaf-ec.pem"), kind="crl")
    case("a CRL read as a CSR: refused", *f("crl.der"), kind="csr")
    case("a private key under Auto: refused", {"file": "../../public-key/vectors/ec-p256-pkcs8.pem"},
         fixture(KEY_DIR, "ec-p256-pkcs8.pem"))
    case("an encrypted key: refused", {"file": "../../public-key/vectors/rsa-encrypted-pkcs8.pem"},
         fixture(KEY_DIR, "rsa-encrypted-pkcs8.pem"))
    case("DER that is no certificate, CRL or CSR: refused", {"hex": "300602010102010a"}, bytes.fromhex("300602010102010a"))
    junk = fixture(X509_DIR, "leaf-ec.der") + b"\x30\x05\x01"
    case("a certificate, then bytes that aren't an element: refused",
         {"concat": [{"file": "leaf-ec.der"}, {"hex": "300501"}]}, junk)
    case("bad Base64 in the second block: refused", {"text": fixture(X509_DIR, "ed25519.pem").decode()
                                                     + "-----BEGIN CERTIFICATE-----\nMII*\n-----END CERTIFICATE-----\n"},
         fixture(X509_DIR, "ed25519.pem") + b"-----BEGIN CERTIFICATE-----\nMII*\n-----END CERTIFICATE-----\n")
    # A TRUSTED CERTIFICATE: OpenSSL's trust settings after the certificate
    trusted = fixture(X509_DIR, "trusted.pem")
    tder = pem_decode_block(pem_blocks(trusted)[0])
    assert tder.startswith(ssl.PEM_cert_to_DER_cert(fixture(X509_DIR, "ca-rsa.pem").decode())), "trusted.pem's certificate"
    case("a TRUSTED CERTIFICATE: the CA, its trust settings, its fingerprints over the certificate alone",
         *f("trusted.pem"))
    case("a TRUSTED CERTIFICATE as Certificate", *f("trusted.pem"), kind="certificate")
    relabelled = pem_text("CERTIFICATE", tder)
    case("a TRUSTED CERTIFICATE's bytes under a CERTIFICATE label: refused, the bytes left over named",
         {"text": relabelled}, relabelled.encode())
    # A certificate whose subject is empty, its name in a critical SAN
    der = pem_decode_block(pem_blocks(fixture(X509_DIR, "empty-subject.pem"))[0])
    check_with_ssl(der, certificate_record(der))
    case("an empty subject, the name in a critical SAN", *f("empty-subject.pem"))
    # A whole PEM on one line, and one copied out of JSON with its line breaks as \n
    ed = fixture(X509_DIR, "ed25519.pem").decode()
    one = "".join(ed.split("\n"))
    case("a PEM on one line: read as on several", {"text": one}, one.encode())
    escaped = "\\n".join(ed.rstrip("\n").split("\n"))
    case("a PEM whose line breaks are \\n, two characters: refused", {"text": escaped}, escaped.encode())
    case("a BEGIN label with two hyphens together isn't one: refused",
         {"text": "-----BEGIN CERT--IFICATE-----\nAAEC\n-----END CERT--IFICATE-----\n"},
         b"-----BEGIN CERT--IFICATE-----\nAAEC\n-----END CERT--IFICATE-----\n")
    # A server's certificate and key in one PEM: Auto skips the key, naming it only
    combined = fixture(X509_DIR, "combined.pem")
    c = case("a certificate and its private key in one PEM: the key skipped, named by block and label",
             *f("combined.pem"))
    three = fixture(X509_DIR, "leaf-ec.pem") + fixture(KEY_DIR, "ec-p256-pkcs8.pem") + fixture(X509_DIR, "ca-rsa.pem")
    c3 = case("a certificate, a private key and a certificate: a list of two, the key skipped",
              {"concat": [{"file": "leaf-ec.pem"}, {"file": "../../public-key/vectors/ec-p256-pkcs8.pem"},
                          {"file": "ca-rsa.pem"}]}, three)
    ck = case("a certificate and its key as Certificate: the key refused", *f("combined.pem"), kind="certificate")
    # No private key bytes in any of these: no 8-byte run of the key's DER in hex, and no 16-character
    # run of its PEM body's Base64, in the records or the refusals' words
    key_block = pem_blocks(fixture(KEY_DIR, "ec-p256-pkcs8.pem"))[0]
    key_der = pem_decode_block(key_block)
    body = "".join(line.strip() for line in fixture(KEY_DIR, "ec-p256-pkcs8.pem").decode().splitlines()
                   if line.strip() and not line.startswith("-----"))
    assert base64.b64decode(body) == key_der, "the key's PEM body"
    for vec in (c, c3, ck):
        text = json.dumps({k: v for k, v in vec.items() if k in ("out", "error")}, ensure_ascii=False)
        assert "out" in vec or "error" in vec
        for i in range(0, len(key_der) - 8 + 1):
            assert key_der[i:i + 8].hex() not in text, "a private key's bytes reached the output (hex)"
        for i in range(0, len(body) - 16 + 1):
            assert body[i:i + 16] not in text, "a private key's bytes reached the output (Base64)"
    # The check finds a run that is there: the key's own PEM
    assert body[0:16] in json.dumps({"text": fixture(KEY_DIR, "ec-p256-pkcs8.pem").decode()})
    # The refusals in words: what the input is when it isn't the kind
    case("a certificate's DER read as a CRL: refused, named by its layout", *f("leaf-ec.der"), kind="crl")
    # DER laid out like a key or a CRL that is neither: the general words, never a wrong name
    for name, kids in (("dh-params.der", 2), ("ecdsa-signature.der", 2)):
        d = fixture(X509_DIR, name)
        top = Tlv(d, 0, len(d)).kids()
        assert len(top) == kids and all(k.cls == 0 and k.tag == 2 for k in top), name
        assert shape_of(d) is None, name
    ocsp = fixture(X509_DIR, "ocsp-basic.der")
    tbs = Tlv(ocsp, 0, len(ocsp)).kids()[0].kids()
    assert any(k.cls == 0 and k.tag == 24 for k in tbs) and shape_of(ocsp) is None, "the OCSP response's layout"
    case("DH parameters' DER (a prime and 2): refused in the general words, not called a public key",
         *f("dh-params.der"))
    case("an ECDSA signature value's DER (two INTEGERs): refused in the general words", *f("ecdsa-signature.der"))
    case("a BasicOCSPResponse's DER (a time after its responder): refused in the general words, not called a CRL",
         *f("ocsp-basic.der"))
    case("a BasicOCSPResponse's DER as CRL: refused, OpenSSL's reason", *f("ocsp-basic.der"), kind="crl")
    case("an RSA public key's DER (PKCS #1) under Auto: named a public key",
         {"hex": pem_decode_block(pem_blocks(fixture(KEY_DIR, "rsa-pkcs1.pub.pem"))[0]).hex()},
         pem_decode_block(pem_blocks(fixture(KEY_DIR, "rsa-pkcs1.pub.pem"))[0]))
    case("a CSR read as a certificate: refused, named by its label", *f("csr-ec.pem"), kind="certificate")
    case("a private key's DER under Auto: refused, Public key named", {"file": "../../public-key/vectors/rsa-pkcs8.der"},
         fixture(KEY_DIR, "rsa-pkcs8.der"))
    case("a public key as Certificate: refused, Public key named", {"file": "../../public-key/vectors/ec-p256.pub.pem"},
         fixture(KEY_DIR, "ec-p256.pub.pem"), kind="certificate")
    leaf = fixture(X509_DIR, "leaf-ec.der")
    case("a certificate's DER cut short: refused, the lengths said", {"hex": leaf[:400].hex()}, leaf[:400])
    case("text that is neither PEM nor DER: refused", {"text": "hello"}, b"hello")
    case("a DER header that can't be read: refused", {"hex": "30ff00"}, bytes.fromhex("30ff00"))
    broken = bytearray(leaf)
    broken[4] = 0x31
    case("a certificate whose signed part has another tag: refused, OpenSSL's reason in words",
         {"hex": bytes(broken).hex()}, bytes(broken), kind="certificate")
    return cases


def big_crl():
    """A CRL of 100,000 entries (its signature not a real one: nothing checks it)"""
    entry = b"\x30\x13\x02\x02AB\x17\x0d260101000000Z"
    assert len(entry) == 21
    revoked_len = 21 * 100_000
    issuer = seq(tlv(0x31, seq(tlv(6, oid_encode("2.5.4.3")), tlv(12, b"Big CRL"))))
    alg = seq(tlv(6, oid_encode("1.2.840.113549.1.1.11")), tlv(5, b""))
    head = tlv(2, b"\x01") + alg + issuer + tlv(23, b"260101000000Z") + tlv(23, b"260201000000Z")
    revoked_head = b"\x30" + der_length(revoked_len)
    tbs_len = len(head) + len(revoked_head) + revoked_len
    tail = alg + tlv(3, b"\x00\x01\x02\x03")
    tbs_head = b"\x30" + der_length(tbs_len)
    total = len(tbs_head) + tbs_len + len(tail)
    prefix = b"\x30" + der_length(total) + tbs_head + head + revoked_head
    data = prefix + entry * 100_000 + tail
    value = {"concat": [{"hex": prefix.hex()},
                        {"generate": {"pattern": "repeat", "text": entry.decode("latin-1"), "size": revoked_len}},
                        {"hex": tail.hex()}]}
    return value, data


def public_key_cases():
    op = "pki.key.public"
    cases = []

    def case(name, value, pub_name, frm):
        pub = fixture(KEY_DIR, pub_name)
        der = pem_decode_block(pem_blocks(pub)[0])
        kind, _dotted, bits, curve, _k, _c = spki_info(parse(der))
        info = [("from", frm), ("algorithm", kind), ("bits", num(bits))]
        if curve:
            info.append(("curve", curve))
        assert pem_text("PUBLIC KEY", der).encode() == pub
        cases.append({"name": name, "in": {"in": value},
                      "out": {"pem": {"file": pub_name}, "der": {"hex": der.hex()}, "info": {"tree": obj(*info)}}})

    for k in ("rsa", "ec-p256", "ec-p384", "ec-p521", "ec-secp256k1", "ed25519", "ed448", "x25519", "x448"):
        case(f"{k}: PKCS #8 PEM", {"file": f"{k}-pkcs8.pem"}, f"{k}.pub.pem", "private key")
        case(f"{k}: its public key PEM", {"file": f"{k}.pub.pem"}, f"{k}.pub.pem", "public key")
    case("rsa: traditional PEM", {"file": "rsa-traditional.pem"}, "rsa.pub.pem", "RSA private key")
    case("ec-p256: traditional PEM", {"file": "ec-p256-traditional.pem"}, "ec-p256.pub.pem", "EC private key")
    case("rsa: PKCS #8 DER", {"file": "rsa-pkcs8.der"}, "rsa.pub.pem", "private key")
    case("rsa: traditional DER", {"file": "rsa-traditional.der"}, "rsa.pub.pem", "RSA private key")
    case("ec-p256: traditional DER", {"file": "ec-p256-traditional.der"}, "ec-p256.pub.pem", "EC private key")
    case("ec-p256: public key DER", {"file": "ec-p256.pub.der"}, "ec-p256.pub.pem", "public key")
    case("rsa: PKCS #1 RSA PUBLIC KEY", {"file": "rsa-pkcs1.pub.pem"}, "rsa.pub.pem", "RSA public key")
    leaf = fixture(X509_DIR, "leaf-ec.der")
    cert_spki = certificate_record(leaf)
    pem = dict(dict(cert_spki["object"])["publicKey"]["object"])["pem"]
    der = pem_decode_block(pem_blocks(pem.encode())[0])
    for name, value, frm in (("the EC leaf certificate, PEM", {"file": "../../x509-parse/vectors/leaf-ec.pem"}, "certificate"),
                             ("the EC leaf certificate, DER", {"file": "../../x509-parse/vectors/leaf-ec.der"}, "certificate"),
                             ("a bundle: its first certificate", {"file": "../../x509-parse/vectors/bundle.pem"}, "certificate")):
        cases.append({"name": name, "in": {"in": value},
                      "out": {"pem": {"text": pem}, "der": {"hex": der.hex()},
                              "info": {"tree": obj(("from", frm), ("algorithm", "EC"), ("bits", num(256)), ("curve", "P-256"))}}})
    for name, value in (("the EC leaf and its key in one PEM: the certificate's", {"file": "../../x509-parse/vectors/combined.pem"}),
                        ("the EC leaf on one line", {"text": "".join(fixture(X509_DIR, "leaf-ec.pem").decode().split("\n"))}),
                        ("an empty subject's certificate", {"file": "../../x509-parse/vectors/empty-subject.pem"})):
        cases.append({"name": name, "in": {"in": value},
                      "out": {"pem": {"text": pem}, "der": {"hex": der.hex()},
                              "info": {"tree": obj(("from", "certificate"), ("algorithm", "EC"), ("bits", num(256)), ("curve", "P-256"))}}})
    ca = certificate_record(ssl.PEM_cert_to_DER_cert(fixture(X509_DIR, "ca-rsa.pem").decode()))
    ca_pem = dict(dict(ca["object"])["publicKey"]["object"])["pem"]
    assert ca_pem.encode() == fixture(KEY_DIR, "rsa.pub.pem"), "the CA's key is rsa-pkcs8.pem's"
    cases.append({"name": "a TRUSTED CERTIFICATE: the CA's key", "in": {"in": {"file": "../../x509-parse/vectors/trusted.pem"}},
                  "out": {"pem": {"file": "rsa.pub.pem"}, "der": {"hex": pem_decode_block(pem_blocks(ca_pem.encode())[0]).hex()},
                          "info": {"tree": obj(("from", "certificate"), ("algorithm", "RSA"), ("bits", num(2048)))}}})
    csr = csr_record(fixture(X509_DIR, "csr-ec.der"))
    pem = dict(dict(csr["object"])["publicKey"]["object"])["pem"]
    der = pem_decode_block(pem_blocks(pem.encode())[0])
    for name, value in (("a CSR, PEM", {"file": "../../x509-parse/vectors/csr-ec.pem"}),
                        ("a CSR, DER", {"file": "../../x509-parse/vectors/csr-ec.der"})):
        cases.append({"name": name, "in": {"in": value},
                      "out": {"pem": {"text": pem}, "der": {"hex": der.hex()},
                              "info": {"tree": obj(("from", "CSR"), ("algorithm", "EC"), ("bits", num(384)), ("curve", "P-384"))}}})
    for name, value, key, values in (
            ("an encrypted PKCS #8 key, PEM: refused", {"file": "rsa-encrypted-pkcs8.pem"}, "encrypted", None),
            ("an encrypted PKCS #8 key, DER: refused", {"file": "rsa-encrypted-pkcs8.der"}, "encrypted", None),
            ("an encrypted traditional key: refused", {"file": "ec-p256-encrypted-traditional.pem"}, "encrypted", None),
            ("a DSA key: refused by name", {"file": "dsa-pkcs8.pem"}, "unsupported",
             {"algorithm": "dsaEncryption (1.2.840.10040.4.1)"}),
            ("a CRL alone: refused", {"file": "../../x509-parse/vectors/crl.pem"}, "noKey", {"labels": "X509 CRL"}),
            ("the empty input: refused", {"hex": ""}, "empty", None),
            ("no PEM block and not DER: refused", {"text": "not a key"}, "notDer", {"byte": "6E"}),
            ("a CRL's DER: refused, Parse X.509 named", {"file": "../../x509-parse/vectors/crl.der"}, "isCrl", None),
            ("a certificate's DER cut short: refused, the lengths said",
             {"hex": fixture(X509_DIR, "leaf-ec.der")[:400].hex()}, "derCut",
             {"offset": "0", "length": str(len(fixture(X509_DIR, "leaf-ec.der")) - 4), "have": "396"}),
            ("a PEM whose line breaks are \\n, two characters: refused",
             {"text": "\\n".join(fixture(KEY_DIR, "ec-p256.pub.pem").decode().rstrip("\n").split("\n"))},
             "escapedLineEnd", {"line": "1"}),
            ("a TRUSTED CERTIFICATE's bytes under a CERTIFICATE label: refused, the bytes left over named",
             {"text": pem_text("CERTIFICATE", pem_decode_block(pem_blocks(fixture(X509_DIR, "trusted.pem"))[0]))},
             "badKey", {"label": "CERTIFICATE block", "reason": "it ends at byte %d of the item's %d" % (
                 len(ssl.PEM_cert_to_DER_cert(fixture(X509_DIR, "ca-rsa.pem").decode())),
                 len(pem_decode_block(pem_blocks(fixture(X509_DIR, "trusted.pem"))[0])))}),
            ("a PRIVATE KEY block that isn't one: refused", {"text": "-----BEGIN PRIVATE KEY-----\nMAMCAQA=\n-----END PRIVATE KEY-----\n"},
             "badKey", None),
            ("a PEM block with bad Base64: refused", {"text": "-----BEGIN PUBLIC KEY-----\nMF*w\n-----END PUBLIC KEY-----\n"},
             "badBase64", {"line": "2", "char": '"*"'}),
            ("DH parameters' DER: refused, not read as an RSA key",
             {"file": "../../x509-parse/vectors/dh-params.der"}, "notKey", None),
            ("an ECDSA signature value's DER: refused, not read as an RSA key",
             {"file": "../../x509-parse/vectors/ecdsa-signature.der"}, "notKey", None),
            ("a BasicOCSPResponse's DER: refused, not called a CRL",
             {"file": "../../x509-parse/vectors/ocsp-basic.der"}, "notKey", None),
            ("a BEGIN label with two hyphens together: refused, the label named",
             {"text": "key:\n-----BEGIN PUBLIC--KEY-----\nMAMCAQA=\n-----END PUBLIC--KEY-----\n"},
             "badLabel", {"line": "2"})):
        cases.append({"name": name, "in": {"in": value}, "error": refused(f"{op}.errors.{key}", values)})
    return cases


# ---- examples, round trips, the graph scenario ------------------------------------------------------

def op_version(op_id):
    for root, _dirs, files in os.walk(OPS):
        if "op.json" in files:
            with open(os.path.join(root, "op.json"), encoding="utf-8") as f:
                spec = json.load(f)
            if spec.get("id") == op_id:
                return spec["version"]
    raise KeyError(op_id)


def node(op_id, params=None):
    n = {"type": "op", "op": op_id, "opVersion": op_version(op_id)}
    if params:
        n["params"] = params
    return n


def text_input(text):
    return {"type": "input", "value": {"text": text, "valueType": "text"}}


def hex_input(data):
    return {"type": "input", "value": {"hex": data.hex()}}


def example(ex_id, nodes, wires, steps):
    return {"id": ex_id, "source": "scripts/bitsmixer/pki-oracle.py",
            "graph": {"nodes": nodes, "wires": [{"from": a, "to": b} for a, b in wires]}, "steps": steps}


def step(name, node_id, out, port=None):
    req = {"node": node_id}
    if port:
        req["port"] = port
    return {"name": name, "request": req, "expect": {"outcome": "value", "out": out}}


def examples():
    # The Ed25519 certificate: an example's input is at most 1,024 bytes
    cert_pem = fixture(X509_DIR, "ed25519.pem").decode()
    cert_der = pem_decode_block(pem_blocks(cert_pem.encode())[0])
    lm = dict(certificate_record(cert_der)["object"])
    ed_pem = fixture(KEY_DIR, "ed25519-pkcs8.pem").decode()
    ed_pub = fixture(KEY_DIR, "ed25519.pub.pem").decode()
    path = "record.path.text"
    out = {}
    out["encode/pem-decode"] = [
        example("certificate-der", {"pem": text_input(cert_pem), "decode": node("encode.pem.decode")},
                [("pem.out", "decode.in")],
                [step("The DER bytes", "decode", {"hex": cert_der.hex()}),
                 step("The label", "decode", {"text": "CERTIFICATE"}, "label")])]
    small = bytes.fromhex("300d06092a864886f70d0101010500")
    out["encode/pem-encode"] = [
        example("algorithm-identifier", {"der": hex_input(small), "encode": node("encode.pem.encode", {"label": "ALGORITHM"})},
                [("der.out", "encode.in")], [step("The PEM text", "encode", {"text": pem_text("ALGORITHM", small)})])]
    out["encode/oid-encode"] = [
        example("sha256-with-rsa", {"oid": text_input("1.2.840.113549.1.1.11"), "encode": node("encode.oid.encode")},
                [("oid.out", "encode.in")], [step("The content bytes", "encode", {"hex": oid_encode("1.2.840.113549.1.1.11").hex()})]),
        example("uuid-arc", {"oid": text_input("2.25.329800735698586629295641978511506172918"),
                             "encode": node("encode.oid.encode", {"withTag": True})},
                [("oid.out", "encode.in")],
                [step("A 128-bit arc, with tag", "encode",
                      {"hex": (b"\x06" + der_length(len(oid_encode("2.25.329800735698586629295641978511506172918")))
                               + oid_encode("2.25.329800735698586629295641978511506172918")).hex()})])]
    out["encode/oid-decode"] = [
        example("ec-public-key", {"der": hex_input(bytes.fromhex("06072a8648ce3d0201")),
                                  "decode": node("encode.oid.decode")},
                [("der.out", "decode.in")], [step("The dotted OID", "decode", {"text": "1.2.840.10045.2.1"})])]
    out["parse/asn1-parse"] = [
        example("certificate-subject", {"pem": text_input(cert_pem), "decode": node("encode.pem.decode"),
                                        "parse": node("parse.asn1.parse"),
                                        "cn": node(path, {"path": "$[0].children[0].children[5].children[0].children[0].children[1].value"})},
                [("pem.out", "decode.in"), ("decode.out", "parse.in"), ("parse.out", "cn.in")],
                [step("The subject's common name, by its place in the tree", "cn", {"text": "BinEye Test Ed25519"})])]
    out["pki/x509-parse"] = [
        example("subject-validity", {"pem": text_input(cert_pem), "parse": node("pki.x509.parse"),
                             "subject": node(path, {"path": "$.subject.text"}),
                             "until": node(path, {"path": "$.validity.notAfter"})},
                [("pem.out", "parse.in"), ("parse.out", "subject.in"), ("parse.out", "until.in")],
                [step("The subject as RFC 4514 text", "subject", {"text": dict(lm["subject"]["object"])["text"]}),
                 step("The end of its validity", "until", {"text": dict(lm["validity"]["object"])["notAfter"]})])]
    out["pki/public-key"] = [
        example("ed25519-private", {"key": text_input(ed_pem), "public": node("pki.key.public")},
                [("key.out", "public.in")], [step("The public key, PEM", "public", {"text": ed_pub}, "pem")])]
    return {k: {"$schema": "../../examples.schema.json", "examples": v} for k, v in out.items()}


def scenario():
    leaf_pem = fixture(X509_DIR, "leaf-ec.pem").decode()
    bundle = fixture(X509_DIR, "bundle.pem").decode()
    key = fixture(KEY_DIR, "rsa-pkcs8.pem").decode()
    ca_pem = fixture(X509_DIR, "ca-rsa.pem").decode()
    ca = certificate_record(ssl.PEM_cert_to_DER_cert(ca_pem))
    ca_spki = dict(dict(ca["object"])["publicKey"]["object"])["pem"]
    recs = [certificate_record(pem_decode_block(b)) for b in pem_blocks(bundle.encode())]
    asn = Asn1(fixture(X509_DIR, "leaf-ec.der")).root()
    first = dict(asn[0]["object"])
    tbs = dict(first["children"][0]["object"])
    serial = dict(tbs["children"][1]["object"])
    path = "record.path.text"
    # A key and a certificate in one file with CR LF line ends, as Windows tools write them
    key_lf = fixture(KEY_DIR, "rsa-pkcs8.pem").decode()
    pair = (key_lf + leaf_pem).replace("\n", "\r\n")
    pair_blocks = pem_blocks(pair.encode())
    key_crlf = key_lf.replace("\n", "\r\n")
    assert pem_text("PRIVATE KEY", pem_decode_block(pair_blocks[0]), True) == key_crlf
    bad_pair = leaf_pem + "-----BEGIN B-----\nAA!C\n-----END B-----\n"
    # Files of nothing but blocks, as openssl writes them: back byte for byte through the lists
    kc_crlf = fixture(PEM_DIR, "key-and-cert-crlf.pem").decode()
    chain_lf = fixture(PEM_DIR, "chain.pem").decode()
    kc_ders = [pem_decode_block(b) for b in pem_blocks(kc_crlf.encode())]
    nodes = {
        "leafPem": text_input(leaf_pem),
        "pemDecode": node("encode.pem.decode"),
        "asn1": node("parse.asn1.parse"),
        "serial": node(path, {"path": "$[0].children[0].children[1].value"}),
        "bundle": text_input(bundle),
        "x509": node("pki.x509.parse"),
        "first": node(path, {"path": "$[0].subject.text"}),
        "second": node(path, {"path": "$[1].subject.text"}),
        "third": node(path, {"path": "$[2].publicKey.algorithm"}),
        "key": text_input(key),
        "publicKey": node("pki.key.public"),
        "caPem": text_input(ca_pem),
        "caParse": node("pki.x509.parse"),
        "caSpki": node(path, {"path": "$.publicKey.pem"}),
        "pair": text_input(pair),
        "pairDecode": node("encode.pem.decode"),
        "pairEncode": node("encode.pem.encode", {"label": "TYPED", "lineEnds": "crlf"}),
        "pairEncodeLf": node("encode.pem.encode", {"label": "TYPED"}),
        "badPair": text_input(bad_pair),
        "badDecode": node("encode.pem.decode"),
        "labelsJoined": node("list.join.join"),
        "lastBlock": node("list.shape.last"),
        "kcPem": text_input(kc_crlf),
        "kcDecode": node("encode.pem.decode"),
        "kcEncode": node("encode.pem.encode", {"label": "TYPED", "lineEnds": "crlf"}),
        "chainPem": text_input(chain_lf),
        "chainDecode": node("encode.pem.decode"),
        "chainEncode": node("encode.pem.encode", {"label": "TYPED"}),
    }
    wires = [("leafPem.out", "pemDecode.in"), ("pemDecode.out", "asn1.in"), ("asn1.out", "serial.in"),
             ("bundle.out", "x509.in"), ("x509.out", "first.in"), ("x509.out", "second.in"), ("x509.out", "third.in"),
             ("key.out", "publicKey.in"), ("caPem.out", "caParse.in"), ("caParse.out", "caSpki.in"),
             ("pair.out", "pairDecode.in"), ("pairDecode.out", "pairEncode.in"), ("pairDecode.label", "pairEncode.label"),
             ("pairDecode.out", "pairEncodeLf.in"), ("pairDecode.label", "pairEncodeLf.label"),
             ("badPair.out", "badDecode.in"), ("pairDecode.labels", "labelsJoined.in"),
             ("pairDecode.blocks", "lastBlock.in"),
             ("kcPem.out", "kcDecode.in"), ("kcDecode.blocks", "kcEncode.in"),
             ("kcDecode.labels", "kcEncode.label"),
             ("chainPem.out", "chainDecode.in"), ("chainDecode.blocks", "chainEncode.in"),
             ("chainDecode.labels", "chainEncode.label")]
    return {
        "source": SOURCE,
        "graph": {"nodes": nodes, "wires": [{"from": a, "to": b} for a, b in wires]},
        "steps": [
            step("PEM decode, then Parse ASN.1: the serial number as decimal", "serial", {"text": serial["value"]}),
            step("PEM decode's label beside the bytes", "pemDecode", {"text": "CERTIFICATE"}, "label"),
            step("A bundle in Parse X.509: the first record's subject", "first",
                 {"text": dict(dict(recs[0]["object"])["subject"]["object"])["text"]}),
            step("the second record's subject", "second", {"text": dict(dict(recs[1]["object"])["subject"]["object"])["text"]}),
            step("the third record's key algorithm", "third", {"text": "ED25519"}),
            step("The CA's private key in Public key: its public key, PEM", "publicKey", {"text": ca_spki}, "pem"),
            step("the same as the CA certificate's own key", "caSpki", {"text": ca_spki}),
            step("A CR LF key and certificate: Labels, in the file's order (joined by line feeds)", "labelsJoined",
                 {"text": "PRIVATE KEY\nCERTIFICATE"}),
            step("and Blocks: its last item, the certificate's DER", "lastBlock",
                 {"hex": pem_decode_block(pair_blocks[1]).hex()}),
            step("block 1 encoded again with CR LF and the wired label: the key's lines of the file, byte for byte",
                 "pairEncode", {"text": key_crlf}),
            step("and with LF: the same key, its line ends LF", "pairEncodeLf", {"text": key_lf}),
            {"name": "the wire gone, the typed label is back",
             "edit": {"disconnect": {"to": "pairEncodeLf.label"}}},
            step("the typed label", "pairEncodeLf", {"text": pem_text("TYPED", pem_decode_block(pair_blocks[0]))}),
            step("A second block that can't be read: the first one's bytes stay", "badDecode",
                 {"hex": pem_decode_block(pem_blocks(leaf_pem.encode())[0]).hex()}),
            {"name": "and Blocks alone fails, with that block's words", "request": {"node": "badDecode", "port": "blocks"},
             "expect": {"outcome": "error", "error": "encode.pem.decode.errors.badBase64", "errorNode": "badDecode"}},
            step("openssl's key and certificate with CR LF: Blocks and Labels into PEM encode, CR LF, "
                 "the file again byte for byte", "kcEncode", {"text": kc_crlf}),
            step("a chain of three certificates with LF: the file again byte for byte", "chainEncode",
                 {"text": chain_lf}),
            {"name": "Labels' wire gone: the typed label for every block",
             "edit": {"disconnect": {"to": "kcEncode.label"}}},
            step("both blocks under the typed label", "kcEncode",
                 {"text": "".join(pem_text("TYPED", d, True) for d in kc_ders)}),
        ],
    }


def roundtrips():
    return {"source": "Made: random bytes as PEM and back (scripts/bitsmixer/pki-oracle.py)",
            "trips": [{"name": "PEM and back", "there": {"params": {"label": "CERTIFICATE"}},
                       "back": {"op": "encode.pem.decode"},
                       "sizes": [0, 1, 2, 3, 4, 47, 48, 49, 63, 64, 65, 4095, 4096, 4097, 4100], "seed": 216},
                      {"name": "PEM with CR LF and back", "there": {"params": {"label": "CERTIFICATE", "lineEnds": "crlf"}},
                       "back": {"op": "encode.pem.decode"},
                       "sizes": [0, 1, 2, 3, 4, 47, 48, 49, 63, 64, 65, 4095, 4096, 4097, 4100], "seed": 217}]}


# ---- writing and checking ------------------------------------------------------------------------

def dumps(value):
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def files():
    enc, dec = oid_cases()
    asn = asn1_cases()
    x509 = x509_cases()
    value, data = big_crl()
    import time
    t0 = time.perf_counter()
    rec = crl_record(data)
    x509.append({"name": "a CRL of 100,000 entries (made here; its signature not a real one)", "in": {"in": value},
                 "out": {"out": {"treeSha256": tree_sha256(rec)}}})
    del t0
    out = {}

    def vectors(folder, cases):
        out[os.path.join(OPS, folder, "vectors", "made.json")] = dumps({"source": SOURCE, "made": MADE, "cases": cases})
    vectors("encode/pem-decode", pem_decode_cases())
    vectors("encode/pem-encode", pem_encode_cases())
    vectors("encode/oid-encode", enc)
    vectors("encode/oid-decode", dec)
    vectors("parse/asn1-parse", asn)
    vectors("pki/x509-parse", x509)
    vectors("pki/public-key", public_key_cases())
    for folder, ex in examples().items():
        out[os.path.join(OPS, folder, "examples.json")] = dumps(ex)
    out[os.path.join(OPS, "encode", "pem-encode", "roundtrips.json")] = dumps(roundtrips())
    out[os.path.join(OPS, "graphs", "pki.json")] = dumps(scenario())
    return out


def main():
    sys.setrecursionlimit(10000)
    args = sys.argv[1:]
    out = files()
    counts = {os.path.relpath(p, OPS).replace(os.sep, "/"): len(json.loads(t).get("cases", json.loads(t).get("examples", json.loads(t).get("steps", json.loads(t).get("trips", [])))))
              for p, t in out.items()}
    if "--write" in args:
        for p, t in out.items():
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "w", encoding="utf-8", newline="\n") as f:
                f.write(t)
        for k, v in counts.items():
            print(f"{k}: {v}")
        return 0
    bad = 0
    for p, t in out.items():
        # By value: check-format lays the files out as prettier does
        try:
            with open(p, encoding="utf-8") as f:
                same = json.load(f) == json.loads(t)
        except FileNotFoundError:
            same = False
        if not same:
            bad += 1
            print(f"{os.path.relpath(p, REPO)} isn't what --write writes")
    print(f"pki-oracle: {sum(v for k, v in counts.items() if k.endswith('made.json'))} cases in "
          f"{sum(1 for k in counts if k.endswith('made.json'))} ops, {sum(v for k, v in counts.items() if k.endswith('examples.json'))} "
          f"examples, {counts.get('graphs/pki.json', 0)} scenario steps; {bad} different")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
