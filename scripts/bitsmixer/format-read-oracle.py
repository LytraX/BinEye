#!/usr/bin/env python3
"""Read format's oracle (parse.format.read; ENGINE.md, "Read format").

Makes the samples, and works out what Read format must read in each: every field it checks, by its
path, with its offset and length in the input and its value. The values come from Python's own
readers (zipfile, tarfile, gzip, zlib) and the offsets from the formats' layouts as their specs
give them (APPNOTE 6.3.10, POSIX.1-2017 ustar and pax, RFC 1952, PNG Third Edition), never from
the descriptions in src-shared/formats/.

  python -I -B scripts/bitsmixer/format-read-oracle.py --write
      makes the samples and writes src-shared/ops/parse/format-read/vectors/{samples,oracle}.json
  python -I -B scripts/bitsmixer/format-read-oracle.py --check
      reads the committed samples again and says whether the vectors are what it works out (the
      samples aren't made again: zlib's output may differ by version, its readings don't)
  python -I -B scripts/bitsmixer/format-read-oracle.py --large <dir>
      makes the speed test's files there: a ZIP of 20,000 entries and a tar of 100 MB

Standard library only.
"""
import argparse
import gzip
import io
import json
import os
import struct
import sys
import tarfile
import zipfile
import zlib

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
VECTORS = os.path.join(REPO, "src-shared", "ops", "parse", "format-read", "vectors")
OUT = os.path.join(VECTORS, "oracle.json")

# A fixed time, so the samples are the same on every run: 2024-01-31 12:34:56 UTC
WHEN = (2024, 1, 31, 12, 34, 56)
WHEN_UNIX = 1706704496


# ---- the samples ---------------------------------------------------------------------------------


def zip_main():
    """Stored and deflated entries, a directory, a UTF-8 name, a forced ZIP64 entry, extra fields
    Python doesn't write (the extended timestamp, Info-ZIP's Unix ids, NTFS's times) and a comment"""
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.comment = b"BinEye's ZIP sample"

        def info(name, method, extra=b""):
            i = zipfile.ZipInfo(name, date_time=WHEN)
            i.compress_type = method
            i.create_system = 3
            i.external_attr = (0o40755 if name.endswith("/") else 0o100644) << 16
            i.extra = extra
            return i

        stamp = struct.pack("<HHBi", 0x5455, 5, 1, WHEN_UNIX)
        ids = struct.pack("<HHBBIBI", 0x7875, 11, 1, 4, 1000, 4, 1000)
        filetime = (WHEN_UNIX + 11644473600) * 10_000_000
        ntfs = struct.pack("<HHIHHQQQ", 0x000A, 32, 0, 1, 24, filetime, filetime + 1, filetime + 2)
        z.writestr(info("readme.txt", zipfile.ZIP_STORED, stamp + ids), b"Stored, as it is.\n")
        z.writestr(
            info("text/deflated.txt", zipfile.ZIP_DEFLATED, ntfs),
            b"Deflated text, repeated. " * 20,
        )
        z.writestr(info("empty dir/", zipfile.ZIP_STORED), b"")
        z.writestr(info("ünïcödé.txt", zipfile.ZIP_DEFLATED), "Grüße, κόσμε\n".encode())
        with z.open(info("forced zip64.bin", zipfile.ZIP_DEFLATED), "w", force_zip64=True) as f:
            f.write(bytes(range(256)) * 4)
    return b.getvalue()


def zip64_end(data):
    """The same archive with a ZIP64 end of central directory record and locator (APPNOTE 4.3.14,
    4.3.15) before its end record, whose counts and offset say to read them"""
    eocd = data.rindex(b"PK\x05\x06")
    (_, _, _, here, total, cd_size, cd_off, clen) = struct.unpack_from("<IHHHHIIH", data, eocd)
    rec64 = struct.pack(
        "<IQHHIIQQQQ", 0x06064B50, 44, 45, 45, 0, 0, here, total, cd_size, cd_off
    )
    loc = struct.pack("<IIQI", 0x07064B50, 0, eocd, 1)
    end = struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, 0xFFFF, 0xFFFF, 0xFFFFFFFF, 0xFFFFFFFF, clen)
    return data[:eocd] + rec64 + loc + end + data[eocd + 22 :]


def tar_sample(fmt):
    b = io.BytesIO()
    with tarfile.open(fileobj=b, mode="w", format=fmt) as t:

        def add(name, kind=tarfile.REGTYPE, data=b"", **kw):
            i = tarfile.TarInfo(name)
            i.type = kind
            i.size = len(data)
            i.mtime = WHEN_UNIX
            i.mode = 0o755 if kind == tarfile.DIRTYPE else 0o644
            i.uid, i.gid, i.uname, i.gname = 1000, 1000, "bineye", "users"
            for k, v in kw.items():
                setattr(i, k, v)
            t.addfile(i, io.BytesIO(data) if data else None)

        add("docs", tarfile.DIRTYPE)
        add("docs/readme.txt", data=b"A tar sample.\n" * 40)
        add("docs/link", tarfile.SYMTYPE, linkname="readme.txt")
        if fmt == tarfile.PAX_FORMAT:
            add("docs/" + "a-long-name-" * 10 + ".txt", data=b"pax\n", uid=3_000_000)
        add("empty.bin")
    return b.getvalue()


