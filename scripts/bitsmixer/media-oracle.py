#!/usr/bin/env python3
"""Parse media's vectors (task 145; ENGINE.md, "Parse media"), from Python's standard library.

There's no reader of these formats in Python's standard library, so the oracle is a writer: this
script makes files of every format Parse media reads, with metadata it chose, and works out from
what it wrote, by the specifications and apart from the engine's reader, the record the op must
give back: every IFD entry with its range, GPS in decimal degrees, the common names, XMP's packet,
IPTC's datasets, the ICC profile's description, the comments, the thumbnails, the structure.

- TIFF and Exif: IFDs in both byte orders, every field type (BYTE to DOUBLE, IFD, Exif 3.0's UTF-8,
  BigTIFF's LONG8 and IFD8), SubIFDs, the Exif, GPS and Interoperability IFDs, IFD1's thumbnail,
  strips and tiles, a multi-page file, BigTIFF, DNG's and CR2's marks.
- JPEG: JFIF, Exif, XMP (its extended parts too, out of order), ICC split over three APP2 parts,
  IPTC in Photoshop's APP13, Adobe's APP14, COM, SOF0 and SOF2.
- PNG: IHDR, PLTE, tRNS, gAMA, cHRM, sRGB, iCCP, pHYs, tIME, tEXt, zTXt and iTXt (compressed by
  zlib), XMP's iTXt, eXIf, an APNG's acTL, fcTL and fdAT, IDAT in several chunks.
- GIF (an animation with comments and NETSCAPE2.0), WebP (VP8, VP8L, VP8X with ICCP, EXIF, XMP,
  ANIM and ANMF), BMP (every header version, an embedded and a linked profile), a HEIC-shaped and
  an AVIF-shaped file (ftyp, meta, hdlr, pitm, iinf, iloc v0 to v2, iref, iprp; an Exif item, an XMP
  item, a thumbnail).
- Made by hand (no writer makes them): an IFD loop, an offset past the end, a count that
  overflows, a PNG with a bad CRC, one cut in a chunk (in its only IDAT too) and one whose chunk
  length stops the walk, JPEG's trailing bytes, a MakerNote, EXIF and XMP disagreeing, a box of
  size 0 and one past the end, an iloc extent outside the file.

    python -I scripts/bitsmixer/media-oracle.py           checks the vectors files
    python -I scripts/bitsmixer/media-oracle.py --write   writes made.json and the files (then
        prettier --write on made.json, as check-format holds it; the check compares values)
"""
import fractions
import hashlib
import json
import os
import struct
import sys
import zlib

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
OPS = os.path.normpath(os.path.join(HERE, "..", "..", "src-shared", "ops"))
DIR = os.path.join(OPS, "parse", "media-parse", "vectors")
OP = "parse.media.parse"
SOURCE = ("scripts/bitsmixer/media-oracle.py (task 145): files made by its own writers, the "
          "records worked out from what they wrote by the specifications")


# ---- numbers as the record writes them ---------------------------------------------------------

def exact_decimal(num, den):
    """A rational's exact decimal (None when its reduced denominator has a prime but 2 and 5)"""
    if den == 0:
        return None
    f = fractions.Fraction(num, den)
    d = f.denominator
    while d % 2 == 0:
        d //= 2
    while d % 5 == 0:
        d //= 5
    if d != 1:
        return None
    if f.denominator == 1:
        return f.numerator
    # As a JSON number's value: the exact decimal's text read as a double
    sign = "-" if f < 0 else ""
    a = abs(f)
    ip, rem = divmod(a.numerator, a.denominator)
    digits = ""
    while rem:
        rem *= 10
        q, rem = divmod(rem, a.denominator)
        digits += str(q)
    return float(f"{sign}{ip}.{digits}")


def rational(num, den):
    r = {"num": num, "den": den}
    d = exact_decimal(num, den)
    if d is not None:
        r["decimal"] = d
    return r


def hexu(b):
    return b.hex().upper()


def grouped(n):
    return f"{n:,}"


# ---- TIFF and Exif ------------------------------------------------------------------------------

TYPES = {1: ("BYTE", 1), 2: ("ASCII", 1), 3: ("SHORT", 2), 4: ("LONG", 4), 5: ("RATIONAL", 8),
         6: ("SBYTE", 1), 7: ("UNDEFINED", 1), 8: ("SSHORT", 2), 9: ("SLONG", 4),
         10: ("SRATIONAL", 8), 11: ("FLOAT", 4), 12: ("DOUBLE", 8), 13: ("IFD", 4),
         16: ("LONG8", 8), 17: ("SLONG8", 8), 18: ("IFD8", 8), 129: ("UTF-8", 1)}

# TIFF 6.0's, CIPA DC-008-2023's (Exif 3.0), DNG's and Microsoft's names, for the tags written here
TIFF_NAMES = {
    254: "NewSubfileType", 256: "ImageWidth", 257: "ImageLength", 258: "BitsPerSample",
    259: "Compression", 262: "PhotometricInterpretation", 270: "ImageDescription", 271: "Make",
    272: "Model", 273: "StripOffsets", 274: "Orientation", 277: "SamplesPerPixel",
    278: "RowsPerStrip", 279: "StripByteCounts", 282: "XResolution", 283: "YResolution",
    284: "PlanarConfiguration", 296: "ResolutionUnit", 305: "Software", 306: "DateTime",
    315: "Artist", 318: "WhitePoint", 322: "TileWidth", 323: "TileLength", 324: "TileOffsets",
    325: "TileByteCounts", 330: "SubIFDs", 339: "SampleFormat", 513: "JPEGInterchangeFormat",
    514: "JPEGInterchangeFormatLength", 531: "YCbCrPositioning", 700: "XMLPacket",
    33432: "Copyright", 33434: "ExposureTime", 33437: "FNumber", 33723: "IPTC-NAA",
    34665: "ExifIFD", 34675: "InterColorProfile", 34850: "ExposureProgram",
    34853: "GPSInfoIFD", 34855: "PhotographicSensitivity", 36864: "ExifVersion",
    36867: "DateTimeOriginal", 37121: "ComponentsConfiguration", 37377: "ShutterSpeedValue",
    37380: "ExposureBiasValue", 37383: "MeteringMode", 37384: "LightSource", 37385: "Flash",
    37386: "FocalLength", 37500: "MakerNote", 37510: "UserComment", 40091: "XPTitle",
    40093: "XPAuthor", 40960: "FlashpixVersion", 40961: "ColorSpace", 40962: "PixelXDimension",
    40963: "PixelYDimension", 40965: "InteroperabilityIFD", 41728: "FileSource",
    41729: "SceneType", 41986: "ExposureMode", 42036: "LensModel", 42038: "ImageTitle",
    42240: "Gamma", 50706: "DNGVersion", 50708: "UniqueCameraModel",
}
GPS_NAMES = {0: "GPSVersionID", 1: "GPSLatitudeRef", 2: "GPSLatitude", 3: "GPSLongitudeRef",
             4: "GPSLongitude", 5: "GPSAltitudeRef", 6: "GPSAltitude", 7: "GPSTimeStamp",
             12: "GPSSpeedRef", 13: "GPSSpeed", 18: "GPSMapDatum", 29: "GPSDateStamp"}
INTEROP_NAMES = {1: "InteroperabilityIndex", 2: "InteroperabilityVersion"}

# The specifications' words for the enumerated values written here
MEANINGS = {
    (259, 1): "uncompressed", (259, 6): "JPEG (old style)", (259, 5): "LZW",
    (262, 1): "BlackIsZero", (262, 2): "RGB", (262, 6): "YCbCr",
    (274, 1): "top-left", (274, 3): "bottom-right", (274, 6): "right-top", (274, 8): "left-bottom",
    (284, 1): "chunky", (296, 2): "inch", (296, 3): "centimetre", (339, 1): "unsigned integer",
    (531, 1): "centred", (531, 2): "co-sited", (34850, 2): "normal program",
    (34850, 3): "aperture priority", (37383, 5): "pattern", (37383, 2): "centre-weighted average",
    (37384, 0): "unknown", (37384, 21): "D65", (40961, 1): "sRGB", (40961, 65535): "uncalibrated",
    (41986, 0): "auto exposure", (41986, 1): "manual exposure",
}
UNDEF_MEANINGS = {(41728, 3): "digital still camera", (41729, 1): "a directly photographed image"}
GPS_LETTERS = {(1, "N"): "north", (1, "S"): "south", (3, "E"): "east", (3, "W"): "west",
               (12, "K"): "kilometres per hour"}
GPS_MEANINGS = {(5, 0): "above sea level", (5, 1): "below sea level"}
ALT_REFS = ["above sea level", "below sea level", "above the ellipsoid", "below the ellipsoid"]


def flash_words(v):
    s = "fired" if v & 1 else "did not fire"
    s += {2: ", return light not detected", 3: ", return light detected"}.get((v >> 1) & 3, "")
    s += {1: ", compulsory firing", 2: ", compulsory suppression", 3: ", auto mode"}.get((v >> 3) & 3, "")
    if v & 32:
        s += ", no flash function"
    if v & 64:
        s += ", red-eye reduction"
    return s


class E:
    """An IFD entry: its tag, type and values (ints, (num, den) pairs, floats, or bytes for ASCII,
    UNDEFINED and UTF-8). `sub` for a pointer: the IFD (or IFDs) it points to"""

    def __init__(self, tag, typ, values, sub=None, count=None, refs=None):
        self.tag, self.typ, self.values, self.sub = tag, typ, values, sub
        self.count = count
        self.refs = refs
        if refs:
            self.values = [0] * len(refs)


class Ifd:
    def __init__(self, name, kind, entries, after=None):
        self.name, self.kind, self.entries = name, kind, entries
        self.offset = None


def a(text):
    """ASCII bytes with their NUL"""
    return text.encode("ascii") + b"\0"


