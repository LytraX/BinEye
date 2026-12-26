#!/usr/bin/env python3
"""Parse media's vectors (ENGINE.md, "Parse media"), from Python's standard library.

There's no reader of these formats in Python's standard library, so the oracle is a writer: this
script makes files of every format Parse media reads, with metadata it chose, and works out from
what it wrote, by the specifications and apart from the engine's reader, the record the op must
give back: every IFD entry with its range, GPS in decimal degrees, the common names, XMP's packet,
IPTC's datasets, the ICC profile's description, the comments, the thumbnails, the structure.

- TIFF and Exif: IFDs in both byte orders, every field type (BYTE to DOUBLE, IFD, Exif 3.0's UTF-8,
  BigTIFF's LONG8 and IFD8), SubIFDs, the Exif, GPS and Interoperability IFDs, IFD1's thumbnail,
  strips and tiles, a multi-page file, BigTIFF, DNG's and CR2's marks.
- JPEG: JFIF, Exif, XMP (its extended parts too, out of order), ICC split over three APP2 parts,
  IPTC in Photoshop's APP13, Adobe's APP14, COM, SOF0 and SOF2; MPF (CIPA DC-007): two and three
  images in both byte orders (a primary, a large thumbnail with its own Exif, a disparity image
  with its attributes, a gain-map-like image with XMP), and bad indexes (an offset past the file,
  an image not starting with FF D8, overlapping images, bytes after the last image, a count above
  the entries or above what the segment holds).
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
    python -I scripts/bitsmixer/media-oracle.py --generated <ops>   writes the Text
        encoding cases (generated.json and their files) into a copy of src-shared/ops, never the
        repo's: made.json is near 1 MB, so new vectors are made when the tests run

The Text encoding cases (legacy_cases): files whose ISO-8859-1 or ASCII text is in a local code page
(Windows-1253 Greek, Windows-1251 Cyrillic: ID3v2.3's encoding 0 beside a UTF-16 frame, ID3v1,
RIFF INFO in a WAV and an AVI), read with Text encoding chosen, the same Greek file at the
default, and a byte Windows-1253 doesn't define (U+FFFD and its warning).
"""
import fractions
import hashlib
import json
import os
import struct
import sys
import uuid
import zlib

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
OPS = os.path.normpath(os.path.join(HERE, "..", "..", "src-shared", "ops"))
DIR = os.path.join(OPS, "parse", "media-parse", "vectors")
OP = "parse.media.parse"
# Files Windows' own writers made (windows.json's cases, hand-written): not this script's
WINDOWS = "windows-"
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
# CIPA DC-007's MPF tags: the MP Index IFD's and the MP Attribute IFD's
MPF_NAMES = {0xB000: "MPFVersion", 0xB001: "NumberOfImages", 0xB002: "MPEntry",
             0xB003: "ImageUIDList", 0xB004: "TotalFrames", 0xB101: "MPIndividualNum",
             0xB201: "PanOrientation", 0xB202: "PanOverlapH", 0xB203: "PanOverlapV",
             0xB204: "BaseViewpointNum", 0xB205: "ConvergenceAngle", 0xB206: "BaselineLength",
             0xB207: "VerticalDivergence", 0xB208: "AxisDistanceX", 0xB209: "AxisDistanceY",
             0xB20A: "AxisDistanceZ", 0xB20B: "YawAngle", 0xB20C: "PitchAngle", 0xB20D: "RollAngle"}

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
    def __init__(self, name, kind, entries, after=None, label=None):
        self.name, self.kind, self.entries = name, kind, entries
        self.offset = None
        self.label = label  # its node's name, when it isn't its record name


def a(text):
    """ASCII bytes with their NUL"""
    return text.encode("ascii") + b"\0"


class TiffWriter:
    """Writes a TIFF block (an Exif block, or a whole TIFF file) whose first byte will be at `base`
    in the file, and works out its record: the exif IFDs, the structure's nodes, the GPS, the
    common names, the thumbnail"""

    def __init__(self, le=True, big=False, base=0, file=False, header="TIFF header"):
        self.le, self.big, self.base, self.file = le, big, base, file
        self.header = header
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
        self.nodes.append(("BigTIFF header" if self.big else self.header, self.base, hsize))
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
        if not self.file and len(chain) > 1 and chain[0].kind != "mpf":
            chain[1].thumb = True
        order = self.layout(chain)
        csize, esize, nsize = (8, 20, 8) if self.big else (2, 12, 4)
        for ifd in order:
            name = self.unique(ifd.name)
            ents = []
            ifd_abs = self.base + ifd.offset
            self.nodes.append((ifd.label or name, ifd_abs, csize + len(ifd.entries) * esize + nsize))
            for k, en in enumerate(ifd.entries):
                entry_at = ifd_abs + csize + k * esize
                vb = self.value_bytes(en)
                cnt = self.count_of(en)
                if id(en) in ifd.data:
                    start = self.base + ifd.data[id(en)]
                else:
                    start = entry_at + (12 if self.big else 8)
                names = (GPS_NAMES if ifd.kind == "gps" else INTEROP_NAMES if ifd.kind == "interop"
                         else MPF_NAMES if ifd.kind == "mpf" else TIFF_NAMES)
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
                # Another MPF image's: a node of that image, not a picture of the file
                if not getattr(self, "other", False):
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
        tiff_like = ifd.kind not in ("gps", "interop", "mpf")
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
            if ifd.kind == "mpf" and tag == 0xB000 and len(raw) == 4:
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
        if kind == "mpf" or getattr(self, "other", False):
            return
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


def animated_gif(text=False):
    """With `text`, a control and the plain text it speaks of before the last frame"""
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
        if text and k == 2:
            g = b"\x21\xF9\x04\x09" + struct.pack("<H", 30) + b"\x05\0"
            nodes.append(node("graphic control extension", len(b), len(g)))
            b += g
            g = b"\x21\x01\x0C" + struct.pack("<HHHHBBBB", 0, 0, 8, 8, 8, 8, 1, 0) + sub_blocks(b"A")
            nodes.append(node("plain text extension", len(b), len(g)))
            b += g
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
              "mvex": 0, "mfra": 0, "udta": 0, "iprp": 0, "ipco": 0,
              "grpl": 0, "strk": 0, "strd": 0, "sinf": 0, "schi": 0, "rinf": 0, "tref": 0,
              "meco": 0, "ilst": 0, "wave": 0, "meta": 4, "iref": 4, "dref": 8, "stsd": 8, "iinf": None}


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
        return struct.pack(">I", size) + self.t.encode("latin-1") + bytes(body)

    def nodes(self, limit=None):
        size = self.size
        name = self.t if all(0x20 <= ord(ch) < 0x7F for ch in self.t) else             "0x" + hexu(self.t.encode("latin-1"))
        if self.children is not None and self.t in CONTAINERS:
            return node(name, self.at, size, [c.nodes() for c in self.children])
        return node(name, self.at, size)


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
    """A PNG cut inside its only IDAT: the cut, and no "No IDAT chunk" (it's there)"""
    pw = PngWriter()
    pw.add(b"IHDR", struct.pack(">IIBBBBB", 4, 2, 8, 0, 0, 0, 0))
    pw.add(b"IDAT", zlib.compress(b"\0" * 10))
    pw.add(b"IEND", b"")
    data = bytes(pw.b)
    first = data.index(b"IDAT") - 4
    return data[:first + 8 + 3], {"format": "png", "warnings": [{"code": "truncated", "offset": first}]}


def png_length_stops():
    """A chunk's length past 2^31 - 1 before IDAT stops the walk: the rest isn't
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


def jpeg_wrong_length():
    """A segment that says it's 14 bytes longer than it is, so that it ends inside the next one"""
    j, more = tiny_jpeg(24, 16, 5), segment_of(0xE1, b"http://ns.example/\0" + b"text " * 6)
    first = segment_of(0xE5, b"an application's own")
    first = first[:2] + struct.pack(">H", len(first) - 2 + 14) + first[4:]
    return j[:2] + first + more + j[2:], {
        "format": "jpeg", "width": 24, "height": 16,
        "warnings": [{"code": "notMarker", "offset": 2 + len(first) + 14}]}


def segment_of(marker, body):
    return bytes([0xFF, marker]) + struct.pack(">H", len(body) + 2) + body


# ---- JPEG's MPF (CIPA DC-007) -------------------------------------------------------------------
# A primary image whose APP2 "MPF\0" holds the MP header (a TIFF header), the MP Index IFD
# (MPFVersion, NumberOfImages, MPEntry: 16 bytes per image) and its MP Attribute IFD; the other
# images after its EOI, each with its own APP2 MPF holding an MP Attribute IFD alone. Every offset
# counts from the MP header; an image's data offset is 0 for the first.

MP_TYPES = {0x000000: "undefined",
            0x010001: "large thumbnail (VGA equivalent)", 0x010002: "large thumbnail (full HD equivalent)",
            0x010003: "large thumbnail (4K equivalent)", 0x010004: "large thumbnail (8K equivalent)",
            0x010005: "large thumbnail (16K equivalent)",
            0x020001: "multi-frame image (panorama)", 0x020002: "multi-frame image (disparity)",
            0x020003: "multi-frame image (multi-angle)", 0x030000: "baseline MP primary image",
            0x040000: "original preservation image", 0x050000: "gain map image"}
MP_PARENT, MP_CHILD, MP_REPRESENTATIVE = 1 << 31, 1 << 30, 1 << 29


def mp_words(lead, number, typ):
    name = MP_TYPES.get(typ)
    return f"{lead} {number}: " + (name if name else f"MP type 0x{typ:06X}")


def shift_nodes(nodes, delta):
    return [node(n["name"], n["offset"] + delta, n["size"],
                 shift_nodes(n["children"], delta) if "children" in n else None) for n in nodes]


class MpImage:
    """An image of the file: its MP entry's facts, and what it holds"""

    def __init__(self, typ, flags=0, dep=(0, 0), attrs=None, exif=False, xmp=None, w=64, h=48,
                 thumb=False, sos_eoi=False):
        self.typ, self.flags, self.dep = typ, flags, dep
        self.attrs = attrs or []  # its MP Attribute IFD's entries past MPFVersion and MPIndividualNum
        self.exif, self.xmp, self.w, self.h = exif, xmp, w, h
        self.thumb = thumb  # its Exif has IFD1 with a thumbnail
        self.sos_eoi = sos_eoi  # its SOS segment runs to its end, its last two bytes FF D9


def mpf_segment(jw, le, ifds, entries_value=None):
    """An APP2 MPF segment of `ifds` (Ifd objects) at the writer's end: its TiffWriter (for the
    record), the MP header's offset, MPEntry's value's offset"""
    header = jw.data_at() + 4
    tw = TiffWriter(le=le, base=header, header="MP header")
    data = tw.expect(ifds)
    at = len(jw.b)
    jw.b += b"\xFF\xE2" + struct.pack(">H", len(data) + 6) + b"MPF\0" + data
    kids = tiff_nodes(tw)
    start = None
    if entries_value is not None:
        en, n = entries_value
        ifd = ifds[0]
        start = header + ifd.data[id(en)]
        kids.append(node("MP entries", start, 16 * len(n),
                         [node(mp_words("MP entry", k + 1, t), start + 16 * k, 16) for k, t in enumerate(n)]))
        kids.sort(key=lambda x: x["offset"])
    jw.nodes.append(node("APP2 MPF", at, len(data) + 8, kids))
    return tw, header, start


def attr_ifd(name, number, extra, label="MP Attribute IFD"):
    entries = sorted([E(0xB000, 7, b"0100"), E(0xB101, 4, [number])] + extra, key=lambda en: en.tag)
    return Ifd(name, "mpf", entries, label=label)


def thumb_ifd1(thumb):
    return Ifd("IFD1", "main", [E(259, 3, [6]), E(513, 4, [0], refs=["thumb"]), E(514, 4, [len(thumb)])])


def mp_other(im, number, le):
    """Image `number` (2 and on): its bytes, and its nodes and record parts at its own offsets"""
    jw = JpegWriter()
    out = {"mpf": {}, "exif": {}}
    tw, _, _ = mpf_segment(jw, le, [attr_ifd(f"MPAttribute (image {number})", number, im.attrs)])
    for k, v in tw.exif.items():
        out["mpf"][k] = v
    if im.exif:
        base = jw.data_at() + 6
        ew = TiffWriter(le=le, base=base)
        ew.other = True
        chain = [Ifd("IFD0", "main", [E(271, 2, a("BinEye Optics")), E(274, 3, [1])])]
        if im.thumb:
            thumb = tiny_jpeg(16, 12, 20 + number)
            ew.extras["thumb"] = thumb
            chain.append(thumb_ifd1(thumb))
        data = ew.expect(chain)
        jw.seg(0xE1, b"Exif\0\0" + data, "APP1 Exif", tiff_nodes(ew))
        for k, v in ew.exif.items():
            out["exif"][f"{k} (image {number})"] = v
    if im.xmp is not None:
        xat = jw.data_at() + 29
        jw.seg(0xE1, b"http://ns.adobe.com/xap/1.0/\0" + im.xmp, "APP1 XMP")
        out["xmp"] = {"text": im.xmp.decode("utf-8"), "start": xat, "end": xat + len(im.xmp)}
    jpeg_frame(jw, im.w, im.h)
    if im.sos_eoi:
        # The SOS segment's last two bytes are the image's last, FF D9: the SOS node ends where the
        # EOI's starts
        body = bytes([3]) + b"".join(bytes([k + 1, 0]) for k in range(3)) + b"\x00\x3F\x00" + b"\xFF\xD9"
        at = len(jw.b)
        jw.b += b"\xFF\xDA" + struct.pack(">H", len(body) + 2) + body
        jw.nodes.append(node("SOS", at, len(jw.b) - 2 - at))
        jw.nodes.append(node("EOI", len(jw.b) - 2, 2))
    else:
        jpeg_scan(jw, scan_data(60 + 10 * number, number))
    out["nodes"] = jw.nodes
    return bytes(jw.b), out