def tar_gnu(**kw):
    """GNU tar's format: a number its octal field can't hold is base-256 (tarfile writes it so),
    here a uid and gid past 2,097,151 or a negative mtime; two members follow it"""
    b = io.BytesIO()
    with tarfile.open(fileobj=b, mode="w", format=tarfile.GNU_FORMAT) as t:
        first = tarfile.TarInfo("first.txt")
        first.size, first.mtime, first.mode = 6, WHEN_UNIX, 0o644
        first.uid, first.gid, first.uname, first.gname = 1000, 1000, "bineye", "users"
        for k, v in kw.items():
            setattr(first, k, v)
        t.addfile(first, io.BytesIO(b"first\n"))
        for name, data in (("second.txt", b"second member\n" * 50), ("third.txt", b"3\n")):
            i = tarfile.TarInfo(name)
            i.size, i.mtime, i.mode = len(data), WHEN_UNIX, 0o644
            t.addfile(i, io.BytesIO(data))
    return b.getvalue()


def tar_pax_size():
    """A pax extended header whose size record (1000) differs from the next header's ustar size
    field (0), as tarfile writes for a member past 11 octal digits, made by hand: the 'x' header
    and its record, the member's header with size 0, its 1000 bytes padded to 512, one more member
    and the end"""
    record = b"13 size=1000\n"
    assert len(record) == 13
    x = tarfile.TarInfo("./PaxHeaders/big.bin")
    x.type, x.size, x.mtime, x.mode = tarfile.XHDTYPE, len(record), WHEN_UNIX, 0o644
    big = tarfile.TarInfo("big.bin")
    big.size, big.mtime, big.mode = 0, WHEN_UNIX, 0o644
    data = bytes(range(250)) * 4
    after = tarfile.TarInfo("after.txt")
    after.size, after.mtime, after.mode = 6, WHEN_UNIX, 0o644
    pad = lambda n: b"\0" * ((512 - n % 512) % 512)
    out = x.tobuf(tarfile.USTAR_FORMAT) + record + pad(len(record))
    out += big.tobuf(tarfile.USTAR_FORMAT) + data + pad(len(data))
    out += after.tobuf(tarfile.USTAR_FORMAT) + b"after\n" + pad(6)
    return out + b"\0" * 1024


def pax_record(key, value):
    """A pax record, "%d %s=%s\n", its length counting its own digits"""
    body = f" {key}={value}\n".encode()
    n = len(body) + 1
    while len(str(n)) + len(body) != n:
        n += 1
    return str(n).encode() + body


def tar_pax_run(*headers):
    """'x' headers made by hand, each with its records, then a member whose ustar size is 0 and
    whose 1000 bytes of data the headers' size gives, one more member and the end"""
    pad = lambda n: b"\0" * ((512 - n % 512) % 512)
    out = b""
    for k, records in enumerate(headers):
        rec = b"".join(pax_record(key, value) for key, value in records)
        x = tarfile.TarInfo(f"./PaxHeaders/big{k}.bin")
        x.type, x.size, x.mtime, x.mode = tarfile.XHDTYPE, len(rec), WHEN_UNIX, 0o644
        out += x.tobuf(tarfile.USTAR_FORMAT) + rec + pad(len(rec))
    big = tarfile.TarInfo("big.bin")
    big.size, big.mtime, big.mode = 0, WHEN_UNIX, 0o644
    data = bytes(range(250)) * 4
    after = tarfile.TarInfo("after.txt")
    after.size, after.mtime, after.mode = 6, WHEN_UNIX, 0o644
    out += big.tobuf(tarfile.USTAR_FORMAT) + data + pad(len(data))
    out += after.tobuf(tarfile.USTAR_FORMAT) + b"after\n" + pad(6)
    return out + b"\0" * 1024


def gzip_plain():
    b = io.BytesIO()
    with gzip.GzipFile(filename="hello.txt", mode="wb", fileobj=b, mtime=WHEN_UNIX) as g:
        g.write(b"Hello, gzip.\n" * 10)
    return b.getvalue()