class TiffWriter:
    """Writes a TIFF block (an Exif block, or a whole TIFF file) whose first byte will be at `base`
    in the file, and works out its record: the exif IFDs, the structure's nodes, the GPS, the
    common names, the thumbnail"""

    def __init__(self, le=True, big=False, base=0, file=False):
        self.le, self.big, self.base, self.file = le, big, base, file
        self.e = "<" if le else ">"
        self.out = bytearray()
        self.exif = {}
        self.nodes = []
        self.tags = []  # (source, name, value)
        self.gps = None
        self.pictures = []
        self.names = set()
        # Data after the IFDs (a thumbnail, strips), by name: an entry's `refs` names them, and its
        # values become their offsets
        self.extras = {}
        self.extra_at = {}
        self.pad = b""  # bytes between the header and the first IFD (CR2's mark)

    def p(self, fmt, *v):
        return struct.pack(self.e + fmt, *v)

    def unique(self, n):
        k, m = 2, n
        while m in self.names:
            m = f"{n}-{k}"
            k += 1
        self.names.add(m)
        return m

    def value_bytes(self, en):
        t = en.typ
        if t in (2, 7, 129):
            return bytes(en.values)
        f = {1: "B", 6: "b", 3: "H", 8: "h", 4: "I", 9: "i", 11: "f", 12: "d", 13: "I", 16: "Q",
             17: "q", 18: "Q"}
        if t in (5, 10):
            fm = "I" if t == 5 else "i"
            return b"".join(self.p(fm + fm, n, d) for n, d in en.values)
        return b"".join(self.p(f[t], v) for v in en.values)

    def count_of(self, en):
        if en.count is not None:
            return en.count
        if en.typ in (2, 7, 129):
            return len(en.values)
        return len(en.values)

    def layout(self, chain):
        """chain: [Ifd...] (IFD0, IFD1...); pointers' sub IFDs laid out after their parent, depth
        first, as the reader walks them"""
        head = (b"II" if self.le else b"MM") + (self.p("H", 43) + self.p("HH", 8, 0) if self.big
                                                 else self.p("H", 42))
        hsize = 16 if self.big else 8
        self.out = bytearray(head + b"\0" * (hsize - len(head))) + bytearray(self.pad)
        self.nodes.append(("BigTIFF header" if self.big else "TIFF header", self.base, hsize))
        order = []

        def walk(ifd):
            order.append(ifd)
            for en in ifd.entries:
                if en.sub:
                    for s in (en.sub if isinstance(en.sub, list) else [en.sub]):
                        walk(s)
        for ifd in chain:
            walk(ifd)
        # Each IFD then its out-of-line values
        csize, esize, nsize = (8, 20, 8) if self.big else (2, 12, 4)
        inline = 8 if self.big else 4
        pos = len(self.out)
        for ifd in order:
            ifd.offset = pos
            n = len(ifd.entries)
            pos += csize + n * esize + nsize
            ifd.data = {}
            for en in ifd.entries:
                vb = self.value_bytes(en) if not en.sub else None
                size = len(vb) if vb is not None else (self.count_of(en) * TYPES[en.typ][1])
                if size > inline:
                    if pos % 2:
                        pos += 1
                    ifd.data[id(en)] = pos
                    pos += size
        for name, b in self.extras.items():
            if pos % 2:
                pos += 1
            self.extra_at[name] = pos
            pos += len(b)
        for ifd in order:
            for en in ifd.entries:
                if en.refs:
                    en.values = [self.extra_at[r] for r in en.refs]
        # Now the bytes
        self.out = bytearray(self.out) + bytearray(pos - len(self.out))
        first = chain[0].offset
        if self.big:
            self.out[8:16] = self.p("Q", first)
        else:
            self.out[4:8] = self.p("I", first)
        for i, ifd in enumerate(order):
            nxt = 0
            if ifd in chain and chain.index(ifd) + 1 < len(chain):
                nxt = chain[chain.index(ifd) + 1].offset
            at = ifd.offset
            buf = self.p("Q" if self.big else "H", len(ifd.entries))
            for en in ifd.entries:
                cnt = self.count_of(en)
                if en.sub:
                    subs = en.sub if isinstance(en.sub, list) else [en.sub]
                    en.values = [s.offset for s in subs]
                vb = self.value_bytes(en)
                field = (self.p("HHQ", en.tag, en.typ, cnt) if self.big
                         else self.p("HHI", en.tag, en.typ, cnt))
                if id(en) in ifd.data:
                    o = ifd.data[id(en)]
                    self.out[o:o + len(vb)] = vb
                    field += self.p("Q" if self.big else "I", o)
                else:
                    field += vb + b"\0" * (inline - len(vb))
                buf += field
            buf += self.p("Q" if self.big else "I", nxt)
            self.out[at:at + len(buf)] = buf
        for name, b in self.extras.items():
            o = self.extra_at[name]
            self.out[o:o + len(b)] = b
        return order

    def expect(self, chain):
        """The bytes, and the record's parts for the IFDs as laid out"""
        if not self.file and len(chain) > 1:
            chain[1].thumb = True
        order = self.layout(chain)
        csize, esize, nsize = (8, 20, 8) if self.big else (2, 12, 4)
        for ifd in order:
            name = self.unique(ifd.name)
            ents = []
            ifd_abs = self.base + ifd.offset
            self.nodes.append((name, ifd_abs, csize + len(ifd.entries) * esize + nsize))
            for k, en in enumerate(ifd.entries):
                entry_at = ifd_abs + csize + k * esize
                vb = self.value_bytes(en)
                cnt = self.count_of(en)
                if id(en) in ifd.data:
                    start = self.base + ifd.data[id(en)]
                else:
                    start = entry_at + (12 if self.big else 8)
                names = GPS_NAMES if ifd.kind == "gps" else INTEROP_NAMES if ifd.kind == "interop" else TIFF_NAMES
                d = {"tag": en.tag}
                if en.tag in names:
                    d["name"] = names[en.tag]
                d["type"] = TYPES[en.typ][0]
                d["count"] = cnt
                self.entry_value(d, ifd, en)
                d["range"] = {"start": start, "end": start + len(vb)}
                ents.append(d)
            self.exif[name] = ents
            self.side(ifd, ifd.kind)
            v = {en.tag: en for en in ifd.entries}
            # An Exif block's thumbnail
            if getattr(ifd, "thumb", False) and 513 in v and 514 in v:
                off, n = v[513].values[0], v[514].values[0]
                self.pictures.append({"kind": "thumbnail", "source": "exif", "mime": "image/jpeg",
                                      "offset": self.base + off, "size": n})
                self.nodes.append(("thumbnail", self.base + off, n))
            # The strips' or tiles' hull
            for o, c, what in ((273, 279, "strips"), (324, 325, "tiles")):
                if o in v and c in v:
                    offs, cnts = v[o].values, v[c].values
                    lo = min(offs)
                    hi = max(x + y for x, y in zip(offs, cnts))
                    self.nodes.append((f"{name} {what} ({grouped(len(offs))}, {grouped(sum(cnts))} bytes)",
                                       self.base + lo, hi - lo))
        self.nodes.sort(key=lambda x: x[1])
        return bytes(self.out)

    def entry_value(self, d, ifd, en):
        t, tag = en.typ, en.tag
        tiff_like = ifd.kind not in ("gps", "interop")
        if tiff_like and tag == 37500:
            return
        if t in (2, 129):
            s = bytes(en.values).rstrip(b"\0")
            d["value"] = s.decode("utf-8")
            if ifd.kind == "gps" and len(s) == 1 and (tag, s.decode()) in GPS_LETTERS:
                d["meaning"] = GPS_LETTERS[(tag, s.decode())]
            return
        if t == 7:
            raw = bytes(en.values)
            d["value"] = hexu(raw)
            if tiff_like and tag in (36864, 40960) and len(raw) == 4:
                d["text"] = raw.decode("ascii")
            if ifd.kind == "interop" and tag == 2 and len(raw) == 4:
                d["text"] = raw.decode("ascii")
            if tiff_like and (tag, raw[0]) in UNDEF_MEANINGS:
                d["meaning"] = UNDEF_MEANINGS[(tag, raw[0])]
            if tiff_like and tag == 37510:
                cs = {b"ASCII\0\0\0": "ASCII", b"UNICODE\0": "UNICODE", b"JIS\0\0\0\0\0": "JIS",
                      b"\0" * 8: "undefined"}.get(raw[:8])
                if cs:
                    d["charset"] = cs
                if cs == "ASCII":
                    d["text"] = raw[8:].rstrip(b"\0").decode("ascii")
            return
        if t in (5, 10):
            rs = [rational(n, dd) for n, dd in en.values]
            d["value"] = rs[0] if len(rs) == 1 else rs
            return
        vals = list(en.values)
        if t in (11, 12):
            vals = [struct.unpack(self.e + ("f" if t == 11 else "d"),
                                  struct.pack(self.e + ("f" if t == 11 else "d"), v))[0] for v in vals]
        if len(vals) == 1:
            d["value"] = vals[0]
            if t not in (6, 8, 9, 17, 11, 12):
                if tiff_like and tag == 37385:
                    d["meaning"] = flash_words(vals[0])
                elif tiff_like and (tag, vals[0]) in MEANINGS:
                    d["meaning"] = MEANINGS[(tag, vals[0])]
                elif ifd.kind == "gps" and (tag, vals[0]) in GPS_MEANINGS:
                    d["meaning"] = GPS_MEANINGS[(tag, vals[0])]
        else:
            d["value"] = vals
        if tiff_like and t == 1 and 40091 <= tag <= 40095:
            d["text"] = bytes(vals).decode("utf-16-le").rstrip("\0")

    def side(self, ifd, kind):
        """The common names, the GPS"""
        src = "tiff" if self.file and kind in ("main", "sub") else "exif"
        if kind == "gps":
            self.gps_from(ifd)
            return
        if kind in ("interop", "sub") or getattr(ifd, "thumb", False):
            return
        common = {270: "description", 271: "make", 272: "model", 305: "software", 306: "dateTime",
                  315: "artist", 33432: "copyright", 36867: "dateTimeOriginal", 42038: "title"}
        for en in ifd.entries:
            if en.tag in common and en.typ in (2, 129):
                s = bytes(en.values).rstrip(b"\0").split(b"\0")[0].decode("utf-8")
                if s:
                    self.tag(src, common[en.tag], s)
            elif en.tag == 274 and en.typ == 3:
                self.tag(src, "orientation", en.values[0])
            elif en.tag == 37510 and en.typ == 7:
                raw = bytes(en.values)
                if raw[:8] == b"ASCII\0\0\0":
                    s = raw[8:].rstrip(b"\0").decode("ascii")
                    if s.strip(" "):
                        self.tag(src, "comment", s)
            elif en.tag in (40091, 40092, 40093) and en.typ == 1:
                s = bytes(en.values).decode("utf-16-le").rstrip("\0")
                if s:
                    self.tag(src, {40091: "title", 40092: "comment", 40093: "artist"}[en.tag], s)

    def tag(self, src, name, value):
        if any(t[0] == src and t[1] == name for t in self.tags):
            return
        self.tags.append((src, name, value))

    def gps_from(self, ifd):
        v = {en.tag: en for en in ifd.entries}
        g = {}

        def deg(tv, tr, neg):
            if tv not in v or tr not in v:
                return None
            rs = v[tv].values
            ref = bytes(v[tr].values).rstrip(b"\0").decode()
            x = 0.0
            for (n, dd), sc in zip(rs, (1, 60, 3600)):
                x += n / dd / sc
            return -x if ref == neg else x
        lat, lon = deg(2, 1, "S"), deg(4, 3, "W")
        if lat is not None:
            g["latitude"] = lat
        if lon is not None:
            g["longitude"] = lon
        if 6 in v:
            n, dd = v[6].values[0]
            g["altitude"] = exact_decimal(n, dd) if exact_decimal(n, dd) is not None else n / dd
        if 5 in v:
            g["altitudeRef"] = v[5].values[0]
            g["altitudeRefMeaning"] = ALT_REFS[v[5].values[0]]
        time = date = None
        if 7 in v:
            h, m, s = [exact_decimal(n, dd) for n, dd in v[7].values]
            sec = s if isinstance(s, int) else s
            ip = int(sec)
            frac = "" if isinstance(sec, int) else repr(sec)[repr(sec).index("."):]
            time = f"{h:02d}:{m:02d}:{ip:02d}{frac}"
        if 29 in v:
            ds = bytes(v[29].values).rstrip(b"\0").decode()
            date = f"{ds[0:4]}-{ds[5:7]}-{ds[8:10]}"
        if date and time:
            g["timestamp"] = f"{date}T{time}Z"
        elif date:
            g["date"] = date
        elif time:
            g["time"] = time
        self.gps = g


# ---- the record ---------------------------------------------------------------------------------

def node(name, offset, size, children=None):
    n = {"name": name, "offset": offset, "size": size}
    if children is not None:
        n["children"] = children
    return n


def tiff_nodes(tw):
    return [node(n, o, s) for n, o, s in tw.nodes]


class Rec:
    """The record a file must give: its parts gathered as the writers make them"""

    def __init__(self, word, mime):
        self.r = {"format": word, "mime": mime}
        self.word = word
        self.details = {}
        self.tags = []
        self.exif = {}
        self.structure = []
        self.pictures = []
        self.comments = []
        self.iptc = []
        self.warnings = []

    def tag(self, src, name, value):
        if any(t[0] == src and t[1] == name for t in self.tags):
            return
        self.tags.append((src, name, value))

    def add_tiff(self, tw):
        for k, v in tw.exif.items():
            assert k not in self.exif
            self.exif[k] = v
        for t in tw.tags:
            self.tag(*t)
        if tw.gps and "gps" not in self.r:
            self.r["gps"] = tw.gps
        self.pictures += tw.pictures

    def done(self):
        r = dict(self.r)
        if self.details:
            r[self.word] = self.details
        if self.tags:
            tags = {}
            for src, name, value in self.tags:
                tags.setdefault(src, {})[name] = value
            r["tags"] = tags
        if self.exif:
            r["exif"] = self.exif
        if self.iptc:
            r["iptc"] = self.iptc
        if self.comments:
            r["comments"] = self.comments
        if self.pictures:
            r["pictures"] = self.pictures
        r["structure"] = self.structure
        if self.warnings:
            r["warnings"] = self.warnings
        return r


# ---- ICC, XMP and IPTC ---------------------------------------------------------------------------