def mp_file(images, le=True, bad=None, tail=b"", phys=None, pad=None, first_thumb=False):
    """A file of `images` (MpImage, the primary first). `phys`: the other images' numbers in the
    file's order (2, 3... by default); `pad`: {number: bytes written before that image}.
    `bad`: "outside" (image 3's offset past the file), "notSoi" (image 2's offset a byte late),
    "overlap" (image 3's offset inside image 2), "count" (NumberOfImages above the entries),
    "countHuge" (above what the segment holds), "first" (the first image's size a byte long),
    "firstRel" (the first entry's offset 4), "zero" (image 3's size 0), "noEoi" (image 2's last
    two bytes not EOI), "inMpf" (image 2's offset inside the MPF segment), "cut" (the file cut in
    the middle of its last image).
    Returns the bytes, the record (full for a good file) and the layout"""
    rec = Rec("jpeg", "image/jpeg")
    n = len(images)
    phys = phys or list(range(2, n + 1))
    pad = pad or {}

    def first(entries):
        jw = JpegWriter()
        base = jw.data_at() + 6
        ew = TiffWriter(le=le, base=base)
        chain = [Ifd("IFD0", "main", [E(271, 2, a("BinEye Optics")), E(272, 2, a("MPF 233"))])]
        if first_thumb:
            thumb = tiny_jpeg(16, 12, 5)
            ew.extras["thumb"] = thumb
            chain.append(thumb_ifd1(thumb))
        exif_data = ew.expect(chain)
        jw.seg(0xE1, b"Exif\0\0" + exif_data, "APP1 Exif", tiff_nodes(ew))
        count = n + 2 if bad == "count" else 100000 if bad == "countHuge" else n
        en = E(0xB002, 7, entries)
        index = Ifd("MPIndex", "mpf", [E(0xB000, 7, b"0100"), E(0xB001, 4, [count]), en], label="MP Index IFD")
        tw, header, eat = mpf_segment(jw, le, [index, attr_ifd("MPAttribute", 1, [])],
                                      (en, [im.typ for im in images]))
        sampling = jpeg_frame(jw, 640, 480)
        jpeg_scan(jw, scan_data(200, 11))
        return bytes(jw.b), jw, ew, tw, header, eat, sampling

    e = "<" if le else ">"
    placeholder = bytes(16 * n)
    b0, *_ = first(placeholder)
    header = first(placeholder)[4]
    made, others = {}, {}
    at = len(b0)
    for k in phys:
        ob, out = mp_other(images[k - 1], k, le)
        if bad == "noEoi" and k == 2:
            ob = ob[:-2] + b"\0\0"
        made[k] = (ob, out)
        at += len(pad.get(k, b""))
        others[k] = (at, len(ob))
        at += len(ob)
    stated = [(0, len(b0))] + [(others[k][0] - header, others[k][1]) for k in range(2, n + 1)]
    if bad == "outside":
        stated[2] = (at + 1000 - header, stated[2][1])
    if bad == "notSoi":
        stated[1] = (stated[1][0] + 1, stated[1][1] - 1)
    if bad == "overlap":
        stated[2] = (stated[1][0] + 2, stated[2][1])
    if bad == "first":
        stated[0] = (0, len(b0) + 1)
    if bad == "firstRel":
        stated[0] = (4, len(b0))
    if bad == "zero":
        stated[2] = (stated[2][0], 0)
    if bad == "inMpf":
        stated[1] = (8, stated[1][1])
    entries = b""
    for im, (rel, size) in zip(images, stated):
        entries += struct.pack(e + "IIIHH", im.flags | im.typ, size, rel, *im.dep)
    b0, jw, ew, tw, header, eat, sampling = first(entries)
    data = bytearray(b0)
    rec.add_tiff(ew)
    rec.structure = list(jw.nodes)
    mpf_at = next(x for x in rec.structure if x["name"] == "APP2 MPF")
    mpf = {"version": "0100", "byteOrder": "little-endian" if le else "big-endian", "start": header,
           "end": mpf_at["offset"] + mpf_at["size"]}
    mpf["count"] = n + 2 if bad == "count" else 100000 if bad == "countHuge" else n
    mpf.update(tw.exif)
    pictures = []
    mpf_images = []
    for k, (im, (rel, size)) in enumerate(zip(images, stated), start=1):
        d = {"index": k, "type": im.typ}
        if im.typ in MP_TYPES:
            d["typeName"] = MP_TYPES[im.typ]
        d.update({"dataFormat": 0, "dataFormatName": "JPEG",
                  "dependentParent": bool(im.flags & MP_PARENT), "dependentChild": bool(im.flags & MP_CHILD),
                  "representative": bool(im.flags & MP_REPRESENTATIVE),
                  "offset": header + rel if k > 1 else 0, "dataOffset": rel, "size": size})
        if any(im.dep):
            d["dependent"] = [x for x in im.dep if x]
        mpf_images.append(d)
    for k in phys:
        im = images[k - 1]
        ob, out = made[k]
        o, size = others[k]
        data += pad.get(k, b"") + ob
        if bad:
            continue
        mpf_images[k - 1].update({"read": True, "width": im.w, "height": im.h})
        if "xmp" in out:
            x = out["xmp"]
            mpf_images[k - 1]["xmp"] = {"text": x["text"], "start": x["start"] + o, "end": x["end"] + o}
        rec.structure.append(node(mp_words("image", k, im.typ), o, size,
                                  shift_nodes(out["nodes"], o)))
        # The nested writers' offsets are their image's own: moved by its place
        for kk, v in out["mpf"].items():
            mpf[kk] = shift_entries(v, o)
        for kk, v in out["exif"].items():
            rec.exif[kk] = shift_entries(v, o)
        pictures.append({"kind": "mpf", "source": "jpeg:MPF", "mime": "image/jpeg", "offset": o, "size": size})
    data += tail
    if bad == "cut":
        o, size = others[phys[-1]]
        del data[o + size // 2:]
    mpf["images"] = mpf_images
    rec.r["mpf"] = mpf
    rec.pictures += pictures
    rec.details.update({"process": "baseline sequential, Huffman", "components": 3, "sampling": sampling})
    rec.r.update({"width": 640, "height": 480, "bitDepth": 8})
    info = {"header": header, "first": len(b0), "others": others, "stated": stated, "entries": eat}
    return bytes(data), rec, info


def shift_entries(entries, delta):
    out = []
    for d in entries:
        d = dict(d)
        d["range"] = {"start": d["range"]["start"] + delta, "end": d["range"]["end"] + delta}
        out.append(d)
    return out



def mp_three(le):
    return [MpImage(0x030000, MP_PARENT | MP_REPRESENTATIVE, (2, 0), w=640, h=480),
            MpImage(0x010001, MP_CHILD, exif=True, w=160, h=120),
            MpImage(0x020002, 0, attrs=[E(0xB204, 4, [1]), E(0xB205, 10, [(-5, 10)]),
                                        E(0xB206, 5, [(65, 1000)])], w=640, h=480)]


def mp_two():
    return [MpImage(0x030000, MP_PARENT | MP_REPRESENTATIVE, (2, 0)),
            MpImage(0x010002, MP_CHILD, w=320, h=180)]


def mp_gain_map():
    props = [("hdrgm", "http://ns.adobe.com/hdr-gain-map/1.0/", "Version", "attr", "1.0"),
             ("hdrgm", "http://ns.adobe.com/hdr-gain-map/1.0/", "GainMapMax", "attr", "2.5")]
    xmp = xmp_packet(props).encode("utf-8")
    return [MpImage(0x030000, MP_REPRESENTATIVE, w=640, h=480),
            MpImage(0x050000, 0, xmp=xmp, w=320, h=240)]


def warned(*ws):
    return {"format": "jpeg", "warnings": [{"code": c, "offset": o} for c, o in ws]}


def mpf_cases():
    cs = []
    d, r, _ = mp_file(mp_two(), le=True)
    cs.append(ok_case("JPEG MPF: 2 images, little-endian, a large thumbnail", d, r))
    d, r, _ = mp_file(mp_three(False), le=False)
    cs.append(ok_case("JPEG MPF: 3 images, big-endian, a large thumbnail with Exif, a disparity image", d, r))
    d, r, _ = mp_file(mp_three(True), le=True)
    cs.append(ok_case("JPEG MPF: 3 images, little-endian, a large thumbnail with Exif, a disparity image", d, r))
    d, r, _ = mp_file(mp_gain_map(), le=True)
    cs.append(ok_case("JPEG MPF: a gain-map-like second image with its XMP", d, r))
    # The other images in the file in another order than the index's, one of type 0 (undefined)
    imgs = mp_three(True)
    imgs[2] = MpImage(0x000000, 0, w=32, h=32)
    d, r, _ = mp_file(imgs, le=True, phys=[3, 2])
    cs.append(ok_case("JPEG MPF: entries out of order in the file, an undefined type", d, r))
    # An Exif thumbnail in the primary and in image 2: only the primary's is a picture of the file
    imgs = mp_two()
    imgs[1] = MpImage(0x010001, MP_CHILD, exif=True, thumb=True, w=160, h=120)
    d, r, _ = mp_file(imgs, le=True, first_thumb=True)
    cs.append(ok_case("JPEG MPF: image 2's Exif thumbnail is a node of it, not a picture", d, r))
    # Image 2's own MPF segment holds NumberOfImages and MPEntry: attributes, never an index
    imgs = mp_two()
    imgs[1] = MpImage(0x010001, MP_CHILD, attrs=[E(0xB001, 4, [2]), E(0xB002, 7, bytes(32))], w=160, h=120)
    d, r, _ = mp_file(imgs, le=False)
    cs.append(ok_case("JPEG MPF: image 2's own MPF segment with an index's tags, read as attributes", d, r))
    # Image 2's SOS segment runs to its stated end, its last two bytes FF D9
    imgs = mp_two()
    imgs[1] = MpImage(0x010001, MP_CHILD, sos_eoi=True, w=160, h=120)
    d, r, _ = mp_file(imgs, le=True)
    cs.append(ok_case("JPEG MPF: image 2's SOS ends at its stated end, on FF D9", d, r))
    # Bad ones: their warnings
    tail = b"APPENDED " * 12
    d, r, info = mp_file(mp_three(True), le=True, tail=tail)
    cs.append(subset_case("JPEG MPF: bytes after the last image", d, warned(("trailing", len(d) - len(tail)))))
    d, r, info = mp_file(mp_three(False), le=False, bad="outside")
    img2_end = sum(info["others"][2])
    cs.append(subset_case("JPEG MPF: an image's offset past the file", d, warned(
        ("mpfOutside", info["header"] + info["stated"][2][0]), ("trailing", img2_end))))
    d, r, info = mp_file(mp_two(), le=True, bad="cut")
    cs.append(subset_case("JPEG MPF: the file cut inside image 2", d, warned(
        ("mpfOutside", info["others"][2][0]))))
    d, r, info = mp_file(mp_three(True), le=True, bad="notSoi")
    cs.append(subset_case("JPEG MPF: an image not starting with FF D8", d, warned(
        ("mpfGap", info["first"]), ("mpfNotSoi", info["header"] + info["stated"][1][0]))))
    d, r, info = mp_file(mp_two(), le=True, bad="notSoi", tail=tail)
    cs.append(subset_case("JPEG MPF: an image not starting with FF D8, then bytes after it", d, warned(
        ("mpfGap", info["first"]), ("mpfNotSoi", info["header"] + info["stated"][1][0]),
        ("trailing", len(d) - len(tail)))))
    d, r, info = mp_file(mp_three(True), le=True, bad="overlap")
    o3 = info["header"] + info["stated"][2][0]
    claimed = max(sum(info["others"][2]), o3 + info["stated"][2][1])
    assert claimed < len(d)
    cs.append(subset_case("JPEG MPF: overlapping images", d, warned(("mpfOverlap", o3), ("trailing", claimed))))
    d, r, info = mp_file(mp_three(True), le=True, bad="count")
    cs.append(subset_case("JPEG MPF: a count larger than the entries", d,
                          {"format": "jpeg", "mpf": {"count": 5},
                           "warnings": [{"code": "mpfEntries", "offset": info["entries"]}]}))
    d, r, info = mp_file(mp_three(False), le=False, bad="countHuge")
    cs.append(subset_case("JPEG MPF: a count above what the segment holds", d,
                          {"format": "jpeg", "mpf": {"count": 100000},
                           "warnings": [{"code": "mpfCount", "offset": info["header"]}]}))
    d, r, info = mp_file(mp_two(), le=True, bad="first")
    cs.append(subset_case("JPEG MPF: no EOI at the first image's stated end", d,
                          warned(("mpfFirst", info["header"]))))
    d, r, info = mp_file(mp_two(), le=False, bad="firstRel")
    cs.append(subset_case("JPEG MPF: the first entry's offset isn't 0", d, warned(("mpfIndex", info["entries"]))))
    d, r, info = mp_file(mp_three(True), le=True, bad="zero")
    o3 = info["others"][3][0]
    cs.append(subset_case("JPEG MPF: an entry of size 0", d, warned(("mpfNotSoi", o3), ("trailing", o3))))
    d, r, info = mp_file(mp_three(False), le=False, pad={3: b"GAP " * 10})
    cs.append(subset_case("JPEG MPF: bytes between two images", d, warned(("mpfGap", sum(info["others"][2])))))
    d, r, info = mp_file(mp_three(True), le=True, bad="noEoi")
    cs.append(subset_case("JPEG MPF: an image not ending with EOI", d,
                          warned(("mpfNoEoi", sum(info["others"][2]) - 2))))
    d, r, info = mp_file(mp_three(True), le=True, bad="inMpf")
    o2 = info["header"] + 8
    claimed = max(info["first"], o2 + info["stated"][1][1])
    ws = [("mpfOverlap", o2)]
    if info["others"][3][0] > claimed:
        ws.append(("mpfGap", claimed))
    cs.append(subset_case("JPEG MPF: an entry pointing into the MPF segment", d, warned(*ws)))
    return cs


# ---- audio ----------------------------------------------------------------------------------------
# Writers of MP3 (ID3v2.2 to 2.4, ID3v1, APEv2, MPEG audio frames, Xing, Info, VBRI, LAME's tag),
# FLAC, Ogg (Vorbis, Opus, FLAC), WAV (RF64 too; and Python's own `wave`), AIFF and AIFF-C, and M4A,
# each working out the record from what it wrote, by the specifications.

import base64
import wave
import io


def ratio(num, den):
    r = {"num": num, "den": den}
    d = exact_decimal(num, den)
    if d is not None:
        r["decimal"] = d
    return r


def rate_value(num, den):
    f = fractions.Fraction(num, den)
    # a computed rate, reduced (a stated duration keeps its own terms)
    return f.numerator if f.denominator == 1 else ratio(f.numerator, f.denominator)


# ID3v2's APIC picture types (FLAC's PICTURE uses the same), and ID3v2.3's appendix A genres
PICTURE_TYPES = [
    "Other", "32x32 pixels file icon (PNG only)", "Other file icon", "Cover (front)",
    "Cover (back)", "Leaflet page", "Media (e.g. label side of CD)",
    "Lead artist/lead performer/soloist", "Artist/performer", "Conductor", "Band/Orchestra",
    "Composer", "Lyricist/text writer", "Recording Location", "During recording",
    "During performance", "Movie/video screen capture", "A bright coloured fish", "Illustration",
    "Band/artist logotype", "Publisher/Studio logotype"]
GENRES = (
    "Blues|Classic Rock|Country|Dance|Disco|Funk|Grunge|Hip-Hop|Jazz|Metal|New Age|Oldies|Other|"
    "Pop|R&B|Rap|Reggae|Rock|Techno|Industrial|Alternative|Ska|Death Metal|Pranks|Soundtrack|"
    "Euro-Techno|Ambient|Trip-Hop|Vocal|Jazz+Funk|Fusion|Trance|Classical|Instrumental|Acid|House|"
    "Game|Sound Clip|Gospel|Noise|AlternRock|Bass|Soul|Punk|Space|Meditative|Instrumental Pop|"
    "Instrumental Rock|Ethnic|Gothic|Darkwave|Techno-Industrial|Electronic|Pop-Folk|Eurodance|"
    "Dream|Southern Rock|Comedy|Cult|Gangsta|Top 40|Christian Rap|Pop/Funk|Jungle|"
    "Native American|Cabaret|New Wave|Psychadelic|Rave|Showtunes|Trailer|Lo-Fi|Tribal|Acid Punk|"
    "Acid Jazz|Polka|Retro|Musical|Rock & Roll|Hard Rock|Folk|Folk-Rock|National Folk|Swing|"
    "Fast Fusion|Bebob|Latin|Revival|Celtic|Bluegrass|Avantgarde|Gothic Rock|Progressive Rock|"
    "Psychedelic Rock|Symphonic Rock|Slow Rock|Big Band|Chorus|Easy Listening|Acoustic|Humour|"
    "Speech|Chanson|Opera|Chamber Music|Sonata|Symphony|Booty Bass|Primus|Porn Groove|Satire|"
    "Slow Jam|Club|Tango|Samba|Folklore|Ballad|Power Ballad|Rhythmic Soul|Freestyle|Duet|"
    "Punk Rock|Drum Solo|A capella|Euro-House|Dance Hall").split("|")
assert len(GENRES) == 126


class ARec:
    """An audio file's record, gathered as the writers make it"""

    def __init__(self, word, mime):
        self.r = {"format": word, "mime": mime}
        self.word = word
        self.details = {}
        self.tags = {}
        self.streams = []
        self.chapters = []
        self.pictures = []
        self.pic_bytes = []
        self.structure = []
        self.warnings = []

    def tag(self, src, name, value):
        self.tags.setdefault(src, {}).setdefault(name, value)

    def join(self, src, name, value):
        d = self.tags.setdefault(src, {})
        d[name] = d[name] + "; " + value if name in d else value

    def member(self, src, name, value):
        self.tags.setdefault(src, {})[name] = value

    def duration(self, num, den, frm):
        if "duration" not in self.r:
            self.r["duration"] = ratio(num, den)
            self.r["durationFrom"] = frm

    def picture(self, source, mime, offset, size, data, ptype=None, desc=None, dims=None,
                decoded=None, decoded_bytes=None):
        p = {"kind": "picture", "source": source, "offset": offset, "size": size}
        if mime:
            p["mime"] = mime
        if ptype is not None:
            p["type"] = ptype
            if ptype < len(PICTURE_TYPES):
                p["typeName"] = PICTURE_TYPES[ptype]
        if desc is not None:
            p["description"] = desc
        if dims:
            p["width"], p["height"], p["depth"], p["colors"] = dims
        if decoded:
            p["decoded"] = decoded
            p["decodedSize"] = len(decoded_bytes)
        self.pictures.append(p)
        self.pic_bytes.append(decoded_bytes if decoded else data)

    def done(self):
        r = dict(self.r)
        if self.streams:
            r["streams"] = self.streams
        if self.details:
            r[self.word] = self.details
        if self.tags:
            r["tags"] = self.tags
        if self.chapters:
            r["chapters"] = self.chapters
        if self.pictures:
            r["pictures"] = self.pictures
        r["structure"] = self.structure
        if self.warnings:
            r["warnings"] = self.warnings
        return r


# ---- ID3v2 ------------------------------------------------------------------------------------

def syncsafe(n):
    return bytes([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127])


ENCODINGS = ["ISO-8859-1", "UTF-16", "UTF-16BE", "UTF-8"]

# The code page encoding 0's text and ID3v1's fields are written in (Python's codec name),
# None for ISO-8859-1 as the specifications say
LEGACY = [None]


def enc_text(enc, s):
    if enc == 0:
        return s.encode(LEGACY[0] or "latin-1")
    if enc == 1:
        return b"\xff\xfe" + s.encode("utf-16-le")
    if enc == 2:
        return s.encode("utf-16-be")
    return s.encode("utf-8")


def term(enc):
    return b"\0\0" if enc in (1, 2) else b"\0"


class Fr:
    """An ID3v2 frame: its id, its data (as decoded), and what the record says of it (`fields`,
    beside id, offset, size, flags), its common name, picture, chapter. `flags` the frame's flags;
    `zlib`: compressed (2.3: with its 4-byte size; 2.4: with a data length indicator); `unsync24`:
    2.4's frame unsynchronisation"""

    def __init__(self, fid, data, fields, common=None, flags=0, zlib_=False, unsync24=False,
                 pic=None, chapter=None, sub=None):
        self.id, self.data, self.fields, self.common = fid, data, fields, common
        self.flags, self.zlib, self.unsync24, self.pic, self.chapter = flags, zlib_, unsync24, pic, chapter
        self.sub = sub  # CHAP's and CTOC's frames


def text_frame(fid, enc, values, common=None, v=3):
    data = bytes([enc]) + term(enc).join(enc_text(enc, x) for x in values)
    return Fr(fid, data, {"encoding": ENCODINGS[enc], "values": values if v == 4 else values[:1]},
              common=(common, "; ".join(values) if v == 4 else values[0]) if common else None)


def comm_frame(fid, enc, lang, desc, text, common=None):
    data = bytes([enc]) + lang.encode() + enc_text(enc, desc) + term(enc) + enc_text(enc, text)
    return Fr(fid, data, {"encoding": ENCODINGS[enc], "language": lang, "description": desc, "text": text},
              common=(common, text) if common else None)


def apic_frame(enc, mime, ptype, desc, img, v=3):
    if v == 2:
        head = bytes([enc]) + mime.encode()  # 2.2's image format: 3 characters
    else:
        head = bytes([enc]) + mime.encode() + b"\0"
    head += bytes([ptype]) + enc_text(enc, desc) + term(enc)
    f = {"encoding": ENCODINGS[enc], "pictureType": ptype, "description": desc, "dataSize": len(img)}
    if v == 2:
        f["imageFormat"] = mime
    else:
        f["mime"] = mime
    real_mime = {"JPG": "image/jpeg", "PNG": "image/png"}.get(mime, "") if v == 2 else mime
    return Fr("PIC" if v == 2 else "APIC", head + img, f,
              pic={"mime": real_mime, "type": ptype, "desc": desc, "img": img, "at": len(head)})


class Id3Writer:
    """An ID3v2 tag whose first byte is at `base` in the file; the record's parts it makes"""

    def __init__(self, version, frames, base=0, padding=0, unsync=False, extended=None,
                 footer=False, source="id3v2", experimental=False, declared=None):
        self.v, self.frames, self.base, self.padding = version, frames, base, padding
        self.unsync, self.extended, self.footer, self.source = unsync, extended, footer, source
        self.experimental, self.declared = experimental, declared

    def frame_bytes(self, f):
        data = f.data
        extra = b""
        flags = f.flags
        if self.v == 3 and f.zlib:
            extra = struct.pack(">I", len(data))
            data = zlib.compress(data)
            flags |= 0x0080
        if self.v == 4:
            if f.zlib:
                flags |= 0x0008 | 0x0001
            if f.unsync24:
                flags |= 0x0002 | 0x0001
            raw_len = len(data)
            if f.zlib:
                data = zlib.compress(data)
            if f.unsync24:
                data = unsync_raw(data)
            if flags & 1:
                extra = syncsafe(raw_len)
        body = extra + data
        if self.v == 2:
            return f.id.encode() + struct.pack(">I", len(body))[1:] + body, flags
        size = syncsafe(len(body)) if self.v == 4 else struct.pack(">I", len(body))
        return f.id.encode() + size + struct.pack(">H", flags) + body, flags

    def build(self, rec, frame_list=None, depth=0, body_base=0, top=True):
        """The frames' bytes (as the tag holds them before 2.3's unsynchronisation) and their
        expected items; `body_base` the frames' first byte's position in the tag's body"""
        out = bytearray()
        items = []
        laid = []
        for f in (frame_list if frame_list is not None else self.frames):
            if f.sub is not None:
                sub_head = f.data
                sub_bytes, sub_items, sub_laid = None, None, None
                # the sub-frames' positions come after the frame's own fields and its header
                f._sub = True
            fb, flags = self.frame_bytes_with_sub(f, rec, body_base + len(out))
            laid.append((f, body_base + len(out), len(fb), flags))
            out += fb
        return bytes(out), laid

    def frame_bytes_with_sub(self, f, rec, pos):
        if f.sub is None:
            return self.frame_bytes(f)
        head = 6 if self.v == 2 else 10
        sub, laid = self.build(rec, f.sub, 1, pos + head + len(f.data), False)
        f._sublaid = laid
        full = Fr(f.id, f.data + sub, f.fields, flags=f.flags)
        return self.frame_bytes(full)

    def write(self, rec):
        head_len = 6 if self.v == 2 else 10
        ext = b""
        ext_fields = None
        if self.extended:
            if self.v == 3:
                crc = self.extended.get("crc")
                ext = struct.pack(">IHI", 10 if crc is not None else 6, 0x8000 if crc is not None else 0,
                                  self.padding)
                if crc is not None:
                    ext += struct.pack(">I", crc)
                ext_fields = {"paddingSize": self.padding, "crc": crc is not None, "size": len(ext)}
                if crc is not None:
                    ext_fields["crcValue"] = f"{crc:08X}"
            else:
                restr = self.extended.get("restrictions")
                flags = 0x10 if restr is not None else 0
                body = b"\x01" + bytes([flags]) + (b"\x01" + bytes([restr]) if restr is not None else b"")
                ext = syncsafe(4 + len(body)) + body
                ext_fields = {"update": False, "crc": False, "restrictions": restr is not None, "size": len(ext)}
                if restr is not None:
                    ext_fields["restrictionsValue"] = restr
        frames, laid = self.build(rec, None, 0, len(ext))
        body = ext + frames + b"\0" * self.padding
        # 2.2's and 2.3's unsynchronisation: the whole tag after its header; the map from a body
        # byte to its place in the file
        if self.unsync and self.v < 4:
            enc, pos_map = unsync_map(body)
        else:
            enc, pos_map = body, list(range(len(body) + 1))
        flags = (0x80 if self.unsync else 0) | (0x40 if self.extended else 0) | \
                (0x20 if self.experimental else 0) | (0x10 if self.footer else 0)
        size = len(enc) if self.declared is None else self.declared
        header = b"ID3" + bytes([self.v, 0, flags]) + syncsafe(size)
        data = header + enc + ((b"3DI" + bytes([self.v, 0, flags]) + syncsafe(size)) if self.footer else b"")
        base = self.base
        at = lambda p: base + 10 + pos_map[p]
        end_of = lambda p, n: base + 10 + pos_map[p + n - 1] + 1
        # The record
        hd = {"version": f"2.{self.v}.0", "offset": base, "size": 10 + size + (10 if self.footer else 0),
              "unsynchronisation": self.unsync}
        if self.v == 2:
            hd["compression"] = False
        else:
            hd["extendedHeader"] = bool(self.extended)
            hd["experimental"] = self.experimental
        if self.v == 4:
            hd["footer"] = self.footer
        if ext_fields:
            hd["extended"] = ext_fields
        if self.padding:
            hd["padding"] = self.padding
        children = [node("header", base, 10)]
        if ext:
            children.append(node("extended header", at(0), end_of(0, len(ext)) - at(0)))
        items = self.items(rec, laid, at, end_of, children, 0)
        if self.padding:
            p = len(ext) + len(frames)
            children.append(node("padding", at(p), base + 10 + len(enc) - at(p)))
        if self.footer:
            children.append(node("footer", base + 10 + size, 10))
        rec.member(self.source, "header", hd)
        rec.member(self.source, "frames", items)
        rec.structure.append(node("ID3v2", base, len(data), children))
        return data

    def items(self, rec, laid, at, end_of, children, depth):
        head = 6 if self.v == 2 else 10
        out = []
        for f, pos, n, flags in laid:
            start, end = at(pos), end_of(pos, n)
            if depth == 0:
                children.append(node(f.id, start, end - start))
            it = {"id": f.id, "offset": start, "size": end - start, "range": {"start": start, "end": end}}
            if self.v > 2:
                it["flags"] = flags
            if self.v == 4 and (flags & 1):
                it["dataLength"] = len(f.data) if f.sub is None else None
            decoded = None
            if f.zlib:
                decoded = "zlib"
            elif f.unsync24:
                decoded = "unsync"
            if decoded:
                it["decoded"] = decoded
            it.update(f.fields)
            if f.common and depth == 0:
                rec.tag(self.source, *f.common)
            if f.pic:
                p = f.pic
                data_pos = pos + head + (4 if (self.v == 3 and f.zlib) else 0) + p["at"]
                img = p["img"]
                plain = not decoded and (not (self.unsync and self.v < 4) or
                                         end_of(data_pos, len(img)) - at(data_pos) == len(img))
                src = f"{self.source}:{f.id}"
                if plain:
                    it["dataOffset"] = at(data_pos)
                    rec.picture(src, p["mime"], at(data_pos), len(img), img, p["type"], p["desc"])
                else:
                    it["dataOffset"] = start
                    rec.picture(src, p["mime"], start, end - start, None, p["type"], p["desc"],
                                decoded=decoded or "unsync", decoded_bytes=img)
            if f.sub is not None:
                it["frames"] = self.items(rec, f._sublaid, at, end_of, children, 1)
                if f.chapter:
                    ch = {"source": f"{self.source}:CHAP", "range": {"start": start, "end": end}}
                    ch.update(f.chapter)
                    rec.chapters.append(ch)
            out.append(it)
        return out


def unsync_raw(b):
    out = bytearray()
    for i, x in enumerate(b):
        out.append(x)
        if x == 0xFF and (i + 1 == len(b) or b[i + 1] >= 0xE0 or b[i + 1] == 0):
            out.append(0)
    return bytes(out)


def unsync_map(b):
    """2.3's unsynchronisation of `b`, and each byte's place in the result (one more at the end)"""
    out = bytearray()
    pos = []
    for i, x in enumerate(b):
        pos.append(len(out))
        out.append(x)
        if x == 0xFF and i + 1 < len(b) and (b[i + 1] >= 0xE0 or b[i + 1] == 0):
            out.append(0)
    pos.append(len(out))
    return bytes(out), pos


def chap_frame(eid, start, end, title, so=None, eo=None):
    data = eid.encode() + b"\0" + struct.pack(">IIII", start, end, 0xFFFFFFFF if so is None else so,
                                              0xFFFFFFFF if eo is None else eo)
    fields = {"elementId": eid, "startTime": start, "endTime": end}
    if so is not None:
        fields["startOffset"] = so
    if eo is not None:
        fields["endOffset"] = eo
    sub = [text_frame("TIT2", 3, [title])]
    return Fr("CHAP", data, fields, sub=sub,
              chapter={"id": eid, "start": start, "end": end, "unit": "ms", "title": title})


def ctoc_frame(eid, children, top=True, ordered=True):
    data = eid.encode() + b"\0" + bytes([(2 if top else 0) | (1 if ordered else 0), len(children)])
    data += b"".join(c.encode() + b"\0" for c in children)
    return Fr("CTOC", data, {"elementId": eid, "topLevel": top, "ordered": ordered, "children": children},
              sub=[])


# ---- MPEG audio frames ------------------------------------------------------------------------

MPEG_RATES = {1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 25: [11025, 12000, 8000]}
MPEG_KBPS = {(1, 1): [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
             (1, 2): [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
             (1, 3): [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
             (2, 1): [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
             (2, 2): [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]}


def mpeg(version=1, layer=3, kbps=128, rate=44100, pad=0, mode=1, crc=False, copyright_=False,
         original=True, emphasis=0, mode_ext=2):
    """A frame header's 4 bytes, its size, its samples"""
    vbits = {1: 3, 2: 2, 25: 0}[version]
    table = MPEG_KBPS[(1, layer)] if version == 1 else MPEG_KBPS[(2, 1 if layer == 1 else 2)]
    bi = table.index(kbps)
    si = MPEG_RATES[version].index(rate)
    h = (0x7FF << 21) | (vbits << 19) | ((4 - layer) << 17) | ((0 if crc else 1) << 16) | (bi << 12) | \
        (si << 10) | (pad << 9) | (mode << 6) | (mode_ext << 4) | (int(copyright_) << 3) | \
        (int(original) << 2) | emphasis
    samples = 384 if layer == 1 else (576 if layer == 3 and version != 1 else 1152)
    if layer == 1:
        size = (12 * kbps * 1000 // rate + pad) * 4
    else:
        size = samples // 8 * kbps * 1000 // rate + pad
    return struct.pack(">I", h), size, samples


def crc16_arc(b):
    crc = 0
    for x in b:
        crc ^= x
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return crc


EMPHASIS = ["none", "50/15 ms", "reserved", "CCIT J.17"]
MODES = ["stereo", "joint stereo", "dual channel", "single channel"]


def mp3_details(version, layer, start, size, mode, crc, pad, copyright_, original, emphasis, mode_ext):
    d = {"version": {1: "1", 2: "2", 25: "2.5"}[version], "layer": layer, "firstFrame": start,
         "frameSize": size, "channelMode": MODES[mode], "crc": crc, "padding": bool(pad),
         "private": False, "copyright": copyright_, "original": original, "emphasis": EMPHASIS[emphasis]}
    if mode == 1:
        d["modeExtension"] = mode_ext
    return d


def mp3_file(rec, head_tag=b"", frames=20, version=1, layer=3, kbps=128, rate=44100, mode=1,
             tag_kind=None, lame=None, vbr_kbps=None, tail=b"", lose_sync_at=None, cut_last=False):
    """MPEG audio frames after `head_tag`: CBR at `kbps`, or VBR over `vbr_kbps`; `tag_kind`
    "Xing", "Info" or "VBRI" in the first frame; `lame`: a LAME tag after Xing/Info. Their
    record's stream, details, duration and the frames' structure node"""
    start = len(head_tag)
    out = bytearray(head_tag)
    h, size, spf = mpeg(version, layer, kbps, rate, mode=mode)
    side = (17 if mode == 3 else 32) if version == 1 else (9 if mode == 3 else 17)
    rates = vbr_kbps or [kbps]
    first = bytearray(size)
    first[0:4] = h
    d = mp3_details(version, layer, start, size, mode, False, 0, False, True, 0, 2)
    stream = {"kind": "audio", "codec": f"MPEG-{ {1: '1', 2: '2', 25: '2.5'}[version] } Layer {'I' * layer if layer < 3 else 'III'}".replace("  ", " "),
              "codecName": {1: "MP1", 2: "MP2", 3: "MP3"}[layer], "sampleRate": rate,
              "channels": 1 if mode == 3 else 2, "range": {"start": start, "end": start + size}}
    stream["codec"] = ("MPEG-1" if version == 1 else "MPEG-2" if version == 2 else "MPEG-2.5") + \
        " Layer " + {1: "I", 2: "II", 3: "III"}[layer]
    audio_frames = frames
    kids = []
    if tag_kind in ("Xing", "Info"):
        xa = 4 + side
        total_bytes = size + sum(mpeg(version, layer, rates[i % len(rates)], rate, mode=mode)[1] for i in range(frames))
        flags = 1 | 2 | 4 | 8
        x = tag_kind.encode() + struct.pack(">III", flags, frames, total_bytes) + bytes(range(100)) + struct.pack(">I", 57)
        first[xa:xa + len(x)] = x
        d["xing"] = {"tag": tag_kind, "offset": start + xa, "flags": flags, "frames": frames,
                     "bytes": total_bytes, "toc": True, "quality": 57}
        nodes = [node(tag_kind, start + xa, len(x))]
        if lame:
            la = xa + len(x)
            enc = lame["encoder"].encode().ljust(9, b"\0")
            t = bytearray(36)
            t[0:9] = enc
            t[9] = (lame["revision"] << 4) | lame["vbr"]
            t[10] = lame["lowpass"] // 100
            t[11:15] = struct.pack(">I", lame["peak"])
            t[15:17] = struct.pack(">H", lame["radio"])
            t[17:19] = struct.pack(">H", lame["audiophile"])
            t[19] = 0x30 | 4
            t[20] = 128
            t[21:24] = bytes([lame["delay"] >> 4, ((lame["delay"] & 15) << 4) | (lame["padding"] >> 8), lame["padding"] & 255])
            t[24] = 0x45
            t[25] = 0xFE
            t[26:28] = struct.pack(">H", (2 << 11) | 1000)
            t[28:32] = struct.pack(">I", lame["length"])
            t[32:34] = b"\xab\xcd"
            first[la:la + 34] = t[:34]
            crc = crc16_arc(bytes(first[:la + 34]))
            if lame.get("bad_crc"):
                crc ^= 0x5555
            t[34:36] = struct.pack(">H", crc)
            first[la:la + 36] = t

            def rg(v):
                adj = v & 0x1FF
                return {"name": (v >> 13) & 7, "originator": (v >> 10) & 7, "adjustment": -adj if v & 0x200 else adj}
            d["lame"] = {"encoder": lame["encoder"], "offset": start + la, "revision": lame["revision"],
                         "vbrMethod": lame["vbr"], "lowpass": lame["lowpass"], "peak": lame["peak"],
                         "radioReplayGain": rg(lame["radio"]), "audiophileReplayGain": rg(lame["audiophile"]),
                         "encodingFlags": 3, "athType": 4, "bitrate": 128,
                         "encoderDelay": lame["delay"], "encoderPadding": lame["padding"],
                         "noiseShaping": 1, "stereoMode": 1, "unwise": False, "sourceRate": 1,
                         "mp3Gain": -2, "surround": 2, "preset": 1000, "musicLength": lame["length"],
                         "musicCrc": "ABCD", "tagCrc": f"{crc:04X}", "tagCrcValid": not lame.get("bad_crc")}
            nodes.append(node("LAME", start + la, 36))
            stream["encoder"] = lame["encoder"]
            if lame.get("bad_crc"):
                rec.warnings.append({"code": "lameCrc", "offset": start + la + 34,
                                     "text": f"The LAME tag's CRC at {start + la + 34} isn't the CRC of the frame's first {la + 34} bytes"})
        samples = frames * spf
        rec.duration(samples, rate, "xing")
        d["frames"] = frames
        if tag_kind == "Info":
            stream["bitrate"] = kbps * 1000
        else:
            stream["bitrate"] = rate_value(total_bytes * 8 * rate, frames * spf)
        kids = nodes
    elif tag_kind == "VBRI":
        total_bytes = size + sum(mpeg(version, layer, rates[i % len(rates)], rate, mode=mode)[1] for i in range(frames))
        v = b"VBRI" + struct.pack(">HHHIIHHHH", 1, 576, 75, total_bytes, frames, 2, 1, 2, 10) + b"\x00\x10\x00\x20"
        first[36:36 + len(v)] = v
        d["vbri"] = {"offset": start + 36, "version": 1, "delay": 576, "quality": 75, "bytes": total_bytes,
                     "frames": frames, "tocEntries": 2, "tocScale": 1, "tocEntrySize": 2, "tocFramesPerEntry": 10}
        kids = [node("VBRI", start + 36, 26 + 4)]
        rec.duration(frames * spf, rate, "vbri")
        d["frames"] = frames
        stream["bitrate"] = rate_value(total_bytes * 8 * rate, frames * spf)
    else:
        audio_frames = frames - 1
    out += first
    walked = 1
    sizes = [size]
    for i in range(audio_frames):
        k = rates[(i + (1 if not tag_kind else 0)) % len(rates)]
        hh, sz, _ = mpeg(version, layer, k, rate, mode=mode)
        if lose_sync_at is not None and i == lose_sync_at:
            lost = len(out)
            out += b"\x00\x11\x22\x33" * 50
            hh2, sz2, _ = mpeg(version, layer, kbps, rate, mode=mode)
            for _ in range(3):
                out += hh2 + bytes(sz2 - 4)
            rec.warnings.append({"code": "sync", "offset": lost})
            break
        frame = hh + bytes((j * 7 + i) & 0xFF if j > 40 else 0 for j in range(sz - 4))
        out += frame
        walked += 1
        sizes.append(sz)
    if cut_last:
        cut_at = len(out) - sizes[-1]
        del out[len(out) - sizes[-1] // 2:]
        rec.warnings.append({"code": "frameCut", "offset": cut_at})
    audio_end = len(out)
    if not tag_kind:
        if lose_sync_at is None and not cut_last:
            d["frames"] = walked
            rec.duration(walked * spf, rate, "frames")
            br = [kbps] + [rates[(i + 1) % len(rates)] for i in range(audio_frames)]
            if len(set(br)) == 1:
                stream["bitrate"] = kbps * 1000
            else:
                stream["bitrate"] = rate_value(sum(sizes) * 8 * rate, walked * spf)
        else:
            d["frames"] = walked - (1 if cut_last else 0)
    d["audioStart"] = start
    d["audioEnd"] = audio_end
    rec.details.update(d)
    rec.structure.append(node("MPEG audio frames", start, audio_end - start, kids))
    rec.streams.append(stream)
    return out


def id3v1(rec, at, title, artist, album, year, comment, track, genre):
    cp = LEGACY[0] or "latin-1"
    t = b"TAG" + title.encode(cp).ljust(30, b"\0") + artist.encode(cp).ljust(30, b"\0") + \
        album.encode(cp).ljust(30, b"\0") + year.encode().ljust(4, b"\0")
    if track is not None:
        t += comment.encode(cp).ljust(28, b"\0") + b"\0" + bytes([track])
    else:
        t += comment.encode(cp).ljust(30, b"\0")
    t += bytes([genre])
    fields = []

    def f(name, off, n, value):
        fields.append({"name": name, "offset": at + off, "size": n, "value": value,
                       "range": {"start": at + off, "end": at + off + n}})
    f("title", 3, 30, title)
    f("artist", 33, 30, artist)
    f("album", 63, 30, album)
    f("year", 93, 4, year)
    f("comment", 97, 28 if track is not None else 30, comment)
    src = "id3v1"
    for k, v in (("title", title), ("artist", artist), ("album", album), ("date", year), ("comment", comment)):
        if v:
            rec.tag(src, k, v)
    if track is not None:
        f("track", 126, 1, track)
        rec.tag(src, "track", track)
    g = {"name": "genre", "offset": at + 127, "size": 1, "value": genre, "range": {"start": at + 127, "end": at + 128}}
    if genre < len(GENRES):
        g["genreName"] = GENRES[genre]
        rec.tag(src, "genre", GENRES[genre])
    fields.append(g)
    rec.member(src, "fields", fields)
    rec.member(src, "header", {"version": "1.1" if track is not None else "1.0", "offset": at, "size": 128})
    rec.structure.append(node("ID3v1", at, 128))
    return t


def ape_tag(rec, at, items, header=True):
    """APEv2 at `at`: items (key, values or bytes, type)"""
    body = bytearray()
    out_items = []
    nodes = []
    first = at + (32 if header else 0)
    common = {"title": "title", "artist": "artist", "album": "album", "year": "date", "track": "track",
              "genre": "genre", "comment": "comment", "composer": "composer", "copyright": "copyright"}
    for key, value, typ in items:
        v = b"\0".join(x.encode() for x in value) if typ == 0 else value
        ia = first + len(body)
        it = struct.pack("<II", len(v), typ << 1) + key.encode() + b"\0" + v
        body += it
        o = {"key": key, "offset": ia, "size": len(it), "type": ["text", "binary", "locator", "reserved"][typ],
             "range": {"start": ia, "end": ia + len(it)}}
        if typ == 0:
            o["values"] = list(value)
            if key.lower() in common:
                for x in value:
                    if x:
                        rec.join("ape", common[key.lower()], x)
        else:
            o["dataOffset"] = ia + 8 + len(key) + 1
            o["dataSize"] = len(v)
        out_items.append(o)
        nodes.append(node(key, ia, len(it)))
    size = len(body) + 32
    flags = (1 << 31) if header else 0
    foot = b"APETAGEX" + struct.pack("<IIII", 2000, size, len(items), flags | (1 << 30 if header else 0) * 0) + bytes(8)
    head = b"APETAGEX" + struct.pack("<IIII", 2000, size, len(items), flags | (1 << 29)) + bytes(8) if header else b""
    data = head + bytes(body) + foot
    rec.member("ape", "header", {"version": 2000, "offset": at, "size": len(data), "items": len(items),
                                 "hasHeader": header, "readOnly": False})
    rec.member("ape", "items", out_items)
    children = ([node("header", at, 32)] if header else []) + nodes + [node("footer", at + len(data) - 32, 32)]
    rec.structure.append(node("APEv2", at, len(data), children))
    return data


# A small picture: the vectors' own tiny JPEG, and bytes that unsynchronisation changes
def tiny_picture(seed):
    return tiny_jpeg(4, 4, seed)


def mp3_rich(version=4):
    """MP3: ID3v2 (every kind of frame this reader reads), a Xing header with LAME's tag, and
    ID3v1.1 at the end"""
    rec = ARec("mp3", "audio/mpeg")
    img = tiny_picture(11)
    v = version
    frames = [text_frame("TIT2", 3 if v == 4 else 1, ["A Song", "Its Subtitle"] if v == 4 else ["A Song"], "title", v),
              text_frame("TPE1", 0, ["Ánna Artist"], "artist", v),
              text_frame("TALB", 1, ["The Album ♪"], "album", v),
              text_frame("TPE2", 0, ["The Band"], None, v),
              text_frame("TDRC" if v == 4 else "TYER", 0, ["2026"], "date", v),
              text_frame("TRCK", 0, ["3/12"], "track", v),
              text_frame("TPOS", 0, ["1/2"], "disc", v),
              text_frame("TCOM", 2 if v == 4 else 1, ["A Composer"], "composer", v),
              text_frame("TSSE", 0, ["Our Encoder 1.0"], "encoder", v),
              text_frame("TCOP", 0, ["2026 Us"], "copyright", v),
              text_frame("TLEN", 0, ["999999"], None, v)]
    if v == 4:
        g = text_frame("TCON", 0, ["17", "Synthwave"], None, v)
        g.fields["genres"] = [{"number": 17, "name": "Rock"}, {"text": "Synthwave"}]
        g.common = ("genre", "Rock; Synthwave")
    else:
        g = text_frame("TCON", 0, ["(17)(80)Live"], None, v)
        g.fields["genres"] = [{"number": 17, "name": "Rock"}, {"number": 80, "name": "Folk"}, {"text": "Live"}]
        g.common = ("genre", "Rock; Folk; Live")
    frames.append(g)
    tx = Fr("TXXX", b"\x03" + b"MOOD\0" + b"calm", {"encoding": "UTF-8", "description": "MOOD", "values": ["calm"]})
    frames.append(tx)
    frames.append(comm_frame("COMM", 0, "eng", "iTunNORM", " 0000044E 00000"))
    frames.append(comm_frame("COMM", 1, "eng", "", "A comment, in UTF-16", "comment"))
    frames.append(comm_frame("USLT", 3, "eng", "", "La la la\nla", "lyrics"))
    frames.append(Fr("WOAR", b"https://example.com/artist", {"url": "https://example.com/artist"}))
    frames.append(Fr("WXXX", b"\x00Home\0https://example.com/", {"encoding": "ISO-8859-1", "description": "Home",
                                                                "url": "https://example.com/"}))
    frames.append(Fr("UFID", b"http://musicbrainz.org\0" + bytes(range(16)),
                     {"owner": "http://musicbrainz.org", "identifier": hexu(bytes(range(16)))}))
    frames.append(apic_frame(0, "image/jpeg", 3, "Front", img))
    frames.append(apic_frame(3, "image/png", 4, "Back ✓", b"\x89PNG\r\n\x1a\n" + bytes(20)))
    if v == 4:
        frames.append(text_frame("TOPE", 0, ["Zipped"], None, v))
        frames[-1].zlib = True
    w = Id3Writer(v, frames, padding=64)
    priv_at = None
    tag = bytearray(w.write(rec))
    # PRIV after the fact: its data's offset in the frames list
    out = mp3_file(rec, bytes(tag), frames=8, tag_kind="Xing",
                   lame={"encoder": "LAME3.100", "revision": 1, "vbr": 4, "lowpass": 19500, "peak": 0x007FFFFF,
                         "radio": (1 << 13) | (3 << 10) | 0x205, "audiophile": 0, "delay": 576, "padding": 1234,
                         "length": 54321})
    out += id3v1(rec, len(out), "A Song", "Anna Artist", "The Album", "2026", "v1 comment", 3, 17)
    return bytes(out), rec


def mp3_v23_unsync():
    """ID3v2.3 unsynchronised: a picture whose bytes it changes (decoded), a frame header it
    changes (a size of 0x1FF before flags 0xE0), a frame ending with FF before the padding, an
    extended header with a CRC, a compressed frame; CBR frames walked to the end"""
    rec = ARec("mp3", "audio/mpeg")
    img = tiny_picture(12) + b"\xff\xe2\xff\x00\xff\xff"
    big_text = ["x" * 510]
    t1 = text_frame("TIT1", 0, ["Group"], None, 3)
    t_big = text_frame("TIT3", 0, big_text, None, 3)
    t_big.flags = 0xE000
    t_end = Fr("PRIV", b"owner\0" + b"\x01\x02\xff", {"owner": "owner"})
    frames = [text_frame("TIT2", 0, ["Unsync"], "title", 3), t_big,
              apic_frame(0, "image/jpeg", 3, "", img), t1,
              Fr("TRCK", b"\x00" + b"7", {"encoding": "ISO-8859-1", "values": ["7"]}, common=("track", "7"),
                 zlib_=True),
              t_end]
    w = Id3Writer(3, frames, padding=20, unsync=True, extended={"crc": 0x12345678})
    tag = w.write(rec)
    # PRIV's data offset: after "owner\0" in the frame
    for it in rec.tags["id3v2"]["frames"]:
        if it["id"] == "PRIV":
            it["dataOffset"] = it["offset"] + 10 + 6
            it["dataSize"] = 3
    out = mp3_file(rec, tag, frames=6, kbps=64, rate=48000, mode=3)
    return bytes(out), rec


def mp3_v22():
    rec = ARec("mp3", "audio/mpeg")
    img = tiny_picture(13)
    frames = [text_frame("TT2", 0, ["Old Tag"], "title", 2), text_frame("TP1", 1, ["Someone"], "artist", 2),
              text_frame("TCO", 0, ["(13)"], None, 2), comm_frame("COM", 0, "deu", "", "Kommentar", "comment"),
              apic_frame(0, "JPG", 0, "Pic", img, v=2)]
    frames[2].fields["genres"] = [{"number": 13, "name": "Pop"}]
    frames[2].common = ("genre", "Pop")
    w = Id3Writer(2, frames, padding=0)
    tag = w.write(rec)
    out = mp3_file(rec, tag, frames=5, version=2, layer=3, kbps=64, rate=22050, tag_kind="VBRI")
    return bytes(out), rec


def mp3_chapters_ape():
    """ID3v2.4 with CTOC and two CHAPs, a frame unsynchronised by its own flag, the extended
    header's restrictions; VBR frames walked; APEv2 and ID3v1 at the end; the three disagree"""
    rec = ARec("mp3", "audio/mpeg")
    img = tiny_picture(14) + b"\xff\xf0"
    pic = apic_frame(0, "image/jpeg", 3, "unsynced", img)
    pic.unsync24 = True
    frames = [text_frame("TIT2", 3, ["ID3v2 says this"], "title", 4),
              ctoc_frame("toc", ["ch1", "ch2"]),
              chap_frame("ch1", 0, 60000, "Intro"), chap_frame("ch2", 60000, 120500, "Verse", so=1000),
              pic]
    w = Id3Writer(4, frames, padding=0, extended={"restrictions": 0x45}, footer=True)
    tag = w.write(rec)
    out = mp3_file(rec, tag, frames=9, vbr_kbps=[128, 160, 192])
    out += ape_tag(rec, len(out), [("Title", ["APE says this"], 0), ("Artist", ["A1", "A2"], 0),
                                   ("Cover Art (Front)", b"cover.jpg\0" + bytes(12), 1)])
    out += id3v1(rec, len(out), "ID3v1 says this", "", "", "", "", None, 255)
    return bytes(out), rec

# ---- Vorbis comments and FLAC -------------------------------------------------------------------

VORBIS_COMMON = {"TITLE": "title", "ARTIST": "artist", "ALBUM": "album", "DATE": "date",
                 "TRACKNUMBER": "track", "GENRE": "genre", "DESCRIPTION": "comment",
                 "COPYRIGHT": "copyright"}


def vorbis_body(vendor, comments):
    b = struct.pack("<I", len(vendor.encode())) + vendor.encode() + struct.pack("<I", len(comments))
    for c in comments:
        cb = c if isinstance(c, bytes) else c.encode()
        b += struct.pack("<I", len(cb)) + cb
    return b


def vorbis_expect(rec, src, vendor, comments, at, start=0):
    """The record of Vorbis comments whose body's byte p is at at(p) in the file"""
    rec.tag(src, "vendor", vendor)
    pos = start + 4 + len(vendor.encode()) + 4
    items = []
    chapters = {}
    for c in comments:
        cb = c if isinstance(c, bytes) else c.encode()
        a, e = at(pos), at(pos + 4 + len(cb) - 1) + 1
        name, _, value = cb.partition(b"=")
        it = {"name": name.decode(), "offset": a, "size": e - a}
        key = name.decode().upper()
        vat = pos + 4 + len(name) + 1
        if key == "METADATA_BLOCK_PICTURE":
            it["valueSize"] = len(value)
            items.append(it)
            body = base64.b64decode(value)
            flac_picture_expect(rec, body, src + ":METADATA_BLOCK_PICTURE", None,
                                decoded="base64", enc_at=at(vat), enc_size=at(vat + len(value) - 1) + 1 - at(vat))
        else:
            it["value"] = value.decode()
            items.append(it)
            if key in VORBIS_COMMON and value:
                rec.join(src, VORBIS_COMMON[key], value.decode())
            if key.startswith("CHAPTER") and len(key) >= 10 and key[7:10].isdigit():
                ch = chapters.setdefault(key[7:10], {})
                if key[10:] == "":
                    ch["start"] = value.decode()
                elif key[10:] == "NAME":
                    ch["title"] = value.decode()
        pos += 4 + len(cb)
    rec.member(src, "comments", items)
    for num in sorted(chapters):
        ch = chapters[num]
        if "start" in ch:
            o = {"source": src + ":CHAPTER", "id": num, "start": ch["start"], "unit": "hh:mm:ss.sss"}
            if "title" in ch:
                o["title"] = ch["title"]
            rec.chapters.append(o)


def flac_picture_body(ptype, mime, desc, w, h, depth, colors, data):
    return struct.pack(">II", ptype, len(mime)) + mime.encode() + struct.pack(">I", len(desc.encode())) + \
        desc.encode() + struct.pack(">IIIII", w, h, depth, colors, len(data)) + data


def flac_picture_expect(rec, body, source, at, decoded=None, enc_at=0, enc_size=0):
    ptype, ml = struct.unpack(">II", body[:8])
    mime = body[8:8 + ml].decode()
    dl = struct.unpack(">I", body[8 + ml:12 + ml])[0]
    desc = body[12 + ml:12 + ml + dl].decode()
    p = 12 + ml + dl
    w, h, depth, colors, n = struct.unpack(">IIIII", body[p:p + 20])
    data = body[p + 20:p + 20 + n]
    if decoded:
        rec.picture(source, mime, enc_at, enc_size, None, ptype, desc, (w, h, depth, colors),
                    decoded=decoded, decoded_bytes=data)
    else:
        rec.picture(source, mime, at(p + 20), n, data, ptype, desc, (w, h, depth, colors))


def flac_block(t, body, last=False):
    return bytes([(0x80 if last else 0) | t]) + len(body).to_bytes(3, "big") + body


def streaminfo(rate, ch, bits, samples, minb=4096, maxb=4096, minf=14, maxf=2000, md5=None):
    md5 = md5 or hashlib.md5(b"our audio").digest()
    v = (rate << 44) | ((ch - 1) << 41) | ((bits - 1) << 36) | samples
    body = struct.pack(">HH", minb, maxb) + minf.to_bytes(3, "big") + maxf.to_bytes(3, "big") + \
        v.to_bytes(8, "big") + md5
    facts = {"codecName": "FLAC", "sampleRate": rate, "channels": ch, "bitsPerSample": bits,
             "flac": {"minBlockSize": minb, "maxBlockSize": maxb, "minFrameSize": minf, "maxFrameSize": maxf,
                      "totalSamples": samples, "md5": hexu(md5)}}
    return body, facts


FLAC_NAMES = ["STREAMINFO", "PADDING", "APPLICATION", "SEEKTABLE", "VORBIS_COMMENT", "CUESHEET", "PICTURE"]


def cuesheet(catalog, lead_in, cd, tracks):
    """tracks: (offset, number, isrc, audio, pre, [(index offset, number)])"""
    b = catalog.encode().ljust(128, b"\0") + struct.pack(">Q", lead_in) + bytes([0x80 if cd else 0]) + bytes(258)
    b += bytes([len(tracks)])
    fields = {"catalog": catalog, "leadIn": lead_in, "cd": cd, "tracks": []}
    for off, num, isrc, audio, pre, idx in tracks:
        b += struct.pack(">QB", off, num) + isrc.encode().ljust(12, b"\0") + \
            bytes([(0 if audio else 0x80) | (0x40 if pre else 0)]) + bytes(13) + bytes([len(idx)])
        for io, inum in idx:
            b += struct.pack(">QB", io, inum) + bytes(3)
        t = {"number": num, "offset": off, "audio": audio, "preEmphasis": pre,
             "indices": [{"number": n, "offset": o} for o, n in idx]}
        if isrc:
            t["isrc"] = isrc
        fields["tracks"].append(t)
    return b, fields


def flac_file(rec, blocks, at0=0, frames=b"\xff\xf8\x69\x08" + bytes(60)):
    """fLaC and `blocks` (type, body, fields, extra(rec, data_at)) at `at0`, then `frames`"""
    out = bytearray(b"fLaC")
    rec.structure.append(node("fLaC", at0, 4))
    det = []
    for i, (t, body, fields, extra) in enumerate(blocks):
        at = at0 + len(out)
        out += flac_block(t, body, i == len(blocks) - 1)
        rec.structure.append(node(FLAC_NAMES[t] if t < 7 else "block", at, len(body) + 4))
        item = {"type": t, "offset": at, "size": len(body) + 4}
        if t < 7:
            item["name"] = FLAC_NAMES[t]
        item.update(fields)
        det.append(item)
        if extra:
            extra(rec, at + 4)
    rec.details["signature"] = at0
    rec.details["blocks"] = det
    rec.details["audioStart"] = at0 + len(out)
    if frames:
        rec.structure.append(node("frames", at0 + len(out), len(frames)))
    out += frames
    return bytes(out)


def flac_rich():
    rec = ARec("flac", "audio/flac")
    si, facts = streaminfo(44100, 2, 16, 441000 * 3 + 7)
    vendor = "reference libFLAC-like 1.0 (ours)"
    comments = ["TITLE=Flac Title", "ARTIST=First", "artist=Second", "ALBUM=Lossless", "DATE=2025-12-31",
                "TRACKNUMBER=4", "GENRE=Ambient", "DESCRIPTION=Described", "COPYRIGHT=Us",
                "ALBUMARTIST=Not in the spec", "CHAPTER001=00:00:00.000", "CHAPTER001NAME=Start",
                "CHAPTER002=00:01:30.500", "CHAPTER002NAME=Middle"]
    vc = vorbis_body(vendor, comments)
    img = tiny_picture(21)
    pic = flac_picture_body(3, "image/jpeg", "Front cover", 4, 4, 24, 0, img)
    cue, cue_fields = cuesheet("1234567890123", 88200, True,
                               [(0, 1, "USXYZ2600001", True, False, [(0, 1)]),
                                (441000, 2, "", True, True, [(0, 0), (588, 1)]),
                                (1323007, 170, "", True, False, [])])
    seek = b"".join(struct.pack(">QQH", k * 44100, k * 1000, 4096) for k in range(3))

    def vc_extra(r, data_at):
        vorbis_expect(r, "vorbis", vendor, comments, lambda p: data_at + p)

    def pic_extra(r, data_at):
        flac_picture_expect(r, pic, "flac:PICTURE", lambda p: data_at + p)

    def cue_extra(r, data_at):
        p = 396
        for t in cue_fields["tracks"]:
            size = 36 + 12 * len(t["indices"])
            if t["number"] != 170:
                r.chapters.append({"source": "flac:CUESHEET", "id": t["number"], "start": t["offset"],
                                   "unit": "samples"})
            p += size
    blocks = [(0, si, {}, None), (3, seek, {"seekPoints": 3}, None), (4, vc, {}, vc_extra),
              (6, pic, {}, pic_extra), (5, cue, cue_fields, cue_extra),
              (2, b"ourA" + b"app data", {"application": "ourA"}, None), (1, bytes(100), {}, None)]
    data = flac_file(rec, blocks)
    s = {"kind": "audio", "codec": "fLaC"}
    s.update(facts)
    rec.streams.append(s)
    rec.duration(441000 * 3 + 7, 44100, "samples")
    return data, rec


def flac_with_id3():
    """FLAC with an ID3v2 tag before fLaC (RFC 9639 has none): read, with a warning"""
    rec = ARec("flac", "audio/flac")
    tag = Id3Writer(3, [text_frame("TIT2", 0, ["ID3 before FLAC"], "title", 3)], padding=10).write(rec)
    si, facts = streaminfo(44100, 2, 16, 44100)
    data = tag + flac_file(rec, [(0, si, {}, None), (1, bytes(4), {}, None)], at0=len(tag))
    rec.warnings.append({"code": "id3Before", "offset": 0,
                         "text": f"An ID3v2 tag before \"fLaC\", which RFC 9639 doesn't have: read, and the FLAC after it at {len(tag)}"})
    s = {"kind": "audio", "codec": "fLaC"}
    s.update(facts)
    rec.streams.append(s)
    rec.duration(44100, 44100, "samples")
    return data, rec


def flac_unknown_length():
    """FLAC: STREAMINFO's total samples 0 (unknown): no duration"""
    rec = ARec("flac", "audio/flac")
    si, facts = streaminfo(96000, 1, 24, 0)
    data = flac_file(rec, [(0, si, {}, None), (1, bytes(8), {}, None)])
    s = {"kind": "audio", "codec": "fLaC"}
    s.update(facts)
    rec.streams.append(s)
    return data, rec


# ---- Ogg ----------------------------------------------------------------------------------------

def ogg_crc(b):
    crc = 0
    for x in b:
        crc ^= x << 24
        for _ in range(8):
            crc = ((crc << 1) ^ 0x04C11DB7) & 0xFFFFFFFF if crc & 0x80000000 else (crc << 1) & 0xFFFFFFFF
    return crc


class OggPage:
    def __init__(self, serial, flags, granule, segs, pieces, headers_done=False):
        self.serial, self.flags, self.granule, self.segs = serial, flags, granule, segs
        self.pieces = pieces  # (packet key, position in packet, length, position in the page's data)
        self.headers_done = headers_done
        self.seq = 0
        self.at = None


def paginate(serial, packets, granules, max_segs=255, bos=False, eos=False, cont_key=None):
    """Packets (key, bytes) onto pages of at most max_segs segments; each page's granule is the
    last packet's to end on it (-1 when none does)"""
    pages = []
    segs, pieces, data_len = [], [], 0
    gran = -1
    first = True
    flags_cont = False

    def flush(cont_next):
        nonlocal segs, pieces, data_len, gran, first, flags_cont
        fl = (2 if bos and first else 0) | (1 if flags_cont else 0)
        pages.append(OggPage(serial, fl, gran, segs, pieces))
        segs, pieces, data_len, gran = [], [], 0, -1
        first = False
        flags_cont = cont_next

    for (key, pkt), g in zip(packets, granules):
        n = len(pkt)
        lace = [255] * (n // 255) + [n % 255]
        p = 0
        for i, l in enumerate(lace):
            if len(segs) == max_segs:
                flush(i > 0)
            segs.append(l)
            pieces.append((key, p, l, data_len))
            data_len += l
            p += l
        gran = g
    if segs:
        flush(False)
    if eos and pages:
        pages[-1].flags |= 4
    return pages


def ogg_assemble(pages, packets, cut_last=0):
    """The pages' bytes, in order, with each stream's sequence numbers; each packet's runs
    (position in packet, file offset)"""
    out = bytearray()
    seq = {}
    runs = {}
    for pg in pages:
        pg.seq = seq.get(pg.serial, 0)
        seq[pg.serial] = pg.seq + 1
        pg.at = len(out)
        head = b"OggS\0" + bytes([pg.flags]) + struct.pack("<qII", pg.granule, pg.serial, pg.seq) + b"\0\0\0\0" + \
            bytes([len(pg.segs)]) + bytes(pg.segs)
        body = bytearray()
        for key, p, l, dp in pg.pieces:
            body += packets[key][p:p + l]
            if l:
                runs.setdefault(key, []).append((p, len(out) + len(head) + dp))
        page = bytearray(head + body)
        page[22:26] = struct.pack("<I", ogg_crc(page))
        out += page
        pg.size = len(page)
    if cut_last:
        del out[len(out) - cut_last:]
    return bytes(out), runs


def mapper(runs):
    def at(p):
        best = None
        for rp, fo in runs:
            if rp <= p:
                best = (rp, fo)
        return best[1] + (p - best[0])
    return at


def vorbis_id(ch, rate, br_max=0, br_nom=128000, br_min=0, bs=(8, 11)):
    return b"\x01vorbis" + struct.pack("<IBIiiiB", 0, ch, rate, br_max, br_nom, br_min, bs[0] | (bs[1] << 4)) + b"\x01"


def vorbis_stream_expect(serial, ch, rate, vendor, br_max=0, br_nom=128000, br_min=0, bs=(8, 11)):
    s = {"kind": "audio", "codec": "vorbis", "codecName": "Vorbis", "sampleRate": rate, "channels": ch,
         "serial": serial, "signatureHex": hexu(vorbis_id(ch, rate)[:8])}
    if vendor:
        s["encoder"] = vendor
    v = {"version": 0, "blocksize0": 1 << bs[0], "blocksize1": 1 << bs[1]}
    for k, x in (("bitrateMaximum", br_max), ("bitrateNominal", br_nom), ("bitrateMinimum", br_min)):
        if x > 0:
            v[k] = x
    s["vorbis"] = v
    return s


def opus_head(ch, pre, rate, gain=0, family=0, mapping=None):
    b = b"OpusHead" + struct.pack("<BBHIhB", 1, ch, pre, rate, gain, family)
    if family:
        b += bytes(mapping)
    return b


def ogg_file(rec, streams, order, cut_last=0, walked_pages=None):
    """streams: serial → (packets [(key, bytes)], granules, header packets count to read, pages
    split: list of packet index groups each starting a page). `order`: the pages' order by
    (serial, page index). Returns the file and per stream its packets' maps"""
    pages_by = {}
    packets = {}
    for serial, (pkts, grans, groups) in streams.items():
        pl = []
        for gi, grp in enumerate(groups):
            sub = [pkts[i] for i in grp]
            pl += paginate(serial, sub, [grans[i] for i in grp], bos=(gi == 0), eos=(gi == len(groups) - 1))
        # the continuation flag across groups isn't needed: each group starts with a whole packet
        pages_by[serial] = pl
        for k, b in pkts:
            packets[k] = b
    ordered = [pages_by[s][i] for s, i in order]
    data, runs = ogg_assemble(ordered, packets, cut_last)
    return data, ordered, runs


def ogg_vorbis_rich():
    """Ogg Vorbis: identification, a comment header over three pages with a base64 picture,
    a setup header, audio pages; the last page's granule"""
    rec = ARec("ogg", "audio/ogg")
    serial = 0x1234ABCD
    img = tiny_picture(31)
    pic = flac_picture_body(3, "image/jpeg", "Cover", 4, 4, 24, 0, img)
    vendor = "Xiph.Org libVorbis I 20200704 (ours)"
    comments = ["TITLE=Ogg Song", "ARTIST=Vorbis Band", "TRACKNUMBER=2", "GENRE=Jazz",
                b"METADATA_BLOCK_PICTURE=" + base64.b64encode(pic), "COMMENT=x" + "y" * 900]
    cbody = vorbis_body(vendor, comments)
    comment_pkt = b"\x03vorbis" + cbody + b"\x01"
    pkts = [("id", vorbis_id(2, 44100)), ("comment", comment_pkt), ("setup", b"\x05vorbis" + bytes(200)),
            ("a1", bytes(3000)), ("a2", bytes(3000)), ("a3", bytes(500))]
    grans = [0, 0, 0, 44100, 88200, 132301]
    # the comment header over pages of at most 2 segments' room: max_segs small for it
    pl = paginate(serial, pkts[:1], grans[:1], bos=True)
    pl += paginate(serial, pkts[1:3], grans[1:3], max_segs=3)
    pl += paginate(serial, pkts[3:], grans[3:], eos=True)
    packets = dict(pkts)
    data, runs = ogg_assemble(pl, packets)
    at = mapper(runs["comment"])
    vorbis_expect(rec, "vorbis", vendor, comments, at, start=7)
    s = vorbis_stream_expect(serial, 2, 44100, vendor)
    s["duration"] = ratio(132301, 44100)
    s["lastGranule"] = 132301
    s["lastPageEos"] = True
    rec.streams.append(s)
    rec.duration(132301, 44100, "granule")
    # The walk reads to the page where the comment header ends (the stream is then done)
    walked = 0
    for pg in pl:
        walked += 1
        if any(k == "comment" and p + l == len(comment_pkt) and l < 255 for k, p, l, _ in pg.pieces):
            break
    for pg in pl[:walked]:
        rec.structure.append(node("page", pg.at, pg.size))
    end = pl[walked - 1].at + pl[walked - 1].size
    rec.structure.append(node("pages", end, len(data) - end))
    rec.details = {"streams": 1, "pagesRead": walked, "headerEnd": end}
    return data, rec


def ogg_opus_flac_two():
    """Two streams interleaved: Opus (OpusHead, OpusTags, a channel mapping) and FLAC in Ogg
    (its STREAMINFO, a VORBIS_COMMENT block, a PICTURE block over two pages)"""
    rec = ARec("ogg", "audio/ogg")
    so, sf = 0x0A0B0C0D, 0x55
    head = opus_head(2, 312, 44100, gain=-256, family=1, mapping=[0, 1])
    head = head[:19] + bytes([1, 1, 0, 1])
    tags_vendor = "libopus 1.5 (ours)"
    tags = b"OpusTags" + vorbis_body(tags_vendor, ["TITLE=Opus Title", "ARTIST=Opus Artist"])
    si, facts = streaminfo(48000, 2, 24, 0)
    img = tiny_picture(32)
    pic = flac_picture_body(0, "image/jpeg", "", 4, 4, 24, 0, img + bytes(600))
    vc_vendor = "ogg flac (ours)"
    vcb = vorbis_body(vc_vendor, ["TITLE=Flac In Ogg"])
    first = b"\x7fFLAC\x01\x00" + struct.pack(">H", 2) + b"fLaC" + flac_block(0, si)
    p_vc = flac_block(4, vcb)
    p_pic = flac_block(6, pic, last=True)
    o_pk = [("o0", head), ("o1", tags), ("o2", bytes(400)), ("o3", bytes(400))]
    f_pk = [("f0", first), ("f1", p_vc), ("f2", p_pic), ("f3", bytes(900)), ("f4", bytes(900))]
    po = paginate(so, o_pk[:1], [0], bos=True) + paginate(so, o_pk[1:2], [0]) + \
        paginate(so, o_pk[2:], [312 + 9600, 312 + 19200], eos=True)
    pf = paginate(sf, f_pk[:1], [0], bos=True) + paginate(sf, f_pk[1:2], [0]) + \
        paginate(sf, f_pk[2:3], [0], max_segs=2) + paginate(sf, f_pk[3:], [4096, 8192], eos=True)
    # pf: [bos, vc, pic(page a), pic(page b), audio]; po: [bos, tags, audio]
    order = [po[0], pf[0], po[1], pf[1], pf[2], pf[3], po[2], pf[4]]
    packets = dict(o_pk + f_pk)
    data, runs = ogg_assemble(order, packets)
    vorbis_expect(rec, "vorbis", tags_vendor, ["TITLE=Opus Title", "ARTIST=Opus Artist"],
                  mapper(runs["o1"]), start=8)
    vorbis_expect(rec, "vorbis-2", vc_vendor, ["TITLE=Flac In Ogg"], mapper(runs["f1"]), start=4)
    # The picture block's picture: its data over two pages, so joined ("pages")
    at = mapper(runs["f2"])
    ml = len("image/jpeg")
    dp = 4 + 8 + ml + 4 + 0 + 20
    n = len(img) + 600
    rec.picture("flac:PICTURE", "image/jpeg", at(dp), at(dp + n - 1) + 1 - at(dp), None, 0, "", (4, 4, 24, 0),
                decoded="pages", decoded_bytes=img + bytes(600))
    s1 = {"kind": "audio", "codec": "OpusHead", "codecName": "Opus", "sampleRate": 48000, "channels": 2,
          "encoder": tags_vendor, "serial": so, "signatureHex": hexu(head[:8]),
          "duration": ratio(19200, 48000), "lastGranule": 312 + 19200, "lastPageEos": True,
          "opus": {"version": 1, "preSkip": 312, "inputSampleRate": 44100, "outputGain": -256,
                   "mappingFamily": 1, "streamCount": 1, "coupledCount": 1, "channelMapping": [0, 1]}}
    s2 = {"kind": "audio", "codec": "FLAC"}
    s2.update(facts)
    a1, a2 = mapper(runs["f1"])(0), mapper(runs["f2"])(0)
    s2.update({"serial": sf, "signatureHex": hexu(first[:8]),
               "duration": ratio(8192, 48000), "lastGranule": 8192, "lastPageEos": True,
               "oggMapping": {"major": 1, "minor": 0, "headerPackets": 2},
               "blocks": [{"type": 4, "name": "VORBIS_COMMENT", "offset": a1, "size": len(p_vc)},
                          {"type": 6, "name": "PICTURE", "offset": a2, "size": len(p_pic)}]})
    rec.streams += [s1, s2]
    rec.duration(19200, 48000, "granule")
    walked = 6  # to the PICTURE's second page, where the last header packet ends
    for pg in order[:walked]:
        rec.structure.append(node("page", pg.at, pg.size))
    end = order[walked - 1].at + order[walked - 1].size
    rec.structure.append(node("pages", end, len(data) - end))
    rec.details = {"streams": 2, "pagesRead": walked, "headerEnd": end}
    return data, rec


def ogg_cut():
    """Ogg Vorbis whose last page is cut: no duration, a warning"""
    rec = ARec("ogg", "audio/ogg")
    serial = 7
    vendor = "cut (ours)"
    pkts = [("id", vorbis_id(1, 22050)), ("comment", b"\x03vorbis" + vorbis_body(vendor, []) + b"\x01"),
            ("setup", b"\x05vorbis" + bytes(50)), ("a1", bytes(700)), ("a2", bytes(700))]
    pl = paginate(serial, pkts[:1], [0], bos=True) + paginate(serial, pkts[1:3], [0, 0]) + \
        paginate(serial, pkts[3:4], [22050]) + paginate(serial, pkts[4:], [44100], eos=True)
    data, runs = ogg_assemble(pl, dict(pkts), cut_last=100)
    return data, {"format": "ogg", "warnings": [{"code": "oggEnd", "offset": len(data)}]}


# ---- WAV ---------------------------------------------------------------------------------------

def rchunk(cid, data, big=False):
    n = struct.pack(">I" if big else "<I", len(data))
    return cid.encode("latin-1") + n + data + (b"\0" if len(data) & 1 else b"")


def wav_with_python(rate=44100, channels=2, width=2, frames=4410):
    """WAV by Python's own `wave` module"""
    rec = ARec("wav", "audio/wav")
    buf = io.BytesIO()
    w = wave.open(buf, "wb")
    w.setnchannels(channels)
    w.setsampwidth(width)
    w.setframerate(rate)
    w.writeframes(bytes((i * 37) & 0xFF for i in range(frames * channels * width)))
    w.close()
    data = buf.getvalue()
    size = len(data)
    # wave writes RIFF, WAVE, a 16-byte fmt, then data
    di = data.index(b"data")
    rec.details = {"form": "RIFF", "riffSize": size - 8,
                   "fmt": {"formatTag": 1, "channels": channels, "samplesPerSec": rate,
                           "avgBytesPerSec": rate * channels * width, "blockAlign": channels * width,
                           "bitsPerSample": width * 8},
                   "dataOffset": di + 8, "dataSize": frames * channels * width}
    rec.structure.append(node("RIFF", 0, size, [node("header", 0, 12), node("fmt ", 12, 24),
                                                 node("data", di, 8 + frames * channels * width)]))
    rec.streams.append({"kind": "audio", "codec": "0x0001", "codecName": "PCM", "sampleRate": rate,
                        "channels": channels, "bitsPerSample": width * 8,
                        "bitrate": rate * channels * width * 8})
    rec.duration(frames, rate, "samples")
    return data, rec


def guid_bytes(tag):
    return struct.pack("<IHH", tag, 0, 0x10) + bytes([0x80, 0, 0, 0xAA, 0, 0x38, 0x9B, 0x71])


def guid_text(tag):
    return f"{tag:08X}-0000-0010-8000-00AA00389B71"


def wav_rich(rf64=False):
    """WAV with WAVEFORMATEXTENSIBLE (24-bit in 32, 6 channels), fact, LIST/INFO, bext, cue and
    LIST/adtl labels, smpl, an id3 chunk, an odd-sized chunk's pad byte; RF64 with ds64"""
    rec = ARec("wav", "audio/wav")
    form = "RF64" if rf64 else "RIFF"
    ch, rate, block = 6, 48000, 24
    fmt = struct.pack("<HHIIHHHHI", 0xFFFE, ch, rate, rate * block, block, 32, 22, 24, 0x3F) + guid_bytes(1)
    chunks = []
    if rf64:
        chunks.append(("ds64", None))
    frames = 100
    pcm = bytes(frames * block)
    info = rchunk("INAM", b"Wave Title\0") + rchunk("IART", b"Wave Artist\0") + rchunk("ICMT", b"odd") + \
        rchunk("IGNR", b"Caf\xe9\0") + rchunk("ISFT", b"Our Writer\0")
    bext = bytearray(602)
    bext[0:11] = b"Description"
    bext[256:262] = b"Origin"
    bext[288:291] = b"Ref"
    bext[320:330] = b"2026-11-27"
    bext[330:338] = b"12:34:56"
    bext[338:346] = struct.pack("<Q", 48000 * 3600)
    bext[346:348] = struct.pack("<H", 2)
    bext[348:412] = bytes(range(64))
    bext[412:422] = struct.pack("<hhhhh", -2300, 500, -100, -1800, -2000)
    bext += b"A=PCM,F=48000,W=24,M=stereo\r\n"
    cue = struct.pack("<I", 2) + struct.pack("<II4sIII", 1, 0, b"data", 0, 0, 0) + \
        struct.pack("<II4sIII", 2, 4800, b"data", 0, 0, 4800)
    adtl = b"adtl" + rchunk("labl", struct.pack("<I", 1) + b"Start\0") + rchunk("labl", struct.pack("<I", 2) + b"Later\0")
    smpl = struct.pack("<IIIIIIIII", 0, 0, 20833, 60, 0, 0, 0, 1, 0) + struct.pack("<IIIIII", 0, 0, 10, 90, 0, 0)
    id3w = Id3Writer(3, [text_frame("TIT2", 0, ["ID3 in WAV"], "title", 3)])
    body = [("fmt ", fmt), ("fact", struct.pack("<I", frames)), ("data", pcm), ("LIST", b"INFO" + info),
            ("bext", bytes(bext)), ("cue ", cue), ("LIST", adtl), ("smpl", smpl), ("id3 ", None)]
    out = bytearray(form.encode() + b"\0\0\0\0WAVE")
    kids = [node("header", 0, 12)]
    det = {"form": form}
    ds64_at = None
    if rf64:
        ds64_at = len(out)
        out += rchunk("ds64", bytes(28))
        kids.append(node("ds64", ds64_at, 36))
    data_at = None
    for cid, d in body:
        at = len(out)
        if cid == "id3 ":
            id3w.base = at + 8
            d = id3w.write(rec)
        if cid == "data" and rf64:
            out += b"data" + b"\xff\xff\xff\xff" + d
            data_at = at
            kids.append(node("data", at, 8 + len(d)))
            continue
        out += rchunk(cid, d)
        if cid == "LIST":
            sub = []
            p = at + 12
            lt = d[:4].decode()
            q = 4
            while q < len(d):
                n = struct.unpack("<I", d[q + 4:q + 8])[0]
                sub.append(node(d[q:q + 4].decode(), p, 8 + n))
                if lt == "INFO":
                    v = d[q + 8:q + 8 + n].split(b"\0")[0]
                    item = {"id": d[q:q + 4].decode(), "offset": p, "size": 8 + n}
                    if all(x < 128 for x in v):
                        item["value"] = v.decode()
                        k = {"INAM": "title", "IART": "artist", "ICMT": "comment", "ISFT": "encoder",
                             "IGNR": "genre"}[item["id"]]
                        if v:
                            rec.tag("riff", k, v.decode())
                    else:
                        item["value"] = None
                        item["valueHex"] = hexu(v)
                        item["valueError"] = "notAscii"
                    rec.tags.setdefault("riff", {}).setdefault("chunks", []).append(item)
                step = 8 + n + (n & 1)
                p += step
                q += step
            kids.append(node("LIST " + lt, at, 8 + len(d), sub))
        else:
            kids.append(node(cid, at, 8 + len(d)))
        if cid == "data":
            data_at = at
    riff_size = len(out) - 8
    if rf64:
        out[4:8] = b"\xff\xff\xff\xff"
        out[ds64_at + 8:ds64_at + 36] = struct.pack("<QQQI", riff_size, len(pcm), frames, 0)
        det["ds64"] = {"riffSize": riff_size, "dataSize": len(pcm), "sampleCount": frames, "table": []}
    else:
        out[4:8] = struct.pack("<I", riff_size)
    det["riffSize"] = riff_size
    fmt_at = 12 + (36 if rf64 else 0)
    det["fmt"] = {"formatTag": 0xFFFE, "channels": ch, "samplesPerSec": rate, "avgBytesPerSec": rate * block,
                  "blockAlign": block, "bitsPerSample": 32, "cbSize": 22, "validBitsPerSample": 24,
                  "channelMask": 0x3F, "subFormat": guid_text(1)}
    det["factSamples"] = frames
    det["dataOffset"] = data_at + 8
    det["dataSize"] = len(pcm)
    det["sampler"] = {"manufacturer": 0, "product": 0, "samplePeriod": 20833, "midiUnityNote": 60,
                      "midiPitchFraction": 0, "smpteFormat": 0, "smpteOffset": 0, "samplerData": 0,
                      "loops": [{"id": 0, "type": 0, "start": 10, "end": 90, "fraction": 0, "playCount": 0}]}
    rec.details = det
    rec.structure = [node(form, 0, len(out), kids + [x for x in rec.structure])]
    # bext's fields
    bat = bytes(out).index(b"bext") + 8
    fl = []

    def txt(name, off, n):
        v = bytes(bext[off:off + n]).split(b"\0")[0].decode()
        fl.append({"name": name, "offset": bat + off, "size": n, "value": v})
        if v:
            rec.tag("bext", name, v)

    def num(name, off, n, v):
        fl.append({"name": name, "offset": bat + off, "size": n, "value": v})
    txt("description", 0, 256)
    txt("originator", 256, 32)
    txt("originatorReference", 288, 32)
    txt("originationDate", 320, 10)
    txt("originationTime", 330, 8)
    num("timeReference", 338, 8, 48000 * 3600)
    num("version", 346, 2, 2)
    fl.append({"name": "umid", "offset": bat + 348, "size": 64, "value": hexu(bytes(range(64)))})
    for k, (name, v) in enumerate([("loudnessValue", -2300), ("loudnessRange", 500), ("maxTruePeakLevel", -100),
                                   ("maxMomentaryLoudness", -1800), ("maxShortTermLoudness", -2000)]):
        num(name, 412 + 2 * k, 2, v)
    hist = "A=PCM,F=48000,W=24,M=stereo\r\n"
    fl.append({"name": "codingHistory", "offset": bat + 602, "size": len(hist), "value": hist})
    rec.tag("bext", "codingHistory", hist)
    rec.member("bext", "fields", fl)
    cue_at = bytes(out).index(b"cue ") + 8
    rec.chapters = [{"source": "wav:cue", "id": 1, "start": 0, "unit": "samples", "position": 0, "chunk": "data",
                     "title": "Start"},
                    {"source": "wav:cue", "id": 2, "start": 4800, "unit": "samples", "position": 4800,
                     "chunk": "data", "title": "Later"}]
    rec.streams.append({"kind": "audio", "codec": guid_text(1), "codecName": "PCM", "sampleRate": rate, "channels": ch,
                        "channelMask": 0x3F, "bitsPerSample": 32, "bitrate": rate * block * 8})
    rec.duration(frames, rate, "samples")
    return bytes(out), rec


def wav_damaged():
    """WAV: an odd-sized chunk before data (its pad byte), and data running past the end"""
    fmt = struct.pack("<HHIIHH", 1, 1, 8000, 8000, 1, 8)
    out = b"RIFF\0\0\0\0WAVE" + rchunk("fmt ", fmt) + rchunk("junk", b"abc")
    data_at = len(out)
    out += b"data" + struct.pack("<I", 5000) + bytes(1000)
    out = out[:4] + struct.pack("<I", len(out) - 8 + 4000) + out[8:]
    return out, {"format": "wav", "warnings": [{"code": "chunkCut", "offset": data_at},
                                               {"code": "truncated", "offset": 4}],
                 "wav": {"dataOffset": data_at + 8, "dataSize": 5000},
                 "structure": [{"name": "RIFF", "offset": 0, "size": len(out),
                                "children": [node("header", 0, 12), node("fmt ", 12, 24), node("junk", 36, 11),
                                             node("data", data_at, len(out) - data_at)]}]}


# ---- AIFF ----------------------------------------------------------------------------------------

def ext80(f):
    """An 80-bit extended for a Fraction whose denominator is a power of two"""
    f = fractions.Fraction(f)
    if f == 0:
        return bytes(10)
    e = 0
    while f >= 2:
        f /= 2
        e += 1
    while f < 1:
        f *= 2
        e -= 1
    mant = f * (1 << 63)
    assert mant.denominator == 1
    return struct.pack(">HQ", e + 16383, int(mant))


def pstring(s):
    b = bytes([len(s)]) + s.encode()
    return b + (b"\0" if len(b) & 1 else b"")


def aiff_file(aifc=False, rate=fractions.Fraction(44100), frames=1000, ctype="NONE", cname="not compressed"):
    rec = ARec("aiff", "audio/aiff")
    comm = struct.pack(">HIH", 2, frames, 16) + ext80(rate)
    if aifc:
        comm += ctype.encode() + pstring(cname)
    ssnd = struct.pack(">II", 0, 0) + bytes(frames * 4)
    mark = struct.pack(">H", 2) + struct.pack(">HI", 1, 0) + pstring("Begin") + struct.pack(">HI", 2, 500) + pstring("Mid")
    comt = struct.pack(">H", 1) + struct.pack(">IHH", 3000000000, 1, 5) + b"hello" + b"\0"
    inst = struct.pack(">bbbbbbh", 60, -3, 0, 127, 1, 127, -6) + bytes(12)
    id3w = Id3Writer(4, [text_frame("TIT2", 3, ["ID3 in AIFF"], "title", 4)])
    chunks = ([("FVER", struct.pack(">I", 0xA2805140))] if aifc else []) + \
        [("COMM", comm), ("NAME", b"Aiff Name"), ("AUTH", b"Aiff Author"), ("(c) ", b"2026 Aiff"),
         ("ANNO", b"First annotation"), ("ANNO", b"Second"), ("COMT", comt), ("MARK", mark), ("INST", inst),
         ("SSND", ssnd), ("ID3 ", None)]
    out = bytearray(b"FORM\0\0\0\0" + (b"AIFC" if aifc else b"AIFF"))
    kids = [node("header", 0, 12)]
    det = {"formType": "AIFC" if aifc else "AIFF"}
    for cid, d in chunks:
        at = len(out)
        if cid == "ID3 ":
            id3w.base = at + 8
            id3_nodes = len(rec.structure)
            d = id3w.write(rec)
        out += rchunk(cid, d, big=True)
        kids.append(node(cid, at, 8 + len(d)))
        if cid == "ID3 ":
            kids.append(rec.structure.pop())
        if cid in ("NAME", "AUTH", "(c) ", "ANNO"):
            rec.tags.setdefault("aiff", {}).setdefault("chunks", []).append(
                {"id": cid, "offset": at, "size": 8 + len(d), "value": d.decode()})
            rec.tag("aiff", {"NAME": "title", "AUTH": "artist", "(c) ": "copyright", "ANNO": "comment"}[cid], d.decode())
        if cid == "COMT":
            rec.member("aiff", "comments", [{"timestamp": 3000000000, "marker": 1, "text": "hello"}])
        if cid == "MARK":
            p = at + 10
            det["markers"] = [{"id": 1, "position": 0, "name": "Begin"}, {"id": 2, "position": 500, "name": "Mid"}]
        if cid == "SSND":
            det["ssnd"] = {"offset": 0, "blockSize": 0, "dataOffset": at + 16, "dataSize": len(d) - 8}
    out[4:8] = struct.pack(">I", len(out) - 8)
    det["formSize"] = len(out) - 8
    if aifc:
        det["formatVersion"] = 0xA2805140
    c = {"channels": 2, "sampleFrames": frames, "sampleSize": 16, "sampleRateHex": hexu(ext80(rate)),
         "sampleRate": rate_value(rate.numerator, rate.denominator)}
    if aifc:
        c["compressionType"] = ctype
        c["compressionName"] = cname
    det["comm"] = c
    det["instrument"] = {"baseNote": 60, "detune": -3, "lowNote": 0, "highNote": 127, "lowVelocity": 1,
                         "highVelocity": 127, "gain": -6}
    rec.details = det
    rec.structure = [node("FORM", 0, len(out), kids)]
    comm_at = bytes(out).index(b"COMM")
    s = {"kind": "audio", "sampleRate": rate_value(rate.numerator, rate.denominator), "channels": 2, "bitsPerSample": 16}
    if aifc:
        s["codec"] = ctype
        s["codecName"] = {"NONE": "PCM", "sowt": "PCM (little-endian)", "fl32": "32-bit float",
                          "ima4": "IMA 4:1"}[ctype]
    else:
        s["codecName"] = "PCM"
    rec.streams.append(s)
    d = fractions.Fraction(frames) / rate
    # A compressed AIFF-C has no duration (Apple's writers count packets in COMM)
    if aifc and ctype not in ("NONE", "sowt", "twos", "fl32", "FL32", "fl64", "FL64", "in24", "in32",
                                 "raw "):
        pass
    elif rate.denominator == 1:
        rec.duration(frames, rate.numerator, "samples")
    else:
        rec.duration(d.numerator, d.denominator, "samples")
    return bytes(out), rec

# ---- M4A ----------------------------------------------------------------------------------------

def lang_code(s):
    v = 0
    for ch in s:
        v = (v << 5) | (ord(ch) - 0x60)
    return v


def mvhd(scale, dur):
    return B("mvhd", full(0) + struct.pack(">IIII", 3786825600, 3786825601, scale, dur) +
             struct.pack(">IH", 0x10000, 0x100) + bytes(10) + bytes(36) + bytes(24) + struct.pack(">I", 3))


def tkhd(tid, dur, flags=3):
    return B("tkhd", full(0, flags) + struct.pack(">IIIII", 0, 0, tid, 0, dur) + bytes(60))


def mdhd(scale, dur, lang):
    code = lang if isinstance(lang, int) else lang_code(lang)
    return B("mdhd", full(0) + struct.pack(">IIIIHH", 0, 0, scale, dur, code, 0))


def hdlr(kind, name):
    return B("hdlr", full(0) + bytes(4) + kind.encode() + bytes(12) + name.encode() + b"\0")


def audio_entry(fourcc, ch, bits, rate, kids):
    head = bytes(6) + struct.pack(">H", 1) + bytes(8) + struct.pack(">HHHHI", ch, bits, 0, 0, (rate << 16) if rate < 65536 else 0)
    return B(fourcc, head + b"".join(k.build(0) for k in kids))


def esds_box(oti, aot, fi, chc, buf, mx, avg):
    asc = ((aot << 11) | (fi << 7) | (chc << 3)).to_bytes(2, "big")
    dec = bytes([oti, (5 << 2) | 1]) + buf.to_bytes(3, "big") + struct.pack(">II", mx, avg) + \
        bytes([5, len(asc)]) + asc
    es = struct.pack(">HB", 1, 0) + bytes([4, len(dec)]) + dec + bytes([6, 1, 2])
    return B("esds", full(0) + bytes([3, len(es)]) + es)


def trak(tid, kind, hname, scale, dur, lang, entry):
    stbl = B("stbl", children=[B("stsd", children=[entry], prefix=full(0) + struct.pack(">I", 1)),
                               B("stts", full(0) + bytes(4)), B("stsz", full(0) + bytes(8)),
                               B("stco", full(0) + bytes(4))])
    minf = B("minf", children=[B("smhd" if kind == "soun" else "vmhd", full(0) + bytes(4)),
                               B("dinf", children=[B("dref", children=[B("url ", full(0, 1))],
                                                     prefix=full(0) + struct.pack(">I", 1))]), stbl])
    return B("trak", children=[tkhd(tid, dur * 1000 // scale), B("mdia", children=[mdhd(scale, dur, lang),
                                                                                 hdlr(kind, hname), minf])])


def data_box(typ, value, locale=0):
    return B("data", struct.pack(">II", typ, locale) + value)


def item(key, *datas, mean=None, name=None):
    kids = []
    if mean:
        kids.append(B("mean", full(0) + mean.encode()))
        kids.append(B("name", full(0) + name.encode()))
    kids += list(datas)
    return B(key, children=kids)


def ikey(k):
    return k.replace("©", "\xa9")


def ilst_expect(rec, items_b):
    out = []
    common = {"©nam": "title", "©ART": "artist", "©alb": "album", "aART": "albumArtist", "©day": "date",
              "©gen": "genre", "©cmt": "comment", "©wrt": "composer", "©lyr": "lyrics", "©too": "encoder",
              "cprt": "copyright"}
    for it in items_b:
        key = it.t.replace("\xa9", "©")
        o = {"key": key, "offset": it.at, "size": it.size, "data": []}
        first = True
        for d in it.children:
            if d.t in ("mean", "name"):
                o[d.t] = d.payload[4:].decode()
                continue
            typ = struct.unpack(">I", d.payload[:4])[0] & 0xFFFFFF
            v = d.payload[8:]
            e = {"type": typ}
            loc = struct.unpack(">I", d.payload[4:8])[0]
            if loc:
                e["locale"] = loc
            if typ == 1:
                e["value"] = v.decode()
                if key in common and first and v:
                    rec.tag("itunes", common[key], v.decode())
                first = False
            elif typ in (21, 22):
                n = int.from_bytes(v, "big", signed=(typ == 21))
                e["value"] = n
            elif typ in (13, 14) or (typ == 0 and key == "covr"):
                e["dataOffset"] = d.at + 16
                e["dataSize"] = len(v)
                if key == "covr":
                    rec.picture("itunes:covr", {13: "image/jpeg", 14: "image/png"}.get(typ, ""), d.at + 16, len(v), v)
            else:
                e["valueHex"] = hexu(v[:1024])
                if key in ("trkn", "disk") and typ == 0 and len(v) >= 6:
                    num, tot = struct.unpack(">HH", v[2:6])
                    e["number"], e["total"] = num, tot
                    nm = "track" if key == "trkn" else "disc"
                    if first:
                        rec.tag("itunes", nm, num)
                        rec.tag("itunes", nm + "Total", tot)
                elif key == "gnre" and typ == 0 and len(v) == 2:
                    g = struct.unpack(">H", v)[0]
                    e["genre"] = g
                    if 1 <= g <= len(GENRES):
                        e["genreName"] = GENRES[g - 1]
                        if first:
                            rec.tag("itunes", "genre", GENRES[g - 1])
            o["data"].append(e)
        out.append(o)
    rec.member("itunes", "items", out)


def chpl_box(chapters):
    b = full(1) + bytes(4) + bytes([len(chapters)])
    for start, title in chapters:
        t = title.encode()
        b += struct.pack(">QB", start, len(t)) + t
    return B("chpl", b)


def m4a_file(variant="aac", as_movie=False):
    """M4A: ftyp, moov (mvhd, traks, udta's meta/ilst and chpl) and mdat; `variant`: "aac" (moov
    first), "end" (moov after mdat), "lossless" (ALAC, Opus's dOps and FLAC's dfLa tracks),
    "video" (an mp42 with a video track: mp4), "badilst" (an item whose size runs past ilst)"""
    movie = variant == "video" or as_movie
    rec = ARec("mp4" if movie else "m4a", "video/mp4" if movie else "audio/mp4")
    brands = [b"mp42", b"isom"] if variant == "video" else [b"M4A ", b"mp42", b"isom"]
    ftyp = B("ftyp", brands[0] + struct.pack(">I", 0x200) + b"".join(brands))
    img = tiny_picture(41)
    items_b = [item(ikey("©nam"), data_box(1, "M4A Title".encode())),
               item(ikey("©ART"), data_box(1, "M4A Artist".encode())),
               item(ikey("©alb"), data_box(1, "M4A Album ♫".encode())),
               item("aART", data_box(1, b"Album Artist")),
               item(ikey("©day"), data_box(1, b"2024-05-06")),
               item(ikey("©gen"), data_box(1, b"Electronic")),
               item("gnre", data_box(0, struct.pack(">H", 53))),
               item(ikey("©wrt"), data_box(1, b"Writer")),
               item(ikey("©too"), data_box(1, b"Our M4A writer")),
               item("cprt", data_box(1, b"2024 Us")),
               item(ikey("©cmt"), data_box(1, b"An iTunes comment")),
               item(ikey("©lyr"), data_box(1, b"Lyrics here")),
               item("trkn", data_box(0, struct.pack(">HHHH", 0, 5, 11, 0))),
               item("disk", data_box(0, struct.pack(">HHH", 0, 1, 1))),
               item("tmpo", data_box(21, struct.pack(">h", 128))),
               item("cpil", data_box(21, b"\x01")),
               item("covr", data_box(13, img)),
               item("----", data_box(1, b" 00000A2C"), mean="com.apple.iTunes", name="iTunNORM")]
    ilst = B("ilst", children=items_b)
    meta = B("meta", children=[hdlr("mdir", ""), ilst], prefix=full(0))
    if variant == "badilst":
        bad = item("\xa9bad", data_box(1, b"bad"))
        ilst = B("ilst", children=items_b[:2] + [bad])
        meta = B("meta", children=[hdlr("mdir", ""), ilst], prefix=full(0))
    udta = B("udta", children=[meta, chpl_box([(0, "Opening"), (150000000, "Second ✓")])])
    tracks = []
    streams = []
    if variant == "lossless":
        alac = B("alac", full(0) + struct.pack(">IBBBBBBHIII", 4096, 0, 24, 40, 10, 14, 2, 255, 9000, 1100000, 96000))
        tracks.append(trak(1, "soun", "Lossless", 96000, 960000, "und", audio_entry("alac", 2, 24, 96000, [alac])))
        streams.append({"kind": "audio", "codec": "alac", "codecName": "Apple Lossless", "sampleRate": 96000,
                        "channels": 2, "bitsPerSample": 24, "bitrate": 1100000, "language": "und", "trackId": 1,
                        "handlerName": "Lossless", "duration": ratio(960000, 96000), "timescale": 96000,
                        "enabled": True,
                        "alac": {"frameLength": 4096, "bitDepth": 24, "channels": 2, "maxFrameBytes": 9000,
                                 "avgBitRate": 1100000, "sampleRate": 96000}})
        dops = B("dOps", struct.pack(">BBHIhB", 0, 2, 312, 48000, 0, 0))
        tracks.append(trak(2, "soun", "Opus", 48000, 480000, "eng", audio_entry("Opus", 2, 16, 48000, [dops])))
        streams.append({"kind": "audio", "codec": "Opus", "codecName": "Opus", "sampleRate": 48000, "channels": 2,
                        "language": "eng", "trackId": 2, "handlerName": "Opus", "duration": ratio(480000, 48000),
                        "timescale": 48000, "enabled": True,
                        "opus": {"version": 0, "outputChannels": 2, "preSkip": 312, "inputSampleRate": 48000,
                                 "outputGain": 0, "mappingFamily": 0}})
        si, facts = streaminfo(44100, 1, 16, 441000)
        dfla = B("dfLa", full(0) + flac_block(0, si, last=True))
        tracks.append(trak(3, "soun", "Flac", 44100, 441000, "fra", audio_entry("fLaC", 1, 16, 44100, [dfla])))
        s = {"kind": "audio", "codec": "fLaC"}
        s.update(facts)
        s.update({"language": "fra", "trackId": 3, "handlerName": "Flac", "duration": ratio(441000, 44100),
                  "timescale": 44100, "enabled": True})
        streams.append(s)
        dur = 10000
    else:
        es = esds_box(0x40, 2, 4, 2, 0x300, 160000, 128000)
        # moov at the end: a language of 0 (a QuickTime writer's), not three letters: its number
        lang = 0 if variant == "end" else "eng"
        if variant == "elst":
            # An edit list (AAC's priming of 2,112 samples): the played duration
            tracks.append(mtrak(1, "soun", "SoundHandler", 44100, 1345050, lang,
                                audio_entry("mp4a", 2, 16, 44100, [es]), edts=elst_box([(30000, 2112, 1.0)])))
        else:
            tracks.append(trak(1, "soun", "SoundHandler", 44100, 1345050, lang, audio_entry("mp4a", 2, 16, 44100, [es])))
        streams.append({"kind": "audio", "codec": "mp4a", "codecName": "AAC LC", "sampleRate": 44100, "channels": 2,
                        "bitrate": 128000, "trackId": 1, "handlerName": "SoundHandler",
                        "duration": ratio(1345050, 44100), "timescale": 44100, "enabled": True,
                        "esds": {"objectType": 64, "objectTypeName": "MPEG-4 Audio", "streamType": 5,
                                 "bufferSize": 0x300, "maxBitrate": 160000, "avgBitrate": 128000,
                                 "audioObjectType": 2, "audioObjectTypeName": "AAC LC",
                                 "samplingFrequencyIndex": 4, "samplingFrequency": 44100,
                                 "channelConfiguration": 2}})
        dur = 30500
        if variant == "video":
            vis = B("avc1", bytes(6) + struct.pack(">H", 1) + bytes(16) + struct.pack(">HH", 64, 48) + bytes(50))
            tracks.append(trak(2, "vide", "VideoHandler", 30000, 915000, "und", vis))
            # Its entry's width and height, its tkhd's zeros (a matrix of 0s, no rotation)
            streams.append({"kind": "video", "codec": "avc1", "codecName": "H.264/AVC", "language": "und",
                            "trackId": 2, "handlerName": "VideoHandler", "duration": ratio(915000, 30000),
                            "timescale": 30000, "enabled": True, "width": 64, "height": 48,
                            "displayWidth": 0, "displayHeight": 0, "matrix": [0] * 9, "depth": 0})
    moov = B("moov", children=[mvhd(1000, dur)] + tracks + [udta])
    mdat = B("mdat", bytes(range(256)) * 8)
    boxes = [ftyp, mdat, moov] if variant == "end" else [ftyp, moov, mdat]
    out = bytearray()
    for b in boxes:
        out += b.build(len(out))
    if variant == "badilst":
        # the last item's size, past the ilst's end
        at = bad.at
        out[at:at + 4] = struct.pack(">I", bad.size + 40)
        return bytes(out), {"format": "m4a", "warnings": [{"code": "box", "offset": at}]}
    rec.structure = [b.nodes() for b in boxes]
    rec.details = {"majorBrand": brands[0].decode(), "minorVersion": 0x200,
                   "compatibleBrands": [x.decode() for x in brands],
                   "mvhd": mvhd_expect(1000, dur),
                   "tracks": len(tracks), "mdatOffset": mdat.at, "mdatSize": mdat.size}
    for t, s in zip(tracks, streams):
        s["range"] = {"start": t.at, "end": t.at + t.size}
    if variant != "lossless":
        if variant == "end":
            streams[0]["languageCode"] = 0
        else:
            streams[0]["language"] = "eng"
    rec.streams = streams
    ilst_expect(rec, items_b)
    c_at = udta.children[1].at + 8 + 4 + 4 + 1
    rec.chapters = [{"source": "m4a:chpl", "start": 0, "unit": "100 ns", "title": "Opening"},
                    {"source": "m4a:chpl", "start": 150000000, "unit": "100 ns", "title": "Second ✓"}]
    rec.duration(dur, 1000, "mvhd")
    if variant == "elst":
        streams[0]["edits"] = edits_expect([(30000, 2112, 1.0)])
        streams[0]["playedDuration"] = ratio(30000, 1000)
        rec.r["playedDuration"] = ratio(30000, 1000)
        rec.r["playedDurationFrom"] = "elst"
    return bytes(out), rec


# ---- the movies: MP4, MOV, 3GP --------------------------------------------------------------------

FROM_1904 = 2082844800


def iso_date(seconds_1970, nanos=0):
    import datetime
    t = datetime.datetime(1970, 1, 1, tzinfo=datetime.timezone.utc) + datetime.timedelta(seconds=seconds_1970)
    s = t.strftime("%Y-%m-%dT%H:%M:%S")
    if nanos:
        s += ("." + f"{nanos:09d}").rstrip("0")
    return s + "Z"


def mvhd_expect(scale, dur, created=3786825600, modified=3786825601, version=0):
    m = {"version": version, "creationTime": created}
    if created:
        m["creationDate"] = iso_date(created - FROM_1904)
    m["modificationTime"] = modified
    if modified:
        m["modificationDate"] = iso_date(modified - FROM_1904)
    m["timescale"] = scale
    m["duration"] = dur
    return m


def mvhd_at(scale, dur, created, modified):
    return B("mvhd", full(0) + struct.pack(">IIII", created, modified, scale, dur) +
             struct.pack(">IH", 0x10000, 0x100) + bytes(10) + bytes(36) + bytes(24) + struct.pack(">I", 3))


ONE = 0x10000
IDENTITY = [ONE, 0, 0, 0, ONE, 0, 0, 0, 0x40000000]
ROTATIONS = {0: (ONE, 0, 0, ONE), 90: (0, ONE, -ONE, 0), 180: (-ONE, 0, 0, -ONE), 270: (0, -ONE, ONE, 0)}


def matrix_for(rot, tx=0, ty=0):
    a, b, c, d = ROTATIONS[rot]
    return [a, b, 0, c, d, 0, tx, ty, 0x40000000]


def rotation_of(m):
    if m[2] or m[5] or m[8] != 0x40000000:
        return None
    for r, (a, b, c, d) in ROTATIONS.items():
        if (m[0], m[1], m[3], m[4]) == (a, b, c, d):
            return r
    return None


def tkhd_video(tid, dur, matrix, w, h, flags=3, version=0):
    if version == 0:
        body = full(0, flags) + struct.pack(">IIIII", 0, 0, tid, 0, dur)
    else:
        body = full(1, flags) + struct.pack(">QQIIQ", 0, 0, tid, 0, dur)
    body += bytes(8) + struct.pack(">hhhh", 0, 0, 0, 0) + struct.pack(">9i", *matrix) + struct.pack(">II", w, h)
    return B("tkhd", body)


def fixed_value(v):
    return v // ONE if v % ONE == 0 else ratio(v, ONE)


def visual_entry(fourcc, w, h, kids, compressor="", depth=24):
    cn = compressor.encode()
    name = bytes([len(cn)]) + cn + bytes(31 - len(cn))
    head = bytes(6) + struct.pack(">H", 1) + bytes(16) + struct.pack(">HH", w, h) + \
        struct.pack(">II", 0x480000, 0x480000) + bytes(4) + struct.pack(">H", 1) + name + struct.pack(">hh", depth, -1)
    return B(fourcc, head + b"".join(k.build(0) for k in kids))


AVC_PROFILES = {66: "Baseline", 77: "Main", 88: "Extended", 100: "High", 110: "High 10", 122: "High 4:2:2",
                244: "High 4:4:4 Predictive", 44: "CAVLC 4:4:4 Intra"}
HEVC_PROFILES = {1: "Main", 2: "Main 10", 3: "Main Still Picture", 4: "Format range extensions"}
PRIMARIES = {1: "BT.709", 2: "unspecified", 9: "BT.2020", 12: "SMPTE EG 432-1 (Display P3)", 6: "SMPTE 170M (BT.601 525)"}
TRANSFERS = {1: "BT.709", 2: "unspecified", 13: "IEC 61966-2-1 (sRGB)", 16: "SMPTE ST 2084 (PQ)", 18: "ARIB STD-B67 (HLG)",
             6: "SMPTE 170M (BT.601)"}
MATRICES = {0: "Identity (RGB)", 1: "BT.709", 2: "unspecified", 6: "SMPTE 170M (BT.601 525)",
            9: "BT.2020 non-constant luminance"}


def avcc_box(profile, compat, level, sps=(b"\x67\x64\x00\x1f\xac\xd9",), pps=(b"\x68\xeb\xe3",)):
    b = bytes([1, profile, compat, level, 0xFC | 3, 0xE0 | len(sps)])
    for x in sps:
        b += struct.pack(">H", len(x)) + x
    b += bytes([len(pps)])
    for x in pps:
        b += struct.pack(">H", len(x)) + x
    facts = {"configurationVersion": 1, "profile": profile, "profileCompatibility": f"{compat:02X}", "level": level,
             "nalLengthSize": 4, "sequenceParameterSets": len(sps), "pictureParameterSets": len(pps)}
    if profile in AVC_PROFILES:
        facts["profileName"] = AVC_PROFILES[profile]
    return B("avcC", b), facts


def hvcc_box(space, tier, prof, compat, constraints, level, chroma, luma, chromab, avg, const, layers, nal, arrays):
    b = bytes([1, (space << 6) | (tier << 5) | prof]) + struct.pack(">I", compat) + constraints + bytes([level])
    b += struct.pack(">H", 0xF000) + bytes([0xFC, 0xFC | chroma, 0xF8 | (luma - 8), 0xF8 | (chromab - 8)])
    b += struct.pack(">H", avg) + bytes([(const << 6) | (layers << 3) | (1 << 2) | (nal - 1), len(arrays)])
    for typ, nals in arrays:
        b += bytes([0x80 | typ]) + struct.pack(">H", len(nals))
        for n in nals:
            b += struct.pack(">H", len(n)) + n
    facts = {"configurationVersion": 1, "profileSpace": space, "tier": "High" if tier else "Main", "profile": prof,
             "profileCompatibility": f"{compat:08X}", "constraints": hexu(constraints), "level": level,
             "chromaFormat": chroma, "chromaFormatName": ["4:0:0", "4:2:0", "4:2:2", "4:4:4"][chroma],
             "bitDepthLuma": luma, "bitDepthChroma": chromab, "avgFrameRate": avg, "constantFrameRate": const,
             "temporalLayers": layers, "nalLengthSize": nal,
             "arrays": [{"nalUnitType": t, "count": len(n)} for t, n in arrays]}
    if prof in HEVC_PROFILES:
        facts["profileName"] = HEVC_PROFILES[prof]
    return B("hvcC", b), facts


def av1c_box(profile, level, tier, high, twelve, mono, sx, sy, pos):
    b = bytes([0x81, (profile << 5) | level,
               (tier << 7) | (high << 6) | (twelve << 5) | (mono << 4) | (sx << 3) | (sy << 2) | pos, 0])
    bits = (12 if twelve and profile == 2 else 10) if high else 8
    facts = {"profile": profile, "level": level, "tier": tier, "bitDepth": bits, "monochrome": bool(mono),
             "chromaSubsamplingX": sx, "chromaSubsamplingY": sy, "chromaSamplePosition": pos}
    return B("av1C", b), facts, f"av01.{profile}.{level:02d}{'H' if tier else 'M'}.{bits:02d}"


def vpcc_box(profile, level, bits, chroma, rng, prim, trc, mat):
    b = full(1) + bytes([profile, level, (bits << 4) | (chroma << 1) | rng, prim, trc, mat]) + struct.pack(">H", 0)
    facts = {"profile": profile, "level": level, "bitDepth": bits, "chromaSubsampling": chroma, "fullRange": bool(rng),
             "colourPrimaries": prim, "transferCharacteristics": trc, "matrixCoefficients": mat}
    return B("vpcC", b), facts, f"vp09.{profile:02d}.{level:02d}.{bits:02d}"


def colr_nclx(prim, trc, mat, full_range, qt=False):
    if qt:
        b = B("colr", b"nclc" + struct.pack(">HHH", prim, trc, mat))
    else:
        b = B("colr", b"nclx" + struct.pack(">HHH", prim, trc, mat) + bytes([0x80 if full_range else 0]))
    facts = {"type": "nclc" if qt else "nclx", "colourPrimaries": prim, "transferCharacteristics": trc,
             "matrixCoefficients": mat}
    for k, table, v in (("colourPrimariesName", PRIMARIES, prim), ("transferCharacteristicsName", TRANSFERS, trc),
                        ("matrixCoefficientsName", MATRICES, mat)):
        if v in table:
            facts[k] = table[v]
    if not qt:
        facts["fullRange"] = full_range
    return b, facts


def srational(num, den):
    r = {"num": num, "den": den}
    d = exact_decimal(num, den)
    if d is not None:
        r["decimal"] = d
    return r


def elst_box(edits, version=0):
    b = full(version) + struct.pack(">I", len(edits))
    for seg, mt, rate in edits:
        r = int(rate * ONE)
        if version == 0:
            b += struct.pack(">Iii", seg, mt, r)
        else:
            b += struct.pack(">Qqi", seg, mt, r)
    return B("edts", children=[B("elst", b)])


def edits_expect(edits):
    return [{"segmentDuration": s, "mediaTime": m, "mediaRate": exact_decimal(int(r * ONE), ONE)} for s, m, r in edits]


def stts_box(entries):
    return B("stts", full(0) + struct.pack(">I", len(entries)) + b"".join(struct.pack(">II", n, d) for n, d in entries))


def hdlr_qt(kind, name):
    n = name.encode()
    return B("hdlr", full(0) + b"mhlr" + kind.encode() + bytes(12) + bytes([len(n)]) + n)


def mtrak(tid, kind, hname, scale, dur, lang, entry, tk=None, edts=None, stts=None, qt=False, mv_dur=None):
    head = {"vide": "vmhd", "soun": "smhd"}.get(kind, "gmhd" if qt else "nmhd")
    stbl = B("stbl", children=[B("stsd", children=[entry], prefix=full(0) + struct.pack(">I", 1)),
                               stts if stts is not None else B("stts", full(0) + bytes(4)),
                               B("stsz", full(0) + bytes(8)), B("stco", full(0) + bytes(4))])
    minf = B("minf", children=[B(head, full(0) + bytes(4)),
                               B("dinf", children=[B("dref", children=[B("url ", full(0, 1))],
                                                     prefix=full(0) + struct.pack(">I", 1))]), stbl])
    h = hdlr_qt(kind, hname) if qt else hdlr(kind, hname)
    kids = [tk if tk is not None else tkhd(tid, mv_dur if mv_dur is not None else dur * 1000 // scale)]
    if edts is not None:
        kids.append(edts)
    kids.append(B("mdia", children=[mdhd(scale, dur, lang), h, minf]))
    return B("trak", children=kids)


def track_expect(kind, codec, name, tid, hname, scale, dur, lang, extra=None, enabled=True):
    s = {"kind": kind, "codec": codec}
    if name:
        s["codecName"] = name
    if extra:
        s.update(extra)
    if isinstance(lang, int):
        s["languageCode"] = lang
    else:
        s["language"] = lang
    s.update({"trackId": tid, "handlerName": hname, "duration": ratio(dur, scale), "timescale": scale,
              "enabled": enabled})
    return s


def video_expect(entry_w, entry_h, matrix, tkw, tkh, frame=None, codecs=None, depth=24, compressor=None):
    v = {}
    if codecs:
        v["codecs"] = codecs
    v["width"], v["height"] = entry_w, entry_h
    v["displayWidth"], v["displayHeight"] = fixed_value(tkw), fixed_value(tkh)
    r = rotation_of(matrix)
    if r is not None:
        v["rotation"] = r
    if not (r == 0 and matrix[6] == 0 and matrix[7] == 0):
        v["matrix"] = list(matrix)
    if frame:
        scale, delta, count = frame
        v["frameRate"] = rate_value(scale, delta)
        v["frameCount"] = count
    v["depth"] = depth
    if compressor:
        v["compressorName"] = compressor
    return v


def keys_box(keys):
    b = full(0) + struct.pack(">I", len(keys))
    for k in keys:
        kb = k.encode()
        b += struct.pack(">I", 8 + len(kb)) + b"mdta" + kb
    return B("keys", b)


def qt_meta(keys, values):
    """QuickTime's metadata: hdlr 'mdta', keys, and ilst items by their keys' indexes. `values`:
    (key index, [data boxes])"""
    items = [B(struct.pack(">I", i).decode("latin-1"), children=ds) for i, ds in values]
    ilst = B("ilst", children=items)
    meta = B("meta", children=[B("hdlr", full(0) + bytes(4) + b"mdta" + bytes(12) + b"\0"), keys_box(keys), ilst])
    return meta, items


QT_COMMON = {"com.apple.quicktime.title": "title", "com.apple.quicktime.artist": "artist",
             "com.apple.quicktime.album": "album", "com.apple.quicktime.creationdate": "date",
             "com.apple.quicktime.genre": "genre", "com.apple.quicktime.comment": "comment",
             "com.apple.quicktime.composer": "composer", "com.apple.quicktime.copyright": "copyright",
             "com.apple.quicktime.description": "description", "com.apple.quicktime.make": "make",
             "com.apple.quicktime.model": "model", "com.apple.quicktime.software": "software"}


def qt_meta_expect(rec, keys, items):
    out = []
    for it in items:
        idx = struct.unpack(">I", it.t.encode("latin-1"))[0]
        key = keys[idx - 1]
        o = {"key": key, "namespace": "mdta", "index": idx, "offset": it.at, "size": it.size, "data": []}
        first = True
        for d in it.children:
            typ = struct.unpack(">I", d.payload[:4])[0] & 0xFFFFFF
            v = d.payload[8:]
            e = {"type": typ}
            if typ == 1:
                e["value"] = v.decode()
                if first and key in QT_COMMON and v:
                    rec.tag("quicktime", QT_COMMON[key], v.decode())
                first = False
            elif typ == 23:
                e["value"] = struct.unpack(">f", v)[0]
            elif typ == 24:
                e["value"] = struct.unpack(">d", v)[0]
            elif typ in (21, 22):
                e["value"] = int.from_bytes(v, "big", signed=(typ == 21))
            elif typ in (13, 14):
                e["dataOffset"], e["dataSize"] = d.at + 16, len(v)
                if key == "com.apple.quicktime.artwork":
                    rec.picture("quicktime:artwork", {13: "image/jpeg", 14: "image/png"}[typ], d.at + 16, len(v), v)
            o["data"].append(e)
        out.append(o)
    rec.member("quicktime", "items", out)


def qt_text(text, lang="eng"):
    t = text.encode()
    code = lang if isinstance(lang, int) else lang_code(lang)
    return struct.pack(">HH", len(t), code) + t


def qt_text_expect(box, values):
    """A user data text item's record: its values ((text, lang) with their offsets)"""
    vals = []
    p = box.at + 8
    for text, lang in values:
        t = text.encode()
        e = {}
        if isinstance(lang, int):
            e["macLanguage"] = lang
        else:
            e["language"] = lang
        e["value"] = text
        vals.append(e)
        p += 4 + len(t)
    return {"key": box.t.replace("\xa9", "©"), "offset": box.at, "size": box.size, "values": vals}


def gps_iso(rec, text, lat, lon, alt=None, source="quicktime:location.ISO6709"):
    g = {"latitude": lat, "longitude": lon}
    if alt is not None:
        g["altitude"] = alt
    g["text"] = text
    g["source"] = source
    rec.r.setdefault("gps", g)


def mp4_movie(variant="mp4"):
    """MP4 (H.264 rotated 90 degrees, with avcC, pasp, colr, btrt, one stts entry, an edit list;
    AAC with priming in its edit list; iTunes' ilst; udta's ©xyz and a ©too of data boxes).
    `variant`: "shear" (a matrix that isn't a rotation), "size0" (moov last, of size 0 to the end)"""
    rec = ARec("mp4", "video/mp4")
    brands = [b"isom", b"iso2", b"avc1", b"mp41"]
    ftyp = B("ftyp", brands[0] + struct.pack(">I", 0x200) + b"".join(brands))
    scale = 600
    avcc, avc_facts = avcc_box(100, 0, 40)
    colr, colr_facts = colr_nclx(1, 1, 1, False)
    vkids = [avcc, colr, B("pasp", struct.pack(">II", 1, 1)), B("btrt", struct.pack(">III", 0, 9000000, 8000000))]
    ventry = visual_entry("avc1", 1920, 1080, vkids, compressor="", depth=24)
    if variant == "shear":
        matrix = [ONE, 0x4000, 0, 0, ONE, 0, 0, 0, 0x40000000]
    else:
        matrix = matrix_for(90, 1080 << 16, 0)
    vedits = [(6006, 0, 1.0)]
    vtk = tkhd_video(1, 6006, matrix, 1920 << 16, 1080 << 16)
    vtrak = mtrak(1, "vide", "VideoHandler", 30000, 300300, "und", ventry, tk=vtk, edts=elst_box(vedits),
                  stts=stts_box([(300, 1001)]))
    es = esds_box(0x40, 2, 3, 2, 0x300, 192000, 128000)
    aentry = audio_entry("mp4a", 2, 16, 48000, [es])
    aedits = [(6000, 1024, 1.0)]
    atrak = mtrak(2, "soun", "SoundHandler", 48000, 481024, "eng", aentry, edts=elst_box(aedits), mv_dur=6000)
    items_b = [item(ikey("©nam"), data_box(1, "A Phone Video".encode())),
               item(ikey("©too"), data_box(1, b"Our MP4 writer"))]
    meta = B("meta", children=[hdlr("mdir", ""), B("ilst", children=items_b)], prefix=full(0))
    xyz = B("\xa9xyz", qt_text("+40.20361-075.00417/"))
    too = B("\xa9too", children=[data_box(1, b"Lavf61.7.100")])
    other = B("Xtra", b"\x00\x01\x02")
    udta = B("udta", children=[meta, xyz, too, other])
    moov = B("moov", children=[mvhd(scale, 6006), vtrak, atrak, udta], size0=(variant == "size0"))
    mdat = B("mdat", bytes(range(256)) * 4)
    boxes = [ftyp, mdat, moov] if variant == "size0" else [ftyp, moov, mdat]
    out = bytearray()
    for b in boxes:
        out += b.build(len(out))
    rec.structure = [b.nodes() for b in boxes]
    rec.details = {"majorBrand": "isom", "minorVersion": 0x200, "compatibleBrands": [x.decode() for x in brands],
                   "mvhd": mvhd_expect(scale, 6006), "tracks": 2, "mdatOffset": mdat.at, "mdatSize": mdat.size}
    v = track_expect("video", "avc1", "H.264/AVC", 1, "VideoHandler", 30000, 300300, "und",
                     video_expect(1920, 1080, matrix, 1920 << 16, 1080 << 16, frame=(30000, 1001, 300),
                                  codecs="avc1.640028"))
    v["bitrate"] = 8000000
    v["edits"] = edits_expect(vedits)
    v["playedDuration"] = ratio(6006, scale)
    v["pixelAspectRatio"] = {"hSpacing": 1, "vSpacing": 1}
    v["colour"] = colr_facts
    v["avcC"] = avc_facts
    v["btrt"] = {"bufferSize": 0, "maxBitrate": 9000000, "avgBitrate": 8000000}
    v["range"] = {"start": vtrak.at, "end": vtrak.at + vtrak.size}
    a = track_expect("audio", "mp4a", "AAC LC", 2, "SoundHandler", 48000, 481024, "eng",
                     {"sampleRate": 48000, "channels": 2, "bitrate": 128000})
    a["edits"] = edits_expect(aedits)
    a["playedDuration"] = ratio(6000, scale)
    a["esds"] = {"objectType": 64, "objectTypeName": "MPEG-4 Audio", "streamType": 5, "bufferSize": 0x300,
                 "maxBitrate": 192000, "avgBitrate": 128000, "audioObjectType": 2, "audioObjectTypeName": "AAC LC",
                 "samplingFrequencyIndex": 3, "samplingFrequency": 48000, "channelConfiguration": 2}
    rec.streams = [v, a]
    ilst_expect(rec, items_b)
    gps_iso(rec, "+40.20361-075.00417/", 40.20361, -75.00417, source="udta:©xyz")
    rec.tag("udta", "encoder", "Lavf61.7.100")
    rec.member("udta", "items", [
        qt_text_expect(xyz, [("+40.20361-075.00417/", "eng")]),
        {"key": "©too", "offset": too.at, "size": too.size, "data": [{"type": 1, "value": "Lavf61.7.100"}]},
        {"key": "Xtra", "offset": other.at, "size": other.size}])
    rec.duration(6006, scale, "mvhd")
    rec.r["playedDuration"] = ratio(6006, scale)
    rec.r["playedDurationFrom"] = "elst"
    return bytes(out), rec


def mov_movie(ftyp_=True):
    """MOV: 'qt  ' (or no ftyp: wide, mdat, moov), HEVC rotated 180 with hvcC, nclc and clap; LPCM in a
    sound description v2; a timecode track and a text track (no edit lists: no played duration);
    QuickTime metadata (keys: title, make, model, software, creationdate, a location, a float, artwork);
    udta's ©xyz (a second location: the first stated is kept); handler names as Pascal strings"""
    rec = ARec("mov", "video/quicktime")
    scale = 600
    hvcc, hv_facts = hvcc_box(0, 0, 2, 0x20000000, b"\x90\x00\x00\x00\x00\x00", 123, 1, 10, 10, 0, 0, 1, 4,
                              [(32, [b"\x40\x01\x0c"]), (33, [b"\x42\x01\x01", b"\x42\x01\x02"]), (34, [b"\x44\x01"])])
    colr, colr_facts = colr_nclx(9, 18, 9, False, qt=True)
    clap = B("clap", struct.pack(">8i", 3840, 1, 2160, 1, -2, 1, 0, 1))
    ventry = visual_entry("hvc1", 3840, 2160, [hvcc, colr, clap], compressor="HEVC", depth=24)
    matrix = matrix_for(180, 3840 << 16, 2160 << 16)
    vedits = [(300, -1, 1.0), (5700, 0, 1.0)]
    vtrak = mtrak(1, "vide", "Core Media Video", 600, 5700, "und", ventry,
                  tk=tkhd_video(1, 6000, matrix, 3840 << 16, 2160 << 16), edts=elst_box(vedits),
                  stts=stts_box([(570, 10)]), qt=True)
    lpcm = B("lpcm", bytes(6) + struct.pack(">H", 1) + struct.pack(">HHI", 2, 0, 0) +
             struct.pack(">HHhHI", 3, 16, -2, 0, 65536) + struct.pack(">I", 72) + struct.pack(">d", 48000.0) +
             struct.pack(">IIIIII", 2, 0x7F000000, 24, 12, 6, 1))
    aedits = [(6000, 0, 1.0)]
    atrak = mtrak(2, "soun", "Core Media Audio", 48000, 480000, "eng", lpcm, edts=elst_box(aedits), qt=True,
                  mv_dur=6000)
    tc = B("tmcd", bytes(6) + struct.pack(">H", 1) + bytes(4) + struct.pack(">IIIBB", 0, 600, 20, 30, 0))
    tctrak = mtrak(3, "tmcd", "Core Media Time Code", 600, 6000, "und", tc, qt=True, mv_dur=6000)
    tx = B("text", bytes(6) + struct.pack(">H", 1) + bytes(40))
    txtrak = mtrak(4, "text", "Core Media Text", 600, 6000, "eng", tx, qt=True, mv_dur=6000)
    img = tiny_picture(158)
    keys = ["com.apple.quicktime.title", "com.apple.quicktime.make", "com.apple.quicktime.model",
            "com.apple.quicktime.software", "com.apple.quicktime.creationdate",
            "com.apple.quicktime.location.ISO6709", "com.apple.quicktime.location.accuracy.horizontal",
            "com.apple.quicktime.artwork"]
    meta, items = qt_meta(keys, [(1, [data_box(1, "A Day Out".encode())]),
                                 (2, [data_box(1, b"Apple")]), (3, [data_box(1, b"iPhone 15")]),
                                 (4, [data_box(1, b"17.1")]),
                                 (5, [data_box(1, b"2024-05-06T12:34:56+0200")]),
                                 (6, [data_box(1, b"+37.3349-122.0090+010.000/")]),
                                 (7, [data_box(23, struct.pack(">f", 4.75))]),
                                 (8, [data_box(13, img)])])
    xyz = B("\xa9xyz", qt_text("+51.5007-000.1246/", 0))
    udta = B("udta", children=[xyz])
    moov = B("moov", children=[mvhd(scale, 6000), vtrak, atrak, tctrak, txtrak, meta, udta])
    mdat = B("mdat", bytes(range(256)) * 4)
    if ftyp_:
        brands = [b"qt  ", b"qt  "]
        boxes = [B("ftyp", brands[0] + struct.pack(">I", 0x200) + b"".join(brands[1:])), mdat, moov]
    else:
        boxes = [B("wide", b""), mdat, moov]
    out = bytearray()
    for b in boxes:
        out += b.build(len(out))
    rec.structure = [b.nodes() for b in boxes]
    rec.details = {"mvhd": mvhd_expect(scale, 6000), "tracks": 4, "mdatOffset": mdat.at, "mdatSize": mdat.size}
    if ftyp_:
        rec.details.update({"majorBrand": "qt  ", "minorVersion": 0x200, "compatibleBrands": ["qt  "]})
    v = track_expect("video", "hvc1", "H.265/HEVC", 1, "Core Media Video", 600, 5700, "und",
                     video_expect(3840, 2160, matrix, 3840 << 16, 2160 << 16, frame=(600, 10, 570), compressor="HEVC"))
    v["edits"] = edits_expect(vedits)
    v["playedDuration"] = ratio(6000, scale)
    v["colour"] = colr_facts
    v["cleanAperture"] = {"width": srational(3840, 1), "height": srational(2160, 1),
                          "horizOffset": srational(-2, 1), "vertOffset": srational(0, 1)}
    v["hvcC"] = hv_facts
    v["range"] = {"start": vtrak.at, "end": vtrak.at + vtrak.size}
    a = track_expect("audio", "lpcm", "PCM", 2, "Core Media Audio", 48000, 480000, "eng",
                     {"sampleRate": 48000, "channels": 2, "bitsPerSample": 24})
    a["edits"] = edits_expect(aedits)
    a["playedDuration"] = ratio(6000, scale)
    t = track_expect("timecode", "tmcd", "Timecode", 3, "Core Media Time Code", 600, 6000, "und")
    t["timecode"] = {"flags": 0, "dropFrame": False, "timescale": 600, "frameDuration": 20, "framesPerSecond": 30}
    x = track_expect("text", "text", "QuickTime Text", 4, "Core Media Text", 600, 6000, "eng")
    rec.streams = [v, a, t, x]
    for s_, tr in zip(rec.streams, (vtrak, atrak, tctrak, txtrak)):
        s_["range"] = {"start": tr.at, "end": tr.at + tr.size}
    qt_meta_expect(rec, keys, items)
    gps_iso(rec, "+37.3349-122.0090+010.000/", 37.3349, -122.009, 10.0)
    rec.member("udta", "items", [qt_text_expect(xyz, [("+51.5007-000.1246/", 0)])])
    rec.duration(6000, scale, "mvhd")
    return bytes(out), rec


def gpp_box(t, body):
    return B(t, full(0) + body)


def gpp_movie(two=False):
    """3GP (3gp6; or 3G2, 3g2a): MPEG-4 Visual (esds) and AMR-NB tracks, 3GPP TS 26.244's user data:
    titl, perf, auth, albm with a track, yrrc, gnre, cprt, dscp, rtng, clsf, kywd, loci (the GPS);
    a display width of 176.5. The 3G2 has a ©xyz in degrees and minutes instead"""
    word = "3g2" if two else "3gp"
    rec = ARec(word, "video/3gpp2" if two else "video/3gpp")
    brands = [b"3g2a", b"3g2a", b"isom"] if two else [b"3gp6", b"3gp6", b"isom"]
    ftyp = B("ftyp", brands[0] + struct.pack(">I", 0) + b"".join(brands[1:]))
    dec = bytes([0x20, (4 << 2) | 1]) + (0x4000).to_bytes(3, "big") + struct.pack(">II", 384000, 256000) + \
        bytes([5, 4]) + b"\x00\x00\x01\xb0"
    es = struct.pack(">HB", 1, 0) + bytes([4, len(dec)]) + dec + bytes([6, 1, 2])
    vesds = B("esds", full(0) + bytes([3, len(es)]) + es)
    ventry = visual_entry("mp4v", 176, 144, [vesds], compressor="", depth=24)
    tkw = (176 << 16) | 0x8000
    vtrak = mtrak(1, "vide", "VideoHandler", 15, 150, "eng", ventry,
                  tk=tkhd_video(1, 10000, IDENTITY, tkw, 144 << 16), stts=stts_box([(150, 1)]))
    damr = B("damr", b"FFMP" + bytes([0, 0x81, 0xFF, 0, 1]))
    aentry = audio_entry("samr", 1, 16, 8000, [damr])
    atrak = mtrak(2, "soun", "SoundHandler", 8000, 80000, "eng", aentry)
    eng = struct.pack(">H", lang_code("eng"))
    u = [gpp_box("titl", eng + "3GP Title".encode() + b"\0"),
         gpp_box("perf", eng + "﻿Performer ☺".encode("utf-16-be") + b"\0\0"),
         gpp_box("auth", eng + b"An Author\0"),
         gpp_box("albm", eng + b"An Album\0" + bytes([7])),
         gpp_box("yrrc", struct.pack(">H", 2024)),
         gpp_box("gnre", eng + b"Documentary\0"),
         gpp_box("cprt", eng + b"2024 Us\0"),
         gpp_box("dscp", eng + b"A description\0"),
         gpp_box("rtng", b"NONE" + b"ALL " + eng + b"Fine\0"),
         gpp_box("clsf", b"SELF" + struct.pack(">H", 3) + eng + b"Home\0"),
         gpp_box("kywd", eng + bytes([2]) + bytes([4]) + b"one\0" + bytes([4]) + b"two\0"),
         gpp_box("loci", eng + b"Harbour\0" + bytes([1]) +
                 struct.pack(">iii", int(-122.5 * ONE), int(37.25 * ONE), int(12.75 * ONE)) + b"Earth\0" + b"A note\0")]
    if two:
        u = u[:1] + [B("\xa9xyz", qt_text("+4012.2166-07500.2502/"))]
    udta = B("udta", children=u)
    moov = B("moov", children=[mvhd(1000, 10000), vtrak, atrak, udta])
    mdat = B("mdat", bytes(64))
    boxes = [ftyp, moov, mdat]
    out = bytearray()
    for b in boxes:
        out += b.build(len(out))
    rec.structure = [b.nodes() for b in boxes]
    rec.details = {"majorBrand": brands[0].decode(), "minorVersion": 0,
                   "compatibleBrands": [x.decode() for x in brands[1:]],
                   "mvhd": mvhd_expect(1000, 10000), "tracks": 2, "mdatOffset": mdat.at, "mdatSize": mdat.size}
    v = track_expect("video", "mp4v", "MPEG-4 Visual", 1, "VideoHandler", 15, 150, "eng",
                     video_expect(176, 144, IDENTITY, tkw, 144 << 16, frame=(15, 1, 150)))
    v["bitrate"] = 256000
    v["esds"] = {"objectType": 32, "objectTypeName": "MPEG-4 Visual", "streamType": 4, "bufferSize": 0x4000,
                 "maxBitrate": 384000, "avgBitrate": 256000}
    a = track_expect("audio", "samr", "AMR-NB", 2, "SoundHandler", 8000, 80000, "eng",
                     {"sampleRate": 8000, "channels": 1})
    rec.streams = [v, a]
    for s_, tr in zip(rec.streams, (vtrak, atrak)):
        s_["range"] = {"start": tr.at, "end": tr.at + tr.size}
    items = []

    def base(b):
        return {"key": b.t, "offset": b.at, "size": b.size}
    for b in u:
        o = base(b)
        if b.t == "titl":
            o.update({"language": "eng", "value": "3GP Title"})
            rec.tag("3gpp", "title", "3GP Title")
        elif b.t == "perf":
            o.update({"language": "eng", "value": "Performer ☺"})
            rec.tag("3gpp", "artist", "Performer ☺")
        elif b.t == "auth":
            o.update({"language": "eng", "value": "An Author"})
        elif b.t == "albm":
            o.update({"language": "eng", "value": "An Album", "track": 7})
            rec.tag("3gpp", "album", "An Album")
        elif b.t == "yrrc":
            o["year"] = 2024
            rec.tag("3gpp", "date", 2024)
        elif b.t == "gnre":
            o.update({"language": "eng", "value": "Documentary"})
            rec.tag("3gpp", "genre", "Documentary")
        elif b.t == "cprt":
            o.update({"language": "eng", "value": "2024 Us"})
            rec.tag("3gpp", "copyright", "2024 Us")
        elif b.t == "dscp":
            o.update({"language": "eng", "value": "A description"})
            rec.tag("3gpp", "description", "A description")
        elif b.t == "rtng":
            o.update({"entity": "NONE", "criteria": "ALL ", "language": "eng", "value": "Fine"})
        elif b.t == "clsf":
            o.update({"entity": "SELF", "table": 3, "language": "eng", "value": "Home"})
        elif b.t == "kywd":
            o.update({"language": "eng", "keywords": ["one", "two"]})
        elif b.t == "loci":
            o.update({"language": "eng", "name": "Harbour", "role": 1,
                      "longitude": srational(int(-122.5 * ONE), ONE), "latitude": srational(int(37.25 * ONE), ONE),
                      "altitude": srational(int(12.75 * ONE), ONE), "astronomicalBody": "Earth", "notes": "A note"})
            rec.r["gps"] = {"latitude": 37.25, "longitude": -122.5, "altitude": 12.75, "source": "3gpp:loci"}
        else:
            continue
        items.append(o)
    rec.member("3gpp", "items", items)
    if two:
        xyz = u[1]
        rec.member("udta", "items", [qt_text_expect(xyz, [("+4012.2166-07500.2502/", "eng")])])
        rec.r["gps"] = {"latitude": 40 + 12.2166 / 60 + 0 / 3600, "longitude": -(75 + 0.2502 / 60 + 0 / 3600),
                        "text": "+4012.2166-07500.2502/", "source": "udta:©xyz"}
    rec.duration(10000, 1000, "mvhd")
    return bytes(out), rec


def fragmented_mp4():
    """A fragmented MP4: moov with mvex (mehd, two trex) and an mvhd duration of 0 (mehd's is the
    duration), AV1 (av1C) and VP9 (vpcC) tracks; a sidx, then two moofs and mdats, and an mfra"""
    rec = ARec("mp4", "video/mp4")
    brands = [b"iso6", b"iso6", b"cmfc", b"dash"]
    ftyp = B("ftyp", brands[0] + struct.pack(">I", 0) + b"".join(brands[1:]))
    av1c, av_facts, av_codecs = av1c_box(0, 8, 0, 1, 0, 0, 1, 1, 0)
    colr, colr_facts = colr_nclx(9, 16, 9, True)
    ventry = visual_entry("av01", 1280, 720, [av1c, colr], compressor="", depth=24)
    vtrak = mtrak(1, "vide", "VideoHandler", 90000, 0, "und", ventry,
                  tk=tkhd_video(1, 0, IDENTITY, 1280 << 16, 720 << 16), stts=stts_box([]))
    vpcc, vp_facts, vp_codecs = vpcc_box(0, 31, 8, 1, 0, 1, 1, 1)
    vp = visual_entry("vp09", 640, 360, [vpcc], compressor="", depth=24)
    vptrak = mtrak(2, "vide", "VideoHandler", 30, 0, "und", vp,
                   tk=tkhd_video(2, 0, IDENTITY, 640 << 16, 360 << 16), stts=stts_box([]))
    mvex = B("mvex", children=[B("mehd", full(0) + struct.pack(">I", 12000)),
                               B("trex", full(0) + struct.pack(">IIIII", 1, 1, 0, 0, 0)),
                               B("trex", full(0) + struct.pack(">IIIII", 2, 1, 0, 0, 0))])
    moov = B("moov", children=[mvhd(1000, 0), vtrak, vptrak, mvex])
    sidx = B("sidx", full(0) + struct.pack(">IIIIHH", 1, 90000, 0, 0, 0, 2) +
             struct.pack(">III", 100, 540000, 0x90000000) * 2)

    def moof(n):
        return B("moof", children=[B("mfhd", full(0) + struct.pack(">I", n)),
                                   B("traf", children=[B("tfhd", full(0, 0x20000) + struct.pack(">I", 1)),
                                                       B("trun", full(0, 1) + struct.pack(">Ii", 0, 0))])])
    boxes = [ftyp, moov, sidx, moof(1), B("mdat", bytes(32)), moof(2), B("mdat", bytes(48)),
             B("mfra", children=[B("mfro", full(0) + struct.pack(">I", 16))])]
    out = bytearray()
    for b in boxes:
        out += b.build(len(out))
    rec.structure = [b.nodes() for b in boxes]
    rec.details = {"majorBrand": "iso6", "minorVersion": 0, "compatibleBrands": [x.decode() for x in brands[1:]],
                   "mvhd": mvhd_expect(1000, 0), "mvex": {"fragmentDuration": 12000, "trackExtends": 2},
                   "tracks": 2, "mdatOffset": boxes[4].at, "mdatSize": boxes[4].size, "mdats": 2, "fragments": 2,
                   "sidx": [{"version": 0, "referenceId": 1, "timescale": 90000, "earliestPresentationTime": 0,
                             "firstOffset": 0, "references": 2}]}
    v = track_expect("video", "av01", "AV1", 1, "VideoHandler", 90000, 0, "und",
                     video_expect(1280, 720, IDENTITY, 1280 << 16, 720 << 16, codecs=av_codecs))
    v["colour"] = colr_facts
    v["av1C"] = av_facts
    w = track_expect("video", "vp09", "VP9", 2, "VideoHandler", 30, 0, "und",
                     video_expect(640, 360, IDENTITY, 640 << 16, 360 << 16, codecs=vp_codecs))
    w["vpcC"] = vp_facts
    rec.streams = [v, w]
    for s_, tr in zip(rec.streams, (vtrak, vptrak)):
        s_["range"] = {"start": tr.at, "end": tr.at + tr.size}
    rec.duration(12000, 1000, "mehd")
    return bytes(out), rec


def mp4_box_past_end():
    """An MP4 whose last box (mdat) says it runs past the file"""
    d, rec = mp4_movie()
    b = bytearray(d)
    at = rec.details["mdatOffset"]
    b[at:at + 4] = struct.pack(">I", rec.details["mdatSize"] + 1000)
    return bytes(b), {"format": "mp4", "warnings": [{"code": "box", "offset": at}]}


def movie_cases():
    cs = []
    d, r = mp4_movie()
    cs.append(audio_ok("MP4: H.264 rotated 90, avcC, colr, pasp, btrt, one stts entry, edit lists, AAC, ilst, udta's ©xyz", d, r))
    mp4_data, mp4_rec = d, r
    d, r = mp4_movie("shear")
    cs.append(audio_ok("MP4: a tkhd matrix that isn't a rotation", d, r))
    d, r = mp4_movie("size0")
    cs.append(audio_ok("MP4: moov last, of size 0 (to the end)", d, r))
    d, r = mov_movie()
    cs.append(audio_ok("MOV: HEVC rotated 180, hvcC, nclc, clap, LPCM v2, timecode and text tracks, QuickTime metadata, a location, artwork", d, r))
    mov_data, mov_rec = d, r
    d, r = mov_movie(ftyp_=False)
    cs.append(audio_ok("MOV: QuickTime without ftyp (wide, mdat, moov)", d, r))
    d, r = gpp_movie()
    cs.append(audio_ok("3GP: MPEG-4 Visual, AMR, 3GPP's user data, loci", d, r))
    d, r = gpp_movie(two=True)
    cs.append(audio_ok("3G2: ©xyz in degrees and minutes", d, r))
    d, r = fragmented_mp4()
    cs.append(audio_ok("MP4: fragmented (mvex, mehd, sidx, moofs), AV1 and VP9", d, r))
    d, r = m4a_file("elst")
    cs.append(audio_ok("M4A: an edit list's played duration (task 158)", d, r))
    cs.append(subset_case("MP4: a box whose size runs past the file", *mp4_box_past_end()))
    # Chosen: the movies and M4A are one family
    cs.append(audio_ok("MOV chosen: an MP4 reads as Detect's mp4", mp4_data, mp4_rec, {"format": "mov"}))
    cs.append(audio_ok("M4A chosen: a MOV reads as Detect's mov", mov_data, mov_rec, {"format": "m4a"}))
    d, r = m4a_file("aac", as_movie=True)
    cs.append(audio_ok("MP4 chosen: an M4A reads as an mp4", d, r, {"format": "mp4"}))
    fl, _ = flac_rich()
    cs.append(err_case("MP4 chosen: a FLAC", fl, "notFormatIs", {"format": "MP4, MOV or 3GP", "seen": "flac"},
                       {"format": "mp4"}))
    return cs


# ---- Matroska and WebM ----------------------------------------------------------------------------

def ebml_size(n, length=None):
    """A VINT for n: the shortest that isn't all ones (RFC 8794, 4), or `length` bytes"""
    L = length or 1
    while length is None and n >= (1 << (7 * L)) - 1:
        L += 1
    v = (1 << (7 * L)) | n
    return v.to_bytes(L, "big")


UNKNOWN = b"\x01\xff\xff\xff\xff\xff\xff\xff"


class M:
    """An EBML element: its ID's bytes (the marker kept), its payload or children"""

    def __init__(self, id_, payload=b"", children=None, size=None, unknown=False, size_len=None):
        self.id, self.payload, self.children = id_, payload, children
        self.forced, self.unknown, self.size_len = size, unknown, size_len
        self.at = None

    def build(self, at):
        self.at = at
        idb = self.id.to_bytes((self.id.bit_length() + 7) // 8, "big")
        body = bytearray()
        if self.children is not None:
            # The header's length isn't known before the body: build the body at a guessed offset,
            # then again at the real one
            probe = len(idb) + len(ebml_size(0, self.size_len))
            for _ in range(3):
                body = bytearray()
                for c in self.children:
                    body += c.build(at + probe + len(body))
                head = len(idb) + (8 if self.unknown else len(ebml_size(len(body), self.size_len)))
                if head == probe:
                    break
                probe = head
        else:
            body = bytearray(self.payload)
        size = UNKNOWN if self.unknown else ebml_size(self.forced if self.forced is not None else len(body),
                                                      self.size_len)
        self.head = len(idb) + len(size)
        self.size = self.head + len(body)
        return idb + size + bytes(body)

    def data(self):
        return self.at + self.head


def mu(id_, v):
    n = max(1, (v.bit_length() + 7) // 8)
    return M(id_, v.to_bytes(n, "big"))


def ms(id_, text):
    return M(id_, text.encode())


def mf(id_, v, width=8):
    return M(id_, struct.pack(">d" if width == 8 else ">f", v))


def mkv_float_value(v):
    return int(v) if v == int(v) and v >= 0 else v


def ebml_header(doc, version=4):
    return M(0x1A45DFA3, children=[mu(0x4286, 1), mu(0x42F7, 1), mu(0x42F2, 4), mu(0x42F3, 8),
                                   ms(0x4282, doc), mu(0x4287, version), mu(0x4285, 2)])


def ebml_expect(doc, version=4):
    return {"version": 1, "readVersion": 1, "maxIdLength": 4, "maxSizeLength": 8, "docType": doc,
            "docTypeVersion": version, "docTypeReadVersion": 2}


MKV_NAMES = {0x114D9B74: "SeekHead", 0x1549A966: "Info", 0x1654AE6B: "Tracks", 0x1C53BB6B: "Cues",
             0x1043A770: "Chapters", 0x1254C367: "Tags", 0x1941A469: "Attachments", 0x1F43B675: "Cluster",
             0xEC: "Void", 0xBF: "CRC-32"}


def mkv_id_hex(i):
    return f"{i:X}" if i > 0xFFFFFF else f"{i:06X}" if i > 0xFFFF else f"{i:04X}" if i > 0xFF else f"{i:02X}"


def seek_head(entries):
    """entries: (id, position in the segment)"""
    return M(0x114D9B74, children=[M(0x4DBB, children=[M(0x53AB, i.to_bytes((i.bit_length() + 7) // 8, "big")),
                                                       mu(0x53AC, p)]) for i, p in entries])


def mkv_duration(rec, d, scale, width=8):
    f = fractions.Fraction(struct.unpack(">d" if width == 8 else ">f", struct.pack(">d" if width == 8 else ">f", d))[0])
    v = f * scale / 1000000000
    rec.duration(v.numerator, v.denominator, "info")


def cluster(ts, blocks, unknown=False):
    kids = [mu(0xE7, ts)] + [M(0xA3, bytes([0x81]) + struct.pack(">h", k * 40) + bytes([0x80]) + bytes(20 + k))
                             for k in range(blocks)]
    return M(0x1F43B675, children=kids, unknown=unknown)


def mkv_rich():
    """Matroska: a SeekHead naming what's after the Clusters (Cues, Chapters, Tags, Attachments): the
    reader jumps there and never walks the Clusters. Info (a float64 Duration of 10010.5 ms, DateUTC,
    a title, the apps, a UUID); an AVC track (CodecPrivate, DefaultDuration, Colour, the display),
    an Opus track (CodecDelay, SeekPreRoll) and a forced German subtitle (BCP 47); chapters with a
    nested atom; tags for the segment and for a track; a cover and a font attached"""
    rec = ARec("mkv", "video/x-matroska")
    head = ebml_header("matroska", 4)
    date_ns = 757382400 * 1000000000 + 250000000  # 2025-01-01T00:00:00.25Z
    info = M(0x1549A966, children=[mu(0x2AD7B1, 1000000), mf(0x4489, 10010.5), M(0x4461, struct.pack(">q", date_ns)),
                                   ms(0x7BA9, "A Holiday ☀"), ms(0x4D80, "libebml v1.4.5 + libmatroska v1.7.1"),
                                   ms(0x5741, "Our MKV writer"), M(0x73A4, bytes(range(16)))])
    avcc = bytes([1, 0x64, 0, 0x29, 0xFF, 0xE1, 0, 4, 0x67, 0x64, 0, 0x29, 1, 0, 2, 0x68, 0xEB])
    video = M(0xAE, children=[mu(0xD7, 1), mu(0x73C5, 0x1111), mu(0x83, 1), mu(0x88, 1), mu(0x9C, 0),
                              mu(0x23E383, 40000000), ms(0x536E, "Main video"), ms(0x22B59C, "und"),
                              ms(0x86, "V_MPEG4/ISO/AVC"), M(0x63A2, avcc),
                              M(0xE0, children=[mu(0xB0, 1920), mu(0xBA, 1080), mu(0x54B0, 1920), mu(0x54BA, 800),
                                                mu(0x54AA, 8), mu(0x9A, 2),
                                                M(0x55B0, children=[mu(0x55B1, 1), mu(0x55B2, 8), mu(0x55B9, 1),
                                                                    mu(0x55BA, 1), mu(0x55BB, 1)])])])
    opus_head = b"OpusHead" + bytes([1, 2]) + struct.pack("<HIhB", 312, 48000, 0, 0)
    audio = M(0xAE, children=[mu(0xD7, 2), mu(0x73C5, 0x2222), mu(0x83, 2), mu(0x55AA, 0), ms(0x22B59C, "eng"),
                              ms(0x86, "A_OPUS"), M(0x63A2, opus_head), mu(0x56AA, 6500000), mu(0x56BB, 80000000),
                              M(0xE1, children=[mf(0xB5, 48000.0), mu(0x9F, 2), mu(0x6264, 16)])])
    sub = M(0xAE, children=[mu(0xD7, 3), mu(0x73C5, 0x3333), mu(0x83, 0x11), mu(0x55AA, 1), mu(0x88, 0),
                            ms(0x22B59C, "ger"), ms(0x22B59D, "de"), ms(0x86, "S_TEXT/UTF8"),
                            ms(0x536E, "Deutsch (forced)")])
    tracks = M(0x1654AE6B, children=[video, audio, sub])
    clusters = [cluster(0, 3), cluster(1000, 2)]
    cues = M(0x1C53BB6B, children=[M(0xBB, children=[mu(0xB3, t), M(0xB7, children=[mu(0xF7, 1), mu(0xF1, 0)])])
                                   for t in (0, 1000, 2000)])
    atom2 = M(0xB6, children=[mu(0x73C4, 12), mu(0x91, 2000000000),
                              M(0x80, children=[ms(0x85, "Inside"), ms(0x437C, "eng")])])
    chapters = M(0x1043A770, children=[M(0x45B9, children=[
        mu(0x45BC, 77), mu(0x45DB, 1), mu(0x45BD, 0),
        M(0xB6, children=[mu(0x73C4, 11), ms(0x5654, "intro"), mu(0x91, 0), mu(0x92, 5000000000), mu(0x98, 0),
                          M(0x80, children=[ms(0x85, "Opening ✓"), ms(0x437C, "eng"), ms(0x437D, "en")]),
                          M(0x80, children=[ms(0x85, "Ouverture"), ms(0x437C, "fre")]), atom2]),
        M(0xB6, children=[mu(0x73C4, 13), mu(0x91, 5000000000), mu(0x4598, 1),
                          M(0x80, children=[ms(0x85, "Second")])])])])
    nested = M(0x67C8, children=[ms(0x45A3, "URL"), ms(0x4487, "https://example.org/")])
    tag1 = M(0x7373, children=[M(0x63C0, children=[mu(0x68CA, 50), ms(0x63CA, "MOVIE")]),
                               M(0x67C8, children=[ms(0x45A3, "TITLE"), ms(0x447A, "eng"), mu(0x4484, 1),
                                                   ms(0x4487, "The Holiday Film")]),
                               M(0x67C8, children=[ms(0x45A3, "ARTIST"), ms(0x4487, "Us")]),
                               M(0x67C8, children=[ms(0x45A3, "DATE_RELEASED"), ms(0x4487, "2025")]),
                               M(0x67C8, children=[ms(0x45A3, "COMMENT"), ms(0x4487, "Shot on a phone"), nested]),
                               M(0x67C8, children=[ms(0x45A3, "THUMB"), M(0x4485, b"\x01\x02\x03")])])
    tag2 = M(0x7373, children=[M(0x63C0, children=[mu(0x68CA, 30), mu(0x63C5, 0x2222)]),
                               M(0x67C8, children=[ms(0x45A3, "TITLE"), ms(0x4487, "Track title")]),
                               M(0x67C8, children=[ms(0x45A3, "ENCODER"), ms(0x4487, "libopus")])])
    tags = M(0x1254C367, children=[tag1, tag2])
    cover = tiny_picture(1580)
    font = b"\x00\x01\x00\x00" + bytes(28)
    att = M(0x1941A469, children=[
        M(0x61A7, children=[ms(0x467E, "The cover"), ms(0x466E, "cover.jpg"), ms(0x4660, "image/jpeg"),
                            M(0x465C, cover), mu(0x46AE, 0xABCD)]),
        M(0x61A7, children=[ms(0x466E, "font.ttf"), ms(0x4660, "font/ttf"), M(0x465C, font), mu(0x46AE, 0xBEEF)])])
    void = M(0xEC, bytes(16))
    # Lay out twice: the SeekHead's positions need the elements' offsets in the segment
    order = [None, void, info, tracks] + clusters + [cues, chapters, tags, att]
    positions = [(0x1549A966, 0), (0x1654AE6B, 0), (0x1C53BB6B, 0), (0x1043A770, 0), (0x1254C367, 0),
                 (0x1941A469, 0)]
    for _ in range(3):
        sh = seek_head(positions)
        order[0] = sh
        seg = M(0x18538067, children=order)
        out = bytearray(head.build(0))
        out += seg.build(len(out))
        base = seg.data()
        new = [(i, e.at - base) for i, e in [(0x1549A966, info), (0x1654AE6B, tracks), (0x1C53BB6B, cues),
                                             (0x1043A770, chapters), (0x1254C367, tags), (0x1941A469, att)]]
        if new == positions:
            break
        positions = new
    rec.details = {"ebml": ebml_expect("matroska", 4),
                   "segment": {"offset": seg.at, "dataOffset": seg.data(), "size": seg.size - seg.head},
                   "info": {"timestampScale": 1000000, "duration": 10010.5, "durationBytes": 8, "dateUtc": date_ns,
                            "date": "2025-01-01T00:00:00.25Z", "title": "A Holiday ☀",
                            "muxingApp": "libebml v1.4.5 + libmatroska v1.7.1", "writingApp": "Our MKV writer",
                            "segmentUuid": hexu(bytes(range(16)))},
                   "seekHead": [{"id": mkv_id_hex(i), "name": MKV_NAMES[i], "position": p, "offset": base + p}
                                for i, p in positions],
                   "cues": {"offset": cues.at, "size": cues.size, "cuePoints": 3},
                   "editions": [{"uid": 77, "hidden": False, "default": True, "chapters": 2}],
                   "attachments": [{"name": "cover.jpg", "mime": "image/jpeg", "description": "The cover", "uid": 0xABCD,
                                    "dataOffset": att.children[0].children[3].data(), "dataSize": len(cover)},
                                   {"name": "font.ttf", "mime": "font/ttf", "uid": 0xBEEF,
                                    "dataOffset": att.children[1].children[2].data(), "dataSize": len(font)}]}
    rec.tag("matroska", "title", "A Holiday ☀")
    rec.streams = [
        {"kind": "video", "codec": "V_MPEG4/ISO/AVC", "codecName": "H.264/AVC", "codecs": "avc1.640029",
         "width": 1920, "height": 1080, "displayWidth": 1920, "displayHeight": 800, "cropBottom": 8,
         "interlaced": 2,
         "colour": {"matrixCoefficients": 1, "matrixCoefficientsName": "BT.709", "bitsPerChannel": 8, "colourRange": 1,
                    "transferCharacteristics": 1, "transferCharacteristicsName": "BT.709", "primaries": 1,
                    "primariesName": "BT.709"},
         "defaultDuration": 40000000, "frameRate": 25, "language": "und", "trackNumber": 1, "trackUid": 0x1111,
         "name": "Main video", "default": True, "lacing": False,
         "codecPrivate": {"offset": video.children[9].data(), "size": len(avcc)}},
        {"kind": "audio", "codec": "A_OPUS", "codecName": "Opus", "sampleRate": 48000, "channels": 2,
         "bitsPerSample": 16, "language": "eng", "trackNumber": 2, "trackUid": 0x2222, "forced": False,
         "codecDelay": 6500000, "seekPreRoll": 80000000,
         "codecPrivate": {"offset": audio.children[6].data(), "size": len(opus_head)}},
        {"kind": "subtitle", "codec": "S_TEXT/UTF8", "codecName": "Text (SubRip)", "language": "de",
         "languageLegacy": "ger", "trackNumber": 3, "trackUid": 0x3333, "name": "Deutsch (forced)", "default": False,
         "forced": True}]
    rec.tag("matroska", "artist", "Us")
    rec.tag("matroska", "date", "2025")
    rec.tag("matroska", "comment", "Shot on a phone")
    rec.member("matroska", "tags", [
        {"targets": {"typeValue": 50, "type": "MOVIE"},
         "simpleTags": [{"name": "TITLE", "language": "eng", "default": True, "string": "The Holiday Film"},
                        {"name": "ARTIST", "string": "Us"}, {"name": "DATE_RELEASED", "string": "2025"},
                        {"name": "COMMENT", "string": "Shot on a phone",
                         "children": [{"name": "URL", "string": "https://example.org/"}]},
                        {"name": "THUMB", "binary": {"offset": tag1.children[5].children[1].data(), "size": 3}}]},
        {"targets": {"typeValue": 30, "trackUid": 0x2222},
         "simpleTags": [{"name": "TITLE", "string": "Track title"}, {"name": "ENCODER", "string": "libopus"}]}])
    rec.chapters = [
        {"source": "matroska", "edition": 1, "uid": 11, "stringUid": "intro", "start": 0, "unit": "ns",
         "end": 5000000000, "hidden": False, "title": "Opening ✓", "language": "eng", "languageBcp47": "en"},
        {"source": "matroska", "edition": 1, "depth": 1, "uid": 12, "start": 2000000000, "unit": "ns",
         "title": "Inside", "language": "eng"},
        {"source": "matroska", "edition": 1, "uid": 13, "start": 5000000000, "unit": "ns", "enabled": True,
         "title": "Second"}]
    rec.picture("matroska:attachment", "image/jpeg", att.children[0].children[3].data(), len(cover), cover,
                desc="The cover")
    seg_kids = [node(MKV_NAMES[e.id], e.at, e.size) for e in [sh, void, info, tracks, clusters[0], cues, chapters,
                                                              tags, att]]
    rec.structure = [node("EBML", 0, head.size), node("Segment", seg.at, seg.size, seg_kids)]
    mkv_duration(rec, 10010.5, 1000000)
    return bytes(out), rec


def webm_walked(live=False):
    """WebM without a SeekHead: its top-level elements walked, each Cluster skipped by its size (a float32
    Duration); `live`: a Segment and Clusters of unknown size (their children walked), and a float64
    Duration of 1001.1 ms (its decimal exact, the double's own)"""
    rec = ARec("webm", "video/webm")
    head = ebml_header("webm", 4)
    dur, width = (1001.1, 8) if live else (5000.0, 4)
    info = M(0x1549A966, children=[mu(0x2AD7B1, 1000000), mf(0x4489, dur, width), ms(0x4D80, "Lavf"),
                                   ms(0x5741, "Lavf")])
    tracks = M(0x1654AE6B, children=[
        M(0xAE, children=[mu(0xD7, 1), mu(0x83, 1), ms(0x86, "V_VP8"), mu(0x23E383, 33366666),
                          M(0xE0, children=[mu(0xB0, 640), mu(0xBA, 360), mu(0x53C0, 1)])]),
        M(0xAE, children=[mu(0xD7, 2), mu(0x83, 2), ms(0x86, "A_VORBIS"), M(0x63A2, b"\x02" + bytes(30)),
                          M(0xE1, children=[mf(0xB5, 44100.0, 4), mu(0x9F, 2)])])])
    cl = [cluster(0, 2, unknown=live), cluster(33, 3, unknown=live), cluster(66, 1, unknown=live)]
    tags = M(0x1254C367, children=[M(0x7373, children=[M(0x63C0, children=[]),
                                                       M(0x67C8, children=[ms(0x45A3, "ENCODER"),
                                                                           ms(0x4487, "Lavf61")])])])
    seg = M(0x18538067, children=[info, tracks] + cl + [tags], unknown=live)
    out = bytearray(head.build(0))
    out += seg.build(len(out))
    rec.details = {"ebml": ebml_expect("webm", 4),
                   "segment": {"offset": seg.at, "dataOffset": seg.data(),
                               "size": None if live else seg.size - seg.head},
                   "info": {"timestampScale": 1000000, "duration": mkv_float_value(struct.unpack(">d" if width == 8 else ">f", struct.pack(">d" if width == 8 else ">f", dur))[0]),
                            "durationBytes": width, "muxingApp": "Lavf", "writingApp": "Lavf"},
                   "clusters": 3}
    rec.streams = [{"kind": "video", "codec": "V_VP8", "codecName": "VP8", "width": 640, "height": 360,
                    "alphaMode": 1, "defaultDuration": 33366666, "frameRate": rate_value(1000000000, 33366666),
                    "trackNumber": 1},
                   {"kind": "audio", "codec": "A_VORBIS", "codecName": "Vorbis", "sampleRate": 44100, "channels": 2,
                    "trackNumber": 2,
                    "codecPrivate": {"offset": tracks.children[1].children[3].data(), "size": 31}}]
    rec.tag("matroska", "encoder", "Lavf61")
    rec.member("matroska", "tags", [{"targets": {}, "simpleTags": [{"name": "ENCODER", "string": "Lavf61"}]}])
    kids = []
    for e in [info, tracks] + cl + [tags]:
        kids.append(node(MKV_NAMES[e.id], e.at, e.size))
    rec.structure = [node("EBML", 0, head.size), node("Segment", seg.at, seg.size, kids)]
    mkv_duration(rec, dur, 1000000, width)
    return bytes(out), rec


def mkv_over_long():
    """An EBML element (a TagString) whose size runs past its SimpleTag"""
    d, rec = webm_walked()
    b = bytearray(d)
    at = b.index(b"\x44\x87")
    b[at + 2] = 0x80 | 60
    return bytes(b), {"format": "webm", "warnings": [{"code": "ebmlSize", "offset": at}]}


def mkv_seek_outside():
    """A SeekHead entry pointing past the Segment"""
    rec = ARec("mkv", "video/x-matroska")
    head = ebml_header("matroska", 4)
    info = M(0x1549A966, children=[mu(0x2AD7B1, 1000000), mf(0x4489, 1000.0)])
    sh = seek_head([(0x1254C367, 1 << 40)])
    seg = M(0x18538067, children=[sh, info, cluster(0, 1)])
    out = bytearray(head.build(0))
    out += seg.build(len(out))
    return bytes(out), {"format": "mkv", "warnings": [{"code": "seekOutside", "offset": sh.children[0].at}]}


def mkv_cluster_limit():
    """A Cluster of unknown size whose children pass Most entries: the walk stops with a warning"""
    head = ebml_header("webm", 4)
    cl = cluster(0, 40, unknown=True)
    seg = M(0x18538067, children=[M(0x1549A966, children=[mu(0x2AD7B1, 1000000)]), cl], unknown=True)
    out = bytearray(head.build(0))
    out += seg.build(len(out))
    return bytes(out), {"format": "webm", "warnings": [{"code": "clusterWalk"}]}


# ---- AVI ------------------------------------------------------------------------------------------

def rlist(t, chunks):
    data = t.encode() + b"".join(chunks)
    return riff_chunk(b"LIST", data)


class R:
    """A RIFF chunk or LIST, laid out with its offset (for the structure)"""

    def __init__(self, cid, data=b"", kids=None, list_type=None, size=None):
        self.cid, self.data, self.kids, self.type, self.forced = cid, data, kids, list_type, size

    def build(self, at):
        self.at = at
        if self.kids is not None:
            body = bytearray(self.type.encode())
            for k in self.kids:
                body += k.build(at + 8 + len(body))
        else:
            body = bytearray(self.data)
        n = len(body)
        self.size = 8 + n
        out = self.cid.encode() + struct.pack("<I", self.forced if self.forced is not None else n) + bytes(body)
        if n & 1:
            out += b"\0"
        return out

    def nodes(self):
        if self.kids is not None and self.type != "movi":
            return node(f"{self.cid} {self.type}", self.at, self.size, [k.nodes() for k in self.kids])
        if self.kids is not None:
            return node(f"LIST {self.type}", self.at, self.size)
        return node(self.cid, self.at, self.size)


def avi_file(odml=True, bad_movi=False):
    """AVI: avih, a video strl (strh, a BITMAPINFOHEADER of H264, strn, vprp, an indx super index) and an
    audio strl (WAVEFORMATEX, MP3); OpenDML's dmlh (more frames than avih's), LIST INFO, JUNK, movi and
    idx1 (never read), an AVIX RIFF after. `bad_movi`: movi's size runs past the file"""
    rec = ARec("avi", "video/x-msvideo")
    avih = struct.pack("<IIIIIIIIII", 40000, 250000, 0, 0x910, 250, 0, 2, 1048576, 1280, 720) + bytes(16)
    strh_v = b"vids" + b"H264" + struct.pack("<IHHIIIIIIII", 0, 0, 0, 0, 1, 25, 0, 300, 1048576, 0xFFFFFFFF, 0) + \
        struct.pack("<hhhh", 0, 0, 1280, 720)
    bih = struct.pack("<IiiHH", 40, 1280, -720, 1, 24) + b"H264" + struct.pack("<IiiII", 1280 * 720 * 3, 0, 0, 0, 0)
    vprp = struct.pack("<IIIIIIIII", 0, 0, 25, 1280, 720, (16 << 16) | 9, 1280, 720, 1) + bytes(32)
    indx = struct.pack("<HBBI", 4, 0, 0, 2) + b"00dc" + bytes(12) + struct.pack("<QII", 0, 0, 0) * 2
    strh_a = b"auds" + bytes(4) + struct.pack("<IHHIIIIIIII", 0, 0, 0, 0, 1152, 44100, 0, 400, 0, 0xFFFFFFFF, 0) + \
        struct.pack("<hhhh", 0, 0, 0, 0)
    wfx = struct.pack("<HHIIHHH", 0x55, 2, 44100, 16000, 1, 0, 12) + bytes(12)
    v_strl = R("LIST", kids=[R("strh", strh_v), R("strf", bih), R("strn", b"Video\0"), R("vprp", vprp),
                             R("indx", indx)], list_type="strl")
    a_strl = R("LIST", kids=[R("strh", strh_a), R("strf", wfx), R("strn", b"Audio track\0")], list_type="strl")
    kids = [R("avih", avih), v_strl, a_strl]
    if odml:
        kids.append(R("LIST", kids=[R("dmlh", struct.pack("<I", 300) + bytes(244))], list_type="odml"))
    hdrl = R("LIST", kids=kids, list_type="hdrl")
    info = R("LIST", kids=[R("INAM", b"An AVI\0"), R("IART", b"Us\0"), R("ICRD", b"2025-01-02\0"),
                           R("ISFT", b"Our AVI writer\0")], list_type="INFO")
    junk = R("JUNK", bytes(12))
    movi = R("LIST", kids=[R("00dc", bytes(40)), R("01wb", bytes(25))], list_type="movi")
    idx1 = R("idx1", bytes(32))
    riff = R("RIFF", kids=[hdrl, info, junk, movi, idx1], list_type="AVI ")
    avix = R("RIFF", kids=[R("LIST", kids=[R("00dc", bytes(64))], list_type="movi")], list_type="AVIX")
    parts = [riff, avix] if odml else [riff]
    out = bytearray()
    for p in parts:
        out += p.build(len(out))
    if bad_movi:
        out[movi.at + 4:movi.at + 8] = struct.pack("<I", 1 << 30)
        return bytes(out), {"format": "avi", "warnings": [{"code": "chunkCut", "offset": movi.at}]}
    rec.details = {"avih": {"microSecPerFrame": 40000, "maxBytesPerSec": 250000, "paddingGranularity": 0,
                            "flags": 0x910, "hasIndex": True, "interleaved": True, "totalFrames": 250,
                            "initialFrames": 0, "streams": 2, "suggestedBufferSize": 1048576, "width": 1280,
                            "height": 720},
                   "movi": {"offset": movi.at, "size": movi.size},
                   "idx1": {"offset": idx1.at, "size": idx1.size, "entries": 2}}
    if odml:
        rec.details["odml"] = {"totalFrames": 300}
        rec.details["avix"] = [{"offset": avix.at, "size": avix.size}]
    v = {"kind": "video", "codec": "H264", "codecName": "H.264/AVC", "width": 1280, "height": 720,
         "bitsPerPixel": 24, "frameRate": 25, "frameCount": 300, "duration": ratio(300, 25), "name": "Video",
         "strh": {"type": "vids", "handler": "H264", "flags": 0, "priority": 0, "language": 0, "initialFrames": 0,
                  "scale": 1, "rate": 25, "start": 0, "length": 300, "suggestedBufferSize": 1048576,
                  "quality": 0xFFFFFFFF, "sampleSize": 0, "frame": [0, 0, 1280, 720]},
         "bitmapInfoHeader": {"size": 40, "width": 1280, "height": -720, "planes": 1, "bitCount": 24,
                              "compression": "H264", "sizeImage": 1280 * 720 * 3},
         "vprp": {"videoFormatToken": 0, "videoStandard": 0, "verticalRefreshRate": 25, "hTotalInT": 1280,
                  "vTotalInLines": 720, "frameAspectX": 16, "frameAspectY": 9, "frameWidthInPixels": 1280,
                  "frameHeightInLines": 720, "fieldsPerFrame": 1},
         "indx": {"longsPerEntry": 4, "indexSubType": 0, "indexType": 0, "entriesInUse": 2, "chunkId": "00dc"}}
    a = {"kind": "audio", "codec": "0x0055", "codecName": "MP3", "sampleRate": 44100, "channels": 2,
         "bitrate": 128000, "rate": rate_value(44100, 1152), "duration": ratio(400 * 1152, 44100), "name": "Audio track",
         "strh": {"type": "auds", "handler": "0x00000000", "flags": 0, "priority": 0, "language": 0,
                  "initialFrames": 0, "scale": 1152, "rate": 44100, "start": 0, "length": 400,
                  "suggestedBufferSize": 0, "quality": 0xFFFFFFFF, "sampleSize": 0, "frame": [0, 0, 0, 0]},
         "waveFormatEx": {"formatTag": 0x55, "channels": 2, "samplesPerSec": 44100, "avgBytesPerSec": 16000,
                          "blockAlign": 1, "bitsPerSample": 0}}
    rec.streams = [v, a]
    rec.member("riff", "chunks", [{"id": k.cid, "offset": k.at, "size": k.size, "value": k.data.rstrip(b"\0").decode()}
                                  for k in info.kids])
    for k, nm in (("INAM", "title"), ("IART", "artist"), ("ICRD", "date"), ("ISFT", "encoder")):
        rec.tag("riff", nm, [x for x in info.kids if x.cid == k][0].data.rstrip(b"\0").decode())
    rec.structure = [node("RIFF AVI ", 0, riff.size, [node("header", 0, 12)] + [k.nodes() for k in riff.kids])]
    if odml:
        rec.structure.append(node("RIFF AVIX", avix.at, avix.size))
        rec.duration(300 * 40000, 1000000, "dmlh")
    else:
        rec.duration(250 * 40000, 1000000, "avih")
    return bytes(out), rec


# ---- FLV ------------------------------------------------------------------------------------------

def amf_str(s):
    b = s.encode()
    return struct.pack(">H", len(b)) + b


def amf(v):
    if isinstance(v, bool):
        return b"\x01" + bytes([1 if v else 0])
    if isinstance(v, (int, float)):
        return b"\x00" + struct.pack(">d", float(v))
    if isinstance(v, str):
        return b"\x02" + amf_str(v)
    if isinstance(v, list):
        return b"\x0a" + struct.pack(">I", len(v)) + b"".join(amf(x) for x in v)
    if isinstance(v, dict):
        return b"\x03" + b"".join(amf_str(k) + amf(x) for k, x in v.items()) + b"\x00\x00\x09"
    if v is None:
        return b"\x05"
    raise ValueError(v)


def amf_expect(v):
    if isinstance(v, bool) or v is None or isinstance(v, str):
        return v
    if isinstance(v, (int, float)):
        f = float(v)
        return int(f) if f == int(f) else f
    if isinstance(v, list):
        return [amf_expect(x) for x in v]
    return {k: amf_expect(x) for k, x in v.items()}


def flv_tag(t, ts, data):
    return bytes([t]) + len(data).to_bytes(3, "big") + (ts & 0xFFFFFF).to_bytes(3, "big") + bytes([ts >> 24]) + \
        bytes(3) + data


def flv_file(cut=False):
    """FLV: the header, onMetaData (an ECMA array: numbers, booleans, strings, an object, a strict array,
    a date), AAC's and AVC's sequence headers; the tags after them aren't walked. `cut`: onMetaData's tag
    ends in its values"""
    rec = ARec("flv", "video/x-flv")
    meta = {"duration": 12.5, "width": 1280.0, "height": 720.0, "videodatarate": 2500.0, "framerate": 25.0,
            "videocodecid": 7.0, "audiodatarate": 128.0, "audiosamplerate": 44100.0, "audiosamplesize": 16.0,
            "stereo": True, "audiocodecid": 10.0, "encoder": "Lavf61.7.100", "filesize": 4096.0,
            "keyframes": {"times": [0.0, 2.5], "filepositions": [13.0, 900.0]}, "nothing": None}
    body = b"\x02" + amf_str("onMetaData") + b"\x08" + struct.pack(">I", len(meta) + 1) + \
        b"".join(amf_str(k) + amf(v) for k, v in meta.items()) + \
        amf_str("created") + b"\x0b" + struct.pack(">dh", 1735689600000.0, 0) + b"\x00\x00\x09"
    if cut:
        body = body[:60]
    head = b"FLV\x01\x05" + struct.pack(">I", 9) + struct.pack(">I", 0)
    script = flv_tag(18, 0, body)
    aac = bytes([0xAF, 0x00, 0x12, 0x10])
    avc = bytes([0x17, 0x00, 0, 0, 0, 1, 0x64, 0, 0x1F, 0xFF, 0xE1, 0, 2, 0x67, 0x64])
    a_tag, v_tag = flv_tag(8, 0, aac), flv_tag(9, 0, avc)
    out = bytearray(head)
    at_s = len(out)
    out += script + struct.pack(">I", len(script))
    at_a = len(out)
    out += a_tag + struct.pack(">I", len(a_tag))
    at_v = len(out)
    out += v_tag + struct.pack(">I", len(v_tag))
    # The tags after: never walked
    for k in range(5):
        t = flv_tag(9, 40 * (k + 1), bytes([0x27, 1, 0, 0, 0]) + bytes(30))
        out += t + struct.pack(">I", len(t))
    if cut:
        return bytes(out), {"format": "flv", "duration": ratio(25, 2), "durationFrom": "onMetaData",
                            "tags": {"flv": {"onMetaData": {"duration": 12.5, "width": 1280}}},
                            "warnings": [{"code": "amfCut", "offset": at_s + 11}]}
    rec.details = {"header": {"version": 1, "audio": True, "video": True, "dataOffset": 9}, "tagsWalked": 3,
                   "notWalkedFrom": at_v + len(v_tag) + 4}
    m = amf_expect(meta)
    m["created"] = {"milliseconds": 1735689600000, "date": "2025-01-01T00:00:00Z", "timeZone": 0}
    rec.member("flv", "onMetaData", m)
    rec.streams = [{"kind": "audio", "codec": 10, "codecName": "AAC", "sampleRate": 44100, "channels": 2,
                    "audioSpecificConfig": {"audioObjectType": 2, "samplingFrequencyIndex": 4, "channelConfiguration": 2},
                    "flv": {"soundFormat": 10, "soundRate": 3, "soundRateName": "44 kHz", "soundSize": 16,
                            "soundType": "stereo", "aacPacketType": 0, "timestamp": 0}},
                   {"kind": "video", "codec": 7, "codecName": "H.264/AVC", "codecs": "avc1.64001F",
                    "flv": {"codecId": 7, "frameType": 1, "frameTypeName": "key frame", "avcPacketType": 0,
                            "timestamp": 0}}]
    rec.structure = [node("header", 0, 9), node("script tag", at_s, len(script) + 4),
                     node("audio tag", at_a, len(a_tag) + 4), node("video tag", at_v, len(v_tag) + 4)]
    rec.duration(25, 2, "onMetaData")
    return bytes(out), rec


def video_cases():
    cs = []
    d, r = mkv_rich()
    cs.append(audio_ok("Matroska: a SeekHead to what's after the Clusters, AVC, Opus, a forced subtitle, chapters, tags, attachments", d, r))
    d, r = webm_walked()
    cs.append(audio_ok("WebM: no SeekHead, its Clusters skipped by their sizes, a float32 Duration", d, r))
    d, r = webm_walked(live=True)
    cs.append(audio_ok("WebM: live, a Segment and Clusters of unknown size, a float64 Duration of 1001.1", d, r))
    cs.append(subset_case("Matroska: an element whose size runs past its parent", *mkv_over_long()))
    cs.append(subset_case("Matroska: a SeekHead pointing outside the Segment", *mkv_seek_outside()))
    d, want = mkv_cluster_limit()
    cs.append(subset_case("WebM: a Cluster of unknown size past Most entries", d, want, {"maxEntries": 40}))
    d, r = avi_file()
    cs.append(audio_ok("AVI: OpenDML (dmlh, indx, an AVIX RIFF), H264 and MP3 streams, vprp, INFO", d, r))
    d, r = avi_file(odml=False)
    cs.append(audio_ok("AVI: no OpenDML, avih's frames", d, r))
    cs.append(subset_case("AVI: movi's size runs past the file", *avi_file(bad_movi=True)))
    d, r = flv_file()
    cs.append(audio_ok("FLV: onMetaData (AMF 0), AAC's and AVC's sequence headers, the rest not walked", d, r))
    cs.append(subset_case("FLV: onMetaData cut", *flv_file(cut=True)))
    fl, _ = flac_rich()
    cs.append(err_case("Matroska chosen: a FLAC", fl, "notFormatIs", {"format": "Matroska or WebM", "seen": "flac"},
                       {"format": "mkv"}))
    return cs


# ---- the audio cases ------------------------------------------------------------------------------

def strip_range(o):
    if isinstance(o, dict):
        return {k: strip_range(v) for k, v in o.items() if k != "range"}
    if isinstance(o, list):
        return [strip_range(v) for v in o]
    return o


def audio_ok(name, data, rec, params=None):
    r = strip_range(rec.done())
    return {"name": name, "params": params or {}, "in": {"in": input_value(name, data, EXT[r["format"]])},
            "out": {"media": {"json": r}, "formatName": {"text": r["format"]},
                    "pictures": {"list": {"type": "bytes", "items": [{"hex": b.hex()} for b in rec.pic_bytes]}}}}


def id3_past_end():
    rec = ARec("mp3", "audio/mpeg")
    tag = Id3Writer(3, [text_frame("TIT2", 0, ["Too big"], "title", 3)], declared=100000).write(rec)
    data = tag + bytes(50)
    return data, {"format": "mp3", "tags": {"id3v2": {"title": "Too big"}},
                  "warnings": [{"code": "id3Size", "offset": 0}, {"code": "noFrame", "offset": len(data)}]}


def mp3_lost_sync():
    rec = ARec("mp3", "audio/mpeg")
    data = mp3_file(rec, b"", frames=12, lose_sync_at=5)
    return bytes(data), {"format": "mp3", "mp3": {"frames": rec.details["frames"]},
                         "warnings": [{"code": "sync", "offset": rec.warnings[0]["offset"]}]}


def mp3_cut():
    rec = ARec("mp3", "audio/mpeg")
    data = mp3_file(rec, b"", frames=6, cut_last=True)
    return bytes(data), {"format": "mp3", "mp3": {"frames": rec.details["frames"]},
                         "warnings": [{"code": "frameCut", "offset": rec.warnings[0]["offset"]}]}


def mp3_bad_lame():
    rec = ARec("mp3", "audio/mpeg")
    data = mp3_file(rec, b"", frames=4, tag_kind="Info", kbps=64, rate=48000, mode=3,
                    lame={"encoder": "LAME3.99r", "revision": 0, "vbr": 1, "lowpass": 16000, "peak": 0,
                          "radio": 0, "audiophile": 0, "delay": 576, "padding": 900, "length": 1000,
                          "bad_crc": True})
    return bytes(data), rec


def audio_cases():
    cs = []
    d, r = mp3_rich()
    cs.append(audio_ok("MP3: ID3v2.4 (every frame kind, a compressed frame), Xing, LAME, ID3v1.1", d, r))
    d, r = mp3_v23_unsync()
    cs.append(audio_ok("MP3: ID3v2.3 unsynchronised (a header and a picture changed by it, an extended header, a compressed frame), CBR walked", d, r))
    d, r = mp3_v22()
    cs.append(audio_ok("MP3: ID3v2.2 (PIC), MPEG-2, VBRI", d, r))
    d, r = mp3_chapters_ape()
    cs.append(audio_ok("MP3: ID3v2.4 with CTOC, CHAP, frame unsynchronisation, a footer; VBR walked; APEv2 and ID3v1 disagree", d, r))
    d, r = mp3_bad_lame()
    cs.append(audio_ok("MP3: Info and a LAME tag whose CRC is wrong", d, r))
    d, r = flac_rich()
    cs.append(audio_ok("FLAC: every metadata block, comments with chapters, a picture, a cue sheet", d, r))
    d, r = flac_with_id3()
    cs.append(audio_ok("FLAC: an ID3v2 tag before fLaC", d, r))
    d, r = flac_unknown_length()
    cs.append(audio_ok("FLAC: total samples 0 (unknown): no duration", d, r))
    d, r = ogg_vorbis_rich()
    cs.append(audio_ok("Ogg Vorbis: a comment header over pages, a base64 picture", d, r))
    d, r = ogg_opus_flac_two()
    cs.append(audio_ok("Ogg: Opus and FLAC streams interleaved, a picture over pages", d, r))
    d, r = wav_with_python()
    cs.append(audio_ok("WAV: written by Python's wave module", d, r))
    d, r = wav_rich()
    cs.append(audio_ok("WAV: WAVEFORMATEXTENSIBLE, fact, INFO, bext, cue and labels, smpl, id3", d, r))
    d, r = wav_rich(rf64=True)
    cs.append(audio_ok("RF64: ds64's sizes", d, r))
    d, r = aiff_file()
    cs.append(audio_ok("AIFF: COMM, SSND, text chunks, COMT, MARK, INST, ID3", d, r))
    d, r = aiff_file(aifc=True, rate=fractions.Fraction(88201, 2), ctype="sowt", cname="little-endian")
    cs.append(audio_ok("AIFF-C: sowt, a sample rate of 44100.5 read exactly", d, r))
    d, r = aiff_file(aifc=True, frames=1723, ctype="ima4", cname="IMA 4:1")
    cs.append(audio_ok("AIFF-C: ima4, compressed: no duration (task 158)", d, r))
    for v, label in (("aac", "M4A: AAC (esds), iTunes items, covr, a freeform item, chpl"),
                     ("end", "M4A: moov after mdat"),
                     ("lossless", "M4A: ALAC, Opus (dOps) and FLAC (dfLa) tracks"),
                     ("video", "MP4: an mp42 with a video track")):
        d, r = m4a_file(v)
        cs.append(audio_ok(label, d, r))
    for name, (d, want) in [("MP3: an ID3v2 tag whose size runs past the file", id3_past_end()),
                            ("MP3: loses sync mid-file", mp3_lost_sync()),
                            ("MP3: its last frame cut", mp3_cut()),
                            ("Ogg: its last page cut", ogg_cut()),
                            ("WAV: an odd chunk's pad byte, data past the end", wav_damaged()),
                            ("M4A: an ilst item with a bad length", m4a_file("badilst"))]:
        cs.append(subset_case(name, d, want))
    fl, _ = flac_rich()
    og, _ = ogg_vorbis_rich()
    cs.append(err_case("FLAC: its first block isn't STREAMINFO", b"fLaC" + flac_block(1, bytes(10), True),
                       "flacStreamInfo", {}))
    bad = bytearray(og)
    bad[22] ^= 0xFF
    cs.append(err_case("Ogg: its first page's CRC is wrong", bytes(bad[:200]), "oggPage", {}))
    cs.append(err_case("MP3 chosen: a FLAC", fl, "notFormatIs", {"format": "MP3", "seen": "flac"}, {"format": "mp3"}))
    m3, _ = mp3_v23_unsync()
    cs.append(err_case("MP3: Most entries 4", m3, "limitEntries", {"limit": 4}, {"maxEntries": 4}))
    return cs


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
       "heic": "heic", "avif": "avif", "mp3": "mp3", "flac": "flac", "ogg": "ogg", "wav": "wav",
       "aiff": "aiff", "m4a": "m4a", "mp4": "mp4", "mov": "mov", "3gp": "3gp", "3g2": "3g2", "mkv": "mkv",
       "webm": "webm", "avi": "avi", "flv": "flv", "asf": "asf", "wmv": "wmv", "wma": "wma"}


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
    d, r = animated_gif(text=True)
    cs.append(ok_case("GIF: a control that belongs to a plain text", d, r))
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
                            ("JPEG: trailing bytes after EOI", jpeg_trailing()),
                            ("JPEG: a segment 14 bytes shorter than it says", jpeg_wrong_length())]:
        cs.append(subset_case(name, d, want))
    cs += mpf_cases()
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
    # Audio
    cs += audio_cases()
    # Video
    cs += movie_cases()
    cs += video_cases()
    return cs


# ---- ASF: our own writer, every object the reader reads -------------------------------------------
# Written from what the reader's sources teach (SOURCES.md): VLC's layouts, the Windows
# Media Format SDK's attribute list, and Windows' own files. GUIDs as text, stored with their first
# three fields little-endian (uuid's bytes_le).

ASF_G = {
    "Header": "75B22630-668E-11CF-A6D9-00AA0062CE6C",
    "Data": "75B22636-668E-11CF-A6D9-00AA0062CE6C",
    "Simple Index": "33000890-E5B1-11CF-89F4-00A0C90349CB",
    "Index": "D6E229D3-35DA-11D1-9034-00A0C90349BE",
    "File Properties": "8CABDCA1-A947-11CF-8EE4-00C00C205365",
    "Stream Properties": "B7DC0791-A9B7-11CF-8EE6-00C00C205365",
    "Header Extension": "5FBF03B5-A92E-11CF-8EE3-00C00C205365",
    "Codec List": "86D15240-311D-11D0-A3A4-00A0C90348F6",
    "Marker": "F487CD01-A951-11CF-8EE6-00C00C205365",
    "Content Description": "75B22633-668E-11CF-A6D9-00AA0062CE6C",
    "Extended Content Description": "D2D0A440-E307-11D2-97F0-00A0C95EA850",
    "Stream Bitrate Properties": "7BF875CE-468D-11D1-8D82-006097C9A2B2",
    "Content Encryption": "2211B3FB-BD23-11D2-B4B7-00A0C955FC6E",
    "Extended Content Encryption": "298AE614-2622-4C17-B935-DAE07EE9289C",
    "Padding": "1806D474-CADF-4509-A4BA-9AABCB96AAE8",
    "Extended Stream Properties": "14E6A5CB-C672-4332-8399-A96952065B5A",
    "Language List": "7C4346A9-EFE0-4BFC-B229-393EDE415C85",
    "Metadata": "C5F8CBEA-5BAF-4877-8467-AA8C44FA4CCA",
    "Metadata Library": "44231C94-9498-49D1-A141-1D134E457054",
    "Compatibility": "26F18B5D-4584-47EC-9F5F-0E651F0452C9",
    "audio": "F8699E40-5B4D-11CF-A8FD-00805F5C442B",
    "video": "BC19EFC0-5B4D-11CF-A8FD-00805F5C442B",
    "command": "59DACFC0-59E6-11D0-A3AC-00A0C90348F6",
    "none": "20FB5700-5B55-11CF-A8FD-00805F5C442B",
    "audioSpread": "BFC3CD50-618F-11CF-8BB2-00AA00B4E220",
    "reserved1": "ABD3D211-A9BA-11CF-8EE6-00C00C205365",
    "reserved2": "86D15241-311D-11D0-A3A4-00A0C90348F6",
    "markerReserved": "4CFEDB20-75F6-11CF-9C0F-00A0C90349CB",
}
ASF_TYPES = ["string", "bytes", "bool", "dword", "qword", "word", "guid"]
ASF_COMMON = {"WM/AlbumTitle": "album", "WM/AlbumArtist": "albumArtist", "WM/Year": "date",
              "WM/Genre": "genre", "WM/TrackNumber": "track", "WM/PartOfSet": "disc",
              "WM/Composer": "composer", "WM/ToolName": "encoder"}


def gbytes(text):
    return uuid.UUID(text).bytes_le


def w16(s, nul=True):
    return (s + ("\0" if nul else "")).encode("utf-16-le")


def filetime(iso_seconds, frac100ns=0):
    return (iso_seconds + 11644473600) * 10000000 + frac100ns


class AO:
    """An ASF object laid out: its GUID's name (or a GUID's text), its bytes after the 24-byte
    header (`prefix`, then `kids`, then `tail`), its offset once built"""

    def __init__(self, name, prefix=b"", kids=None, tail=b"", size=None, guid=None, node_name=None):
        self.name, self.prefix, self.kids, self.tail, self.forced = name, prefix, kids, tail, size
        self.guid = guid or ASF_G[name]
        self.node_name = node_name or name

    def build(self, at):
        self.at = at
        body = bytearray(self.prefix() if callable(self.prefix) else self.prefix)
        for k in self.kids or []:
            body += k.build(at + 24 + len(body))
        body += self.tail
        self.size = 24 + len(body)
        if callable(self.prefix):
            body[:len(self.prefix())] = self.prefix()
        return gbytes(self.guid) + struct.pack("<Q", self.forced if self.forced is not None else self.size) + bytes(body)

    def nodes(self):
        if self.kids is None:
            return node(self.node_name, self.at, self.size)
        kids = [k.nodes() for k in self.kids]
        if self.name == "Header":
            kids = [node("header", 0, 30)] + kids
        return node(self.node_name, self.at, self.size, kids)


def header_ext(kids, reserved=6):
    he = AO("Header Extension", kids=kids)
    he.prefix = lambda: gbytes(ASF_G["reserved1"]) + struct.pack("<HI", reserved, sum(k.size for k in kids) if all(hasattr(k, "size") for k in kids) else 0)
    return he


class AsfFile:
    """Lays out a Header Object's children, the Data Object and what follows, and gathers the
    record (ARec) from the values written"""

    def __init__(self):
        self.rec = ARec("asf", "application/vnd.ms-asf")
        self.attrs = []      # (object, record bytes builder, expected dict) in their order
        self.tags = []       # common names (name, value) in the order the reader states them
        self.languages = []

    def layout(self, children, after, count=None):
        hdr = AO("Header", kids=children)
        hdr.prefix = lambda: struct.pack("<IBB", len(children) if count is None else count, 1, 2)
        out = bytearray(hdr.build(0))
        # Header Extension's data size needs its kids' sizes: build twice (the sizes don't move)
        out = bytearray(hdr.build(0))
        for a in after:
            out += a.build(len(out))
        self.hdr, self.after = hdr, after
        return out


def asf_text_value(v):
    return w16(v)


def ecd_record(name, typ, value_bytes):
    nb = w16(name)
    return struct.pack("<H", len(nb)) + nb + struct.pack("<HH", typ, len(value_bytes)) + value_bytes


def meta_record(name, typ, value_bytes, stream=0, lang=0):
    nb = w16(name)
    return struct.pack("<HHHHI", lang, stream, len(nb), typ, len(value_bytes)) + nb + value_bytes


def attr_expect(name, typ, obj, value_bytes, at, size, stream=None, lang=None, languages=(), value=None):
    e = {"name": name, "type": typ}
    if typ <= 6:
        e["typeName"] = ASF_TYPES[typ]
    e["object"] = obj
    if stream is not None:
        e["stream"] = stream
    if lang is not None:
        e["languageIndex"] = lang
        if lang < len(languages):
            e["language"] = languages[lang]
    e["valueSize"] = len(value_bytes)
    if typ == 1:
        e["valueHex"] = value_bytes[:1024].hex().upper()
    elif value is not None:
        e.update(value)
    e["offset"], e["size"] = at, size
    return e


def wm_picture(ptype, mime, desc, data):
    return struct.pack("<BI", ptype, len(data)) + w16(mime) + w16(desc) + data


def wfx_bytes(tag, ch, rate, avg, align, bits, extra):
    return struct.pack("<HHIIHHH", tag, ch, rate, avg, align, bits, len(extra)) + extra


def wfx_expect(tag, ch, rate, avg, align, bits, extra):
    return {"formatTag": tag, "channels": ch, "samplesPerSec": rate, "avgBytesPerSec": avg,
            "blockAlign": align, "bitsPerSample": bits, "cbSize": len(extra), "extraSize": len(extra),
            "extra": extra.hex().upper()}


def stream_props(kind, number, type_data, ec="none", ec_data=b"", flags_extra=0, time_offset=0):
    flags = number | flags_extra
    body = gbytes(ASF_G[kind] if kind in ASF_G else kind) + gbytes(ASF_G[ec]) + struct.pack(
        "<QIIHI", time_offset, len(type_data), len(ec_data), flags, 0) + type_data + ec_data
    sp = {"type": ASF_G[kind] if kind in ASF_G else kind, "errorCorrection": ASF_G[ec],
          "errorCorrectionName": ec, "timeOffset": time_offset, "typeSpecificSize": len(type_data),
          "errorCorrectionSize": len(ec_data), "flags": flags, "reserved": 0}
    return body, sp


def esp_bytes(f, names=(), exts=(), inner=None):
    b = struct.pack("<QQIIIIIIIIHHQHH", f["startTime"], f["endTime"], f["dataBitrate"], f["bufferSize"],
                    f["initialBufferFullness"], f["alternateDataBitrate"], f["alternateBufferSize"],
                    f["alternateInitialBufferFullness"], f["maximumObjectSize"], f["flags"], f["number"],
                    f["languageIndex"], f["averageTimePerFrame"], len(names), len(exts))
    for lang, nm in names:
        nb = w16(nm)
        b += struct.pack("<HH", lang, len(nb)) + nb
    for gid, ds, info in exts:
        b += gbytes(gid) + struct.pack("<HI", ds, len(info)) + info
    return b


def esp_expect(f, at, size, names=(), exts=()):
    e = {"offset": at, "size": size}
    for k in ("startTime", "endTime", "dataBitrate", "bufferSize", "initialBufferFullness", "alternateDataBitrate",
              "alternateBufferSize", "alternateInitialBufferFullness", "maximumObjectSize", "flags", "languageIndex",
              "averageTimePerFrame"):
        e[k] = f[k]
    if names:
        e["names"] = [{"languageIndex": lang, "name": nm} for lang, nm in names]
    if exts:
        e["payloadExtensions"] = [{"id": gid, "dataSize": ds, "infoSize": len(info)} for gid, ds, info in exts]
    return e


def esp_fields(number, lang, avg, start=3000, end=5112, rate=96024, flags=0):
    return {"startTime": start, "endTime": end, "dataBitrate": rate, "bufferSize": 3000,
            "initialBufferFullness": 0, "alternateDataBitrate": rate, "alternateBufferSize": 3000,
            "alternateInitialBufferFullness": 0, "maximumObjectSize": 4459, "flags": flags, "number": number,
            "languageIndex": lang, "averageTimePerFrame": avg}


def asf_file(variant="wma"):
    """`wma`: one audio stream, every header object and every attribute type, a picture, markers,
    the Data Object and a Simple Index after it. `wmv`: audio and video streams, a command stream
    inside its Extended Stream Properties, payload extensions and stream names, AspectRatio in
    Metadata, an Index. `drm`: a WMA whose header has Content Encryption and Extended Content
    Encryption (only that they're there) and an encrypted stream"""
    rec = ARec("wmv" if variant == "wmv" else "wma", "video/x-ms-wmv" if variant == "wmv" else "audio/x-ms-wma")
    languages = ["en-us", "el-gr"]
    created = filetime(1714979289, 5000000)  # 2024-05-06T07:08:09.5Z
    play, send, preroll = 51120000, 18601386, 3000
    fp = gbytes("4F2E2A1B-3C4D-4E5F-8091-A2B3C4D5E6F7") + struct.pack(
        "<QQQQQQIIII", 0, created, 6, play, send, preroll, 2, 4488, 4488, 96582)
    fp_obj = AO("File Properties", prefix=fp)
    # Streams
    wma_extra = bytes.fromhex("0088000000000F000000")
    wfx = wfx_bytes(0x0161, 2, 44100, 12003, 4459, 16, wma_extra)
    a_body, a_sp = stream_props("audio", 1, wfx, ec="audioSpread", ec_data=bytes([1, 0x6B, 0x11, 0x6B, 0x11, 1, 0, 0]),
                                flags_extra=0x8000 if variant == "drm" else 0)
    sp_a = AO("Stream Properties", prefix=a_body)
    sbr = AO("Stream Bitrate Properties", prefix=struct.pack("<H", 2 if variant == "wmv" else 1) +
             struct.pack("<HI", 1, 96582) + (struct.pack("<HI", 2, 68409) if variant == "wmv" else b""))
    children = [fp_obj, sbr, sp_a]
    sp_v = None
    if variant == "wmv":
        bih = struct.pack("<IiiHH", 40 + 5, 160, 120, 1, 24) + b"WVC1" + struct.pack("<IiiII", 0, 0, 0, 0, 0)
        v_extra = bytes.fromhex("0F12345678")
        vt = struct.pack("<IIBH", 160, 120, 2, len(bih) + len(v_extra)) + bih + v_extra
        v_body, v_sp = stream_props("video", 2, vt)
        sp_v = AO("Stream Properties", prefix=v_body)
        children.append(sp_v)
    # The Header Extension: Language List, ESPs, Metadata, Metadata Library, Padding
    ll = AO("Language List", prefix=struct.pack("<H", len(languages)) + b"".join(
        struct.pack("<B", len(w16(l))) + w16(l) for l in languages))
    esp_a_f = esp_fields(1, 1 if variant == "wmv" else 0, 0)
    esp_a = AO("Extended Stream Properties", prefix=esp_bytes(esp_a_f))
    he_kids = [ll, esp_a]
    exts_v = [("399595EC-8667-4E2D-8FDB-98814CE76C1E", 8, b""), ("1B1EE554-F9EA-4BC8-821A-376B74E4C4B8", 0, b"\x01\x02")]
    names_v = [(0, "Video"), (1, "Βίντεο")]
    if variant == "wmv":
        esp_v_f = esp_fields(2, 0, 666666, start=3066, end=5065, rate=64000, flags=2)
        esp_v = AO("Extended Stream Properties", prefix=esp_bytes(esp_v_f, names_v, exts_v))
        # A command stream whose Stream Properties is inside its Extended Stream Properties
        c_body, c_sp = stream_props("command", 3, b"")
        inner = AO("Stream Properties", prefix=c_body)
        esp_c_f = esp_fields(3, 0, 0, rate=0)
        esp_c = AO("Extended Stream Properties", prefix=esp_bytes(esp_c_f), kids=[inner])
        he_kids += [esp_v, esp_c]
    meta_recs = [("IsVBR", 2, struct.pack("<H", 0), 1, 0, {"value": False}),
                 ("Test/StreamOne", 3, struct.pack("<I", 42), 1, 0, {"value": 42})]
    if variant == "wmv":
        meta_recs += [("AspectRatioX", 3, struct.pack("<I", 4), 2, 0, {"value": 4}),
                      ("AspectRatioY", 3, struct.pack("<I", 3), 2, 0, {"value": 3})]
    meta = AO("Metadata", prefix=struct.pack("<H", len(meta_recs)) + b"".join(
        meta_record(n, t, v, s, l) for n, t, v, s, l, _ in meta_recs))
    music = "D1607DBC-E323-4BE2-86A1-48A42A28441E"
    big = bytes((i * 7) & 255 for i in range(1500))
    lib_recs = [("WM/MediaClassPrimaryID", 6, gbytes(music), 0, 0, {"value": music}),
                ("Test/Library", 1, big, 0, 0, None),
                ("WM/SubTitle", 0, w16("Ελληνικός τίτλος"), 0, 1, {"value": "Ελληνικός τίτλος"}),
                ("Test/LibraryBool", 2, struct.pack("<H", 1), 2 if variant == "wmv" else 1, 0, {"value": True})]
    lib = AO("Metadata Library", prefix=struct.pack("<H", len(lib_recs)) + b"".join(
        meta_record(n, t, v, s, l) for n, t, v, s, l, _ in lib_recs))
    pad = AO("Padding", prefix=bytes(64))
    he_kids += [meta, lib, pad]
    he = header_ext(he_kids)
    children.append(he)
    # Codec List
    codecs = [(2, "Windows Media Audio 9.2", " 96 kbps, 44 kHz, stereo 1-pass CBR", bytes([0x61, 0x01]))]
    if variant == "wmv":
        codecs.append((1, "Windows Media Video 9 Advanced Profile", "", b"WVC1"))
    cl_body = gbytes(ASF_G["reserved2"]) + struct.pack("<I", len(codecs))
    for t, n, d_, info in codecs:
        cl_body += struct.pack("<H", t) + struct.pack("<H", len(n) + 1) + w16(n) + struct.pack("<H", len(d_) + 1) + w16(d_) + \
            struct.pack("<H", len(info)) + info
    cl = AO("Codec List", prefix=cl_body)
    # Content Description, every field
    cd_vals = ["Our title", "Our artist", "© Us 2024", "A description", "PG"]
    cd_b = [w16(v) for v in cd_vals]
    cd = AO("Content Description", prefix=struct.pack("<5H", *map(len, cd_b)) + b"".join(cd_b))
    # Extended Content Description, every type, WM/Picture, the common names
    pic = tiny_picture(11)
    ecd_recs = [("WM/AlbumTitle", 0, w16("Our album"), {"value": "Our album"}),
                ("WM/Year", 0, w16("2024"), {"value": "2024"}),
                ("WM/Genre", 0, w16("Jazz"), {"value": "Jazz"}),
                ("WM/TrackNumber", 3, struct.pack("<I", 7), {"value": 7}),
                ("WM/PartOfSet", 0, w16("1/2"), {"value": "1/2"}),
                ("WM/IsCompilation", 2, struct.pack("<I", 1), {"value": True}),
                ("WM/EncodingTime", 4, struct.pack("<Q", created), {"value": created, "time": "2024-05-06T07:08:09.5Z"}),
                ("Test/WORD", 5, struct.pack("<H", 0xBEEF), {"value": 0xBEEF}),
                ("Test/QWORD", 4, struct.pack("<Q", 0x0123456789ABCDEF), {"value": 0x0123456789ABCDEF}),
                ("Test/Bytes", 1, bytes([1, 2, 3, 0xFE, 0xFF]), None),
                ("WM/Picture", 1, wm_picture(3, "image/png", "Front cover", pic), None)]
    ecd = AO("Extended Content Description", prefix=struct.pack("<H", len(ecd_recs)) + b"".join(
        ecd_record(n, t, v) for n, t, v, _ in ecd_recs))
    # Marker: two, their presentation times counting the preroll
    mk_body = gbytes(ASF_G["markerReserved"]) + struct.pack("<IHH", 2, 0, len(w16("Markers", False))) + w16("Markers", False)
    marks = [(0, 30000000, "Intro"), (4488, 40000000, "Verse")]
    for off, t, title in marks:
        db = w16(title)
        mk_body += struct.pack("<QQHIII", off, t, 12 + len(db), 0, 0, len(db) // 2) + db
    mk = AO("Marker", prefix=mk_body)
    children += [cl, cd, ecd, mk]
    if variant == "drm":
        children += [AO("Content Encryption", prefix=struct.pack("<I", 4) + b"\x01\x02\x03\x04" + struct.pack("<I", 0) +
                        struct.pack("<I", 0) + struct.pack("<I", 0)),
                     AO("Extended Content Encryption", prefix=struct.pack("<I", 8) + bytes(range(8)))]
    pad2 = AO("Padding", prefix=bytes(32))
    children.append(pad2)
    data = AO("Data", prefix=gbytes("4F2E2A1B-3C4D-4E5F-8091-A2B3C4D5E6F7") + struct.pack("<QH", 6, 0x101) + bytes(6 * 64))
    idx = [AO("Simple Index", prefix=bytes(16) + struct.pack("<QII", 10000000, 1, 0))]
    if variant == "wmv":
        idx.append(AO("Index", prefix=struct.pack("<IHI", 10000000, 1, 0) + struct.pack("<HH", 2, 0)))
    hdr = AO("Header", kids=children)
    hdr.prefix = lambda: struct.pack("<IBB", len(children), 1, 2)
    hdr.build(0)  # the kids' sizes, for the Header Extension's data size
    out = bytearray(hdr.build(0))
    for a in [data] + idx:
        out += a.build(len(out))
    # The file's size in File Properties
    out[fp_obj.at + 24 + 16:fp_obj.at + 24 + 24] = struct.pack("<Q", len(out))
    # ---- the record ----
    d = {"header": {"objects": len(children), "reserved1": 1, "reserved2": 2},
         "data": {"offset": data.at, "size": data.size},
         "indexes": [{"object": x.name, "offset": x.at, "size": x.size} for x in idx],
         "fileProperties": {"fileId": "4F2E2A1B-3C4D-4E5F-8091-A2B3C4D5E6F7", "fileSize": len(out),
                            "creationDate": created, "creationTime": "2024-05-06T07:08:09.5Z", "dataPackets": 6,
                            "playDuration": play, "sendDuration": send, "preroll": preroll, "flags": 2,
                            "broadcast": False, "seekable": True, "minDataPacketSize": 4488,
                            "maxDataPacketSize": 4488, "maxBitrate": 96582},
         "headerExtension": {"offset": he.at, "size": he.size, "reserved": 6, "dataSize": he.size - 46},
         "languages": languages,
         "codecs": [{"type": t, "typeName": {1: "video", 2: "audio"}.get(t, "unknown"), "name": n, "description": d_,
                     "informationSize": len(info), "information": info.hex().upper()} for t, n, d_, info in codecs]}
    if variant == "drm":
        d["drm"] = ["contentEncryption", "extendedContentEncryption"]
    d["markerName"] = "Markers"
    rec.details = d
    rec.word = "asf"
    rec.duration(play - preroll * 10000, 10000000, "asf")
    a = {"kind": "audio", "number": 1, "codec": "0x0161", "codecName": "Windows Media Audio 2", "sampleRate": 44100,
         "channels": 2, "bitsPerSample": 16, "bitrate": 12003 * 8, "language": languages[esp_a_f["languageIndex"]],
         "averageBitrate": 96582, "encrypted": variant == "drm", "streamProperties": a_sp,
         "waveFormatEx": wfx_expect(0x0161, 2, 44100, 12003, 4459, 16, wma_extra),
         "extendedStreamProperties": esp_expect(esp_a_f, esp_a.at, esp_a.size)}
    rec.streams = [a]
    if variant == "wmv":
        rec.streams.append({
            "kind": "video", "number": 2, "codec": "WVC1", "codecName": "VC-1", "width": 160, "height": 120,
            "bitsPerPixel": 24, "frameRate": rate_value(10000000, 666666), "language": "en-us", "averageBitrate": 68409,
            "encrypted": False, "streamProperties": v_sp,
            "image": {"encodedWidth": 160, "encodedHeight": 120, "flags": 2, "formatDataSize": len(bih) + len(v_extra)},
            "bitmapInfoHeader": {"size": 45, "width": 160, "height": 120, "planes": 1, "bitCount": 24,
                                 "compression": "WVC1", "sizeImage": 0, "xPelsPerMeter": 0, "yPelsPerMeter": 0,
                                 "clrUsed": 0, "clrImportant": 0, "extraSize": len(v_extra), "extra": v_extra.hex().upper()},
            "extendedStreamProperties": esp_expect(esp_v_f, esp_v.at, esp_v.size, names_v, exts_v)})
        c_sp["inExtendedStreamProperties"] = True
        rec.streams.append({"kind": "command", "number": 3, "language": "en-us", "encrypted": False,
                            "streamProperties": c_sp,
                            "extendedStreamProperties": esp_expect(esp_c_f, esp_c.at, esp_c.size)})
    # Tags: Content Description's common names, then the attributes' (stream 0, language 0)
    for k, nm in zip(("title", "artist", "copyright", "comment"), cd_vals):
        rec.tag("asf", k, nm)
    attrs = []
    p = meta.at + 26
    for n, t, v, s, l, val in meta_recs:
        size = 12 + len(w16(n)) + len(v)
        attrs.append(attr_expect(n, t, "metadata", v, p, size, stream=s, lang=l if l else None, languages=languages, value=val))
        p += size
    p = lib.at + 26
    for n, t, v, s, l, val in lib_recs:
        size = 12 + len(w16(n)) + len(v)
        attrs.append(attr_expect(n, t, "metadataLibrary", v, p, size, stream=s, lang=l, languages=languages, value=val))
        p += size
    p = ecd.at + 26
    pic_at = None
    for n, t, v, val in ecd_recs:
        size = 6 + len(w16(n)) + len(v)
        attrs.append(attr_expect(n, t, "extendedContentDescription", v, p, size, value=val))
        if n == "WM/Picture":
            pic_at = p + size - len(v) + 5 + len(w16("image/png")) + len(w16("Front cover"))
        p += size
    for e in attrs:
        if e.get("stream", 0) or e.get("languageIndex", 0):
            continue
        if e["name"] in ASF_COMMON and e["type"] == 0:
            rec.tag("asf", ASF_COMMON[e["name"]], e["value"])
        elif e["name"] in ASF_COMMON and e["type"] in (3, 5):
            rec.tag("asf", ASF_COMMON[e["name"]], e["value"])
    rec.member("asf", "contentDescription", dict(zip(("title", "author", "copyright", "description", "rating"), cd_vals)))
    rec.member("asf", "attributes", attrs)
    rec.picture("asf:WM/Picture", "image/png", pic_at, len(pic), pic, ptype=3, desc="Front cover")
    p = mk.at + 24 + 16 + 8 + len(w16("Markers", False))
    for off, t, title in marks:
        size = 34 + len(w16(title))
        rec.chapters.append({"source": "asf:marker", "start": t - preroll * 10000, "unit": "100 ns", "title": title,
                             "presentationTime": t, "packetOffset": off, "entryLength": 12 + len(w16(title)),
                             "sendTime": 0, "flags": 0})
        p += size
    rec.structure = [hdr.nodes(), data.nodes()] + [x.nodes() for x in idx]
    return bytes(out), rec


def asf_hand(kind):
    """Made by hand from the WMA: what the reader must say, and where"""
    data, rec = asf_file()
    b = bytearray(data)
    hdr_size = struct.unpack_from("<Q", b, 16)[0]
    def find(name, start=30):
        g = gbytes(ASF_G[name])
        return b.index(g, start)
    if kind == "past":
        # The Data Object's size runs past the file
        at = rec.details["data"]["offset"]
        b[at + 16:at + 24] = struct.pack("<Q", 1 << 40)
        return bytes(b), {"format": "wma", "warnings": [{"code": "objectCut", "offset": at}]}
    if kind == "count":
        b[24:28] = struct.pack("<I", 99)
        return bytes(b), {"format": "wma", "asf": {"header": {"objects": 99}},
                          "warnings": [{"code": "objectCount", "offset": 24}]}
    if kind == "picture":
        # WM/Picture's data size past its value
        ecd = find("Extended Content Description")
        name = w16("WM/Picture")
        at = b.index(struct.pack("<H", len(name)) + name, ecd)
        v = at + 2 + len(name) + 4
        b[v + 1:v + 5] = struct.pack("<I", 100000)
        return bytes(b), {"format": "wma", "warnings": [{"code": "pictureCut", "offset": at}]}
    if kind == "type":
        ecd = find("Extended Content Description")
        name = w16("Test/WORD")
        at = b.index(struct.pack("<H", len(name)) + name, ecd)
        b[at + 2 + len(name):at + 4 + len(name)] = struct.pack("<H", 9)
        # (an array in a subset is whole: the attribute's valueError is in ENGINE.md's words)
        return bytes(b), {"format": "wma", "warnings": [{"code": "attributeType", "offset": at}]}
    if kind == "extension":
        # The Header Extension's size runs past the Header Object
        he = rec.details["headerExtension"]["offset"]
        b[he + 16:he + 24] = struct.pack("<Q", hdr_size + 4096)
        # It's read to the Header's end, so the objects after it aren't there: the count says so
        return bytes(b), {"format": "wma", "warnings": [{"code": "objectCut", "offset": he},
                                                        {"code": "objectCount", "offset": 24}]}
    raise ValueError(kind)


def asf_cases():
    cs = []
    d, r = asf_file()
    cs.append(audio_ok("ASF: a WMA, every header object, every attribute type, WM/Picture, markers", d, r))
    d, r = asf_file("wmv")
    cs.append(audio_ok("ASF: a WMV, VC-1 and WMA 2, a command stream inside its ESP, names, payload extensions, an Index", d, r))
    d, r = asf_file("drm")
    cs.append(audio_ok("ASF: a DRM'd WMA (its encryption objects only), an encrypted stream", d, r))
    for kind, name in [("past", "ASF: an object whose size runs past the file"),
                       ("count", "ASF: a Header Object whose object count is wrong"),
                       ("picture", "ASF: a WM/Picture cut"),
                       ("type", "ASF: an attribute of a type not known"),
                       ("extension", "ASF: a Header Extension past the header")]:
        cs.append(subset_case(name, *asf_hand(kind)))
    wmv, _ = asf_file("wmv")
    cs.append(subset_case("ASF: WMA chosen on a WMV: one family, the streams name it", wmv,
                          {"format": "wmv", "mime": "video/x-ms-wmv"}, {"format": "wma"}))
    cs.append(err_case("ASF: a Header Object cut short of its 30 bytes",
                       gbytes(ASF_G["Header"]) + struct.pack("<Q", 30) + b"\x01\x00", "asfHeader", {}))
    fl, _ = flac_rich()
    cs.append(err_case("WMA chosen: a FLAC", fl, "notFormatIs", {"format": "ASF, WMV or WMA", "seen": "flac"},
                       {"format": "wma"}))
    return cs


# ---- the Text encoding ----------------------------------------------------------------------------

def legacy_mp3(codec, enc_id, title, artist, album, comment, v1):
    """An MP3 whose ID3v2.3 text of encoding 0 and ID3v1 are in `codec` (None: as written, read
    as ISO-8859-1), its album in UTF-16 (never read in the Text encoding); the record read with
    the Text encoding `enc_id` (None: the default)"""
    LEGACY[0] = codec
    try:
        rec = ARec("mp3", "audio/mpeg")
        if enc_id:
            rec.r["textEncoding"] = enc_id
        frames = [text_frame("TIT2", 0, [title], "title", 3), text_frame("TPE1", 0, [artist], "artist", 3),
                  text_frame("TALB", 1, [album], "album", 3),
                  comm_frame("COMM", 0, "ell", "", comment, "comment")]
        tag = Id3Writer(3, frames, padding=16).write(rec)
        out = mp3_file(rec, bytes(tag), frames=4)
        out += id3v1(rec, len(out), *v1)
        return bytes(out), rec
    finally:
        LEGACY[0] = None


def mojibake(text, codec):
    """`text` in `codec` read as ISO-8859-1, as the specifications' reading gives it"""
    return text.encode(codec).decode("latin-1")


def legacy_wav(codec, title, artist):
    fmt = struct.pack("<HHIIHH", 1, 1, 8000, 16000, 2, 16)
    info = b"INFO" + riff_chunk(b"INAM", title.encode(codec) + b"\0") + \
        riff_chunk(b"IART", artist.encode(codec) + b"\0")
    body = b"WAVE" + riff_chunk(b"fmt ", fmt) + riff_chunk(b"data", bytes(16)) + riff_chunk(b"LIST", info)
    return b"RIFF" + struct.pack("<I", len(body)) + body


def legacy_avi(codec, title):
    avih = struct.pack("<IIIIIIIIII", 40000, 0, 0, 0x10, 0, 0, 0, 0, 320, 240) + bytes(16)
    hdrl = b"hdrl" + riff_chunk(b"avih", avih)
    info = b"INFO" + riff_chunk(b"INAM", title.encode(codec) + b"\0")
    body = b"AVI " + riff_chunk(b"LIST", hdrl) + riff_chunk(b"LIST", info) + riff_chunk(b"LIST", b"movi")
    return b"RIFF" + struct.pack("<I", len(body)) + body


def legacy_cases():
    cs = []
    greek = ("Το τραγούδι", "Άγνωστος καλλιτέχνης", "Ο δίσκος ♪", "Ένα σχόλιο",
             ("ΑΓΝΩΣΤΟΣ", "Καλλιτέχνης", "Δίσκος", "1998", "Σχόλιο v1", 3, 17))
    cyr = ("Песня", "Неизвестный исполнитель", "Альбом ♪", "Комментарий",
           ("НЕИЗВЕСТНЫЙ", "Исполнитель", "Альбом", "1998", "Коммент v1", 5, 13))
    p53, p51 = {"textEncoding": "windows-1253"}, {"textEncoding": "windows-1251"}
    d, r = legacy_mp3("cp1253", "windows-1253", *greek)
    cs.append(audio_ok("Text encoding: Greek Windows-1253 in ID3v2.3's encoding 0 and ID3v1", d, r, p53))
    # The same file at the default: ISO-8859-1, as the specifications say (mojibake)
    t, a, al, cm, v1 = greek
    m = lambda x: mojibake(x, "cp1253")
    d2, r2 = legacy_mp3(None, None, m(t), m(a), al, m(cm), (m(v1[0]), m(v1[1]), m(v1[2]), v1[3], m(v1[4]), v1[5], v1[6]))
    assert d2 == d
    cs.append(audio_ok("Text encoding: the same Greek file at the default, as ISO-8859-1", d2, r2))
    d, r = legacy_mp3("cp1251", "windows-1251", *cyr)
    cs.append(audio_ok("Text encoding: Cyrillic Windows-1251 in ID3v2.3's encoding 0 and ID3v1", d, r, p51))
    # A byte Windows-1253 doesn't define (D2): U+FFFD and a warning at its offset (the tag's 10
    # bytes, the frame's 10, the encoding byte, "Α")
    rec = ARec("mp3", "audio/mpeg")
    fr = Fr("TIT2", b"\x00\xc1\xd2\xc3", {"encoding": "ISO-8859-1", "values": ["Α\ufffdΓ"]},
            common=("title", "Α\ufffdΓ"))
    tag = Id3Writer(3, [fr]).write(rec)
    d = bytes(mp3_file(rec, bytes(tag), frames=4))
    cs.append(subset_case("Text encoding: a byte Windows-1253 doesn't define", d,
                          {"format": "mp3", "textEncoding": "windows-1253",
                           "tags": {"id3v2": {"title": "Α\ufffdΓ"}},
                           "warnings": [{"code": "textEncoding", "offset": 22}]}, p53))
    cs.append(subset_case("Text encoding: RIFF INFO in a WAV, Windows-1251",
                          legacy_wav("cp1251", "Песня", "Исполнитель"),
                          {"format": "wav", "textEncoding": "windows-1251",
                           "tags": {"riff": {"title": "Песня", "artist": "Исполнитель",
                                             "chunks": [{"id": "INAM", "value": "Песня"},
                                                        {"id": "IART", "value": "Исполнитель"}]}}}, p51))
    cs.append(subset_case("Text encoding: RIFF INFO in a WAV at the default (not ASCII: its hex)",
                          legacy_wav("cp1251", "Песня", "Исполнитель"),
                          {"format": "wav",
                           "tags": {"riff": {"chunks": [{"id": "INAM", "value": None,
                                                         "valueHex": "Песня".encode("cp1251").hex().upper(),
                                                         "valueError": "notAscii"},
                                                        {"id": "IART", "value": None,
                                                         "valueHex": "Исполнитель".encode("cp1251").hex().upper(),
                                                         "valueError": "notAscii"}]}}}))
    cs.append(subset_case("Text encoding: RIFF INFO in an AVI, Windows-1253",
                          legacy_avi("cp1253", "Η ταινία"),
                          {"format": "avi", "textEncoding": "windows-1253",
                           "tags": {"riff": {"title": "Η ταινία",
                                             "chunks": [{"id": "INAM", "value": "Η ταινία"}]}}}, p53))
    return cs


def doc(cs):
    return {"source": SOURCE, "made": "python -I scripts/bitsmixer/media-oracle.py --write", "cases": cs}


def write_json(path, d):
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(json.dumps(d, indent=1, ensure_ascii=False) + "\n")


def main():
    args = sys.argv[1:]
    if "--generated" in args:
        # Into a copy of src-shared/ops, never the repo's
        out_ops = os.path.abspath(args[args.index("--generated") + 1])
        assert os.path.normcase(out_ops) != os.path.normcase(OPS), "a copy of src-shared/ops, not the repo's"
        FILES.clear()
        BY_HASH.clear()
        lc = legacy_cases() + asf_cases()
        vdir = os.path.join(out_ops, "parse", "media-parse", "vectors")
        for f, data in FILES.items():
            with open(os.path.join(vdir, f), "wb") as x:
                x.write(data)
        write_json(os.path.join(vdir, "generated.json"),
                   {"source": SOURCE + "; task 159's Text encoding cases and task 161's ASF cases, made when the "
                              "tests run",
                    "made": "python -I scripts/bitsmixer/media-oracle.py --generated <ops>", "cases": lc})
        print(f"generated.json: {len(lc)} cases, {len(FILES)} files, {sum(map(len, FILES.values())):,} bytes")
        return 0
    cs = cases()
    d = doc(cs)
    path = os.path.join(DIR, "made.json")
    exts = tuple("." + e for e in set(EXT.values()) | {"bin"})
    if "--write" in args:
        os.makedirs(DIR, exist_ok=True)
        for f in os.listdir(DIR):
            if f.endswith(exts) and f not in FILES and not f.startswith(WINDOWS):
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
    on_disk = {f for f in os.listdir(DIR) if f.endswith(exts) and not f.startswith(WINDOWS)}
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