def gzip_crafted():
    """RFC 1952 2.3 by hand: FEXTRA (two subfields), FNAME, FCOMMENT and FHCRC set, FTEXT too"""
    data = "A gzip member with every optional part.\n".encode() * 3
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    body = c.compress(data) + c.flush()
    extra = b"AP" + struct.pack("<H", 4) + b"\x01\x02\x03\x04" + b"Bx" + struct.pack("<H", 0)
    head = b"\x1f\x8b\x08" + bytes([0x1 | 0x2 | 0x4 | 0x8 | 0x10])
    head += struct.pack("<I", WHEN_UNIX) + b"\x02\x03"
    head += struct.pack("<H", len(extra)) + extra
    head += "naïve.txt".encode("latin-1") + b"\0" + b"Made by hand" + b"\0"
    head += struct.pack("<H", zlib.crc32(head) & 0xFFFF)
    out = head + body + struct.pack("<II", zlib.crc32(data), len(data) & 0xFFFFFFFF)
    assert gzip.decompress(out) == data
    return out


def gzip_members():
    one = gzip.compress(b"first member\n", mtime=WHEN_UNIX)
    two = gzip.compress(b"second member\n", mtime=WHEN_UNIX)
    return one + two


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def png_indexed():
    """An indexed APNG with each chunk the description reads, an unknown one and fdAT"""
    ihdr = struct.pack(">IIBBBBB", 2, 2, 8, 3, 0, 0, 0)
    rows = b"\x00\x00\x01\x00\x02\x00"
    icc = zlib.compress(b"not a real ICC profile")
    parts = [
        chunk(b"IHDR", ihdr),
        chunk(b"gAMA", struct.pack(">I", 45455)),
        chunk(
            b"cHRM",
            struct.pack(">8I", 31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000),
        ),
        chunk(b"sRGB", b"\x00"),
        chunk(b"iCCP", b"Fake profile\0\0" + icc),
        chunk(b"PLTE", b"\xff\x00\x00\x00\xff\x00\x00\x00\xff"),
        chunk(b"tRNS", b"\xff\x80\x00"),
        chunk(b"pHYs", struct.pack(">IIB", 2835, 2835, 1)),
        chunk(b"tIME", struct.pack(">HBBBBB", *WHEN)),
        chunk(b"tEXt", "Title\0Caf\xe9 au lait".encode("latin-1")),
        chunk(b"zTXt", b"Comment\0\0" + zlib.compress("Compressed text".encode("latin-1"))),
        chunk(b"iTXt", "Author\0\0\0el\0Συγγραφέας\0Χρήστος".encode()),
        chunk(b"iTXt", b"Description\0\x01\0en\0\0" + zlib.compress(b"Compressed iTXt")),
        chunk(b"acTL", struct.pack(">II", 2, 0)),
        chunk(b"fcTL", struct.pack(">IIIIIHHBB", 0, 2, 2, 0, 0, 1, 10, 0, 0)),
        chunk(b"IDAT", zlib.compress(rows)),
        chunk(b"fcTL", struct.pack(">IIIIIHHBB", 1, 2, 2, 0, 0, 1, 10, 1, 1)),
        chunk(b"fdAT", struct.pack(">I", 2) + zlib.compress(rows)),
        chunk(b"prVt", b"a private chunk"),
        chunk(b"IEND", b""),
    ]
    return b"\x89PNG\r\n\x1a\n" + b"".join(parts)


def png_truecolour():
    ihdr = struct.pack(">IIBBBBB", 1, 1, 16, 2, 0, 0, 1)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"tRNS", struct.pack(">HHH", 1, 2, 3))
        + chunk(b"IDAT", zlib.compress(b"\x00" + b"\x00" * 6))
        + chunk(b"IEND", b"")
    )


SAMPLES = {
    "zip-main.zip": zip_main,
    "zip-zip64-end.zip": lambda: zip64_end(zip_main()),
    "tar-ustar.tar": lambda: tar_sample(tarfile.USTAR_FORMAT),
    "tar-pax.tar": lambda: tar_sample(tarfile.PAX_FORMAT),
    "tar-gnu-ids.tar": lambda: tar_gnu(uid=3_000_000_000, gid=3_000_000_001),
    "tar-gnu-mtime.tar": lambda: tar_gnu(mtime=-1000),
    "tar-pax-size.tar": tar_pax_size,
    # Two 'x' headers in a row, the first with the size: the second keeps its own size
    "tar-pax-run.tar": lambda: tar_pax_run([("size", 1000)], [("comment", "a second pax header")]),
    # Two size records in one 'x' header: the last is the size
    "tar-pax-sizes.tar": lambda: tar_pax_run([("size", 5), ("size", 1000)]),
    "gzip-plain.gz": gzip_plain,
    "gzip-crafted.gz": gzip_crafted,
    "gzip-members.gz": gzip_members,
    "png-indexed.png": png_indexed,
    "png-truecolour.png": png_truecolour,
}


# ---- what Read format must read ------------------------------------------------------------------


def num(v):
    return str(v)


class Fields:
    """The fields a case checks: path -> [offset, length, value] (or [offset, length])"""

    def __init__(self):
        self.f = {}

    def leaf(self, path, at, length, value):
        assert path not in self.f, path
        self.f[path] = [at, length, value]

    def range(self, path, at, length):
        self.f[path] = [at, length]

    def computed(self, path, value):
        self.f[path] = [None, None, value]