def icc_profile(description, v4=True):
    """A small ICC profile: its header, a tag table with desc (v4's mluc or v2's desc)"""
    if v4:
        text = description.encode("utf-16-be")
        desc = b"mluc" + b"\0" * 4 + struct.pack(">II", 1, 12) + b"enUS" + struct.pack(">II", len(text), 28) + text
    else:
        t = description.encode("ascii") + b"\0"
        desc = b"desc" + b"\0" * 4 + struct.pack(">I", len(t)) + t + b"\0" * 79
    while len(desc) % 4:
        desc += b"\0"
    tags = struct.pack(">I", 1) + b"desc" + struct.pack(">II", 128 + 4 + 12, len(desc))
    size = 128 + len(tags) + len(desc)
    head = bytearray(128)
    head[0:4] = struct.pack(">I", size)
    head[4:8] = b"none"
    head[8:12] = bytes([4, 0x30, 0, 0]) if v4 else bytes([2, 0x10, 0, 0])
    head[12:16] = b"mntr"
    head[16:20] = b"RGB "
    head[20:24] = b"XYZ "
    head[36:40] = b"acsp"
    return bytes(head) + tags + desc


def esc(v):
    return v.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def xmp_packet(props, about=""):
    """An XMP packet: `props` a list of (prefix, uri, local, form, value): form "attr" (an
    rdf:Description attribute), "text" (an element), "alt", "seq" or "bag" (a list of
    (language, text))"""
    ns = {}
    for prefix, uri, _, _, _ in props:
        ns[prefix] = uri
    decl = "".join(f' xmlns:{p}="{u}"' for p, u in ns.items())
    attrs = "".join(f' {p}:{loc}="{esc(v)}"' for p, _, loc, f, v in props if f == "attr")
    body = ""
    for p, _, loc, f, v in props:
        if f == "text":
            body += f"<{p}:{loc}>{esc(v)}</{p}:{loc}>"
        elif f in ("alt", "seq", "bag"):
            kind = {"alt": "Alt", "seq": "Seq", "bag": "Bag"}[f]
            lis = "".join(
                (f'<rdf:li xml:lang="{lang}">{esc(t)}</rdf:li>' if f == "alt" else f"<rdf:li>{esc(t)}</rdf:li>")
                for lang, t in v)
            body += f"<{p}:{loc}><rdf:{kind}>{lis}</rdf:{kind}></{p}:{loc}>"
    return ('<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>'
            '<x:xmpmeta xmlns:x="adobe:ns:meta/">'
            '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
            f'<rdf:Description rdf:about="{about}"{decl}{attrs}>{body}</rdf:Description>'
            '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>')


TIFF_NS = "http://ns.adobe.com/tiff/1.0/"
XAP_NS = "http://ns.adobe.com/xap/1.0/"
DC_NS = "http://purl.org/dc/elements/1.1/"
EXIF_NS = "http://ns.adobe.com/exif/1.0/"
XMPNOTE_NS = "http://ns.adobe.com/xmp/note/"

XMP_COMMON = {(TIFF_NS, "Make"): "make", (TIFF_NS, "Model"): "model",
              (TIFF_NS, "Orientation"): "orientation", (XAP_NS, "CreatorTool"): "software",
              (XAP_NS, "ModifyDate"): "dateTime", (EXIF_NS, "DateTimeOriginal"): "dateTimeOriginal",
              (DC_NS, "title"): "title", (DC_NS, "creator"): "artist", (DC_NS, "rights"): "copyright",
              (DC_NS, "description"): "description"}


def xmp_tags(rec, props):
    """The common names XMP part 1's forms give: attributes first (the reader meets them with the
    rdf:Description's start tag), then the elements in order"""
    for want in ("attr", "elem"):
        for p, uri, loc, f, v in props:
            if (f == "attr") != (want == "attr"):
                continue
            name = XMP_COMMON.get((uri, loc))
            if not name:
                continue
            if f in ("attr", "text"):
                value = v
            elif f == "alt":
                d = [t for lang, t in v if lang == "x-default"]
                value = d[0] if d else v[0][1]
            else:
                value = "; ".join(t for _, t in v)
            if name == "orientation":
                value = int(value)
            rec.tag("xmp", name, value)


IIM_NAMES = {(1, 0): "Model Version", (1, 90): "Coded Character Set", (2, 0): "Record Version",
             (2, 5): "Object Name", (2, 25): "Keywords", (2, 80): "By-line",
             (2, 116): "Copyright Notice", (2, 120): "Caption/Abstract", (2, 55): "Date Created"}


def iptc_block(datasets, base):
    """IIM datasets [(record, number, bytes)] at `base`: the bytes and the record's iptc"""
    out = bytearray()
    exp = []
    utf8 = False
    for r, n, v in datasets:
        head = bytes([0x1C, r, n]) + struct.pack(">H", len(v))
        data = base + len(out) + len(head)
        out += head + v
        e = {"record": r, "dataset": n}
        if (r, n) in IIM_NAMES:
            e["name"] = IIM_NAMES[(r, n)]
        if (r, n) in ((1, 0), (2, 0)) and len(v) == 2:
            e["value"] = struct.unpack(">H", v)[0]
        elif (r, n) == (1, 90):
            e["value"] = hexu(v)
            if v == b"\x1b%G":
                utf8 = True
                e["meaning"] = "UTF-8"
        else:
            e["value"] = v.decode("utf-8" if utf8 else "ascii")
        e["range"] = {"start": data, "end": data + len(v)}
        exp.append(e)
    return bytes(out), exp


def iptc_tags(rec, datasets):
    names = {5: "title", 80: "artist", 116: "copyright", 120: "description"}
    for r, n, v in datasets:
        if r == 2 and n in names:
            rec.tag("iptc", names[n], v.decode("utf-8"))


def photoshop_iptc(iptc):
    """Photoshop's image resources holding one 8BIM 0x0404 resource (an empty name)"""
    res = b"8BIM" + struct.pack(">H", 0x0404) + b"\0\0" + struct.pack(">I", len(iptc)) + iptc
    if len(iptc) % 2:
        res += b"\0"
    return res


# ---- JPEG ---------------------------------------------------------------------------------------

class JpegWriter:
    def __init__(self):
        self.b = bytearray(b"\xFF\xD8")
        self.nodes = [node("SOI", 0, 2)]

    def seg(self, marker, payload, name, children=None):
        at = len(self.b)
        self.b += bytes([0xFF, marker]) + struct.pack(">H", len(payload) + 2) + payload
        self.nodes.append(node(name, at, len(payload) + 4, children))
        return at

    def data_at(self):
        """Where the next segment's data (after its marker and length) will be"""
        return len(self.b) + 4


def jpeg_frame(jw, w, h, sof=0xC0, comps=3, precision=8):
    jw.seg(0xDB, b"\x00" + bytes(range(1, 65)), "DQT")
    sampling = [0x22, 0x11, 0x11] if comps == 3 else [0x11] * comps
    sofp = bytes([precision]) + struct.pack(">HH", h, w) + bytes([comps])
    for k in range(comps):
        sofp += bytes([k + 1, sampling[k], 0])
    jw.seg(sof, sofp, f"SOF{sof - 0xC0}")
    jw.seg(0xC4, b"\x00" + bytes([0, 1] + [0] * 14) + b"\x00", "DHT")
    return [f"{s >> 4}x{s & 15}" for s in sampling]


def scan_data(n, seed):
    """Entropy-coded-looking bytes: every FF followed by a stuffed 00 (T.81 F.1.2.3)"""
    x = seed
    out = bytearray()
    while len(out) < n:
        x = (x * 1103515245 + 12345) & 0x7FFFFFFF
        b = (x >> 16) & 0xFF
        out.append(b)
        if b == 0xFF:
            out.append(0)
    if out[-1] == 0xFF:
        out.append(0)
    return bytes(out)


def jpeg_scan(jw, scan_bytes, comps=3, eoi=True):
    sos = bytes([comps]) + b"".join(bytes([k + 1, 0]) for k in range(comps)) + b"\x00\x3F\x00"
    jw.seg(0xDA, sos, "SOS")
    at = len(jw.b)
    jw.b += scan_bytes
    if eoi:
        if scan_bytes:
            jw.nodes.append(node("scan data", at, len(scan_bytes)))
        jw.nodes.append(node("EOI", len(jw.b), 2))
        jw.b += b"\xFF\xD9"


def tiny_jpeg(w=8, h=8, seed=3):
    """A small baseline JPEG's markers (a thumbnail's bytes): never decoded by the op"""
    jw = JpegWriter()
    jpeg_frame(jw, w, h)
    jpeg_scan(jw, scan_data(40, seed))
    return bytes(jw.b)


# The camera's Exif: IFD0, Exif, Interop, GPS, IFD1 with its thumbnail
def camera_chain(thumb, rich=True):
    ifd0 = [
        E(270, 2, a("A harbour at dusk")),
        E(271, 2, a("BinEye Optics")),
        E(272, 2, a("Model 145")),
        E(274, 3, [6]),
        E(282, 5, [(72, 1)]),
        E(283, 5, [(72, 1)]),
        E(296, 3, [2]),
        E(305, 2, a("media-oracle 1.0")),
        E(306, 2, a("2024:05:06 12:34:56")),
        E(315, 2, a("A. Photographer")),
        E(531, 3, [2]),
        E(33432, 2, b"(c) 2024 A. Photographer\0Editor\0"),
    ]
    interop = Ifd("Interop", "interop", [E(1, 2, a("R98")), E(2, 7, b"0100")])
    exif = [
        E(33434, 5, [(1, 250)]),
        E(33437, 5, [(28, 10)]),
        E(34850, 3, [3]),
        E(34855, 3, [400]),
        E(36864, 7, b"0232"),
        E(36867, 2, a("2024:05:06 12:34:56")),
        E(37121, 7, bytes([1, 2, 3, 0])),
        E(37377, 10, [(7965784, 1000000)]),
        E(37380, 10, [(-2, 3)]),
        E(37383, 3, [5]),
        E(37384, 3, [21]),
        E(37385, 3, [0x19]),
        E(37386, 5, [(50, 1)]),
        E(37500, 7, b"VENDOR\0\x01" + bytes(range(24))),
        E(37510, 7, b"ASCII\0\0\0A user comment"),
        E(40960, 7, b"0100"),
        E(40961, 3, [1]),
        E(40962, 4, [4000]),
        E(40963, 4, [3000]),
        E(40965, 4, [0], sub=interop),
        E(41728, 7, bytes([3])),
        E(41729, 7, bytes([1])),
        E(41986, 3, [0]),
        E(42036, 2, a("Lens 50mm")),
        E(42038, 129, "Τίτλος εικόνας".encode("utf-8") + b"\0"),
        E(42240, 5, [(22, 10)]),
    ]
    if rich:
        # Every other type, on private tags (no name): SBYTE, SSHORT, SLONG, FLOAT, DOUBLE, BYTE
        exif += [E(50900, 6, [-5, 7]), E(50901, 8, [-300]), E(50902, 9, [-70000, 5]),
                 E(50903, 11, [1.5, 0.1]), E(50904, 12, [-2.25]), E(50905, 1, [0, 255, 7])]
    gps = Ifd("GPS", "gps", [
        E(0, 1, [2, 3, 0, 0]),
        E(1, 2, a("N")),
        E(2, 5, [(37, 1), (46, 1), (2988, 100)]),
        E(3, 2, a("W")),
        E(4, 5, [(122, 1), (25, 1), (984, 100)]),
        E(5, 1, [0]),
        E(6, 5, [(125, 2)]),
        E(7, 5, [(12, 1), (34, 1), (5625, 100)]),
        E(12, 2, a("K")),
        E(13, 5, [(0, 1)]),
        E(18, 2, a("WGS-84")),
        E(29, 2, a("2024:05:06")),
    ])
    exif_ifd = Ifd("Exif", "exif", exif)
    ifd0 += [E(34665, 4, [0], sub=exif_ifd), E(34853, 4, [0], sub=gps),
             E(40091, 1, list("Harbour".encode("utf-16-le") + b"\0\0"))]
    ifd1 = Ifd("IFD1", "main", [
        E(259, 3, [6]), E(282, 5, [(72, 1)]), E(283, 5, [(72, 1)]), E(296, 3, [2]),
        E(513, 4, [0], refs=["thumb"]), E(514, 4, [len(thumb)]),
    ])
    return [Ifd("IFD0", "main", ifd0), ifd1]


def exif_block(le, base, rich=True, names=None):
    thumb = tiny_jpeg(16, 12, 7)
    tw = TiffWriter(le=le, base=base)
    if names is not None:
        tw.names = names
    tw.extras["thumb"] = thumb
    data = tw.expect(camera_chain(thumb, rich))
    return data, tw


