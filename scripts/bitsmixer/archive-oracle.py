#!/usr/bin/env python3
"""The archive ops' vectors (ENGINE.md, "Archives"), from Python's standard library.

- ZIP: archives made by Python's zipfile with every method it writes (stored, deflate, bzip2,
  lzma), ZIP64 (force_zip64, and the ZIP64 end records and extra fields made by rewriting one),
  a 65,535-byte comment, data descriptors (written to an unseekable stream), names in UTF-8 and
  IBM 437, folders, links, an empty archive and an empty file. Every listing is compared field by
  field with zipfile's reading (the start of each entry's data from its local header, as
  zipfile.open finds it), every extraction with zipfile.read.
- What zipfile doesn't read (Python 3.11) is read here by APPNOTE 6.3.10's rules: the extended
  timestamp (0x5455) and the Unicode path field (0x7075), Unix's symbolic links, the zstd (93) and
  xz (95) methods. The zstd and xz entries' data is the Zstandard and XZ compress ops' own output
  (ours.zip, rebuilt with --frames from the runner's BM_COMPRESS_OUT): the xz entry is read back by
  Python's lzma, the zstd one by the round trip only (Python 3.11 has no zstd).
- tar: ustar, GNU (long names and links, base-256) and pax (long names, UTF-8 names, mtimes with a
  fraction, a global header) made by Python's tarfile, compared with tarfile's reading.
- Made by hand: an encrypted entry, Deflate64's number, a name held twice, a Unicode path field
  with a wrong CRC, truncation at each structure, a central directory outside the data, a bad tar
  checksum, octal garbage. Every expected failure is one Python refuses too, or a rule of the
  format that Python doesn't keep (said in the case's name and `rule` below).

    python -I scripts/bitsmixer/archive-oracle.py                 checks the vectors files
    python -I scripts/bitsmixer/archive-oracle.py --write         writes made.json for both ops
    python -I scripts/bitsmixer/archive-oracle.py --frames <dir>  rebuilds ours.zip from the
        runner's compressed outputs (BM_COMPRESS_OUT), then --write
"""
import bz2
import hashlib
import hmac
import io
import json
import lzma
import os
import struct
import sys
import tarfile
import warnings
import zipfile
import zlib

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
OPS = os.path.normpath(os.path.join(HERE, "..", "..", "src-shared", "ops"))
LIST_DIR = os.path.join(OPS, "compress", "archive-list", "vectors")
EXTRACT_DIR = os.path.join(OPS, "compress", "archive-extract", "vectors")
OURS = os.path.join(EXTRACT_DIR, "ours.zip")
MASK = (1 << 64) - 1
INLINE_MAX = 2048
LIST = "compress.archive.list"
EXTRACT = "compress.archive.extract"
DT = (2024, 5, 6, 7, 8, 10)


# ---- the runner's generated values (compress-oracle.py's) ---------------------------------------

def random_bytes(size, seed):
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & MASK
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & MASK
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & MASK
        out[i:i + 8] = v.to_bytes(8, "little")[: min(8, size - i)]
    return bytes(out)


WORDS = ("the of and to in is was that for on with as by at from it an be this are or which have not had one were all but they their has been more when there can compress decompress stream block window frame member header check deflate data file bytes text value sheet node wire output input entropy strings offset chunk piece run slice").split()


def words(size, seed):
    if not size:
        return b""
    r = random_bytes(size, seed)
    out = bytearray()
    i = 0
    while len(out) < size:
        out += WORDS[r[i % size] % len(WORDS)].encode() + (b"\n" if r[(i + 1) % size] < 20 else b" ")
        i += 2
    return bytes(out[:size])


def generate(g):
    if g["pattern"] == "random":
        return random_bytes(g["size"], g.get("seed", 0))
    if g["pattern"] == "counter":
        return bytes(i & 0xFF for i in range(g["size"]))
    if g["pattern"] == "words":
        return words(g["size"], g.get("seed", 0))
    raise ValueError(g)


def value(v, folder):
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "text" in v:
        return v["text"].encode("utf-8")
    if "file" in v:
        with open(os.path.join(folder, v["file"]), "rb") as f:
            return f.read()
    if "generate" in v:
        return generate(v["generate"])
    if "concat" in v:
        return b"".join(value(p, folder) for p in v["concat"])
    raise ValueError(v)


def fnv(s):
    h = 1469598103934665603
    for c in s.encode("utf-8"):
        h = ((h ^ c) * 1099511628211) & MASK
    return h


def error_value(v):
    """An error's value as the engine keeps it: past 256 characters, its first 256, then
    "…(N characters)", N its length grouped by thousands"""
    v = str(v)
    return v if len(v) <= 256 else f"{v[:256]}…({len(v):,} characters)"