def zip_fields(data):
    f = Fields()
    z = zipfile.ZipFile(io.BytesIO(data))
    infos = z.infolist()
    eocd = data.rindex(b"PK\x05\x06")
    clen = struct.unpack_from("<H", data, eocd + 20)[0]
    f.range("$.end", eocd, 22 + clen)
    f.leaf("$.end.comment", eocd + 22, clen, z.comment.decode())
    f.leaf("$.end.entries_total", eocd + 10, 2, num(struct.unpack_from("<H", data, eocd + 10)[0]))
    zip64 = eocd >= 20 and data[eocd - 20 : eocd - 16] == b"PK\x06\x07"
    if zip64:
        loc = eocd - 20
        rec = struct.unpack_from("<Q", data, loc + 8)[0]
        f.leaf("$.zip64_locator.end_offset", loc + 8, 8, num(rec))
        f.range("$.zip64_end", rec, 56)
        f.leaf("$.zip64_end.entries_total", rec + 32, 8, num(len(infos)))
        f.leaf("$.zip64_end.cd_offset", rec + 48, 8, num(z.start_dir))
    cd_size = sum(46 + len(i.orig_filename.encode("utf-8" if i.flag_bits & 0x800 else "cp437"))
                  + len(i.extra) + len(i.comment) for i in infos)
    f.leaf("$.central_directory", z.start_dir, cd_size, len(infos))
    at = z.start_dir
    for k, i in enumerate(infos):
        p = f"$.central_directory[{k}]"
        n, m, c = struct.unpack_from("<HHH", data, at + 28)
        f.range(p, at, 46 + n + m + c)
        name = i.orig_filename
        f.leaf(p + ".host_system", at + 5, 1, num(i.create_system))
        f.leaf(p + ".flags", at + 8, 2, num(i.flag_bits))
        f.leaf(p + ".method", at + 10, 2, num(i.compress_type))
        f.leaf(p + ".modified_time.value", at + 12, 2, num(struct.unpack_from("<H", data, at + 12)[0]))
        y, mo, d, h, mi, s = i.date_time
        f.computed(p + ".modified_date.year", num(y))
        f.computed(p + ".modified_date.month", num(mo))
        f.computed(p + ".modified_date.day", num(d))
        f.computed(p + ".modified_time.hour", num(h))
        f.computed(p + ".modified_time.minute", num(mi))
        f.computed(p + ".modified_time.second", num(s))
        f.leaf(p + ".crc32", at + 16, 4, num(i.CRC))
        f.leaf(p + ".compressed_size", at + 20, 4, num(i.compress_size))
        f.leaf(p + ".uncompressed_size", at + 24, 4, num(i.file_size))
        f.leaf(p + ".external_attributes", at + 38, 4, num(i.external_attr))
        f.leaf(p + ".local_header_offset", at + 42, 4, num(i.header_offset))
        f.leaf(p + ".name", at + 46, n, name)
        f.computed(p + ".is_directory", "1" if i.is_dir() else "0")
        f.leaf(p + ".extra", at + 46 + n, m, len(extra_ids(data[at + 46 + n : at + 46 + n + m])))
        extra_fields(f, p + ".extra", data, at + 46 + n, m, central=True)
        # The local header, through its offset
        h = i.header_offset
        ln, lm = struct.unpack_from("<HH", data, h + 26)
        q = p + ".local"
        f.leaf(q + ".name", h + 30, ln, name)
        f.leaf(q + ".method", h + 8, 2, num(i.compress_type))
        f.leaf(q + ".crc32", h + 14, 4, num(i.CRC))
        extra_fields(f, q + ".extra", data, h + 30 + ln, lm, central=False)
        start = h + 30 + ln + lm
        f.leaf(q + ".data", start, i.compress_size, data[start : start + i.compress_size].hex())
        raw = z.read(i)
        assert zlib.crc32(raw) == i.CRC
        at += 46 + n + m + c
    return f.f


def extra_ids(block):
    ids, k = [], 0
    while k + 4 <= len(block):
        tag, size = struct.unpack_from("<HH", block, k)
        ids.append(tag)
        k += 4 + size
    return ids