def xmp_props(extra_guid=None):
    props = [
        ("tiff", TIFF_NS, "Make", "attr", "BinEye Optics"),
        ("tiff", TIFF_NS, "Orientation", "attr", "6"),
        ("xmp", XAP_NS, "CreatorTool", "attr", "media-oracle & XMP"),
        ("dc", DC_NS, "title", "alt", [("en", "Harbour (en)"), ("x-default", "Harbour")]),
        ("dc", DC_NS, "creator", "seq", [("", "A. Photographer"), ("", "B. Assistant")]),
        ("dc", DC_NS, "rights", "alt", [("x-default", "(c) 2024 <A>")]),
        ("exif", EXIF_NS, "DateTimeOriginal", "text", "2024-05-06T12:34:56"),
    ]
    if extra_guid:
        props.append(("xmpNote", XMPNOTE_NS, "HasExtendedXMP", "attr", extra_guid))
    return props


def camera_jpeg(le=True, extended=False, icc_order=(1, 3, 2), progressive=False):
    """A camera-like JPEG: JFIF, Exif (with GPS and a thumbnail), XMP (and its extended part), ICC
    in three APP2 parts written out of order, IPTC, Adobe's APP14, COM"""
    rec = Rec("jpeg", "image/jpeg")
    jw = JpegWriter()
    jw.seg(0xE0, b"JFIF\0" + bytes([1, 2, 1]) + struct.pack(">HH", 72, 72) + b"\0\0", "APP0 JFIF")
    rec.details.update({"jfifVersion": "1.02", "jfifUnits": 1})
    rec.r["resolution"] = {"x": 72, "y": 72, "unit": "inch", "source": "jfif"}
    base = jw.data_at() + 6
    data, tw = exif_block(le, base)
    jw.seg(0xE1, b"Exif\0\0" + data, "APP1 Exif", tiff_nodes(tw))
    rec.add_tiff(tw)
    # XMP
    ext_text = None
    guid = None
    if extended:
        ext_props = [("tiff", TIFF_NS, "Model", "attr", "Model 145 (extended)"),
                     ("dc", DC_NS, "description", "alt", [("x-default", "From the extended part")]),
                     ("xmp", XAP_NS, "Label", "text", "Long " * 1500)]
        ext_text = xmp_packet(ext_props).encode("utf-8")
        guid = hashlib.md5(ext_text).hexdigest().upper()
    props = xmp_props(guid)
    packet = xmp_packet(props).encode("utf-8")
    at = jw.data_at() + 29
    jw.seg(0xE1, b"http://ns.adobe.com/xap/1.0/\0" + packet, "APP1 XMP")
    xmp = {"text": packet.decode("utf-8"), "start": at, "end": at + len(packet), "source": "jpeg:APP1"}
    xmp_tags(rec, props)
    if extended:
        # Parts of 2,000 bytes (any size that fits a segment will do)
        chunk = 2000
        parts = [(o, ext_text[o:o + chunk]) for o in range(0, len(ext_text), chunk)]
        # Out of order: the last part first
        parts = parts[-1:] + parts[:-1]
        for o, b in parts:
            jw.seg(0xE1, b"http://ns.adobe.com/xmp/extension/\0" + guid.encode() +
                   struct.pack(">II", len(ext_text), o) + b, "APP1 XMP extension")
        xmp["extended"] = {"guid": guid, "size": len(ext_text), "parts": len(parts),
                           "text": ext_text.decode("utf-8")}
        xmp_tags(rec, ext_props)
    rec.r["xmp"] = xmp
    # ICC in three parts
    prof = icc_profile("BinEye test RGB")
    cut = [0, 100, 250, len(prof)]
    pieces = {i + 1: prof[cut[i]:cut[i + 1]] for i in range(3)}
    starts = {}
    for seq in icc_order:
        starts[seq] = jw.data_at() + 14
        jw.seg(0xE2, b"ICC_PROFILE\0" + bytes([seq, 3]) + pieces[seq], "APP2 ICC_PROFILE")
    lo = min(starts.values())
    hi = max(starts[s] + len(pieces[s]) for s in pieces)
    rec.r["icc"] = {"start": lo, "end": hi, "size": len(prof), "parts": 3,
                    "description": "BinEye test RGB", "source": "jpeg:APP2"}
    # IPTC in Photoshop's APP13
    datasets = [(1, 90, b"\x1b%G"), (2, 0, b"\x00\x04"), (2, 5, b"Harbour"),
                (2, 25, b"sea"), (2, 25, b"dusk"), (2, 80, b"A. Photographer"),
                (2, 116, b"(c) 2024"), (2, 120, "Λιμάνι το σούρουπο".encode("utf-8"))]
    ps_at = jw.data_at() + 14
    iptc_at = ps_at + 12
    iptc, iexp = iptc_block(datasets, iptc_at)
    res = photoshop_iptc(iptc)
    jw.seg(0xED, b"Photoshop 3.0\0" + res, "APP13 Photoshop",
           [node("8BIM 0x0404 IPTC-NAA", ps_at, len(res), [])])
    rec.iptc = iexp
    iptc_tags(rec, datasets)
    jw.seg(0xEE, b"Adobe" + struct.pack(">H", 100) + b"\0\0\0\0" + bytes([1]), "APP14 Adobe")
    rec.details.update({"adobeVersion": 100, "adobeTransform": 1})
    com = b"A JPEG comment, in ASCII"
    cat = jw.data_at()
    jw.seg(0xFE, com, "COM")
    rec.comments.append({"source": "jpeg:COM", "text": com.decode(), "start": cat, "end": cat + len(com)})
    rec.tag("jpeg:COM", "comment", com.decode())
    sof = 0xC2 if progressive else 0xC0
    sampling = jpeg_frame(jw, 4000, 3000, sof=sof)
    rec.details.update({"process": "progressive, Huffman" if progressive else "baseline sequential, Huffman",
                        "components": 3, "sampling": sampling})
    if progressive:
        # Two scans with a table between them: the file ends with EOI, so nothing is searched
        first = scan_data(120, 5)
        jpeg_scan(jw, first, eoi=False)
        scan1 = len(jw.b) - len(first)
        jw.b += b"\xFF\xC4" + struct.pack(">H", 19) + b"\x10" + bytes([0, 1] + [0] * 14) + b"\x00"
        jw.b += b"\xFF\xDA" + struct.pack(">H", 8) + bytes([1, 1, 0, 1, 5, 0])
        jw.b += scan_data(80, 9)
        end = len(jw.b)
        jw.b += b"\xFF\xD9"
        jw.nodes.append(node("scan data", scan1, end - scan1))
        jw.nodes.append(node("EOI", end, 2))
    else:
        jpeg_scan(jw, scan_data(300, 5))
    rec.r.update({"width": 4000, "height": 3000, "bitDepth": 8, "colorSpace": "YCbCr"})
    rec.structure = jw.nodes
    return bytes(jw.b), rec


def disagreeing_jpeg():
    """EXIF says one make, XMP another: both are kept, never merged"""
    rec = Rec("jpeg", "image/jpeg")
    jw = JpegWriter()
    base = jw.data_at() + 6
    tw = TiffWriter(le=False, base=base)
    data = tw.expect([Ifd("IFD0", "main", [E(271, 2, a("Alpha")), E(272, 2, a("One"))])])
    jw.seg(0xE1, b"Exif\0\0" + data, "APP1 Exif", tiff_nodes(tw))
    rec.add_tiff(tw)
    props = [("tiff", TIFF_NS, "Make", "text", "Beta"), ("tiff", TIFF_NS, "Model", "attr", "One")]
    packet = xmp_packet(props).encode("utf-8")
    at = jw.data_at() + 29
    jw.seg(0xE1, b"http://ns.adobe.com/xap/1.0/\0" + packet, "APP1 XMP")
    rec.r["xmp"] = {"text": packet.decode(), "start": at, "end": at + len(packet), "source": "jpeg:APP1"}
    xmp_tags(rec, props)
    sampling = jpeg_frame(jw, 16, 8, comps=1)
    rec.details.update({"process": "baseline sequential, Huffman", "components": 1, "sampling": sampling})
    jpeg_scan(jw, scan_data(30, 2), comps=1)
    rec.r.update({"width": 16, "height": 8, "bitDepth": 8})
    rec.structure = jw.nodes
    return bytes(jw.b), rec


# ---- PNG ----------------------------------------------------------------------------------------

def chunk(t, data):
    return struct.pack(">I", len(data)) + t + data + struct.pack(">I", zlib.crc32(t + data))


class PngWriter:
    def __init__(self):
        self.b = bytearray(b"\x89PNG\r\n\x1a\n")
        self.nodes = [node("signature", 0, 8)]
        self.idat_run = None

    def add(self, t, data, name=None, children=None):
        at = len(self.b)
        self.b += chunk(t, data)
        if t == b"IDAT":
            if self.idat_run is None:
                self.idat_run = [at, 0, 0]
            self.idat_run[1] += 1
            self.idat_run[2] = len(self.b)
            return at
        self.flush()
        self.nodes.append(node(name or t.decode(), at, len(data) + 12, children))
        return at

    def flush(self):
        if self.idat_run:
            at, n, end = self.idat_run
            self.nodes.append(node("IDAT" if n == 1 else f"IDAT ({grouped(n)} chunks)", at, end - at))
            self.idat_run = None


def latin1_utf8(b):
    return b.decode("latin-1")


def rich_png():
    """An indexed PNG with every metadata chunk Parse media reads"""
    rec = Rec("png", "image/png")
    pw = PngWriter()
    pw.add(b"IHDR", struct.pack(">IIBBBBB", 640, 480, 8, 3, 0, 0, 0))
    rec.r.update({"width": 640, "height": 480, "bitDepth": 8, "colorType": "indexed-colour"})
    rec.details.update({"colorType": 3, "compression": 0, "filter": 0, "interlace": 0,
                        "interlaceMeaning": "none"})
    pw.add(b"gAMA", struct.pack(">I", 45455))
    rec.details["gamma"] = 0.45455
    chrm = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000]
    pw.add(b"cHRM", struct.pack(">8I", *chrm))
    rec.details["chromaticities"] = dict(zip(
        ["whiteX", "whiteY", "redX", "redY", "greenX", "greenY", "blueX", "blueY"],
        [exact_decimal(v, 100000) for v in chrm]))
    pw.add(b"sRGB", bytes([1]))
    rec.details.update({"srgbIntent": 1, "srgbIntentMeaning": "relative colorimetric"})
    prof = icc_profile("PNG profile", v4=False)
    comp = zlib.compress(prof, 9)
    at = pw.add(b"iCCP", b"BinEye ICC\0\0" + comp)
    start = at + 8 + len(b"BinEye ICC") + 2
    rec.r["icc"] = {"start": start, "end": start + len(comp), "size": len(prof),
                    "description": "PNG profile", "source": "png:iCCP"}
    rec.details["iccName"] = "BinEye ICC"
    pw.add(b"PLTE", bytes(range(48)))
    rec.details["paletteEntries"] = 16
    pw.add(b"tRNS", bytes([0, 128, 255]))
    rec.details["transparencyBytes"] = 3
    pw.add(b"pHYs", struct.pack(">IIB", 2835, 2835, 1))
    rec.r["resolution"] = {"x": 2835, "y": 2835, "unit": "metre", "source": "png:pHYs"}
    rec.details["physUnit"] = 1
    pw.add(b"tIME", struct.pack(">HBBBBB", 2024, 5, 6, 12, 34, 56))
    rec.details["modified"] = "2024-05-06T12:34:56Z"
    # Texts: tEXt (Latin-1), zTXt (compressed), iTXt (UTF-8, compressed or not)
    texts = [(b"tEXt", b"Title", b"Caf\xe9 at the harbour", None),
             (b"tEXt", b"Author", b"A. Photographer", None),
             (b"zTXt", b"Description", b"A long description " * 20, None),
             (b"iTXt", b"Comment", "Σχόλιο σε UTF-8".encode("utf-8"), ("el", "Σχόλιο", True)),
             (b"tEXt", b"Private key", b"private value", None)]
    common = {b"Title": "title", b"Author": "artist", b"Description": "description",
              b"Copyright": "copyright", b"Software": "software", b"Comment": "comment"}
    for t, key, text, it in texts:
        if t == b"tEXt":
            data = key + b"\0" + text
            value = latin1_utf8(text)
            c = {}
        elif t == b"zTXt":
            data = key + b"\0\0" + zlib.compress(text)
            value = latin1_utf8(text)
            c = {"compressed": True}
        else:
            lang, tr, compressed = it
            body = zlib.compress(text) if compressed else text
            data = key + b"\0" + bytes([1 if compressed else 0, 0]) + lang.encode() + b"\0" + tr.encode("utf-8") + b"\0" + body
            value = text.decode("utf-8")
            c = {"language": lang, "translatedKeyword": tr}
            if compressed:
                c["compressed"] = True
        at = pw.add(t, data)
        e = {"source": "png:" + t.decode(), "keyword": latin1_utf8(key), "text": value}
        e.update(c)
        e.update({"start": at + 8, "end": at + 8 + len(data)})
        rec.comments.append(e)
        if key in common:
            rec.tag("png:" + t.decode(), common[key], value)
    # XMP's iTXt, uncompressed
    props = [("dc", DC_NS, "title", "alt", [("x-default", "PNG title")]),
             ("xmp", XAP_NS, "CreatorTool", "text", "media-oracle")]
    packet = xmp_packet(props).encode("utf-8")
    data = b"XML:com.adobe.xmp\0\0\0\0\0" + packet
    at = pw.add(b"iTXt", data)
    text_at = at + 8 + len(b"XML:com.adobe.xmp") + 5
    rec.r["xmp"] = {"text": packet.decode(), "start": text_at, "end": text_at + len(packet), "source": "png:iTXt"}
    xmp_tags(rec, props)
    # eXIf: a big-endian TIFF
    at = len(pw.b)
    tw = TiffWriter(le=False, base=at + 8)
    exif = tw.expect([Ifd("IFD0", "main", [E(271, 2, a("PNG camera")), E(274, 3, [1])])])
    pw.add(b"eXIf", exif, children=tiff_nodes(tw))
    rec.add_tiff(tw)
    idat = zlib.compress(bytes(((i * 2654435761) >> 13) & 0xFF for i in range(1200)))
    pieces = [idat[i:i + 300] for i in range(0, len(idat), 300)]
    first = len(pw.b)
    for p in pieces:
        pw.add(b"IDAT", p)
    rec.details.update({"idatChunks": len(pieces), "idatBytes": len(idat), "idatStart": first})
    pw.add(b"IEND", b"")
    rec.structure = pw.nodes
    return bytes(pw.b), rec