def int_value(n):
    """A number value (ENGINE.md, "The number value"): an integer in the fewest bits it fits"""
    need = n.bit_length()
    for w in (8, 16, 32, 64):
        if need <= w:
            return (bytes([0, 0, w & 0xFF, w >> 8]) + n.to_bytes(w // 8, "little")).hex()
    raise ValueError(n)


def iso_utc(sec, frac=""):
    """archive.cpp's isoUtc: days to a civil date (H. Hinnant's algorithm), any year"""
    days, rem = divmod(sec, 86400)
    days += 719468
    era = (days if days >= 0 else days - 146096) // 146097
    doe = days - era * 146097
    yoe = (doe - doe // 1460 + doe // 36524 - doe // 146096) // 365
    y = yoe + era * 400
    doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
    mp = (5 * doy + 2) // 153
    d = doy - (153 * mp + 2) // 5 + 1
    m = mp + 3 if mp < 10 else mp - 9
    if m <= 2:
        y += 1
    ys = f"{y:04d}" if 0 <= y <= 9999 else f"{y:+05d}"
    s = f"{ys}-{m:02d}-{d:02d}T{rem // 3600:02d}:{rem // 60 % 60:02d}:{rem % 60:02d}"
    return s + ("." + frac if frac else "") + "Z"


def pax_time(s):
    neg = s.startswith("-")
    t = s.lstrip("+-")
    whole, _, frac = t.partition(".")
    sec = int(whole)
    if neg:
        sec = -sec
        if frac.strip("0"):
            sec -= 1
            frac = str(10 ** len(frac) - int(frac)).rjust(len(frac), "0")
    return iso_utc(sec, frac)


# ---- ZIP, as zipfile reads it, and APPNOTE's fields it doesn't ----------------------------------

METHODS = {0: "stored", 8: "deflate", 12: "bzip2", 14: "lzma", 93: "zstd", 95: "xz"}


def extras(extra):
    out, i = {}, 0
    while i + 4 <= len(extra):
        tp, ln = struct.unpack_from("<HH", extra, i)
        out.setdefault(tp, extra[i + 4:i + 4 + ln])
        i += 4 + ln
    return out


def zip_listing(data):
    """Each entry as List archive gives it, from zipfile's reading"""
    zf = zipfile.ZipFile(io.BytesIO(data))
    out = []
    for zi in zf.infolist():
        x = extras(zi.extra)
        name = zi.filename
        if not zi.flag_bits & 0x800 and 0x7075 in x:
            d = x[0x7075]
            raw = zi.filename.encode("cp437")
            if len(d) >= 5 and d[0] == 1 and struct.unpack_from("<I", d, 1)[0] == zlib.crc32(raw):
                name = d[5:].decode("utf-8")
        kind, target = "file", None
        if name.endswith("/"):
            kind = "folder"
        elif zi.create_system in (3, 19) and (zi.external_attr >> 16) & 0xF000 == 0xA000:
            kind = "link"
            if not zi.flag_bits & 1 and zi.compress_type in (0, 8, 12, 14):
                target = zf.read(zi).decode("utf-8")
        if 0x5455 in x and len(x[0x5455]) >= 5 and x[0x5455][0] & 1:
            modified = iso_utc(struct.unpack_from("<i", x[0x5455], 1)[0])
        else:
            modified = "%04d-%02d-%02dT%02d:%02d:%02d" % zi.date_time
        n, m = struct.unpack_from("<HH", data, zi.header_offset + 26)
        start = zi.header_offset + 30 + n + m
        e = {"name": name, "kind": kind}
        if kind == "link":
            e["target"] = target
        e["size"] = zi.file_size
        e["compressedSize"] = zi.compress_size
        e["method"] = METHODS.get(zi.compress_type, zi.compress_type)
        e["modified"] = modified
        e["crc32"] = "%08X" % zi.CRC
        e["encrypted"] = bool(zi.flag_bits & 1)
        # How. WinZip AES's method is the one in its field (0x9901)
        if not zi.flag_bits & 1:
            e["encryption"] = "none"
        elif zi.flag_bits & 0x40 or 0x0017 in x:
            e["encryption"] = "strong"
        elif zi.compress_type == 99 and 0x9901 in x:
            a = x[0x9901]
            e["encryption"] = "aes-%d" % (64 + 64 * a[4])
            e["method"] = METHODS.get(struct.unpack_from("<H", a, 5)[0], struct.unpack_from("<H", a, 5)[0])
        else:
            e["encryption"] = "zipcrypto"
        e["start"] = start
        e["end"] = start + zi.compress_size
        out.append(e)
    return out


def zip_read(data, index):
    """An entry's bytes: zipfile's, or Python's lzma for xz (95); None for zstd (no oracle)"""
    zf = zipfile.ZipFile(io.BytesIO(data))
    zi = zf.infolist()[index]
    if zi.compress_type == 95:
        n, m = struct.unpack_from("<HH", data, zi.header_offset + 26)
        start = zi.header_offset + 30 + n + m
        b = lzma.decompress(data[start:start + zi.compress_size], format=lzma.FORMAT_XZ)
        assert zlib.crc32(b) == zi.CRC and len(b) == zi.file_size
        return b
    if zi.compress_type == 93:
        return None
    return zf.read(zi)


def zip_refused(data, index=None):
    """Whether zipfile refuses the archive, or the entry"""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            zf = zipfile.ZipFile(io.BytesIO(data))
            infos = zf.infolist()
            for zi in infos if index is None else [infos[index]]:
                zf.read(zi)
    except Exception:  # noqa: BLE001 - any refusal
        return True
    return False


class Z:
    """A ZIP made by zipfile, entries in order"""

    def __init__(self, seekable=True, comment=b""):
        self.buf = io.BytesIO()
        self.seekable = seekable
        f = self.buf if seekable else Unseekable(self.buf)
        self.zf = zipfile.ZipFile(f, "w")
        self.zf.comment = comment

    def add(self, name, data, method=zipfile.ZIP_STORED, dt=DT, extra=b"", system=None, attr=None,
            zip64=False, level=None):
        zi = zipfile.ZipInfo(name, date_time=dt)
        zi.compress_type = method
        if level is not None:
            zi._compresslevel = level
        zi.extra = extra
        if system is not None:
            zi.create_system = system
        if attr is not None:
            zi.external_attr = attr
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            if zip64:
                with self.zf.open(zi, "w", force_zip64=True) as w:
                    w.write(data)
            else:
                self.zf.writestr(zi, data)
        return self

    def folder(self, name):
        zi = zipfile.ZipInfo(name, date_time=DT)
        zi.external_attr = 0o40755 << 16 | 0x10
        self.zf.writestr(zi, b"")
        return self

    def bytes(self):
        self.zf.close()
        return self.buf.getvalue()


class Unseekable(io.RawIOBase):
    """An unseekable stream: zipfile writes data descriptors (bit 3) to it"""

    def __init__(self, b):
        self.b = b

    def writable(self):
        return True

    def write(self, data):
        return self.b.write(data)

    def seekable(self):
        return False

    def tell(self):
        return self.b.tell()

    def flush(self):
        pass


def cd_offsets(data):
    """The central directory headers' offsets, the end record's and the entries' local headers'"""
    end = data.rfind(b"PK\x05\x06")
    cd_size, cd_off = struct.unpack_from("<II", data, end + 12)
    heads, i = [], cd_off
    while i < cd_off + cd_size:
        n, x, c = struct.unpack_from("<HHH", data, i + 28)
        heads.append(i)
        i += 46 + n + x + c
    locals_ = [struct.unpack_from("<I", data, h + 42)[0] for h in heads]
    return heads, locals_, end


def patch(data, at, b):
    return data[:at] + b + data[at + len(b):]


def zip_patch_entry(data, index, flags_or=0, method=None):
    """The same change in an entry's local and central headers"""
    heads, locs, _ = cd_offsets(data)
    for h, f in ((heads[index], 8), (locs[index], 6)):
        fl = struct.unpack_from("<H", data, h + f)[0] | flags_or
        data = patch(data, h + f, struct.pack("<H", fl))
        if method is not None:
            data = patch(data, h + f + 2, struct.pack("<H", method))
    return data


def zip64_rewrite(data):
    """The archive with ZIP64's end records and every central header's sizes and offset in a ZIP64
    extra field (APPNOTE 4.3.14, 4.3.15, 4.5.3), as a writer of large archives makes it"""
    heads, locs, end = cd_offsets(data)
    cd_off = heads[0] if heads else struct.unpack_from("<I", data, end + 16)[0]
    out = bytearray(data[:cd_off])
    for h in heads:
        n, x, c = struct.unpack_from("<HHH", data, h + 28)
        hdr = bytearray(data[h:h + 46])
        csize, usize = struct.unpack_from("<II", hdr, 20)
        loc = struct.unpack_from("<I", hdr, 42)[0]
        z = struct.pack("<HHQQQ", 1, 24, usize, csize, loc)
        struct.pack_into("<IIHHH", hdr, 20, 0xFFFFFFFF, 0xFFFFFFFF, n, x + len(z), c)
        struct.pack_into("<I", hdr, 42, 0xFFFFFFFF)
        name = data[h + 46:h + 46 + n]
        rest = data[h + 46 + n:h + 46 + n + x + c]
        out += hdr + name + rest[:x] + z + rest[x:]
    cd_size = len(out) - cd_off
    count = len(heads)
    at64 = len(out)
    out += struct.pack("<IQHHIIQQQQ", 0x06064B50, 44, 45, 45, 0, 0, count, count, cd_size, cd_off)
    out += struct.pack("<IIQI", 0x07064B50, 0, at64, 1)
    comment = data[end + 22:]
    out += struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, 0xFFFF, 0xFFFF, 0xFFFFFFFF, 0xFFFFFFFF,
                       len(comment)) + comment
    return bytes(out)


# ---- tar, as tarfile reads it -------------------------------------------------------------------

# tarfile's names as bytes: UTF-8, and any other bytes kept as they are (surrogateescape)
TAR_TEXT = {"encoding": "utf-8", "errors": "surrogateescape"}


def tar_listing(data):
    tf = tarfile.open(fileobj=io.BytesIO(data), mode="r:", **TAR_TEXT)
    out = []
    for ti in tf.getmembers():
        name = ti.name + ("/" if ti.isdir() else "")
        e = {"name": name}
        has_data = True
        if ti.isdir():
            e["kind"], has_data = "folder", False
        elif ti.issym() or ti.islnk():
            e["kind"], has_data = "link", False
            e["target"] = ti.linkname
        elif ti.ischr() or ti.isblk() or ti.isfifo():
            e["kind"], has_data = "special", False
        else:
            e["kind"] = "file"
        e["size"] = ti.size
        e["method"] = "sparse" if ti.issparse() else "stored"
        e["modified"] = pax_time(ti.pax_headers["mtime"]) if "mtime" in ti.pax_headers \
            else iso_utc(int(ti.mtime))
        e["start"] = ti.offset_data
        e["end"] = ti.offset_data + (ti.size if has_data else 0)
        out.append(e)
    return out


def tar_read(data, index):
    tf = tarfile.open(fileobj=io.BytesIO(data), mode="r:", **TAR_TEXT)
    return tf.extractfile(tf.getmembers()[index]).read()


def tar_refused(data):
    try:
        tf = tarfile.open(fileobj=io.BytesIO(data), mode="r:", **TAR_TEXT)
        for ti in tf.getmembers():
            if ti.isreg():
                tf.extractfile(ti).read()
    except Exception:  # noqa: BLE001 - any refusal
        return True
    return False


def T(fmt, members, pax=None, record=False):
    """A tar made by tarfile: (name, data or None for a folder, {type, linkname, mtime}); its
    record's padding after the two zero blocks cut off unless `record`"""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=fmt, pax_headers=pax or {},
                      **TAR_TEXT) as tf:
        for name, data, kw in members:
            ti = tarfile.TarInfo(name)
            ti.mtime = kw.get("mtime", 1715000000)
            ti.mode = 0o644
            ti.uname = ti.gname = "u"
            if data is None:
                ti.type = kw.get("type", tarfile.DIRTYPE)
                ti.linkname = kw.get("linkname", "")
                tf.addfile(ti)
            else:
                ti.size = len(data)
                tf.addfile(ti, io.BytesIO(data))
    b = buf.getvalue()
    if record:
        return b
    end = len(b.rstrip(bytes(1)))
    return b[:(end + 511) // 512 * 512 + 1024]


def tar_header_fix(data, at):
    """A header's checksum made right again after a change"""
    h = bytearray(data[at:at + 512])
    h[148:156] = b" " * 8
    h[148:156] = b"%06o\x00 " % sum(h)
    return data[:at] + bytes(h) + data[at + 512:]


# ---- the cases ----------------------------------------------------------------------------------

def hexv(b):
    return {"hex": b.hex()}


def outv(b):
    return {"sha256": hashlib.sha256(b).hexdigest()} if len(b) > INLINE_MAX else hexv(b)


# Each archive is a file in both ops' vectors folders (a folder's cases name only its own files);
# one of a few bytes stays inline
FILES = {}
INLINE_INPUT = 256


def slug(name):
    out = "".join(c if c.isalnum() else "-" for c in name.lower())
    while "--" in out:
        out = out.replace("--", "-")
    return out.strip("-")[:48].strip("-")


BY_HASH = {}


def input_value(name, data):
    """The archive as a file, named by the first case that uses it"""
    if len(data) <= INLINE_INPUT:
        return hexv(data)
    h = hashlib.sha256(data).hexdigest()
    if h not in BY_HASH:
        ext = ".zip" if name.startswith("ZIP") else ".tar"
        fname = f"{slug(name.split(': ', 1)[-1])}-{h[:8]}{ext}"
        BY_HASH[h] = fname
        FILES[fname] = data
    return {"file": BY_HASH[h]}


class Cases:
    def __init__(self, op):
        self.op, self.cases, self.names = op, [], set()

    def _new(self, name, params, data, given):
        assert name not in self.names, name
        self.names.add(name)
        c = {"name": name, "params": params,
             "in": {"in": given if given else input_value(name, data)}}
        self.cases.append(c)
        return c

    def ok(self, name, params, data, out, given=None, extra_in=None):
        c = self._new(name, params, data, given)
        if extra_in:
            c["in"].update(extra_in)
        c["out"] = out
        return c

    def err(self, name, params, data, error, values=None, given=None):
        c = self._new(name, params, data, given)
        key = f"{self.op}.errors.{error}"
        c["error"] = {"key": key, "values": {k: error_value(v) for k, v in values.items()}} \
            if values is not None else key
        return c


def list_out(listing):
    return {"entries": {"json": listing},
            "names": {"list": {"type": "text",
                               "items": [{"text": e["name"] or ""} for e in listing]}},
            "count": {"hex": int_value(len(listing))}}


SENTENCE = b"An archive holds files; List archive gives its index, Extract file one entry's bytes."
TEXT = words(5000, 141)
RND = random_bytes(4096 + 7, 141)


def zip_samples():
    """(name, archive bytes) made by zipfile, each listed and every entry extracted"""
    s = []
    s.append(("empty ZIP", Z().bytes()))
    for m, mname in ((zipfile.ZIP_STORED, "stored"), (zipfile.ZIP_DEFLATED, "deflate"),
                     (zipfile.ZIP_BZIP2, "bzip2"), (zipfile.ZIP_LZMA, "lzma")):
        z = Z().add("a.txt", SENTENCE, m).add("empty.txt", b"", m).folder("dir/")
        z.add("dir/text.txt", TEXT, m).add("dir/sub/random.bin", RND, m)
        z.add("καλημέρα.txt", "UTF-8, bit 11".encode(), m)
        s.append((f"{mname}: files, a folder, an empty file, a UTF-8 name", z.bytes()))
    for level in (1, 9):
        s.append((f"deflate level {level}",
                  Z().add("t.txt", TEXT, zipfile.ZIP_DEFLATED, level=level).bytes()))
    s.append(("a comment of 65,535 bytes",
              Z(comment=bytes((i * 7 + 3) % 251 + 1 for i in range(65535)).replace(b"PK", b"pk"))
              .add("a.txt", SENTENCE).bytes()))
    s.append(("ZIP64 local headers (force_zip64)",
              Z().add("a.txt", SENTENCE, zipfile.ZIP_DEFLATED, zip64=True)
              .add("b.txt", TEXT, zipfile.ZIP_STORED, zip64=True).bytes()))
    s.append(("ZIP64 end records and extra fields",
              zip64_rewrite(Z().add("a.txt", SENTENCE, zipfile.ZIP_DEFLATED)
                            .add("b.bin", RND).bytes())))
    s.append(("data descriptors (an unseekable stream)",
              Z(seekable=False).add("a.txt", SENTENCE, zipfile.ZIP_DEFLATED)
              .add("b.txt", TEXT, zipfile.ZIP_STORED).add("c.txt", TEXT, zipfile.ZIP_BZIP2)
              .bytes()))
    # IBM 437: zipfile writes only ASCII without bit 11; the bytes 0x80-0xFF put in by hand
    raw = Z().add("caf?-\x01.txt", b"cp437").add("box-??.txt", b"box").bytes()
    raw = raw.replace(b"caf?-\x01", b"caf\x82-\x01").replace(b"box-??", b"box-\xc9\xbb")
    s.append(("IBM 437 names (no bit 11)", raw))
    t = struct.pack("<HHBi", 0x5455, 5, 1, 1700000000)
    s.append(("the extended timestamp (0x5455), in UTC",
              Z().add("t.txt", SENTENCE, extra=t).add("d.txt", SENTENCE).bytes()))
    t = struct.pack("<HHBi", 0x5455, 5, 1, -86400 * 365)
    s.append(("an extended timestamp before 1970", Z().add("t.txt", SENTENCE, extra=t).bytes()))
    uname = "ünïcödé.txt".encode()
    up = struct.pack("<HHBI", 0x7075, 5 + len(uname), 1, zlib.crc32(b"unicode.txt")) + uname
    bad = struct.pack("<HHBI", 0x7075, 5 + len(uname), 1, 12345) + uname
    s.append(("the Unicode path field (0x7075)", Z().add("unicode.txt", b"u", extra=up).bytes()))
    s.append(("the Unicode path field with a wrong CRC: the IBM 437 name",
              Z().add("unicode.txt", b"u", extra=bad).bytes()))
    s.append(("Unix's links and modes",
              Z().add("target.txt", SENTENCE, system=3, attr=0o100644 << 16)
              .add("link", b"target.txt", system=3, attr=0o120777 << 16)
              .add("deflated-link", b"dir/target.txt", zipfile.ZIP_DEFLATED, system=3,
                   attr=0o120777 << 16).bytes()))
    s.append(("a name held twice",
              Z().add("same.txt", b"the first").add("other.txt", b"x")
              .add("same.txt", b"the second").bytes()))
    s.append(("an empty file only", Z().add("empty", b"").bytes()))
    s.append(("dates at DOS's ends", Z().add("a", b"a", dt=(1980, 1, 1, 0, 0, 0))
              .add("b", b"b", dt=(2107, 12, 31, 23, 59, 58)).bytes()))
    big = Z().add("counter.bin", bytes(i & 0xFF for i in range(2 * 1024 * 1024 + 7)),
                  zipfile.ZIP_DEFLATED).bytes()
    s.append(("deflate, 2 MiB and 7 of a counter", big))
    return s


def zip_hand():
    """Made by hand (zipfile writes none of these): listed, and each entry's extraction refused"""
    base = Z().add("a.txt", SENTENCE, zipfile.ZIP_DEFLATED).add("b.txt", TEXT).bytes()
    return [
        ("the encrypted bit", zip_patch_entry(base, 0, flags_or=1), 0, "noPassword",
         {"name": "a.txt", "scheme": "ZipCrypto"}),
        ("Deflate64's number (9)", zip_patch_entry(base, 0, method=9), 0, "method",
         {"name": "a.txt", "method": "Deflate64", "number": 9}),
        ("PPMd's number (98)", zip_patch_entry(base, 0, method=98), 0, "method",
         {"name": "a.txt", "method": "PPMd", "number": 98}),
        ("a method APPNOTE doesn't name (200)", zip_patch_entry(base, 1, method=200), 1,
         "methodUnknown", {"name": "b.txt", "number": 200}),
    ]


def ours():
    """ours.zip: the Zstandard and XZ compress ops' own outputs as entries (93, 95)"""
    with open(OURS, "rb") as f:
        return f.read()


def build_ours(frames):
    def frame(op, name):
        label = f"compress.{op}.compress / compress/{op}-compress/vectors/made.json / {name}"
        with open(os.path.join(frames, "%016x.bin" % fnv(label)), "rb") as f:
            return f.read()
    sentence = b"Compressed data can expand by thousands of times; a decompressor reads it as a stream."
    text = words(100000, 7)
    parts = [("zstd/sentence.txt", 93, frame("zstd", "a sentence"), sentence),
             ("zstd/text.txt", 93, frame("zstd", "100,000 bytes of text"), text),
             ("xz/sentence.txt", 95, frame("xz", "xz: a sentence"), sentence),
             ("xz/text.txt", 95, frame("xz", "xz: 100,000 bytes of text"), text)]
    out, cd = bytearray(), bytearray()
    for name, method, data, plain in parts:
        nb = name.encode()
        crc = zlib.crc32(plain)
        d, t = 0x5821, 0x3905  # DT
        at = len(out)
        out += struct.pack("<IHHHHHIIIHH", 0x04034B50, 63, 0, method, t, d, crc, len(data),
                           len(plain), len(nb), 0) + nb + data
        cd += struct.pack("<IHHHHHHIIIHHHHHII", 0x02014B50, 63, 63, 0, method, t, d, crc,
                          len(data), len(plain), len(nb), 0, 0, 0, 0, 0, at) + nb
    cd_off = len(out)
    out += cd + struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, len(parts), len(parts), len(cd),
                            cd_off, 0)
    with open(OURS, "wb") as f:
        f.write(bytes(out))
    print(f"{os.path.relpath(OURS, OPS)}: {len(out):,} bytes")


def zip_errors(lc, ec):
    """Structures broken or cut: List archive's failures (and Extract file's, the same)"""
    base = Z().add("a.txt", SENTENCE, zipfile.ZIP_DEFLATED).add("b.txt", TEXT).bytes()
    heads, locs, end = cd_offsets(base)
    cd_off = heads[0]
    cases = []

    def case(name, data, error, values, python=True, rule=None):
        assert not python or zip_refused(data), name
        cases.append((name, data, error, values, rule))

    gz = zlib.compressobj(6, zlib.DEFLATED, 31)
    gzd = gz.compress(SENTENCE) + gz.flush()
    case("not a ZIP: gzip", gzd, "notFormatIs", {"format": "ZIP", "head": "1F 8B 08 00 00 00 00 00",
                                                  "other": "gzip"})
    case("not a ZIP: text", SENTENCE, "notFormat", {"format": "ZIP",
                                                    "head": " ".join("%02X" % b for b in SENTENCE[:8])})
    tard = T(tarfile.USTAR_FORMAT, [("a.txt", SENTENCE, {})])
    case("not a ZIP: a tar", tard, "notFormatTar", {"kind": "ustar"})
    for cut in (4, cd_off + 10, end + 10, len(base) - 1):
        case(f"cut at {cut} of {len(base)}: no end record", base[:cut], "noEnd", {})
    case("cut to 3 bytes", base[:3], "notFormat", {"format": "ZIP", "head": "50 4B 03"})
    # The central directory said to be larger than there's room for
    d = patch(base, end + 12, struct.pack("<I", end - cd_off + 1))
    case("a central directory past the end record", d, "cdOutside",
         {"offset": cd_off, "size": end - cd_off + 1, "end": end})
    d = patch(base, end + 16, struct.pack("<I", len(base) + 100))
    case("a central directory outside the data", d, "cdOutside",
         {"offset": len(base) + 100, "size": end - cd_off, "end": end})
    d = patch(base, end + 10, struct.pack("<H", 3))
    d = patch(d, end + 8, struct.pack("<H", 3))
    case("an end record that counts 3 entries for 2", d, "cdCount", {"found": 2, "said": 3},
         python=False, rule="zipfile doesn't compare the count")
    d = patch(base, heads[1], b"PK\x09\x09")
    case("a central directory header that isn't one", d, "cdHeader", {"offset": heads[1]})
    d = patch(base, locs[1], b"XX\x03\x04")
    case("a local header that isn't one", d, "localHeader", {"offset": locs[1], "name": "b.txt"})
    d = patch(base, heads[1] + 42, struct.pack("<I", end))
    case("a local header past the entries", d, "localHeader", {"offset": end, "name": "b.txt"})
    big = struct.unpack_from("<I", base, heads[1] + 20)[0]
    d = patch(base, heads[1] + 20, struct.pack("<I", big + 1000))
    n = len("b.txt")
    start = locs[1] + 30 + n
    case("data past the central directory", d, "dataOutside",
         {"name": "b.txt", "end": start + big + 1000, "cd": cd_off})
    d = patch(base, end + 4, struct.pack("<H", 1))
    case("a split archive's part", d, "multiDisk", {}, python=False,
         rule="zipfile reads a disk number only in ZIP64's locator")
    sfx = b"MZ" + bytes(98) + base
    case("bytes before the ZIP (a self-extracting program)", sfx, "cdShifted",
         {"offset": cd_off, "shift": 100}, python=False,
         rule="zipfile moves every offset by the bytes before; here that's said, not guessed")
    x = bytearray(base)
    # An extra field longer than the header gives
    xh = bytearray(base[:heads[0]])
    case_data = zip_cut_extra(base)
    case("an extra field past its length", case_data, "extraField",
         {"offset": heads[0] + 46 + len("a.txt")})
    z64 = zip64_rewrite(Z().add("a.txt", SENTENCE).bytes())
    loc_at = z64.rfind(b"PK\x06\x07")
    at64 = struct.unpack_from("<Q", z64, loc_at + 8)[0]
    case("a ZIP64 locator pointing at no record", patch(z64, loc_at + 8, struct.pack("<Q", 5)),
         "zip64", {"offset": 5}, python=False,
         rule="zipfile reads the record just before the locator, not where the locator says")
    hz = zip64_rewrite(Z().add("a.txt", SENTENCE).bytes())
    hh, _, _ = cd_offsets_z64(hz)
    cut = patch(hz, hh[0] + 46 + 5 + 2, struct.pack("<H", 8))
    case("a ZIP64 extra field too short for its sizes", cut, "zip64",
         {"offset": hh[0] + 46 + 5})
    del x, xh, at64
    for name, data, error, values, rule in cases:
        lc.err(f"ZIP: {name}", {"format": "zip"}, data, error, values)
        # Extract file reads the whole index, and only its own entry's local header
        entry = values.get("name", "a.txt") if isinstance(values, dict) else "a.txt"
        ec.err(f"ZIP: {name}", {"format": "zip", "entry": entry}, data, error, values)
    # The limit
    lc.err("ZIP: Most entries 1 of 2", {"format": "zip", "maxEntries": 1}, base, "limitEntries",
           {"limit": 1})
    lc.err("ZIP: empty input", {"format": "zip"}, b"", "empty", {"format": "ZIP"})


def zip_cut_extra(base):
    """The first central header's extra field: a 0x5455 field that says 9 bytes, with 5 there"""
    heads, locs, end = cd_offsets(base)
    h = heads[0]
    n, x, c = struct.unpack_from("<HHH", base, h + 28)
    field = struct.pack("<HHBi", 0x5455, 9, 1, 0)
    hdr = bytearray(base[h:h + 46])
    struct.pack_into("<H", hdr, 30, x + len(field))
    new_cd = bytes(hdr) + base[h + 46:h + 46 + n] + field + base[h + 46 + n:]
    out = base[:h] + new_cd[:46 + n + len(field)] + base[h + 46 + n:end]
    cd_size = len(out) - h
    tail = bytearray(base[end:])
    struct.pack_into("<II", tail, 12, cd_size, h)
    return out + bytes(tail)


def cd_offsets_z64(data):
    loc = data.rfind(b"PK\x06\x07")
    at64 = struct.unpack_from("<Q", data, loc + 8)[0]
    cd_size, cd_off = struct.unpack_from("<QQ", data, at64 + 40)
    heads, i = [], cd_off
    while i < cd_off + cd_size:
        n, x, c = struct.unpack_from("<HHH", data, i + 28)
        heads.append(i)
        i += 46 + n + x + c
    return heads, None, at64


def made_zip(lc, ec):
    p = {"format": "zip"}
    for name, data in zip_samples():
        listing = zip_listing(data)
        lc.ok(f"ZIP: {name}", p, data, list_out(listing))
        seen = {}
        for i, e in enumerate(listing):
            seen[e["name"]] = seen.get(e["name"], 0) + 1
            q = dict(p, entry=e["name"])
            if seen[e["name"]] > 1:
                q["occurrence"] = seen[e["name"]]
            label = f"ZIP: {name}: {e['name']}" + (f" ({seen[e['name']]})" if seen[e["name"]] > 1 else "")
            if e["kind"] == "folder":
                ec.err(label, q, data, "folder", {"name": e["name"]})
            elif e["kind"] == "link":
                ec.err(label, q, data, "link", {"name": e["name"], "target": e["target"]})
            else:
                ec.ok(label, q, data, {"out": outv(zip_read(data, i))})
    # The entries the oracle can't read but the rules can: ours.zip
    data = ours()
    listing = zip_listing(data)
    lc.ok("ZIP: zstd and xz entries, the compression ops' own output", p, data, list_out(listing),
          given={"file": "ours.zip"})
    for i, e in enumerate(listing):
        b = zip_read(data, i)
        if b is None:
            # zstd: no oracle in Python 3.11; the expected bytes are the compress op's input,
            # which the op made this frame from (the round trip)
            b = words(100000, 7) if "text" in e["name"] else \
                b"Compressed data can expand by thousands of times; a decompressor reads it as a stream."
        ec.ok(f"ZIP: ours: {e['name']}", dict(p, entry=e["name"]), data, {"out": outv(b)},
              given={"file": "ours.zip"})
    # Made by hand
    for name, data, i, error, values in zip_hand():
        listing = zip_listing(data)
        lc.ok(f"ZIP: {name}", p, data, list_out(listing))
        assert zip_refused(data, i), name
        ec.err(f"ZIP: {name}", dict(p, entry=listing[i]["name"]), data, error, values)
    # A name held twice: no occurrence given is the first; 3 isn't there
    twice = dict(zip_samples())["a name held twice"]
    ec.ok("ZIP: a name held twice, no occurrence: the first", dict(p, entry="same.txt"), twice,
          {"out": hexv(b"the first")})
    ec.err("ZIP: a name held twice, occurrence 3", dict(p, entry="same.txt", occurrence=3), twice,
           "notFoundOccurrence", {"name": "same.txt", "count": 2, "occurrence": 3})
    one = Z().add("a.txt", SENTENCE).bytes()
    ec.err("ZIP: no such entry", dict(p, entry="b.txt"), one, "notFound", {"name": "b.txt"})
    ec.err("ZIP: a name compared byte for byte", dict(p, entry="A.TXT"), one, "notFound",
           {"name": "A.TXT"})
    ec.err("ZIP: no entry given", p, one, "noEntry")
    # The data's checks
    st = Z().add("a.txt", SENTENCE).add("b.txt", TEXT, zipfile.ZIP_DEFLATED).bytes()
    _, locs, _ = cd_offsets(st)
    a0 = locs[0] + 30 + 5
    d = patch(st, a0 + 3, bytes([st[a0 + 3] ^ 1]))
    assert zip_refused(d, 0)
    ec.err("ZIP: a stored entry's byte changed: its CRC-32", dict(p, entry="a.txt"), d, "badCrc",
           {"name": "a.txt", "crc": "%08X" % zlib.crc32(d[a0:a0 + len(SENTENCE)]),
            "expected": "%08X" % zlib.crc32(SENTENCE)})
    b0 = locs[1] + 30 + 5
    comp = zlib.compressobj(6, zlib.DEFLATED, -15)
    db = comp.compress(TEXT) + comp.flush()
    d = patch(st, b0 + len(db) // 2, bytes([st[b0 + len(db) // 2] ^ 0x55]))
    assert zip_refused(d, 1)
    # Whatever the change breaks first (deflate's codes, or the CRC-32): any of the op's errors
    ec.err("ZIP: a deflated entry's byte changed", dict(p, entry="b.txt"), d, "*")
    sz = cd_offsets(st)[0][1] + 24
    d = patch(st, sz, struct.pack("<I", len(TEXT) - 1))
    lz = locs[1] + 22
    d = patch(d, lz, struct.pack("<I", len(TEXT) - 1))
    assert zip_refused(d, 1)
    ec.err("ZIP: a deflated entry larger than its size", dict(p, entry="b.txt"), d, "sizeMore",
           {"name": "b.txt", "said": len(TEXT) - 1})
    d = patch(st, sz, struct.pack("<I", len(TEXT) + 1))
    d = patch(d, lz, struct.pack("<I", len(TEXT) + 1))
    # A rule zipfile doesn't keep: it reads to the stream's end, and checks only the CRC-32
    assert not zip_refused(d, 1)
    ec.err("ZIP: a deflated entry smaller than its size", dict(p, entry="b.txt"), d, "sizeLess",
           {"name": "b.txt", "size": len(TEXT), "said": len(TEXT) + 1})
    d = patch(st, cd_offsets(st)[0][0] + 24, struct.pack("<I", len(SENTENCE) + 1))
    # A rule zipfile doesn't keep: a stored entry's two sizes are one size (APPNOTE 4.4.8, 4.4.9)
    assert not zip_refused(d, 0)
    ec.err("ZIP: a stored entry whose two sizes differ", dict(p, entry="a.txt"), d,
           "storedSizes", {"name": "a.txt", "size": len(SENTENCE) + 1,
                           "compressed": len(SENTENCE)})
    ec.err("ZIP: an entry past Most output", dict(p, entry="b.txt", maxOutput=1000), st,
           "mostOutputSize", {"name": "b.txt", "size": len(TEXT), "limit": 1000})
    # A large stored entry: the archive's headers around generated bytes (2 MiB and 7 of words)
    gen = {"pattern": "words", "size": 2 * 1024 * 1024 + 7, "seed": 141}
    body = generate(gen)
    big = Z().add("big.txt", body).add("after.txt", SENTENCE).bytes()
    at = big.index(body)
    given = {"concat": [hexv(big[:at]), {"generate": gen}, hexv(big[at + len(body):])]}
    lc.ok("ZIP: a stored entry of 2 MiB and 7", p, big, list_out(zip_listing(big)), given=given)
    ec.ok("ZIP: a stored entry of 2 MiB and 7", dict(p, entry="big.txt"), big,
          {"out": {"generate": gen}}, given=given)
    ec.ok("ZIP: after a stored entry of 2 MiB and 7", dict(p, entry="after.txt"), big,
          {"out": hexv(SENTENCE)}, given=given)


def tar_samples():
    s = []
    files = [("a.txt", SENTENCE, {}), ("dir", None, {}), ("dir/text.txt", TEXT, {}),
             ("dir/random.bin", RND, {}), ("empty", b"", {}),
             ("link", None, {"type": tarfile.SYMTYPE, "linkname": "a.txt"}),
             ("hard", None, {"type": tarfile.LNKTYPE, "linkname": "dir/text.txt"}),
             ("fifo", None, {"type": tarfile.FIFOTYPE})]
    for fmt, fname in ((tarfile.USTAR_FORMAT, "ustar"), (tarfile.GNU_FORMAT, "GNU"),
                       (tarfile.PAX_FORMAT, "pax")):
        s.append((f"{fname}: files, a folder, links, a FIFO", T(fmt, files)))
    s.append(("ustar: with its record's padding (10,240 bytes)",
              T(tarfile.USTAR_FORMAT, [("a.txt", SENTENCE, {})], record=True)))
    long = "/".join(["a-long-folder-name-%02d" % i for i in range(8)]) + "/file.txt"
    s.append(("ustar: a long name in the prefix", T(tarfile.USTAR_FORMAT,
                                                    [(long[:200], SENTENCE, {})])))
    longer = "x" * 300 + "/" + "y" * 120
    s.append(("GNU: long names and links (L, K)",
              T(tarfile.GNU_FORMAT, [(longer, SENTENCE, {}),
                                     ("l", None, {"type": tarfile.SYMTYPE, "linkname": longer})])))
    s.append(("GNU: an mtime before 1970 (base-256)",
              T(tarfile.GNU_FORMAT, [("old.txt", SENTENCE, {"mtime": -100000})])))
    s.append(("pax: long and UTF-8 names, an mtime with a fraction",
              T(tarfile.PAX_FORMAT, [(longer, SENTENCE, {}), ("ωμέγα.txt", b"pax", {}),
                                     ("t.txt", b"t", {"mtime": 1700000000.25}),
                                     ("n.txt", b"n", {"mtime": -1.25})])))
    s.append(("pax: a global header", T(tarfile.PAX_FORMAT, [("a.txt", SENTENCE, {})],
                                        pax={"comment": "global", "mtime": "1600000000.5"})))
    s.append(("ustar: empty", T(tarfile.USTAR_FORMAT, [])))
    one = T(tarfile.USTAR_FORMAT, [("a.txt", SENTENCE, {})])
    s.append(("ustar: ends right after its entry (no zero blocks)", one[:1024]))
    # GNU's base-256 for a size, by hand
    b256 = bytearray(T(tarfile.GNU_FORMAT, [("a.txt", SENTENCE, {})]))
    b256[124:136] = b"\x80" + len(SENTENCE).to_bytes(11, "big")
    s.append(("GNU: a size in base-256", tar_header_fix(bytes(b256), 0)))
    # pax's size over the header's
    px = bytearray(T(tarfile.PAX_FORMAT, [("p.txt", SENTENCE, {})], pax=None))
    s.append(("pax: as tarfile writes it", bytes(px)))
    return s


def tar_size_override():
    """A pax header whose size (85) overrides the header's (0)"""
    rec = b"%d size=%d\n" % (len(b"00 size=%d\n" % len(SENTENCE)), len(SENTENCE))
    assert len(rec) == int(rec.split(b" ")[0])
    hdr = tarfile.TarInfo("././@PaxHeader")
    hdr.type = tarfile.XHDTYPE
    hdr.size = len(rec)
    hdr.mtime = 0
    buf = hdr.tobuf(tarfile.USTAR_FORMAT) + rec + bytes(-len(rec) % 512)
    ti = tarfile.TarInfo("s.txt")
    ti.size = 0
    ti.mtime = 1715000000
    h = bytearray(ti.tobuf(tarfile.USTAR_FORMAT))
    return buf + bytes(h) + SENTENCE + bytes(-len(SENTENCE) % 512) + bytes(1024)


def made_tar(lc, ec):
    p = {"format": "tar"}
    samples = tar_samples() + [("pax: a size over the header's", tar_size_override())]
    for name, data in samples:
        listing = tar_listing(data)
        lc.ok(f"tar: {name}", p, data, list_out(listing))
        for i, e in enumerate(listing):
            q = dict(p, entry=e["name"])
            label = f"tar: {name}: {e['name'][:60]}"
            if e["kind"] == "folder":
                ec.err(label, q, data, "folder", {"name": e["name"]})
            elif e["kind"] == "link":
                ec.err(label, q, data, "link", {"name": e["name"], "target": e["target"]})
            elif e["kind"] == "special":
                ec.err(label, q, data, "special", {"name": e["name"]})
            else:
                ec.ok(label, q, data, {"out": outv(tar_read(data, i))})
    # Large: 2 MiB and 7 of words, generated
    gen = {"pattern": "words", "size": 2 * 1024 * 1024 + 7, "seed": 142}
    body = generate(gen)
    big = T(tarfile.PAX_FORMAT, [("big.txt", body, {}), ("after.txt", SENTENCE, {})])
    at = big.index(body)
    given = {"concat": [hexv(big[:at]), {"generate": gen}, hexv(big[at + len(body):])]}
    lc.ok("tar: an entry of 2 MiB and 7", p, big, list_out(tar_listing(big)), given=given)
    ec.ok("tar: an entry of 2 MiB and 7", dict(p, entry="big.txt"), big, {"out": {"generate": gen}},
          given=given)
    ec.ok("tar: after an entry of 2 MiB and 7", dict(p, entry="after.txt"), big,
          {"out": hexv(SENTENCE)}, given=given)

    # Errors: tarfile refuses a bad first header; past it, it stops without a word at a bad
    # header, a cut one or a lone zero block, which are the rules here (POSIX: each header's
    # checksum, its numbers, two zero blocks at the end)
    two = T(tarfile.USTAR_FORMAT, [("a.txt", SENTENCE, {}), ("b.txt", TEXT, {})])
    second = 512 + 512
    errs = []

    def case(name, data, error, values, python=False):
        assert not python or tar_refused(data), name
        errs.append((name, data, error, values))

    zd = Z().add("a.txt", SENTENCE).bytes()
    case("not a tar: a ZIP", zd, "notFormatZip", {"offset": zd.rfind(b"PK\x05\x06")}, python=True)
    case("not a tar: text", SENTENCE * 7, "notFormat",
         {"format": "tar", "head": " ".join("%02X" % b for b in SENTENCE[:8])}, python=True)
    d = patch(two, second + 1, b"Z")
    case("a bad checksum in the second header", d, "tarChecksum", {"offset": second})
    d = bytearray(two)
    d[second + 124:second + 136] = b"0000012x4\x00\x00\x00"
    case("octal garbage in a size", tar_header_fix(bytes(d), second), "tarNumber",
         {"offset": second, "field": "size"})
    d = bytearray(two)
    d[second + 136:second + 148] = b"9999999999\x00\x00"
    case("octal garbage in an mtime", tar_header_fix(bytes(d), second), "tarNumber",
         {"offset": second, "field": "mtime"})
    for cut, what in ((second + 100, "a header"), (second + 512 + 1000, "an entry's data"),
                      (second + 512 + ((len(TEXT) + 511) // 512) * 512 + 512, "after one zero block")):
        off = second if cut < second + 512 else second
        if what == "after one zero block":
            off = cut
        case(f"cut inside {what}", two[:cut], "tarTruncated", {"offset": off})
    zero = two[:second] + bytes(512) + two[second:]
    case("a lone zero block", zero, "tarLoneZero", {"offset": second})
    pax = T(tarfile.PAX_FORMAT, [("x" * 200, SENTENCE, {})])
    case("cut inside a pax header's data", pax[:512 + 100], "tarTruncated", {"offset": 0},
         python=True)
    case("cut after a pax header", pax[:1024], "tarTruncated", {"offset": 0}, python=True)
    d = bytearray(pax)
    d[512:520] = b"9 x=1\n  "
    case("a pax record that isn't one", bytes(d), "tarPax", {"offset": 512})
    for name, data, error, values in errs:
        lc.err(f"tar: {name}", p, data, error, values)
        ec.err(f"tar: {name}", dict(p, entry="a.txt"), data, error, values)
    lc.err("tar: Most entries 1 of 2", dict(p, maxEntries=1), two, "limitEntries", {"limit": 1})
    lc.err("tar: empty input", p, b"", "empty", {"format": "tar"})
    ec.err("tar: no such entry", dict(p, entry="c.txt"), two, "notFound", {"name": "c.txt"})


# ---- Detect -------------------------------------------------------------------------------------

DETECT = "compress.archive.detect"
DETECT_DIR = os.path.join(OPS, "compress", "archive-detect", "vectors")


def tar_signature(data):
    """A tar's first header by Python's own checks: tarfile.calc_chksums (the unsigned and the
    signed sum) against its checksum field (tarfile.nti), then ustar's or GNU's magic at 257"""
    if len(data) < 512:
        return None
    h = data[:512]
    try:
        stored = tarfile.nti(h[148:156])
    except tarfile.InvalidHeaderError:
        return None
    if stored not in tarfile.calc_chksums(h):
        return None
    if h[257:263] == b"ustar\x00":
        return "ustar"
    if h[257:265] == b"ustar  \x00":
        return "GNU"
    return None


def zip_end(data):
    """The last end record whose comment reaches the end exactly, in the last 65,557 bytes (as
    APPNOTE 4.3.16 lays it out); its offset, or None. zipfile.is_zipfile agrees when found"""
    tail_at = max(0, len(data) - (65535 + 22))
    tail = data[tail_at:]
    for i in range(len(tail) - 22, -1, -1):
        if tail[i:i + 4] == b"PK\x05\x06" and i + 22 + struct.unpack("<H", tail[i + 20:i + 22])[0] == len(tail):
            assert zipfile.is_zipfile(io.BytesIO(data))
            return tail_at + i
    return None


def detect_py(data):
    """Detect's rule: ("zip", None), ("tar", kind), or the failure's (key, values)"""
    if not data:
        return "empty", {"format": "ZIP, tar, 7z or RAR"}
    kind, end = tar_signature(data), zip_end(data)
    if kind and end is not None:
        return "detectBoth", {"offset": end, "kind": kind}
    if kind:
        return "tar", kind
    if end is not None:
        return "zip", None
    if data[:4] == b"PK\x03\x04":
        return "noEnd", {}
    head = " ".join("%02X" % b for b in data[:8])
    if data[:2] == b"\x1f\x8b":
        return "detectNoneIs", {"head": head, "other": "gzip"}
    return "detectNone", {"head": head}


def case_bytes(v):
    """A case's input as bytes (FILES for its archives)"""
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "text" in v:
        return v["text"].encode("utf-8")
    if "file" in v:
        return FILES[v["file"]] if v["file"] in FILES else ours()
    if "concat" in v:
        return b"".join(case_bytes(p) for p in v["concat"])
    if "generate" in v:
        return generate(v["generate"])
    raise ValueError(v)


def v7(data):
    """An old tar (before ustar): its magic, version, names and prefix cleared, the checksum made
    again; tarfile still reads it (it checks the checksum only)"""
    h = bytearray(data[:512])
    h[257:512] = bytes(255)
    h[148:156] = b" " * 8
    h[148:156] = b"%06o\x00 " % sum(h)
    return bytes(h) + data[512:]


def both_zip_and_tar():
    """A tar whose one member is a ZIP, the ZIP's comment the tar's padding and zero blocks, so
    the end record's comment reaches the end: both signatures (tarfile reads it, zipfile finds the
    ZIP)"""
    z = Z().add("a.txt", SENTENCE).bytes()
    pad = (-len(z)) % 512
    z = z[:-2] + struct.pack("<H", pad + 1024)
    t = T(tarfile.USTAR_FORMAT, [("inner.zip", z, {})])
    assert t.endswith(bytes(pad + 1024)) and len(t) == 512 + len(z) + pad + 1024
    assert tarfile.open(fileobj=io.BytesIO(t)).getnames() == ["inner.zip"]
    return t


def add_detect(lc, ec):
    """Every 141 archive under Detect: the explicit run's result where Detect finds that format.
    Then Detect's own cases: both, neither, an old tar, empty, a ZIP cut short"""
    mirrored = 0
    for cases in (lc, ec):
        for c in list(cases.cases):
            fmt = c["params"].get("format")
            if fmt not in ("zip", "tar"):
                continue
            found = detect_py(case_bytes(c["in"]["in"]))
            if found[0] != fmt:
                continue
            d = {"name": "Detect, " + c["name"], "params": dict(c["params"], format="detect"),
                 "in": c["in"]}
            d.update({k: c[k] for k in ("out", "error") if k in c})
            assert d["name"] not in cases.names
            cases.names.add(d["name"])
            cases.cases.append(d)
            mirrored += 1
    old = T(tarfile.USTAR_FORMAT, [("a.txt", SENTENCE, {})])
    old_tar = v7(old)
    assert tar_read(old_tar, 0) == SENTENCE and tar_signature(old_tar) is None
    gz = zlib.compressobj(6, zlib.DEFLATED, 31)
    gzd = gz.compress(SENTENCE) + gz.flush()
    cut = Z().add("a.txt", SENTENCE).bytes()[:40]
    both = both_zip_and_tar()
    for name, data in [("both a ZIP and a tar", both), ("neither: text", SENTENCE),
                       ("neither: gzip", gzd), ("an old tar, before ustar: no signature", old_tar),
                       ("a ZIP cut short", cut), ("empty input", b"")]:
        key, values = detect_py(data)
        lc.err("Detect: " + name, {"format": "detect"}, data, key, values)
        ec.err("Detect: " + name, {"format": "detect", "entry": "a.txt"}, data, key, values)
    # The old tar, read when tar is chosen
    lc.ok("tar: an old tar, before ustar", {"format": "tar"}, old_tar, list_out(tar_listing(old_tar)))
    ec.ok("tar: an old tar, before ustar", {"format": "tar", "entry": "a.txt"}, old_tar,
          {"out": outv(tar_read(old_tar, 0))})
    return mirrored


def detect_cases():
    """The internal op behind the note: zip, tar-ustar, tar-gnu, or Detect's failures"""
    dc = Cases(DETECT)
    gz = zlib.compressobj(6, zlib.DEFLATED, 31)
    gzd = gz.compress(SENTENCE) + gz.flush()
    samples = [
        ("a ZIP", Z().add("a.txt", SENTENCE).bytes()),
        ("a ZIP with a comment", Z(comment=b"a comment").add("a.txt", SENTENCE).bytes()),
        ("an empty ZIP", Z().bytes()),
        ("a ustar tar", T(tarfile.USTAR_FORMAT, [("a.txt", SENTENCE, {})])),
        ("a GNU tar", T(tarfile.GNU_FORMAT, [("a.txt", SENTENCE, {})])),
        ("a pax tar (ustar's magic)", T(tarfile.PAX_FORMAT, [("é" * 120, SENTENCE, {})])),
        ("both a ZIP and a tar", both_zip_and_tar()),
        ("neither: text", SENTENCE),
        ("neither: gzip", gzd),
        ("an old tar, before ustar", v7(T(tarfile.USTAR_FORMAT, [("a.txt", SENTENCE, {})]))),
        ("a ZIP cut short", Z().add("a.txt", SENTENCE).bytes()[:40]),
        ("a tar's first header with a bad checksum",
         patch(T(tarfile.USTAR_FORMAT, [("a.txt", SENTENCE, {})]), 1, b"Z")),
        ("empty input", b""),
    ]
    for name, data in samples:
        key, values = detect_py(data)
        if key in ("zip", "tar"):
            word = "zip" if key == "zip" else "tar-" + values.lower()
            dc.ok(name, {}, data, {"out": {"text": word}})
        else:
            # The note's op words only Detect's own failures: empty and noEnd take no values
            dc.err(name, {}, data, key, values if key not in ("empty", "noEnd") else None)
    return dc


# ---- Encrypted entries --------------------------------------------------------------------------

def _load_cipher():
    import importlib.util
    spec = importlib.util.spec_from_file_location("cipher_oracle", os.path.join(HERE, "cipher-oracle.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    # Its AES proven first against FIPS 197's and SP 800-38A's vectors
    mod.selftest()
    return mod


CIPHER = _load_cipher()
M32 = 0xFFFFFFFF
DOS_TIME = (7 << 11) | (8 << 5) | 5   # 07:08:10
DOS_DATE = ((2024 - 1980) << 9) | (5 << 5) | 6


def zc_crc(k, c):
    """APPNOTE 6.1.5's crc32(k, c): CRC-32's table step without the inversions, from zlib.crc32"""
    return (~zlib.crc32(bytes([c]), ~k & M32)) & M32


class ZipCryptoKeys:
    """APPNOTE 6.1.5 and 6.1.6: the three keys, updated by each plain byte"""

    def __init__(self, password):
        self.k = [305419896, 591751049, 878082192]
        for c in password:
            self.update(c)

    def update(self, c):
        k = self.k
        k[0] = zc_crc(k[0], c)
        k[1] = ((k[1] + (k[0] & 0xFF)) * 134775813 + 1) & M32
        k[2] = zc_crc(k[2], k[1] >> 24)

    def byte(self):
        t = (self.k[2] | 2) & 0xFFFF
        return ((t * (t ^ 1)) >> 8) & 0xFF

    def encrypt(self, data):
        out = bytearray()
        for c in data:
            out.append(c ^ self.byte())
            self.update(c)
        return bytes(out)


def aes_ctr_le(key, data):
    """WinZip's AES-CTR: the counter a 16-byte little-endian number from 1 (cipher-oracle.py's
    AES)"""
    a = CIPHER.Aes(key)
    out = bytearray()
    for i in range(0, len(data), 16):
        ks = a.encrypt(((i // 16) + 1).to_bytes(16, "little"))
        out += bytes(x ^ y for x, y in zip(data[i:i + 16], ks))
    return bytes(out)


def winzip_keys(password, salt, strength):
    n = 8 + 8 * strength
    d = hashlib.pbkdf2_hmac("sha1", password, salt, 1000, 2 * n + 2)
    return d[:n], d[n:2 * n], d[2 * n:]


def winzip_encrypt(password, salt, strength, data):
    """WinZip's AE-x data: salt, verifier, the data in AES-CTR, HMAC-SHA1's first 10 bytes"""
    key, hkey, ver = winzip_keys(password, salt, strength)
    ct = aes_ctr_le(key, data)
    return salt + ver + ct + hmac.new(hkey, ct, "sha1").digest()[:10]


def winzip_decrypt(password, payload, strength):
    """The inverse, every check made: the plain data, or the reason it fails"""
    s = 4 + 4 * strength
    salt, ver, ct, mac = payload[:s], payload[s:s + 2], payload[s + 2:-10], payload[-10:]
    key, hkey, want = winzip_keys(password, salt, strength)
    if ver != want:
        return "verifier"
    if hmac.new(hkey, ct, "sha1").digest()[:10] != mac:
        return "mac"
    return aes_ctr_le(key, ct)


def raw_deflate(b):
    c = zlib.compressobj(6, zlib.DEFLATED, -15)
    return c.compress(b) + c.flush()


def zw(entries, encrypted_cd=False):
    """A ZIP written here, for what zipfile can't write: each entry a dict of name, data, method
    (0 or 8), enc (None, "zipcrypto", "aes"), password, strength (1-3), ae (1, 2), bit3 (a data
    descriptor), and damage: crc (a wrong CRC-32 in the headers), flag (bits or'd in), csize (the
    compressed size cut to this), no_aes_field. Returns the bytes and each entry's facts"""
    out = bytearray()
    central = bytearray()
    facts = []
    for k, e in enumerate(entries):
        data, method, enc = e["data"], e.get("method", 0), e.get("enc")
        comp = raw_deflate(data) if method == 8 else data
        crc = zlib.crc32(data)
        flags = e.get("flag", 0) | (8 if e.get("bit3") else 0)
        extra = b""
        stored_method = method
        if enc == "zipcrypto":
            flags |= 1
            check = (DOS_TIME >> 8) if e.get("bit3") else (crc >> 24)
            head = random_bytes(11, 900 + k) + bytes([check])
            payload = ZipCryptoKeys(e["password"]).encrypt(head + comp)
        elif enc == "aes":
            flags |= 1
            st, ae = e.get("strength", 3), e.get("ae", 2)
            salt = random_bytes(4 + 4 * st, 700 + k)
            payload = winzip_encrypt(e["password"], salt, st, comp)
            assert winzip_decrypt(e["password"], payload, st) == comp
            stored_method = 99
            if not e.get("no_aes_field"):
                extra = struct.pack("<HHH2sBH", 0x9901, 7, ae, b"AE", st, method)
            if ae == 2:
                crc = 0
        else:
            payload = comp
        if "crc" in e:
            crc = e["crc"]
        csize = len(payload) if "csize" not in e else e["csize"]
        payload = payload[:csize]
        name = e["name"].encode()
        version = 51 if enc == "aes" else 20
        lh_crc, lh_c, lh_u = (0, 0, 0) if e.get("bit3") else (crc, csize, len(data))
        lflags = flags | (0x2000 if encrypted_cd and k == 0 else 0)
        offset = len(out)
        out += struct.pack("<IHHHHHIIIHH", 0x04034B50, version, lflags, stored_method, DOS_TIME,
                           DOS_DATE, lh_crc, lh_c, lh_u, len(name), len(extra)) + name + extra
        start = len(out)
        out += payload
        if e.get("bit3"):
            out += struct.pack("<IIII", 0x08074B50, crc, csize, len(data))
        central += struct.pack("<IHHHHHHIIIHHHHHII", 0x02014B50, version, version, flags,
                               stored_method, DOS_TIME, DOS_DATE, crc, csize, len(data), len(name),
                               len(extra), 0, 0, 0, 0, offset) + name + extra
        facts.append({"start": start, "end": start + csize, "crc": crc, "csize": csize,
                      "method": method, "flags": flags})
    cd_at = len(out)
    if encrypted_cd:
        central = bytearray(random_bytes(len(central), 999))
    out += central
    out += struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, len(entries), len(entries), len(central),
                       cd_at, 0)
    return bytes(out), facts


PW = b"correct horse"


def crypt_samples():
    """The encrypted archives that read: (name, the archive, the entry, its password, its bytes,
    how it's proven)"""
    small = SENTENCE
    big = words(70000, 1411)         # past the 64 KiB pieces and the 16 KiB keystream
    out = []
    # ZipCrypto: proven by zipfile.read(pwd=)
    for label, e in [
        ("ZipCrypto, stored", {"method": 0}),
        ("ZipCrypto, deflate", {"method": 8}),
        ("ZipCrypto, deflate, a data descriptor (bit 3: the time's check byte)", {"method": 8, "bit3": True}),
        ("ZipCrypto, stored, a data descriptor", {"method": 0, "bit3": True}),
        ("ZipCrypto, deflate, 70,000 bytes", {"method": 8, "data": big}),
        ("ZipCrypto, stored, 70,000 bytes", {"method": 0, "data": big}),
        ("ZipCrypto, a UTF-8 password", {"method": 8, "password": "κωδικός".encode()}),
    ]:
        pw = e.pop("password", PW)
        data = e.pop("data", small)
        z, _ = zw([dict(name="a.txt", data=data, enc="zipcrypto", password=pw, **e),
                   dict(name="plain.txt", data=TEXT, method=8)])
        assert zipfile.ZipFile(io.BytesIO(z)).read("a.txt", pwd=pw) == data, label
        out.append((label, z, "a.txt", pw, data, "zipfile"))
    # WinZip AES: proven by decrypting back here (zipfile reads no AES); 7-Zip tests them too
    for st in (1, 2, 3):
        for ae in (1, 2):
            for method in (0, 8):
                label = "AES-%d, AE-%d, %s" % (64 + 64 * st, ae, METHODS[method])
                z, _ = zw([dict(name="a.txt", data=small, method=method, enc="aes", password=PW,
                                strength=st, ae=ae), dict(name="plain.txt", data=TEXT)])
                out.append((label, z, "a.txt", PW, small, "decrypted here"))
    for label, st, ae, method in [("AES-256, AE-2, deflate, 70,000 bytes", 3, 2, 8),
                                  ("AES-128, AE-1, stored, 70,000 bytes", 1, 1, 0)]:
        z, _ = zw([dict(name="a.txt", data=big, method=method, enc="aes", password=PW, strength=st,
                        ae=ae)])
        out.append((label, z, "a.txt", PW, big, "decrypted here"))
    z, _ = zw([dict(name="a.txt", data=small, method=8, enc="aes", password="κωδικός".encode(),
                    strength=3)])
    out.append(("AES-256, a UTF-8 password", z, "a.txt", "κωδικός".encode(), small, "decrypted here"))
    return out


def crypt_errors():
    """The encrypted archives that fail: (name, archive, entry, password or None, error, values)"""
    errs = []
    zc, _ = zw([dict(name="a.txt", data=SENTENCE, method=8, enc="zipcrypto", password=PW)])
    aes, facts = zw([dict(name="a.txt", data=SENTENCE, method=8, enc="aes", password=PW,
                          strength=3, ae=1)])
    errs.append(("ZipCrypto, no password", zc, None, "noPassword", {"name": "a.txt", "scheme": "ZipCrypto"}))
    errs.append(("AES-256, no password", aes, None, "noPassword", {"name": "a.txt", "scheme": "AES-256"}))
    # A wrong password: the check byte
    errs.append(("ZipCrypto, a wrong password", zc, b"wrong", "wrongPassword", {"name": "a.txt"}))
    # A wrong password that passes the check byte (1 in 256): found by trying; the CRC-32 or the
    # deflate stream fails, in the same words
    crc = zlib.crc32(SENTENCE)
    k = 0
    while True:
        cand = b"guess%d" % k
        keys = ZipCryptoKeys(cand)
        start = 30 + 5
        head = bytearray(zc[start:start + 12])
        plain = bytearray()
        for c in head:
            p = c ^ keys.byte()
            keys.update(p)
            plain.append(p)
        if plain[11] == crc >> 24:
            break
        k += 1
    try:
        zipfile.ZipFile(io.BytesIO(zc)).read("a.txt", pwd=cand)
        raise AssertionError("zipfile read it with the wrong password")
    except (RuntimeError, zipfile.BadZipFile, zlib.error):
        pass
    errs.append(("ZipCrypto, a wrong password that passes the check byte (%s)" % cand.decode(), zc,
                 cand, "wrongPassword", {"name": "a.txt"}))
    errs.append(("AES-256, a wrong password", aes, b"wrong", "wrongPasswordAes", {"name": "a.txt"}))
    # A damaged authentication code, and damaged encrypted data: the code fails
    d = bytearray(aes)
    d[facts[0]["end"] - 1] ^= 1
    errs.append(("AES-256, a damaged authentication code", bytes(d), PW, "badMac", {"name": "a.txt"}))
    d = bytearray(aes)
    d[facts[0]["start"] + 20] ^= 0x40
    errs.append(("AES-256, damaged data", bytes(d), PW, "badMac", {"name": "a.txt"}))
    # A damaged CRC-32: AE-1 keeps it (its code holds, its CRC doesn't); AE-2 has none to fail
    bad, _ = zw([dict(name="a.txt", data=SENTENCE, method=8, enc="aes", password=PW, strength=1,
                      ae=1, crc=0x12345678)])
    errs.append(("AES-128, AE-1, a damaged CRC-32", bad, PW, "badCrc",
                 {"name": "a.txt", "crc": "%08X" % zlib.crc32(SENTENCE), "expected": "12345678"}))
    # ZipCrypto with bit 3: the check is the time's, so a wrong CRC-32 is found after; the same words
    bad, _ = zw([dict(name="a.txt", data=SENTENCE, method=8, enc="zipcrypto", password=PW, bit3=True,
                      crc=0x12345678)])
    errs.append(("ZipCrypto, bit 3, a damaged CRC-32", bad, PW, "wrongPassword", {"name": "a.txt"}))
    # A salt cut short: the entry shorter than its salt, verifier and code
    cut, _ = zw([dict(name="a.txt", data=SENTENCE, method=8, enc="aes", password=PW, strength=3,
                      csize=20)])
    errs.append(("AES-256, the salt cut short", cut, PW, "encryptedShort", {"name": "a.txt"}))
    cut, _ = zw([dict(name="a.txt", data=SENTENCE, method=0, enc="zipcrypto", password=PW, csize=8)])
    errs.append(("ZipCrypto, its header cut short", cut, PW, "encryptedShort", {"name": "a.txt"}))
    # PKWARE's strong encryption (bit 6): not read
    strong, _ = zw([dict(name="a.txt", data=SENTENCE, method=8, enc="zipcrypto", password=PW, flag=0x40)])
    errs.append(("strong encryption's bit", strong, PW, "strongEncryption", {"name": "a.txt"}))
    return errs


def crypt_index_errors():
    """Failures of the index itself, the same in both ops: (name, archive, error, values)"""
    out = []
    no_field, _ = zw([dict(name="a.txt", data=SENTENCE, method=8, enc="aes", password=PW,
                           no_aes_field=True)])
    out.append(("method 99 without its WinZip AES field", no_field, "aesField",
                {"offset": 46 + 5 + no_field.index(b"PK\x01\x02")}))
    enc_cd, _ = zw([dict(name="a.txt", data=SENTENCE, method=8, enc="zipcrypto", password=PW)],
                   encrypted_cd=True)
    out.append(("an encrypted central directory", enc_cd, "encryptedDirectory", {}))
    return out


def add_crypt(lc, ec):
    p = {"format": "zip"}
    for label, z, entry, pw, data, how in crypt_samples():
        lc.ok("ZIP: " + label, p, z, list_out(zip_listing(z)))
        ec.ok("ZIP: " + label, dict(p, entry=entry), z, {"out": outv(data)},
              extra_in={"password": hexv(pw)})
    for label, z, entry, pw, data, how in crypt_samples()[:1]:
        # A password given to an entry that isn't encrypted: not used
        ec.ok("ZIP: a password given, the entry not encrypted", dict(p, entry="plain.txt"), z,
              {"out": outv(TEXT)}, extra_in={"password": hexv(pw)})
    for label, z, pw, error, values in crypt_errors():
        extra = {"password": hexv(pw)} if pw is not None else None
        c = ec.err("ZIP: " + label, dict(p, entry="a.txt"), z, error, values)
        if extra:
            c["in"].update(extra)
    for label, z, error, values in crypt_index_errors():
        lc.err("ZIP: " + label, p, z, error, values)
        ec.err("ZIP: " + label, dict(p, entry="a.txt"), z, error, values)
    for name, z, entry, pw, data in tool_archives():
        lc.ok("ZIP: " + name, p, z, list_out(zip_listing(z)))
        ec.ok("ZIP: " + name, dict(p, entry=entry), z, {"out": outv(data)},
              extra_in={"password": hexv(pw)})


TOOLS_DIR = os.path.join(HERE, "archive-tools")


def tool_archives():
    """Archives made by real tools, kept beside this script with what they hold
    (archive-tools/tools.json): Info-ZIP's zip -P (ZipCrypto, macOS's) and 7-Zip's AES. Each one
    is proven here first: zipfile.read(pwd=) for ZipCrypto, decrypting back for AES"""
    path = os.path.join(TOOLS_DIR, "tools.json")
    if not os.path.exists(path):
        return []
    out = []
    for t in json.load(open(path, encoding="utf-8")):
        with open(os.path.join(TOOLS_DIR, t["file"]), "rb") as f:
            z = f.read()
        pw = t["password"].encode()
        with open(os.path.join(TOOLS_DIR, t["source"]), "rb") as f:
            data = f.read()
        zf = zipfile.ZipFile(io.BytesIO(z))
        zi = zf.getinfo(t["entry"])
        if zi.compress_type == 99:
            x = extras(zi.extra)[0x9901]
            st, method = x[4], struct.unpack_from("<H", x, 5)[0]
            n, m = struct.unpack_from("<HH", z, zi.header_offset + 26)
            start = zi.header_offset + 30 + n + m
            comp = winzip_decrypt(pw, z[start:start + zi.compress_size], st)
            assert isinstance(comp, bytes), t
            plain = zlib.decompress(comp, -15) if method == 8 else comp
        else:
            plain = zf.read(zi, pwd=pw)
        assert plain == data, t
        out.append((t["name"], z, t["entry"], pw, data))
    return out


SOURCE_LIST = ("Made for task 141 by scripts/bitsmixer/archive-oracle.py: archives made by Python's "
               "zipfile and tarfile, each listing compared field by field with their reading "
               "(APPNOTE 6.3.10's extended timestamp, Unicode path field and Unix links read by "
               "the script itself, as Python 3.11's zipfile doesn't); the hand-made archives' "
               "failures are ones Python refuses too, or rules of the format it doesn't keep")
SOURCE_EXTRACT = ("Made for task 141 by scripts/bitsmixer/archive-oracle.py: every entry's bytes "
                  "from Python's zipfile.read and tarfile.extractfile, the xz entries' from Python's "
                  "lzma; ours.zip's entries are the Zstandard and XZ compress ops' own output, the "
                  "zstd ones proven by the round trip (Python 3.11 has no zstd)")


SOURCE_DETECT = ("Made for task 141 fix 1 by scripts/bitsmixer/archive-oracle.py: Detect's signatures "
                 "by Python's own checks (tarfile.nti and tarfile.calc_chksums on the first header, "
                 "ustar's and GNU's magic; the end record found as APPNOTE lays it out, "
                 "zipfile.is_zipfile agreeing), on archives made by zipfile and tarfile")


def all_made():
    lc, ec = Cases(LIST), Cases(EXTRACT)
    made_zip(lc, ec)
    zip_errors(lc, ec)
    made_tar(lc, ec)
    bad_names(lc, ec)
    add_crypt(lc, ec)
    add_detect(lc, ec)
    return lc, ec


def named(name, bad):
    """A record's name members: the name, or null with its stored bytes in hex
    (as Hex encode writes them) and the reason"""
    if bad is None:
        return {"name": name}
    return {"name": None, "nameHex": bad.hex(), "nameError": "notUtf8"}


def renamed(e, bad):
    """A listing's entry with its name made unreadable: its other members as they were"""
    x = named(None, bad)
    x.update({k: v for k, v in e.items() if k != "name"})
    return x


def tar_named(listing):
    """tarfile's names, read with surrogateescape: one that isn't UTF-8 has surrogates, and its
    bytes are the name's as stored; a link's target the same"""
    out = []
    for e in listing:
        try:
            e["name"].encode("utf-8")
            x = dict(e)
        except UnicodeEncodeError:
            x = renamed(e, e["name"].encode("utf-8", "surrogateescape"))
        t = x.get("target")
        if t is not None:
            try:
                t.encode("utf-8")
            except UnicodeEncodeError:
                y = {}
                for k, v in x.items():
                    if k == "target":
                        y.update(target=None, targetHex=t.encode("utf-8", "surrogateescape").hex(),
                                 targetError="notUtf8")
                    else:
                        y[k] = v
                x = y
        out.append(x)
    return out


GOOD = (b"first, a good name\n", b"the entry whose name can't be read\n", b"last, a good name\n")


def bad_names(lc, ec):
    """A name that can't be read among good ones: listed with its bytes, every
    entry extracted (the bad one by its Index), Index's refusals. ZIP: zipfile refuses a bit-11
    name that isn't UTF-8 (it decodes them strictly), so the archive is listed by zipfile with a
    placeholder of the same length, the bad bytes put in after; the Unicode path field's name the
    same. tar: tarfile writes and reads the bytes (surrogateescape) in ustar, GNU and pax"""
    p = {"format": "zip"}
    bad = b"bad-\xff\xfe.txt"
    placeholder = b"bad-??.txt"
    for flag, what in ((True, "bit 11"), (False, "a Unicode path field")):
        z = Z().add("good.txt", GOOD[0])
        if flag:
            z.add(placeholder.decode(), GOOD[1])
        else:
            # the field's CRC-32 is of the header's own name (u.txt), its name the bad bytes
            up = struct.pack("<HHBI", 0x7075, 5 + len(bad), 1, zlib.crc32(b"u.txt")) + bad
            plain = struct.pack("<HHBI", 0x7075, 5 + len(placeholder), 1, zlib.crc32(b"u.txt")) + \
                placeholder
            z.add("u.txt", GOOD[1], extra=plain)
        good = z.add("last.txt", GOOD[2]).bytes()
        if flag:
            good = zip_patch_entry(good, 1, flags_or=0x800)
        listing = zip_listing(good)
        assert listing[1]["name"] == placeholder.decode(), listing[1]
        heads, locs, _ = cd_offsets(good)
        if flag:
            data = patch(patch(good, heads[1] + 46, bad), locs[1] + 30, bad)
        else:
            data = good.replace(plain, up)
            assert data != good and len(data) == len(good)
        listing[1] = renamed(listing[1], bad)
        label = f"ZIP: a name that isn't UTF-8 ({what}) among good ones"
        lc.ok(label, p, data, list_out(listing))
        for i, b in enumerate(GOOD):
            ec.ok(f"{label}: [{i}] by Index", dict(p, index=str(i)), data,
                  {"out": outv(zip_read(good, i))})
            assert zip_read(good, i) == b
        ec.ok(f"{label}: last.txt by its name", dict(p, entry="last.txt"), data, {"out": outv(GOOD[2])})
        # its CRC-32 damaged: the words name it by its place
        st = listing[1]["start"]
        dmg = patch(data, st + 2, bytes([data[st + 2] ^ 1]))
        ec.err(f"{label}: [1]'s byte changed", dict(p, index="1"), dmg, "badCrc",
               {"name": "[1]", "crc": "%08X" % zlib.crc32(dmg[st:st + len(GOOD[1])]),
                "expected": "%08X" % zlib.crc32(GOOD[1])})
    # tar: ustar, GNU (a long name) and pax (hdrcharset=BINARY), and a link's target
    p = {"format": "tar"}
    sbad = bad.decode("utf-8", "surrogateescape")
    long_bad = ("d" * 120 + "/").encode() + bad
    for fmt, fname, what in ((tarfile.USTAR_FORMAT, sbad, "ustar"),
                             (tarfile.GNU_FORMAT, long_bad.decode("utf-8", "surrogateescape"),
                              "GNU, a long name"),
                             (tarfile.PAX_FORMAT, sbad, "pax")):
        data = T(fmt, [("good.txt", GOOD[0], {}), (fname, GOOD[1], {}), ("last.txt", GOOD[2], {})])
        listing = tar_named(tar_listing(data))
        assert listing[1]["name"] is None, listing[1]
        label = f"tar ({what}): a name that isn't UTF-8 among good ones"
        lc.ok(label, p, data, list_out(listing))
        for i, b in enumerate(GOOD):
            assert tar_read(data, i) == b
            ec.ok(f"{label}: [{i}] by Index", dict(p, index=str(i)), data, {"out": outv(b)})
        ec.ok(f"{label}: good.txt by its name", dict(p, entry="good.txt"), data, {"out": outv(GOOD[0])})
    link = T(tarfile.PAX_FORMAT, [("good.txt", GOOD[0], {}),
                                  ("link", None, {"type": tarfile.SYMTYPE, "linkname": sbad})])
    listing = tar_named(tar_listing(link))
    assert listing[1]["targetError"] == "notUtf8", listing[1]
    lc.ok("tar (pax): a link's target that isn't UTF-8", p, link, list_out(listing))
    ec.err("tar (pax): a link's target that isn't UTF-8", dict(p, entry="link"), link, "link",
           {"name": "link", "target": f"bytes that aren't UTF-8 ({bad.hex()})"})
    # Index's refusals
    one = T(tarfile.USTAR_FORMAT, [("a.txt", SENTENCE, {}), ("b.txt", TEXT, {})])
    ec.err("Index: Entry and Index both", dict(p, entry="a.txt", index="0"), one, "entryAndIndex", {})
    ec.err("Index: past the last entry", dict(p, index="2"), one, "indexPast", {"index": 2, "count": 2})
    ec.err("Index: past an empty ZIP's", {"format": "zip", "index": "0"}, Z().bytes(), "indexPast",
           {"index": 0, "count": 0})
    for v in ("-1", " 1", "one", "0x1"):
        ec.err(f"Index: {v!r}, not a place", dict(p, index=v), one, "indexNotNumber", {"index": v})
    ec.ok("Index: 1 of a tar", dict(p, index="1"), one, {"out": outv(TEXT)})
    ec.ok("Index: 0, Occurrence ignored", dict(p, index="0", occurrence=2), one, {"out": outv(SENTENCE)})


GRAPH = os.path.join(OPS, "graphs", "archive.json")


def graph():
    """graphs/archive.json: the evaluator with the archive ops. A stored entry's window is read
    straight from the archive (a seek, no run); a deflated entry's seek is declined and the value
    is run instead, once (its later windows don't seek); Query over the listing; a folder's error"""
    stored = SENTENCE * 100
    z = Z().add("stored.txt", stored).add("deflated.txt", TEXT, zipfile.ZIP_DEFLATED)
    data = z.folder("dir/").bytes()
    assert zip_read(data, 0) == stored and zip_read(data, 1) == TEXT
    ext = lambda e: {"type": "op", "op": EXTRACT, "opVersion": 1,  # noqa: E731
                     "params": {"format": "zip", "entry": e}}
    nodes = {
        "zip": {"type": "input", "value": hexv(data)},
        "list": {"type": "op", "op": LIST, "opVersion": 1, "params": {"format": "zip"}},
        "names": {"type": "op", "op": "record.path.query", "opVersion": 6,
                  "params": {"expression": "$[*].name"}},
        "stored": ext("stored.txt"),
        "deflated": ext("deflated.txt"),
        "hash": {"type": "op", "op": "hash.sha2.digest", "opVersion": 1},
    }
    wires = [{"from": "zip.out", "to": "list.in"}, {"from": "list.entries", "to": "names.in"},
             {"from": "zip.out", "to": "stored.in"}, {"from": "zip.out", "to": "deflated.in"},
             {"from": "deflated.out", "to": "hash.in"}]
    steps = [
        {"name": "a stored entry's window: read straight from the archive, no run",
         "request": {"node": "stored", "offset": 1000, "length": 64},
         "expect": {"outcome": "value", "out": hexv(stored[1000:1064]),
                    "seeks": {"stored": 1}, "runs": {"stored": 0}, "status": {"stored": "idle"}}},
        {"name": "a deflated entry's window: the seek declined, the value run",
         "request": {"node": "deflated", "offset": 1000, "length": 64},
         "expect": {"outcome": "value", "out": hexv(TEXT[1000:1064]),
                    "seeks": {"deflated": 1}, "runs": {"deflated": 1}}},
        {"name": "its next window: no seek, from the value",
         "request": {"node": "deflated", "offset": 2000, "length": 64},
         "expect": {"outcome": "value", "out": hexv(TEXT[2000:2064]),
                    "seeks": {"deflated": 0}, "runs": {"deflated": 0}}},
        {"name": "the whole deflated entry, hashed: Python's bytes",
         "request": {"node": "hash"},
         "expect": {"outcome": "value", "out": hexv(hashlib.sha256(TEXT).digest()),
                    "runs": {"deflated": 0, "hash": 1}}},
        {"name": "Query over the listing: the names",
         "request": {"node": "names", "port": "count"},
         "expect": {"outcome": "value", "out": {"hex": int_value(3)}}},
        {"name": "the stored entry whole",
         "request": {"node": "stored"},
         "expect": {"outcome": "value", "out": outv(stored), "size": len(stored)}},
        {"name": "Entry: the folder", "edit": {"setParam": {"node": "stored", "param": "entry",
                                                           "value": "dir/"}}},
        {"name": "a folder's error, from its seek as from a run",
         "request": {"node": "stored", "offset": 0, "length": 64},
         "expect": {"outcome": "error", "error": f"{EXTRACT}.errors.folder", "errorNode": "stored"}},
    ]
    return {"source": "made (task 141) by scripts/bitsmixer/archive-oracle.py: the archive ops in "
                      "the evaluator (ENGINE.md, \"Archives\"); the ZIP made by Python's zipfile, "
                      "every expected byte Python's",
            "graph": {"nodes": nodes, "wires": wires}, "steps": steps}


def doc(source, cases):
    return {"source": source, "made": True, "cases": cases.cases}


def write(path, d):
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
    print(f"{os.path.relpath(path, OPS)}: {len(d['cases'])} cases, {os.path.getsize(path):,} bytes")


def main():
    args = sys.argv[1:]
    if "--frames" in args:
        build_ours(args[args.index("--frames") + 1])
        args.append("--write")
    lc, ec = all_made()
    dc = detect_cases()
    pairs = [(os.path.join(LIST_DIR, "made.json"), doc(SOURCE_LIST, lc)),
             (os.path.join(EXTRACT_DIR, "made.json"), doc(SOURCE_EXTRACT, ec)),
             (os.path.join(DETECT_DIR, "made.json"), doc(SOURCE_DETECT, dc))]
    g = graph()
    files = dict(FILES)
    files["ours.zip"] = ours()

    def used(cases):
        names = set()
        for c in cases.cases:
            f = c["in"]["in"].get("file")
            if f:
                names.add(f)
        return {f: files[f] for f in names}
    per = {LIST_DIR: used(lc), EXTRACT_DIR: used(ec), DETECT_DIR: used(dc)}
    if "--write" in args:
        os.makedirs(LIST_DIR, exist_ok=True)
        os.makedirs(DETECT_DIR, exist_ok=True)
        for folder in (LIST_DIR, EXTRACT_DIR, DETECT_DIR):
            for f in os.listdir(folder):
                if f.endswith((".zip", ".tar")) and f not in per[folder]:
                    os.remove(os.path.join(folder, f))
            for f, data in per[folder].items():
                if folder == EXTRACT_DIR and f == "ours.zip":
                    continue
                with open(os.path.join(folder, f), "wb") as out:
                    out.write(data)
        for path, d in pairs:
            write(path, d)
        with open(GRAPH, "w", encoding="utf-8", newline="") as f:
            f.write(json.dumps(g, indent=1, ensure_ascii=False) + "\n")
        print(f"{os.path.relpath(GRAPH, OPS)}: {len(g['steps'])} steps")
        for folder, fs in per.items():
            print(f"{os.path.relpath(folder, OPS)}: {len(fs)} archives, "
                  f"{sum(map(len, fs.values())):,} bytes")
        return 0
    bad = 0
    for path, d in pairs:
        have = json.load(open(path, encoding="utf-8"))
        if have != json.loads(json.dumps(d)):
            bad += 1
            print(f"{os.path.relpath(path, OPS)} isn't what --write writes")
    if json.load(open(GRAPH, encoding="utf-8")) != json.loads(json.dumps(g)):
        bad += 1
        print(f"{os.path.relpath(GRAPH, OPS)} isn't what --write writes")
    for folder in (LIST_DIR, EXTRACT_DIR, DETECT_DIR):
        have = {f for f in os.listdir(folder) if f.endswith((".zip", ".tar"))}
        if have != set(per[folder]):
            bad += 1
            print(f"{os.path.relpath(folder, OPS)}: the archives aren't the ones --write writes")
        for f in have & set(files):
            with open(os.path.join(folder, f), "rb") as x:
                if x.read() != files[f]:
                    bad += 1
                    print(f"{os.path.relpath(folder, OPS)}/{f} isn't what --write writes")
    print(f"{len(lc.cases)} List archive, {len(ec.cases)} Extract file and {len(dc.cases)} Archive "
          f"format cases made again, "
          f"{bad} files different")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