def extra_fields(f, p, data, at, length, central):
    k = 0
    while k + 4 <= length:
        tag, size = struct.unpack_from("<HH", data, at + k)
        e = f"{p}[{len([x for x in f.f if x.startswith(p + '[') and x.endswith('].id')])}]"
        f.leaf(e + ".id", at + k, 2, num(tag))
        f.leaf(e + ".size", at + k + 2, 2, num(size))
        body = at + k + 4
        if tag == 0x0001:
            # APPNOTE 4.5.3: a local header's holds both sizes
            o, c = struct.unpack_from("<QQ", data, body)
            f.leaf(e + ".data.original_size", body, 8, num(o))
            f.leaf(e + ".data.compressed_size", body + 8, 8, num(c))
        elif tag == 0x5455:
            flags, mtime = struct.unpack_from("<Bi", data, body)
            f.leaf(e + ".data.flags", body, 1, num(flags))
            f.leaf(e + ".data.modified", body + 1, 4, num(mtime))
        elif tag == 0x7875:
            ver, us, uid, gs, gid = struct.unpack_from("<BBIBI", data, body)
            f.leaf(e + ".data.uid", body + 2, 4, num(uid))
            f.leaf(e + ".data.gid", body + 7, 4, num(gid))
        elif tag == 0x000A:
            t1, ts = struct.unpack_from("<HH", data, body + 4)
            m, a, c = struct.unpack_from("<QQQ", data, body + 8)
            f.leaf(e + ".data.attributes[0].tag", body + 4, 2, num(t1))
            f.leaf(e + ".data.attributes[0].data.modified", body + 8, 8, num(m))
            f.leaf(e + ".data.attributes[0].data.accessed", body + 16, 8, num(a))
            f.leaf(e + ".data.attributes[0].data.created", body + 24, 8, num(c))
        k += 4 + size


def tar_number(field):
    """A header's number by POSIX (octal text, padded with spaces and NULs) or, when the first
    byte has bit 7 set, GNU's base-256: a big-endian two's complement over the field's bytes, bit 6
    of the first byte the sign"""
    if field[0] & 0x80:
        v = int.from_bytes(field, "big")
        n = len(field) * 8
        return v - (1 << n) if field[0] & 0x40 else v - (0x80 << (n - 8))
    return int(field.strip(b"\0 ") or b"0", 8)


def pax_records(data, at, size):
    """A pax header's records: (offset, length's text length, length, key, value) each"""
    out, pos, end = [], at, at + size
    while pos < end:
        sp = data.index(b" ", pos)
        length = int(data[pos:sp])
        eq = data.index(b"=", sp)
        out.append((pos, sp, length, data[sp + 1 : eq].decode(), eq))
        pos += length
    return out


def tar_fields(data):
    f = Fields()
    t = tarfile.open(fileobj=io.BytesIO(data))
    members = t.getmembers()
    # The headers' offsets, by POSIX's rules: each header, then its data padded to 512 (types 1
    # to 6 have none); an 'x' header's size record is the next member's size; the end is a header
    # block of zeros
    # A pax header ('x' or 'g') keeps its own size; an 'x' header's last size record goes on past
    # the 'x' headers after it to the next member, and in a run of them the first that has one wins
    # (tarfile applies the run's headers to the member from the last to the first)
    heads, sizes, at, pax_size = [], [], 0, None
    while at + 512 <= len(data) and data[at] != 0:
        heads.append(at)
        size = tar_number(data[at + 124 : at + 136])
        kind = data[at + 156 : at + 157]
        if pax_size is not None and kind not in (b"x", b"g"):
            size = pax_size
        sizes.append(size)
        if kind == b"x":
            own = None
            for pos, sp, length, key, eq in pax_records(data, at + 512, size):
                if key == "size":
                    own = int(data[eq + 1 : pos + length - 1])
            if pax_size is None:
                pax_size = own
        else:
            pax_size = None
        if size and kind not in b"123456":
            at += 512 + (size + 511) // 512 * 512
        else:
            at += 512
    f.leaf("$.members", 0, at, len(heads))
    f.range("$.end_of_archive", at, len(data) - at)
    for m in members:
        hoff = m.offset_data - 512
        # Every member where tarfile finds it, with its size
        assert m.offset == hoff or data[m.offset + 156] in b"xgLK", (m.name, m.offset)
        k = heads.index(hoff)
        assert sizes[k] == m.size or m.type in b"123456", (m.name, sizes[k], m.size)
        p = f"$.members[{k}]"
        f.range(p + ".header", hoff, 512)
        field = data[hoff : hoff + 100].split(b"\0")[0]
        f.leaf(p + ".header.name", hoff, len(field), field.decode())
        mode = data[hoff + 100 : hoff + 108].split(b"\0")[0]
        f.leaf(p + ".header.mode", hoff + 100, len(mode), mode.decode())
        # The header's own numbers; tarfile's where no pax record overrides them
        own = {
            "mode": tar_number(data[hoff + 100 : hoff + 108]),
            "uid": tar_number(data[hoff + 108 : hoff + 116]),
            "gid": tar_number(data[hoff + 116 : hoff + 124]),
            "size": tar_number(data[hoff + 124 : hoff + 136]),
            "mtime": tar_number(data[hoff + 136 : hoff + 148]),
        }
        for key, value in own.items():
            if key not in m.pax_headers:
                assert value == int(getattr(m, key)), (m.name, key, value, getattr(m, key))
            f.computed(f"{p}.header.{key}_value", num(value))
        if m.size and m.type not in b"123456":
            f.computed(p + ".data_size", num(m.size))
        f.leaf(p + ".header.typeflag", hoff + 156, 1, num(m.type[0]))
        if m.linkname:
            f.leaf(p + ".header.linkname", hoff + 157, len(m.linkname), m.linkname)
        f.leaf(p + ".header.uname", hoff + 265, len(m.uname), m.uname)
        if m.size and m.type not in b"123456":
            f.leaf(p + ".data", m.offset_data, m.size, data[m.offset_data : m.offset_data + m.size].hex())
        # The pax extended headers before it: their records, as tarfile read them (the run's
        # first header's last)
        run = k
        while run > 0 and data[heads[run - 1] + 156] == ord("x"):
            run -= 1
        seen = {}
        for j in range(k - 1, run - 1, -1):
            x = heads[j]
            q = f"$.members[{j}]"
            f.leaf(q + ".header.typeflag", x + 156, 1, num(ord("x")))
            records = pax_records(data, x + 512, sizes[j])
            for r, (pos, sp, length, key, eq) in enumerate(records):
                value = data[eq + 1 : pos + length - 1].decode()
                rr = f"{q}.data.records[{r}]"
                f.leaf(rr + ".length", pos, sp - pos, str(length))
                f.leaf(rr + ".key", sp + 1, eq - sp - 1, key)
                f.leaf(rr + ".value", eq + 1, pos + length - 2 - eq, value)
                seen[key] = value
            f.leaf(q + ".data.records", x + 512, sizes[j], len(records))
        if run < k:
            # tarfile keeps the run's first header's records on the member
            assert all(seen.get(k) == str(v) for k, v in m.pax_headers.items()), (seen, m.pax_headers)
            if "size" in m.pax_headers:
                f.computed(f"$.members[{k - 1}].size_for_next", num(m.size))
    return f.f