def apng():
    rec = Rec("png", "image/png")
    pw = PngWriter()
    pw.add(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 6, 0, 0, 1))
    rec.r.update({"width": 4, "height": 4, "bitDepth": 8, "colorType": "truecolour with alpha",
                  "frames": 2})
    rec.details.update({"colorType": 6, "compression": 0, "filter": 0, "interlace": 1,
                        "interlaceMeaning": "Adam7", "plays": 3})
    pw.add(b"acTL", struct.pack(">II", 2, 3))
    fctl = lambda n: struct.pack(">IIIIIHHBB", n, 4, 4, 0, 0, 1, 10, 0, 0)
    pw.add(b"fcTL", fctl(0))
    img = zlib.compress(bytes(4 * 17))
    first = len(pw.b)
    pw.add(b"IDAT", img)
    pw.add(b"fcTL", fctl(1))
    pw.add(b"fdAT", struct.pack(">I", 2) + img)
    pw.add(b"IEND", b"")
    rec.details.update({"idatChunks": 1, "idatBytes": len(img), "idatStart": first})
    rec.structure = pw.nodes
    return bytes(pw.b), rec


# ---- GIF ----------------------------------------------------------------------------------------

def sub_blocks(data):
    out = bytearray()
    for i in range(0, len(data), 255):
        part = data[i:i + 255]
        out += bytes([len(part)]) + part
    return bytes(out) + b"\0"


def animated_gif():
    rec = Rec("gif", "image/gif")
    b = bytearray(b"GIF89a" + struct.pack("<HH", 32, 24) + bytes([0xF2, 0, 0]))
    nodes = [node("header", 0, 6), node("logical screen descriptor", 6, 7)]
    gct = bytes(range(24))
    nodes.append(node("global colour table", 13, 24))
    b += gct
    rec.details.update({"version": "89a", "colorResolution": 8, "globalColorTable": True,
                        "globalColors": 8, "globalColorTableSorted": False,
                        "backgroundColorIndex": 0, "loops": 0, "loopsFrom": "NETSCAPE2.0"})
    at = len(b)
    app = b"\x21\xFF" + sub_blocks(b"NETSCAPE2.0") [:-1] + bytes([3, 1, 0, 0]) + b"\0"
    b += app
    nodes.append(node("application extension NETSCAPE2.0", at, len(app)))
    at = len(b)
    com = b"A GIF comment"
    ext = b"\x21\xFE" + sub_blocks(com)
    b += ext
    nodes.append(node("comment extension", at, len(ext)))
    rec.comments.append({"source": "gif:comment", "text": com.decode(), "start": at, "end": at + len(ext)})
    rec.tag("gif:comment", "comment", com.decode())
    frames = []
    specs = [(0, 0, 32, 24, False, 0, (10, 1, 3)), (4, 4, 8, 8, True, 4, (20, 2, None)),
             (0, 0, 16, 16, False, 0, None)]
    for k, (l, t, w, h, interlace, lct, gce) in enumerate(specs):
        if gce:
            delay, disposal, tr = gce
            packed = (disposal << 2) | (1 if tr is not None else 0)
            g = b"\x21\xF9\x04" + bytes([packed]) + struct.pack("<H", delay) + bytes([tr or 0]) + b"\0"
            nodes.append(node("graphic control extension", len(b), len(g)))
            b += g
        at = len(b)
        packed = (0x80 | 1 if lct else 0) | (0x40 if interlace else 0)
        img = b"\x2C" + struct.pack("<HHHH", l, t, w, h) + bytes([packed])
        if lct:
            img += bytes(range(12))
        img += b"\x02" + sub_blocks(bytes((k * 7 + i) & 0xFF for i in range(600)))
        b += img
        nodes.append(node(f"frame {k}", at, len(img)))
        f = {"left": l, "top": t, "width": w, "height": h, "interlaced": interlace}
        if lct:
            f["localColors"] = 4
        if gce:
            f.update({"delay": gce[0], "disposal": gce[1]})
            if gce[2] is not None:
                f["transparentIndex"] = gce[2]
        f.update({"offset": at, "size": len(img)})
        frames.append(f)
    nodes.append(node("trailer", len(b), 1))
    b += b"\x3B"
    rec.details["frames"] = frames
    rec.r.update({"width": 32, "height": 24, "frames": 3})
    rec.structure = nodes
    return bytes(b), rec


# ---- WebP ---------------------------------------------------------------------------------------

def riff_chunk(t, data):
    return t + struct.pack("<I", len(data)) + data + (b"\0" if len(data) % 2 else b"")


def webp(chunks):
    body = b"".join(chunks)
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WEBP" + body


def vp8_frame(w, h):
    return bytes([0x50, 0x02, 0x00, 0x9D, 0x01, 0x2A]) + struct.pack("<HH", w, h) + bytes(range(30))


def vp8l_frame(w, h, alpha):
    bits = (w - 1) | ((h - 1) << 14) | ((1 if alpha else 0) << 28)
    return b"\x2F" + struct.pack("<I", bits) + bytes(20)


def webp_simple(lossless):
    rec = Rec("webp", "image/webp")
    if lossless:
        c = riff_chunk(b"VP8L", vp8l_frame(100, 50, True))
        rec.details.update({"kind": "lossless (VP8L)", "alpha": True})
        rec.r.update({"width": 100, "height": 50})
        name = "VP8L"
    else:
        c = riff_chunk(b"VP8 ", vp8_frame(320, 240))
        rec.details["kind"] = "lossy (VP8)"
        rec.r.update({"width": 320, "height": 240})
        name = "VP8 "
    rec.structure = [node("RIFF header", 0, 12), node(name, 12, 8 + struct.unpack("<I", c[4:8])[0])]
    return webp([c]), rec