def gzip_fields(data):
    f = Fields()
    flg = data[3]
    f.leaf("$.id", 0, 2, "1f8b")
    f.leaf("$.cm", 2, 1, num(data[2]))
    f.leaf("$.flg", 3, 1, num(flg))
    f.leaf("$.mtime", 4, 4, num(struct.unpack_from("<I", data, 4)[0]))
    f.leaf("$.xfl", 8, 1, num(data[8]))
    f.leaf("$.os", 9, 1, num(data[9]))
    at = 10
    if flg & 0x4:
        (xlen,) = struct.unpack_from("<H", data, at)
        f.leaf("$.extra.xlen", at, 2, num(xlen))
        k, s = at + 2, 0
        while k < at + 2 + xlen:
            (n,) = struct.unpack_from("<H", data, k + 2)
            f.leaf(f"$.extra.subfields[{s}].id", k, 2, data[k : k + 2].decode())
            f.leaf(f"$.extra.subfields[{s}].length", k + 2, 2, num(n))
            f.leaf(f"$.extra.subfields[{s}].data", k + 4, n, data[k + 4 : k + 4 + n].hex())
            k += 4 + n
            s += 1
        at += 2 + xlen
    if flg & 0x8:
        z = data.index(b"\0", at)
        f.leaf("$.name", at, z - at, data[at:z].decode("latin-1"))
        at = z + 1
    if flg & 0x10:
        z = data.index(b"\0", at)
        f.leaf("$.comment", at, z - at, data[at:z].decode("latin-1"))
        at = z + 1
    if flg & 0x2:
        crc16 = struct.unpack_from("<H", data, at)[0]
        assert crc16 == zlib.crc32(data[:at]) & 0xFFFF
        f.leaf("$.crc16", at, 2, num(crc16))
        at += 2
    end = len(data) - 8
    f.leaf("$.compressed_data", at, end - at, data[at:end].hex())
    crc, isize = struct.unpack_from("<II", data, end)
    # The trailer of the last member, which the file's last 8 bytes are
    last = gzip.decompress(data)
    tail = data.rindex(b"\x1f\x8b\x08")
    if tail:
        last = gzip.decompress(data[tail:])
    assert crc == zlib.crc32(last) and isize == len(last) & 0xFFFFFFFF
    f.leaf("$.crc32", end, 4, num(crc))
    f.leaf("$.isize", end + 4, 4, num(isize))
    return f.f