def webp_animated():
    rec = Rec("webp", "image/webp")
    chunks, nodes = [], [node("RIFF header", 0, 12)]
    pos = 12

    def put(t, data, children=None):
        nonlocal pos
        c = riff_chunk(t, data)
        nodes.append(node(t.decode(), pos, 8 + len(data), children))
        chunks.append(c)
        at = pos
        pos += len(c)
        return at
    put(b"VP8X", bytes([0x20 | 0x10 | 0x08 | 0x04 | 0x02, 0, 0, 0]) + struct.pack("<I", 199)[:3] + struct.pack("<I", 99)[:3])
    rec.details.update({"kind": "extended (VP8X)", "icc": True, "alpha": True, "exif": True,
                        "xmp": True, "animation": True})
    rec.r.update({"width": 200, "height": 100, "frames": 2})
    prof = icc_profile("WebP profile")
    at = put(b"ICCP", prof)
    rec.r["icc"] = {"start": at + 8, "end": at + 8 + len(prof), "size": len(prof),
                    "description": "WebP profile", "source": "webp:ICCP"}
    put(b"ANIM", bytes([1, 2, 3, 4]) + struct.pack("<H", 5))
    rec.details.update({"backgroundColor": "01020304", "loops": 5})
    frames = []
    for k, (x, y, w, h, dur, fl) in enumerate([(0, 0, 200, 100, 80, 0), (10, 20, 50, 40, 120, 3)]):
        inner_data = vp8l_frame(w, h, True)
        inner = riff_chunk(b"VP8L", inner_data)
        data = (struct.pack("<I", x // 2)[:3] + struct.pack("<I", y // 2)[:3] + struct.pack("<I", w - 1)[:3] +
                struct.pack("<I", h - 1)[:3] + struct.pack("<I", dur)[:3] + bytes([fl])) + inner
        at = pos
        put(b"ANMF", data, [node("VP8L", at + 8 + 16, 8 + len(inner_data))])
        frames.append({"x": x, "y": y, "width": w, "height": h, "duration": dur,
                       "blending": "none" if fl & 2 else "alpha",
                       "disposal": "background" if fl & 1 else "none",
                       "offset": at, "size": 8 + len(data)})
    rec.details["frames"] = frames
    tw = TiffWriter(le=True, base=pos + 8)
    exif = tw.expect([Ifd("IFD0", "main", [E(271, 2, a("WebP camera")), E(305, 2, a("cwebp"))])])
    put(b"EXIF", exif, tiff_nodes(tw))
    rec.add_tiff(tw)
    props = [("dc", DC_NS, "creator", "bag", [("", "W. Author")])]
    packet = xmp_packet(props).encode("utf-8")
    at = put(b"XMP ", packet)
    rec.r["xmp"] = {"text": packet.decode(), "start": at + 8, "end": at + 8 + len(packet), "source": "webp:XMP"}
    xmp_tags(rec, props)
    rec.structure = nodes
    return webp(chunks), rec


# ---- BMP ----------------------------------------------------------------------------------------

BMP_NAMES = {12: "BITMAPCOREHEADER", 40: "BITMAPINFOHEADER", 52: "BITMAPV2INFOHEADER",
             56: "BITMAPV3INFOHEADER", 64: "OS/2 2.x BITMAPINFOHEADER2", 108: "BITMAPV4HEADER",
             124: "BITMAPV5HEADER"}
COMPRESSIONS = {0: "BI_RGB", 1: "BI_RLE8", 2: "BI_RLE4", 3: "BI_BITFIELDS"}


def bmp(dib, bits=24, compression=0, profile=None, cs=0x73524742, top_down=False):
    """A BMP with a DIB header of `dib` bytes (a 4 x 2 image)"""
    rec = Rec("bmp", "image/bmp")
    w, h = 4, 2
    row = ((bits * w + 31) // 32) * 4
    pixels = bytes(range(row * h))
    masks = b""
    if dib == 40 and compression == 3:
        masks = struct.pack("<III", 0xF800, 0x07E0, 0x001F)
    table_entries = (1 << bits) if bits <= 8 else 0
    entry = 3 if dib == 12 else 4
    table = bytes(table_entries * entry)
    if dib == 12:
        header = struct.pack("<IHHHH", 12, w, h, 1, bits)
    else:
        hh = -h if top_down else h
        header = struct.pack("<IiiHHIIiiII", dib, w, hh, 1, bits, compression, len(pixels), 2835, 3780, 0, 0)
        if dib >= 52 and dib != 64:
            header += struct.pack("<III", 0x00FF0000, 0x0000FF00, 0x000000FF)
        if dib >= 56 and dib != 64:
            header += struct.pack("<I", 0xFF000000)
        if dib == 64:
            header += bytes(24)
        if dib >= 108:
            header += struct.pack("<I", cs) + bytes(36) + bytes(12)
        if dib == 124:
            header += struct.pack("<III", 4, 0, 0) + bytes(4)
    assert len(header) == dib, (dib, len(header))
    pix_at = 14 + dib + len(masks) + len(table)
    prof_at = pix_at + len(pixels)
    if profile is not None:
        header = header[:112] + struct.pack("<II", prof_at - 14, len(profile)) + header[120:]
    total = prof_at + (len(profile) if profile else 0)
    out = b"BM" + struct.pack("<IHHI", total, 0, 0, pix_at) + header + masks + table + pixels + (profile or b"")
    d = {"header": BMP_NAMES[dib], "headerSize": dib, "fileSize": total, "pixelOffset": pix_at}
    nodes = [node("BITMAPFILEHEADER", 0, 14), node(BMP_NAMES[dib], 14, dib)]
    if dib == 12:
        d["planes"] = 1
    else:
        d.update({"topDown": top_down, "planes": 1, "compression": compression,
                  "imageSize": len(pixels), "colorsUsed": 0, "colorsImportant": 0})
        if dib != 64 and compression in COMPRESSIONS:
            d["compressionMeaning"] = COMPRESSIONS[compression]
        rec.r["resolution"] = {"x": 2835, "y": 3780, "unit": "metre", "source": "bmp"}
    if dib >= 52 and dib != 64:
        d.update({"redMask": hexu(struct.pack("<I", 0x00FF0000)),
                  "greenMask": hexu(struct.pack("<I", 0x0000FF00)),
                  "blueMask": hexu(struct.pack("<I", 0x000000FF))})
    if dib >= 56 and dib != 64:
        d["alphaMask"] = hexu(struct.pack("<I", 0xFF000000))
    if masks:
        nodes.append(node("bit masks", 14 + dib, len(masks)))
    if dib >= 108:
        d["csType"] = cs
        words = {0: "LCS_CALIBRATED_RGB", 0x73524742: "LCS_sRGB", 0x57696E20: "LCS_WINDOWS_COLOR_SPACE",
                 0x4C494E4B: "PROFILE_LINKED", 0x4D424544: "PROFILE_EMBEDDED"}
        d["csTypeMeaning"] = words[cs]
        rec.r["colorSpace"] = words[cs]
    if dib == 124:
        d.update({"intent": 4, "intentMeaning": "LCS_GM_IMAGES"})
        if profile is not None:
            if cs == 0x4D424544:
                nodes.append(node("embedded profile", prof_at, len(profile)))
                rec.r["icc"] = {"start": prof_at, "end": prof_at + len(profile), "size": len(profile),
                                "description": "BMP profile", "source": "bmp"}
            else:
                nodes.append(node("linked profile", prof_at, len(profile)))
                d["linkedProfile"] = {"name": profile.rstrip(b"\0").decode(), "start": prof_at,
                                      "end": prof_at + len(profile)}
    if table:
        nodes.append(node("colour table", 14 + dib + len(masks), len(table)))
        d["colorTableEntries"] = table_entries
    nodes.append(node("pixel data", pix_at, len(pixels)))
    nodes.sort(key=lambda n: n["offset"])
    rec.details = d
    rec.r.update({"width": w, "height": h, "bitDepth": bits})
    rec.structure = nodes
    return out, rec


# ---- TIFF files ---------------------------------------------------------------------------------

def tiff_file(le=True):
    """A two-page RGB TIFF: strips, a SubIFD, an Exif IFD, XMP, IPTC and ICC in IFD0"""
    rec = Rec("tiff", "image/tiff")
    tw = TiffWriter(le=le, file=True)
    s0, s1 = bytes(range(256)) * 12, bytes(reversed(range(256))) * 12
    tw.extras.update({"s0": s0, "s1": s1, "sub": bytes(48), "p2": bytes(32 * 16)})
    props = [("tiff", TIFF_NS, "Model", "attr", "Scanner 145")]
    packet = xmp_packet(props).encode("utf-8")
    datasets = [(2, 0, b"\x00\x04"), (2, 5, b"A scan")]
    prof = icc_profile("TIFF profile")
    # The IPTC's offset depends on the layout: written in a second pass
    exif = Ifd("Exif", "exif", [E(36867, 2, a("2024:05:06 01:02:03")), E(40961, 3, [65535])])
    sub = Ifd("SubIFD0", "sub", [E(254, 4, [1]), E(256, 3, [4]), E(257, 3, [4]), E(258, 3, [8, 8, 8]),
                                 E(273, 4, [0], refs=["sub"]), E(279, 4, [48])])

    def chain(iptc):
        ifd0 = Ifd("IFD0", "main", [
            E(256, 3, [64]), E(257, 3, [32]), E(258, 3, [8, 8, 8]), E(259, 3, [1]), E(262, 3, [2]),
            E(273, 4, [0, 0], refs=["s0", "s1"]), E(277, 3, [3]), E(278, 3, [16]),
            E(279, 4, [len(s0), len(s1)]), E(282, 5, [(300, 1)]), E(283, 5, [(300, 1)]),
            E(284, 3, [1]), E(296, 3, [2]), E(305, 2, a("media-oracle")),
            E(306, 2, a("2024:05:06 01:02:03")), E(315, 2, a("A. Scanner")),
            E(330, 4, [0], sub=[sub]), E(700, 1, list(packet)), E(33723, 7, iptc),
            E(34665, 4, [0], sub=exif), E(34675, 7, prof),
        ])
        ifd1 = Ifd("IFD1", "main", [E(256, 3, [32]), E(257, 3, [16]), E(258, 3, [8]),
                                    E(262, 3, [1]), E(273, 4, [0], refs=["p2"]), E(279, 4, [512])])
        return [ifd0, ifd1]
    # The IPTC block's bytes don't depend on where it is; its ranges do
    iptc, _ = iptc_block(datasets, 0)
    ch = chain(iptc)
    data = tw.expect(ch)
    ent = [e for e in ch[0].entries if e.tag == 33723][0]
    _, iexp = iptc_block(datasets, ch[0].data[id(ent)])
    rec.add_tiff(tw)
    rec.iptc = iexp
    iptc_tags(rec, datasets)
    ent = {e.tag: e for e in ch[0].entries}
    xat = ch[0].data[id(ent[700])]
    rec.r["xmp"] = {"text": packet.decode(), "start": xat, "end": xat + len(packet), "source": "tiff"}
    xmp_tags(rec, props)
    iat = ch[0].data[id(ent[34675])]
    rec.r["icc"] = {"start": iat, "end": iat + len(prof), "size": len(prof),
                    "description": "TIFF profile", "source": "tiff"}
    rec.r.update({"width": 64, "height": 32, "bitDepth": 8, "colorSpace": "RGB",
                  "resolution": {"x": 300, "y": 300, "unit": "inch", "source": "tiff"}})
    rec.details.update({"byteOrder": "little-endian" if le else "big-endian", "bigTiff": False, "ifds": 2})
    rec.structure = tiff_nodes(tw)
    return data, rec


def tiled_tiff():
    rec = Rec("tiff", "image/tiff")
    tw = TiffWriter(le=False, file=True)
    tiles = {f"t{k}": bytes([k]) * 512 for k in range(4)}
    tw.extras.update(tiles)
    ifd0 = Ifd("IFD0", "main", [
        E(256, 4, [32]), E(257, 4, [32]), E(258, 3, [16]), E(262, 3, [1]), E(274, 3, [3]),
        E(322, 3, [16]), E(323, 3, [16]), E(324, 4, [0] * 4, refs=list(tiles)),
        E(325, 4, [512] * 4), E(339, 3, [1]),
    ])
    data = tw.expect([ifd0])
    rec.add_tiff(tw)
    rec.r.update({"width": 32, "height": 32, "bitDepth": 16, "colorSpace": "BlackIsZero"})
    rec.details.update({"byteOrder": "big-endian", "bigTiff": False, "ifds": 1})
    rec.structure = tiff_nodes(tw)
    return data, rec


def big_tiff():
    rec = Rec("tiff", "image/tiff")
    tw = TiffWriter(le=True, big=True, file=True)
    tw.extras["s"] = bytes(64)
    exif = Ifd("Exif", "exif", [E(36867, 2, a("2024:05:06 07:08:09")), E(50906, 17, [-(1 << 40)])])
    ifd0 = Ifd("IFD0", "main", [
        E(256, 3, [8]), E(257, 3, [8]), E(258, 3, [8]), E(262, 3, [1]),
        E(273, 16, [0], refs=["s"]), E(279, 16, [64]), E(34665, 18, [0], sub=exif),
        E(50907, 16, [1 << 40, 3]),
    ])
    data = tw.expect([ifd0])
    rec.add_tiff(tw)
    rec.r.update({"width": 8, "height": 8, "bitDepth": 8, "colorSpace": "BlackIsZero"})
    rec.details.update({"byteOrder": "little-endian", "bigTiff": True, "ifds": 1})
    rec.structure = tiff_nodes(tw)
    return data, rec


def dng():
    rec = Rec("tiff", "image/tiff")
    tw = TiffWriter(le=True, file=True)
    ifd0 = Ifd("IFD0", "main", [E(256, 3, [16]), E(257, 3, [16]), E(271, 2, a("Raw Maker")),
                                 E(50706, 1, [1, 4, 0, 0]), E(50708, 2, a("Raw Maker R1"))])
    data = tw.expect([ifd0])
    rec.add_tiff(tw)
    rec.r.update({"raw": "dng", "width": 16, "height": 16})
    rec.details.update({"byteOrder": "little-endian", "bigTiff": False, "ifds": 1})
    rec.structure = tiff_nodes(tw)
    return data, rec


def cr2():
    """A TIFF whose bytes 8 to 15 are CR2's mark ("CR", version 2.0, then the RAW IFD's offset,
    here 0), its IFD0 at 16"""
    rec = Rec("tiff", "image/tiff")
    tw = TiffWriter(le=True, file=True)
    tw.pad = b"CR\x02\x00\x00\x00\x00\x00"
    ifd0 = Ifd("IFD0", "main", [E(271, 2, a("Canon")), E(272, 2, a("CR2 body"))])
    out = tw.expect([ifd0])
    assert out[8:10] == b"CR"
    rec.add_tiff(tw)
    rec.r.update({"raw": "cr2"})
    rec.details.update({"byteOrder": "little-endian", "bigTiff": False, "ifds": 1, "cr2Major": 2,
                        "cr2Minor": 0})
    rec.structure = tiff_nodes(tw)
    return out, rec


# ---- HEIF (HEIC, AVIF) --------------------------------------------------------------------------

# 14496-12's and HEIF's boxes of boxes, and the bytes before their first child
CONTAINERS = {"moov": 0, "trak": 0, "edts": 0, "mdia": 0, "minf": 0, "dinf": 0, "stbl": 0,
              "mvex": 0, "moof": 0, "traf": 0, "mfra": 0, "udta": 0, "iprp": 0, "ipco": 0,
              "grpl": 0, "strk": 0, "strd": 0, "sinf": 0, "schi": 0, "rinf": 0, "tref": 0,
              "meco": 0, "meta": 4, "iref": 4, "dref": 8, "stsd": 8, "iinf": None}


class B:
    """A box: its type, and either its payload or its children (after `prefix`: a full box's
    version and flags, a count)"""

    def __init__(self, t, payload=b"", children=None, prefix=b"", size0=False, size=None):
        self.t, self.payload, self.children, self.prefix = t, payload, children, prefix
        self.size0, self.forced = size0, size
        self.at = None

    def build(self, at):
        self.at = at
        head = 8
        body = bytearray(self.prefix)
        if self.children is not None:
            for c in self.children:
                body += c.build(at + head + len(body))
        else:
            body += self.payload
        size = 0 if self.size0 else (self.forced if self.forced is not None else head + len(body))
        self.size = head + len(body)
        return struct.pack(">I", size) + self.t.encode() + bytes(body)

    def nodes(self, limit=None):
        size = self.size
        if self.children is not None and self.t in CONTAINERS:
            return node(self.t, self.at, size, [c.nodes() for c in self.children])
        return node(self.t, self.at, size)


def full(v, flags=0):
    return bytes([v]) + flags.to_bytes(3, "big")


def infe(v, id_, typ, name, content=None, flags=0):
    body = full(v, flags) + (struct.pack(">H", id_) if v == 2 else struct.pack(">I", id_))
    body += struct.pack(">H", 0) + typ.encode() + name.encode() + b"\0"
    if typ == "mime":
        body += content.encode() + b"\0"
    return B("infe", body)


def heic(variant="ok"):
    """A HEIC-shaped file: five items (an image in two extents, its thumbnail, an Exif item, an XMP
    item, a hidden image in idat), their properties and references. `variant`: "size0" (mdat's
    size is 0), "past" (mdat says it's longer than the file), "outside" (an extent past the end)"""
    rec = Rec("heic", "image/heic")
    d1 = bytes((i * 3) & 0xFF for i in range(600))
    d2 = bytes((i * 5) & 0xFF for i in range(100))
    props = [("dc", DC_NS, "title", "alt", [("x-default", "HEIC title")])]
    packet = xmp_packet(props).encode("utf-8")
    d5 = bytes(50)

    def make(mdat_at, exif_tiff):
        d3 = struct.pack(">I", 6) + b"Exif\0\0" + exif_tiff
        items = [d1, d2, d3, packet]
        offs, pos = [], mdat_at + 8
        for x in items:
            offs.append(pos)
            pos += len(x)
        ext5 = (0, 50)
        length1 = 300 if variant != "outside" else 300
        iloc = full(1) + bytes([0x44, 0x40]) + struct.pack(">H", 5)
        iloc += struct.pack(">HHHIH", 1, 0, 0, offs[0], 2) + struct.pack(">II", 0, length1) + \
            struct.pack(">II", 300, 300 if variant != "outside" else 300000)
        iloc += struct.pack(">HHHIH", 2, 0, 0, 0, 1) + struct.pack(">II", offs[1], len(d2))
        iloc += struct.pack(">HHHIH", 3, 0, 0, offs[2], 1) + struct.pack(">II", 0, len(d3))
        iloc += struct.pack(">HHHIH", 4, 0, 0, 0, 1) + struct.pack(">II", offs[3], len(packet))
        iloc += struct.pack(">HHHIH", 5, 1, 0, 0, 1) + struct.pack(">II", *ext5)
        ipco = B("ipco", children=[
            B("hvcC", bytes(23)),
            B("ispe", full(0) + struct.pack(">II", 4032, 3024)),
            B("pixi", full(0) + bytes([3, 8, 8, 8])),
            B("colr", b"nclx" + struct.pack(">HHH", 1, 13, 6) + bytes([0x80])),
            B("irot", bytes([1])),
            B("imir", bytes([1])),
            B("ispe", full(0) + struct.pack(">II", 320, 240)),
        ])
        ipma = full(0) + struct.pack(">I", 3)
        ipma += struct.pack(">HB", 1, 6) + bytes([0x81, 2, 3, 4, 5, 6])
        ipma += struct.pack(">HB", 2, 2) + bytes([1, 7])
        ipma += struct.pack(">HB", 5, 1) + bytes([1])
        meta = B("meta", prefix=full(0), children=[
            B("hdlr", full(0) + b"\0\0\0\0pict" + bytes(12) + b"BinEye\0"),
            B("pitm", full(0) + struct.pack(">H", 1)),
            B("iinf", prefix=full(0) + struct.pack(">H", 5), children=[
                infe(2, 1, "hvc1", "Image"), infe(2, 2, "hvc1", "Thumb"), infe(2, 3, "Exif", ""),
                infe(3, 4, "mime", "XMP", "application/rdf+xml"), infe(2, 5, "hvc1", "Hidden", flags=1)]),
            B("iref", prefix=full(0), children=[
                B("thmb", struct.pack(">HHH", 2, 1, 1)), B("cdsc", struct.pack(">HHH", 3, 1, 1)),
                B("cdsc", struct.pack(">HHH", 4, 1, 1))]),
            B("iprp", children=[ipco, B("ipma", ipma)]),
            B("iloc", iloc),
            B("idat", d5),
        ])
        ftyp = B("ftyp", b"heic" + struct.pack(">I", 0) + b"mif1heicmiaf")
        mdat_body = b"".join(items)
        mdat = B("mdat", mdat_body, size0=variant == "size0",
                 size=(8 + len(mdat_body) + 1000) if variant == "past" else None)
        boxes = [ftyp, meta, mdat]
        out = bytearray()
        for bx in boxes:
            out += bx.build(len(out))
        return bytes(out), boxes, offs, d3
    # First pass for the places, then the real one (the sizes don't change)
    tw0 = TiffWriter(le=True, base=0)
    t0 = tw0.expect([Ifd("IFD0", "main", [E(271, 2, a("Phone")), E(272, 2, a("Phone 15"))])])
    out, boxes, offs, d3 = make(0, t0)
    mdat_at = boxes[2].at
    out, boxes, offs, d3 = make(mdat_at, t0)
    tw = TiffWriter(le=True, base=offs[2] + 4 + 6)
    t1 = tw.expect([Ifd("IFD0", "main", [E(271, 2, a("Phone")), E(272, 2, a("Phone 15"))])])
    assert t1 == t0
    rec.add_tiff(tw)
    rec.r["xmp"] = {"text": packet.decode(), "start": offs[3], "end": offs[3] + len(packet), "source": "heif:item"}
    xmp_tags(rec, props)
    idat_at = boxes[1].children[6].at + 8
    ipco_types = ["hvcC", "ispe", "pixi", "colr", "irot", "imir", "ispe"]
    items = [
        {"id": 1, "type": "hvc1", "name": "Image", "hidden": False, "primary": True, "construction": 0,
         "extents": [{"offset": offs[0], "length": 300},
                     {"offset": offs[0] + 300, "length": 300 if variant != "outside" else 300000}],
         "properties": ipco_types[:6]},
        {"id": 2, "type": "hvc1", "name": "Thumb", "hidden": False, "construction": 0,
         "extents": [{"offset": offs[1], "length": len(d2)}], "start": offs[1], "end": offs[1] + len(d2),
         "properties": ["hvcC", "ispe"], "thmb": [1]},
        {"id": 3, "type": "Exif", "hidden": False, "construction": 0,
         "extents": [{"offset": offs[2], "length": len(d3)}], "start": offs[2], "end": offs[2] + len(d3),
         "cdsc": [1]},
        {"id": 4, "type": "mime", "name": "XMP", "contentType": "application/rdf+xml", "hidden": False,
         "construction": 0, "extents": [{"offset": offs[3], "length": len(packet)}],
         "start": offs[3], "end": offs[3] + len(packet), "cdsc": [1]},
        {"id": 5, "type": "hvc1", "name": "Hidden", "hidden": True, "construction": 1,
         "extents": [{"offset": idat_at, "length": 50}], "start": idat_at, "end": idat_at + 50,
         "properties": ["hvcC"]},
    ]
    if variant != "outside":
        items[0].update({"start": offs[0], "end": offs[0] + 600})
    rec.details.update({"majorBrand": "heic", "minorVersion": 0, "compatibleBrands": ["mif1", "heic", "miaf"],
                        "handler": "pict", "primaryItem": 1, "items": items,
                        "nclx": {"colourPrimaries": 1, "transferCharacteristics": 13,
                                 "matrixCoefficients": 6, "fullRange": True},
                        "rotation": 90, "mirror": "horizontal axis"})
    rec.r.update({"width": 4032, "height": 3024, "bitDepth": 8, "colorSpace": "nclx", "frames": 1})
    rec.pictures.insert(0, {"kind": "thumbnail", "source": "heif:thmb", "offset": offs[1], "size": len(d2)})
    nodes = [bx.nodes() for bx in boxes]
    if variant == "size0":
        nodes[2]["size"] = len(out) - boxes[2].at
    nodes.append(node("Exif item 3", offs[2], len(d3), tiff_nodes(tw)))
    rec.structure = nodes
    return out, rec


def avif():
    rec = Rec("avif", "image/avif")
    prof = icc_profile("AVIF profile", v4=False)
    data = bytes((i * 11) & 0xFF for i in range(200))

    def make(mdat_at):
        iloc = full(2) + bytes([0x88, 0x04]) + struct.pack(">I", 1)
        iloc += struct.pack(">IHHH", 1, 0, 0, 1) + struct.pack(">IQQ", 1, mdat_at + 8, len(data))
        ipco = B("ipco", children=[
            B("av1C", bytes(4)), B("ispe", full(0) + struct.pack(">II", 64, 64)),
            B("pixi", full(0) + bytes([3, 10, 10, 10])), B("colr", b"prof" + prof)])
        ipma = full(1, 1) + struct.pack(">I", 1) + struct.pack(">IB", 1, 4) + struct.pack(">HHHH", 0x8001, 2, 3, 4)
        meta = B("meta", prefix=full(0), children=[
            B("hdlr", full(0) + b"\0\0\0\0pict" + bytes(12) + b"\0"),
            B("pitm", full(1) + struct.pack(">I", 1)),
            B("iinf", prefix=full(1) + struct.pack(">I", 1), children=[infe(2, 1, "av01", "Color")]),
            B("iprp", children=[ipco, B("ipma", ipma)]),
            B("iloc", iloc)])
        boxes = [B("ftyp", b"avif" + struct.pack(">I", 0) + b"mif1avifmiafMA1B"), meta, B("mdat", data)]
        out = bytearray()
        for bx in boxes:
            out += bx.build(len(out))
        return bytes(out), boxes
    out, boxes = make(0)
    out, boxes = make(boxes[2].at)
    mat = boxes[2].at + 8
    colr = boxes[1].children[3].children[0].children[3]
    rec.r["icc"] = {"start": colr.at + 12, "end": colr.at + 12 + len(prof), "size": len(prof),
                    "description": "AVIF profile", "source": "heif:colr"}
    rec.details.update({"majorBrand": "avif", "minorVersion": 0, "compatibleBrands": ["mif1", "avif", "miaf", "MA1B"],
                        "handler": "pict", "primaryItem": 1,
                        "items": [{"id": 1, "type": "av01", "name": "Color", "hidden": False, "primary": True,
                                   "construction": 0, "extents": [{"offset": mat, "length": len(data)}],
                                   "start": mat, "end": mat + len(data),
                                   "properties": ["av1C", "ispe", "pixi", "colr"]}]})
    rec.r.update({"width": 64, "height": 64, "bitDepth": 10, "colorSpace": "ICC profile", "frames": 1})
    rec.structure = [bx.nodes() for bx in boxes]
    return out, rec


# ---- made by hand --------------------------------------------------------------------------------

def ifd_loop():
    """IFD1's next IFD is IFD0 again"""
    tw = TiffWriter(le=True, file=True)
    ch = [Ifd("IFD0", "main", [E(256, 3, [1]), E(257, 3, [1])]), Ifd("IFD1", "main", [E(271, 2, a("loop"))])]
    data = bytearray(tw.expect(ch))
    nxt = ch[1].offset + 2 + 12 * len(ch[1].entries)
    data[nxt:nxt + 4] = struct.pack("<I", ch[0].offset)
    return bytes(data), {"format": "tiff", "exif": tw.exif,
                         "warnings": [{"code": "ifdLoop", "offset": ch[0].offset}]}


def value_outside():
    tw = TiffWriter(le=False, file=True)
    ch = [Ifd("IFD0", "main", [E(271, 2, a("A make long enough")), E(272, 2, a("Model"))])]
    data = bytearray(tw.expect(ch))
    entry = ch[0].offset + 2
    data[entry + 8:entry + 12] = struct.pack(">I", len(data) + 100)
    return bytes(data), {"format": "tiff",
                         "exif": {"IFD0": [{"tag": 271, "name": "Make", "type": "ASCII", "count": 19,
                                            "range": {"start": entry, "end": entry + 12}},
                                           tw.exif["IFD0"][1]]},
                         "warnings": [{"code": "valueOutside", "offset": entry}]}


def count_overflow():
    tw = TiffWriter(le=True, big=True, file=True)
    ch = [Ifd("IFD0", "main", [E(256, 3, [1]), E(282, 5, [(1, 1)])])]
    data = bytearray(tw.expect(ch))
    entry = ch[0].offset + 8 + 20
    data[entry + 4:entry + 12] = struct.pack("<Q", (1 << 61) + 1)
    return bytes(data), {"format": "tiff",
                         "exif": {"IFD0": [tw.exif["IFD0"][0],
                                           {"tag": 282, "name": "XResolution", "type": "RATIONAL",
                                            "count": (1 << 61) + 1, "range": {"start": entry, "end": entry + 20}}]},
                         "warnings": [{"code": "countOverflow", "offset": entry}]}


def png_bad_crc():
    data, rec = rich_png()
    # The first tEXt's CRC, wrong
    i = data.index(b"tEXt") - 4
    n = struct.unpack(">I", data[i:i + 4])[0]
    crc = i + 8 + n
    b = bytearray(data)
    b[crc] ^= 0xFF
    return bytes(b), {"format": "png", "warnings": [{"code": "crc", "offset": i}]}


def png_truncated():
    data, rec = rich_png()
    second = data.index(b"IDAT", data.index(b"IDAT") + 4) - 4
    return data[:second + 100], {"format": "png", "warnings": [{"code": "truncated", "offset": second}]}


def png_cut_only_idat():
    """Task 145 fix 1: a PNG cut inside its only IDAT: the cut, and no "No IDAT chunk" (it's there)"""
    pw = PngWriter()
    pw.add(b"IHDR", struct.pack(">IIBBBBB", 4, 2, 8, 0, 0, 0, 0))
    pw.add(b"IDAT", zlib.compress(b"\0" * 10))
    pw.add(b"IEND", b"")
    data = bytes(pw.b)
    first = data.index(b"IDAT") - 4
    return data[:first + 8 + 3], {"format": "png", "warnings": [{"code": "truncated", "offset": first}]}


def png_length_stops():
    """Task 145 fix 1: a chunk's length past 2^31 - 1 before IDAT stops the walk: the rest isn't
    read, so no "No IDAT chunk" either (the rest may hold one)"""
    data, rec = rich_png()
    second = 8 + 25
    b = bytearray(data)
    b[second:second + 4] = struct.pack(">I", 0x80000000)
    return bytes(b), {"format": "png", "warnings": [{"code": "chunkLength", "offset": second}]}


def jpeg_trailing():
    j = tiny_jpeg(8, 8, 4)
    return j + b"NOT A JPEG " * 30, {"format": "jpeg",
                                    "warnings": [{"code": "trailing", "offset": len(j)}]}


# ---- the cases ----------------------------------------------------------------------------------

FILES = {}
BY_HASH = {}


def slug(name):
    out = "".join(ch if ch.isalnum() else "-" for ch in name.lower())
    while "--" in out:
        out = out.replace("--", "-")
    return out.strip("-")[:48].strip("-")


def input_value(name, data, ext):
    h = hashlib.sha256(data).hexdigest()
    if h not in BY_HASH:
        f = f"{slug(name)}-{h[:8]}.{ext}"
        BY_HASH[h] = f
        FILES[f] = data
    return {"file": BY_HASH[h]}


EXT = {"jpeg": "jpg", "png": "png", "gif": "gif", "webp": "webp", "tiff": "tif", "bmp": "bmp",
       "heic": "heic", "avif": "avif"}


def ok_case(name, data, rec, params=None):
    r = rec.done() if isinstance(rec, Rec) else rec
    pics = [data[p["offset"]:p["offset"] + p["size"]] for p in r.get("pictures", [])]
    return {"name": name, "params": params or {}, "in": {"in": input_value(name, data, EXT[r["format"]])},
            "out": {"media": {"json": r}, "formatName": {"text": r["format"]},
                    "pictures": {"list": {"type": "bytes", "items": [{"hex": p.hex()} for p in pics]}}}}


def subset_case(name, data, want, params=None):
    return {"name": name, "params": params or {},
            "in": {"in": input_value(name, data, EXT[want["format"]])},
            "out": {"media": {"jsonSubset": want}, "formatName": {"text": want["format"]}}}


def err_case(name, data, error, values, params=None):
    c = {"name": name, "params": params or {}, "in": {"in": {"hex": data.hex()} if len(data) <= 64
                                                      else input_value(name, data, "bin")}}
    c["error"] = {"key": f"{OP}.errors.{error}", "values": {k: str(v) for k, v in values.items()}}
    return c


def cases():
    cs = []
    for le in (True, False):
        d, r = camera_jpeg(le=le)
        cs.append(ok_case(f"JPEG: a camera's, Exif {'little' if le else 'big'}-endian, GPS, XMP, ICC in 3 parts, IPTC, a thumbnail", d, r))
    d, r = camera_jpeg(extended=True, icc_order=(3, 2, 1))
    cs.append(ok_case("JPEG: extended XMP in parts out of order", d, r))
    d, r = camera_jpeg(progressive=True)
    cs.append(ok_case("JPEG: progressive, two scans, ends with EOI", d, r))
    d, r = disagreeing_jpeg()
    cs.append(ok_case("JPEG: EXIF and XMP disagree on the make: both kept", d, r))
    d, r = rich_png()
    cs.append(ok_case("PNG: indexed, every metadata chunk, XMP, eXIf, IDAT in chunks", d, r))
    d, r = apng()
    cs.append(ok_case("PNG: an APNG of 2 frames", d, r))
    d, r = animated_gif()
    cs.append(ok_case("GIF: 3 frames, a comment, NETSCAPE2.0", d, r))
    d, r = webp_simple(False)
    cs.append(ok_case("WebP: VP8 (lossy)", d, r))
    d, r = webp_simple(True)
    cs.append(ok_case("WebP: VP8L (lossless)", d, r))
    d, r = webp_animated()
    cs.append(ok_case("WebP: VP8X, ICCP, ANIM, 2 ANMF, EXIF, XMP", d, r))
    for dib, kw in [(12, {"bits": 8}), (40, {"bits": 24}), (40, {"bits": 16, "compression": 3}),
                    (52, {"bits": 32, "compression": 3}), (56, {"bits": 32, "compression": 3}),
                    (64, {"bits": 24}), (108, {"bits": 32, "cs": 0x57696E20, "top_down": True}),
                    (124, {"bits": 24, "cs": 0x4D424544, "profile": icc_profile("BMP profile")}),
                    (124, {"bits": 24, "cs": 0x4C494E4B, "profile": b"C:\\profiles\\test.icc\0"})]:
        d, r = bmp(dib, **kw)
        cs.append(ok_case(f"BMP: {BMP_NAMES[dib]}, {kw.get('bits')} bits" +
                          (", bit fields" if kw.get("compression") == 3 else "") +
                          (", an embedded profile" if kw.get("cs") == 0x4D424544 else "") +
                          (", a linked profile" if kw.get("cs") == 0x4C494E4B else "") +
                          (", top-down" if kw.get("top_down") else ""), d, r))
    for le in (True, False):
        d, r = tiff_file(le)
        cs.append(ok_case(f"TIFF: {'little' if le else 'big'}-endian, 2 pages, strips, a SubIFD, Exif, XMP, IPTC, ICC", d, r))
    d, r = tiled_tiff()
    cs.append(ok_case("TIFF: big-endian, 16 bits, tiles", d, r))
    d, r = big_tiff()
    cs.append(ok_case("TIFF: BigTIFF, LONG8, SLONG8, IFD8", d, r))
    d, r = dng()
    cs.append(ok_case("TIFF: DNG (DNGVersion)", d, r))
    d, r = cr2()
    cs.append(ok_case("TIFF: CR2 (CR at 8)", d, r))
    d, r = heic()
    cs.append(ok_case("HEIC: 5 items, iloc v1 (two extents, idat), iref, ipco, Exif, XMP, a thumbnail", d, r))
    d, r = heic("size0")
    cs.append(ok_case("HEIC: mdat of size 0 (to the end)", d, r))
    d, r = avif()
    cs.append(ok_case("AVIF: iloc v2, ipma v1 with 16-bit indexes, an ICC profile in colr, 10 bits", d, r))
    # Made by hand
    for name, (d, want) in [("TIFF: an IFD loop", ifd_loop()),
                            ("TIFF: a value's offset past the end", value_outside()),
                            ("BigTIFF: a count whose size overflows", count_overflow()),
                            ("PNG: a bad CRC", png_bad_crc()),
                            ("PNG: cut inside a chunk", png_truncated()),
                            ("PNG: cut inside its only IDAT", png_cut_only_idat()),
                            ("PNG: a chunk's length past 2^31 - 1 before IDAT", png_length_stops()),
                            ("JPEG: trailing bytes after EOI", jpeg_trailing())]:
        cs.append(subset_case(name, d, want))
    d, r = heic("past")
    boxes_at = r.structure[2]["offset"]
    cs.append(subset_case("HEIC: a box past the end", d, {"format": "heic", "warnings": [{"code": "box", "offset": boxes_at}]}))
    d, r = heic("outside")
    first = r.details["items"][0]["extents"][1]["offset"]
    cs.append(subset_case("HEIC: an iloc extent outside the file", d,
                          {"format": "heic", "warnings": [{"code": "ilocOutside", "offset": first}]}))
    # Refused
    j, _ = camera_jpeg()
    png, _ = rich_png()
    cs.append(err_case("Detect: empty", b"", "empty", {}))
    cs.append(err_case("Detect: text", b"Just some text, not a picture", "detectNone",
                       {"head": "4A 75 73 74 20 73 6F 6D"}))
    cs.append(err_case("JPEG chosen: a PNG", png, "notFormatIs", {"format": "JPEG", "seen": "png"},
                       {"format": "jpeg"}))
    cs.append(err_case("PNG chosen: text", b"Not a PNG at all", "notFormat",
                       {"format": "PNG", "head": "4E 6F 74 20 61 20 50 4E"}, {"format": "png"}))
    cs.append(err_case("PNG: IHDR too short", b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", bytes(5)), "pngIhdr", {"length": 5}))
    cs.append(err_case("TIFF: cut in its header", b"II*\0\x08\0", "tiffShort", {"offset": 0}))
    cs.append(err_case("BigTIFF: offsets of 4 bytes", b"II+\0\x04\0\0\0" + bytes(8), "tiffHeader", {"offset": 0}))
    cs.append(err_case("GIF: cut in its screen descriptor", b"GIF89a\x01\x00", "gifShort", {}))
    cs.append(err_case("Most entries: 3", j, "limitEntries", {"limit": 3}, {"maxEntries": 3}))
    return cs


def doc(cs):
    return {"source": SOURCE, "made": "python -I scripts/bitsmixer/media-oracle.py --write", "cases": cs}


def write_json(path, d):
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(json.dumps(d, indent=1, ensure_ascii=False) + "\n")


def main():
    args = sys.argv[1:]
    cs = cases()
    d = doc(cs)
    path = os.path.join(DIR, "made.json")
    exts = tuple("." + e for e in set(EXT.values()) | {"bin"})
    if "--write" in args:
        os.makedirs(DIR, exist_ok=True)
        for f in os.listdir(DIR):
            if f.endswith(exts) and f not in FILES:
                os.remove(os.path.join(DIR, f))
        for f, data in FILES.items():
            with open(os.path.join(DIR, f), "wb") as out:
                out.write(data)
        write_json(path, d)
        print(f"{os.path.relpath(path, OPS)}: {len(cs)} cases; {len(FILES)} files, "
              f"{sum(map(len, FILES.values())):,} bytes")
        return 0
    bad = 0
    have = json.load(open(path, encoding="utf-8"))
    if have != json.loads(json.dumps(d)):
        bad += 1
        print(f"{os.path.relpath(path, OPS)} isn't what --write writes")
    on_disk = {f for f in os.listdir(DIR) if f.endswith(exts)}
    if on_disk != set(FILES):
        bad += 1
        print("the files aren't the ones --write writes")
    for f in on_disk & set(FILES):
        with open(os.path.join(DIR, f), "rb") as x:
            if x.read() != FILES[f]:
                bad += 1
                print(f"{f} isn't what --write writes")
    print(f"media-oracle: {len(cs)} cases, {len(FILES)} files, {bad} different")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())