def png_fields(data):
    f = Fields()
    f.leaf("$.signature", 0, 8, data[:8].hex())
    at, k = 8, 0
    colour = data[25]
    while at < len(data):
        (n,) = struct.unpack_from(">I", data, at)
        kind = data[at + 4 : at + 8]
        body = data[at + 8 : at + 8 + n]
        (crc,) = struct.unpack_from(">I", data, at + 8 + n)
        assert crc == zlib.crc32(kind + body), kind
        p = f"$.chunks[{k}]"
        f.leaf(p, at, 12 + n, 4)
        f.leaf(p + ".length", at, 4, num(n))
        f.leaf(p + ".type", at + 4, 4, kind.decode())
        f.leaf(p + ".crc", at + 8 + n, 4, num(crc))
        d, b = p + ".data", at + 8
        if kind == b"IHDR":
            w, h, depth, ct, cm, fm, im = struct.unpack(">IIBBBBB", body)
            for name, off, size, v in [
                ("width", 0, 4, w), ("height", 4, 4, h), ("bit_depth", 8, 1, depth),
                ("colour_type", 9, 1, ct), ("compression_method", 10, 1, cm),
                ("filter_method", 11, 1, fm), ("interlace_method", 12, 1, im),
            ]:
                f.leaf(f"{d}.{name}", b + off, size, num(v))
        elif kind == b"PLTE":
            f.leaf(d + ".entries", b, n, n // 3)
            for e in range(n // 3):
                f.leaf(f"{d}.entries[{e}].green", b + 3 * e + 1, 1, num(body[3 * e + 1]))
        elif kind == b"tRNS":
            f.computed(d + ".colour_type", num(colour))
            if colour == 2:
                for j, name in enumerate(["red", "green", "blue"]):
                    f.leaf(f"{d}.{name}", b + 2 * j, 2, num(struct.unpack_from(">H", body, 2 * j)[0]))
            elif colour == 3:
                f.leaf(d + ".alpha", b, n, n)
                f.leaf(d + f".alpha[{n - 1}]", b + n - 1, 1, num(body[-1]))
        elif kind == b"gAMA":
            f.leaf(d + ".gamma", b, 4, num(struct.unpack(">I", body)[0]))
        elif kind == b"cHRM":
            f.leaf(d + ".blue_y", b + 28, 4, num(struct.unpack_from(">I", body, 28)[0]))
        elif kind == b"sRGB":
            f.leaf(d + ".rendering_intent", b, 1, num(body[0]))
        elif kind == b"iCCP":
            z = body.index(b"\0")
            f.leaf(d + ".profile_name", b, z, body[:z].decode("latin-1"))
            f.leaf(d + ".compressed_profile", b + z + 2, n - z - 2, body[z + 2 :].hex())
            zlib.decompress(body[z + 2 :])
        elif kind == b"tEXt":
            z = body.index(b"\0")
            f.leaf(d + ".keyword", b, z, body[:z].decode("latin-1"))
            f.leaf(d + ".text", b + z + 1, n - z - 1, body[z + 1 :].decode("latin-1"))
        elif kind == b"zTXt":
            z = body.index(b"\0")
            f.leaf(d + ".keyword", b, z, body[:z].decode("latin-1"))
            f.leaf(d + ".compression_method", b + z + 1, 1, num(body[z + 1]))
            f.leaf(d + ".compressed_text", b + z + 2, n - z - 2, body[z + 2 :].hex())
        elif kind == b"iTXt":
            z = body.index(b"\0")
            f.leaf(d + ".keyword", b, z, body[:z].decode("latin-1"))
            flag = body[z + 1]
            f.leaf(d + ".compression_flag", b + z + 1, 1, num(flag))
            l1 = body.index(b"\0", z + 3)
            f.leaf(d + ".language_tag", b + z + 3, l1 - z - 3, body[z + 3 : l1].decode())
            l2 = body.index(b"\0", l1 + 1)
            f.leaf(d + ".translated_keyword", b + l1 + 1, l2 - l1 - 1, body[l1 + 1 : l2].decode())
            rest = body[l2 + 1 :]
            if flag:
                f.leaf(d + ".compressed_text", b + l2 + 1, len(rest), rest.hex())
            else:
                f.leaf(d + ".text", b + l2 + 1, len(rest), rest.decode())
        elif kind == b"pHYs":
            x, y, u = struct.unpack(">IIB", body)
            f.leaf(d + ".pixels_per_unit_x", b, 4, num(x))
            f.leaf(d + ".unit", b + 8, 1, num(u))
        elif kind == b"tIME":
            f.leaf(d + ".year", b, 2, num(struct.unpack_from(">H", body)[0]))
            f.leaf(d + ".second", b + 6, 1, num(body[6]))
        elif kind == b"acTL":
            f.leaf(d + ".num_frames", b, 4, num(struct.unpack_from(">I", body)[0]))
        elif kind == b"fcTL":
            vals = struct.unpack(">IIIIIHHBB", body)
            f.leaf(d + ".sequence_number", b, 4, num(vals[0]))
            f.leaf(d + ".delay_den", b + 22, 2, num(vals[6]))
            f.leaf(d + ".dispose_op", b + 24, 1, num(vals[7]))
            f.leaf(d + ".blend_op", b + 25, 1, num(vals[8]))
        else:
            # Any other chunk: its data as bytes
            f.leaf(d, b, n, body.hex())
        at += 12 + n
        k += 1
    f.leaf("$.chunks", 8, len(data) - 8, k)
    return f.f


ORACLES = {"zip": zip_fields, "tar": tar_fields, "gzip": gzip_fields, "png": png_fields}

# A format the catalog knows and no description reads, and bytes it doesn't know
NO_VIEW = bytes.fromhex("377abcaf271c0004") + bytes(24)
UNKNOWN = b"Plain words, no format's signature in them.\n"


def no_errors():
    return {"tree": []}


def cases(samples):
    out = []
    for file in sorted(samples):
        kind = file.split("-")[0]
        fields = ORACLES[kind](samples[file])
        out.append(
            {
                "name": f"{file}: Detected reads it as {kind}",
                "in": {"in": {"file": file}},
                "out": {"fields": {"fields": fields}, "errors": no_errors(), "formatName": {"text": kind}},
            }
        )
        # Picked in Format: the same read (its first fields are enough to tell)
        some = dict(list(fields.items())[:12])
        out.append(
            {
                "name": f"{file}: Format {kind}",
                "params": {"format": kind},
                "in": {"in": {"file": file}},
                "out": {"fields": {"fields": some}, "errors": no_errors(), "formatName": {"text": kind}},
            }
        )
    out.append(
        {
            "name": "Detected: a 7z archive, which has no format view",
            "in": {"in": {"hex": NO_VIEW.hex()}},
            "error": {
                "key": "parse.format.read.errors.noView",
                "values": {"format": "7z archive"},
            },
        }
    )
    out.append(
        {
            "name": "Detected: nothing recognised",
            "in": {"in": {"hex": UNKNOWN.hex()}},
            "error": {"key": "parse.format.read.errors.notRecognised", "values": {}},
        }
    )
    # Cut short: what was read stays, and the error says where the read stopped
    png = samples["png-truecolour.png"]
    cut = png[:41]
    out.append(
        {
            "name": "png-truecolour.png cut after 41 bytes: IHDR read, the tRNS chunk's data cut",
            "params": {"format": "png"},
            "in": {"in": {"hex": cut.hex()}},
            "out": {
                "fields": {
                    "fields": {
                        "$.chunks[0].data.width": [16, 4, "1"],
                        "$.chunks[1].length": [33, 4, "6"],
                    }
                },
                "errors": {
                    "fields": {
                        "$": [0, 0, 1],
                        "$[0]": [41, 0, 1],
                        "$[0].message": [
                            None,
                            None,
                            "data (its size) at 0x29 needs 6 bytes; 0 left",
                        ],
                    }
                },
                "formatName": {"text": "png"},
            },
        }
    )
    return out


def vectors(samples):
    return {
        "source": "scripts/bitsmixer/format-read-oracle.py: samples made with Python's zipfile, "
        "tarfile and gzip, and by hand from RFC 1952 and the PNG specification with zlib; each "
        "field's offset and length from the formats' layouts, its value from Python's readers",
        "cases": cases(samples),
    }


def load_samples():
    out = {}
    for name in SAMPLES:
        with open(os.path.join(VECTORS, name), "rb") as f:
            out[name] = f.read()
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--large")
    a = ap.parse_args()
    if a.large:
        os.makedirs(a.large, exist_ok=True)
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w") as z:
            for k in range(20_000):
                z.writestr(zipfile.ZipInfo(f"dir{k // 1000:02d}/file{k:05d}.txt", WHEN), b"x" * 16)
        with open(os.path.join(a.large, "zip-20000.zip"), "wb") as f:
            f.write(b.getvalue())
        with tarfile.open(os.path.join(a.large, "tar-100mb.tar"), "w", format=tarfile.PAX_FORMAT) as t:
            block = bytes(range(256)) * 4096
            for k in range(100):
                i = tarfile.TarInfo(f"part{k:03d}.bin")
                i.size, i.mtime = len(block), WHEN_UNIX
                t.addfile(i, io.BytesIO(block))
        print(f"wrote zip-20000.zip and tar-100mb.tar in {a.large}")
        return 0
    if a.write:
        samples = {name: make() for name, make in SAMPLES.items()}
        for name, data in samples.items():
            with open(os.path.join(VECTORS, name), "wb") as f:
                f.write(data)
        with open(OUT, "w", encoding="utf-8", newline="\n") as f:
            json.dump(vectors(samples), f, ensure_ascii=False, indent=2)
            f.write("\n")
        n = sum(len(c.get("out", {}).get("fields", {}).get("fields", {})) for c in cases(samples))
        print(f"wrote {len(samples)} samples, {len(cases(samples))} cases, {n} fields")
        return 0
    if a.check:
        samples = load_samples()
        want = vectors(samples)
        with open(OUT, encoding="utf-8") as f:
            have = json.load(f)
        n = sum(len(c.get("out", {}).get("fields", {}).get("fields", {})) for c in want["cases"])
        if have != want:
            print(f"DIFFERENT: {os.path.relpath(OUT, REPO)} isn't what the oracle works out")
            return 1
        print(f"the same: {len(samples)} samples, {len(want['cases'])} cases, {n} fields")
        return 0
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
