#!/usr/bin/env python3
"""Read format's oracle (parse.format.read; ENGINE.md, "Read format").

Makes the samples, and works out what Read format must read in each: every field it checks, by its
path, with its offset and length in the input and its value. The values come from Python's own
readers (zipfile, tarfile, gzip, zlib) and the offsets from the formats' layouts as their specs
give them (APPNOTE 6.3.10, POSIX.1-2017 ustar and pax, RFC 1952, PNG Third Edition), never from
the descriptions in src-shared/formats/. The executables (PE, ELF, Mach-O) are read by small
readers here, written from Microsoft's "PE Format", the System V gABI with elf.h, and Apple's
loader.h, fat.h and cs_blobs.h. Their samples were built once with the platforms' own compilers
(BUILT below) and are committed; this script reads them, and makes pe-signed.dll from one.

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
    return tar_pax_chain(*(("x", records) for records in headers))


def tar_pax_chain(*headers):
    """Headers made by hand: ('x', records) and ('g', records) pax headers and ('L', name) GNU long
    names, then a member whose ustar size is 0 and whose 1000 bytes of data an 'x' header's size
    gives, one more member and the end"""
    pad = lambda n: b"\0" * ((512 - n % 512) % 512)
    out = b""
    for k, (kind, value) in enumerate(headers):
        if kind == "L":
            body = value.encode() + b"\0"
            h = tarfile.TarInfo("././@LongLink")
            h.type, h.size, h.mtime, h.mode = tarfile.GNUTYPE_LONGNAME, len(body), 0, 0o644
            out += h.tobuf(tarfile.GNU_FORMAT) + body + pad(len(body))
            continue
        rec = b"".join(pax_record(key, v) for key, v in value)
        x = tarfile.TarInfo(f"./PaxHeaders/big{k}.bin")
        x.type = tarfile.XHDTYPE if kind == "x" else tarfile.XGLTYPE
        x.size, x.mtime, x.mode = len(rec), WHEN_UNIX, 0o644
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
    # A GNU long name, then a global pax header, between an 'x' header's size and its member: the
    # size goes past each to the member
    "tar-pax-longname.tar": lambda: tar_pax_chain(("x", [("size", 1000)]), ("L", "long-name.bin")),
    "tar-pax-global.tar": lambda: tar_pax_chain(
        ("x", [("size", 1000)]), ("g", [("comment", "a global header")])
    ),
    "gzip-plain.gz": gzip_plain,
    "gzip-crafted.gz": gzip_crafted,
    "gzip-members.gz": gzip_members,
    "png-indexed.png": png_indexed,
    "png-truecolour.png": png_truecolour,
}


# Built with the platforms' compilers from small C programs: Visual Studio 18 for the PE DLLs (x86, x64, ARM64, ARM64EC, ARM64X; a C# library for
# the CLR header), gcc 13 and clang 18 on Ubuntu 24.04 for the ELF files, Apple clang, lipo and
# codesign on macOS 26 for the Mach-O files. Read from disk, never made again here.
BUILT = [
    "pe-x86.dll", "pe-x64.dll", "pe-arm64.dll", "pe-arm64ec.dll", "pe-arm64x.dll", "pe-clr.dll",
    "elf-x86_64-pie", "elf-x86_64-exec", "elf-x86_64.so", "elf-i386.o", "elf-aarch64.o",
    "elf-mips-be.o", "elf-ppc64-be.o",
    "macho-arm64", "macho-arm64.dylib", "macho-x86_64", "macho-fat", "macho-fat64.o",
    "macho-i386.o",
]


def built(name):
    with open(os.path.join(VECTORS, name), "rb") as f:
        return f.read()


SAMPLES["pe-signed.dll"] = lambda: pe_signed(built("pe-x64.dll"))


def armnt_packed(flag, length, ret, h, reg, r, l, c, adjust):
    """ARMv7's packed unwind word, lowest bits first"""
    return (flag | length << 2 | ret << 13 | h << 15 | reg << 16 | r << 19 | l << 20 | c << 21
            | adjust << 22)


def pe_armnt():
    """A PE32 for ARMv7 (machine 0x1c4) made by hand, as no installed toolchain builds one: the
    headers and one .pdata section, its exception directory's three entries an .xdata RVA, packed
    unwind data and a packed fragment"""
    pdata = struct.pack("<6I",
                        0x1001, 0x1100,
                        0x1041, armnt_packed(1, 0x20, 0, 1, 4, 0, 1, 1, 0x10),
                        0x1081, armnt_packed(2, 0x7FF, 3, 0, 7, 1, 0, 0, 0x3FF))
    dos = bytearray(64)
    dos[0:2] = b"MZ"
    struct.pack_into("<I", dos, 60, 64)
    coff = struct.pack("<HHIIIHH", 0x1C4, 1, 0, 0, 0, 224, 0x2102)
    opt = struct.pack("<HBBIIIIIIIIIHHHHHHIIIIHHIIIIII",
                      0x10B, 14, 50, 0, 0x200, 0, 0, 0x1000, 0x1000, 0x10000000, 0x1000, 0x200,
                      6, 2, 0, 0, 6, 2, 0, 0x2000, 0x200, 0, 2, 0x0140,
                      0x100000, 0x1000, 0x100000, 0x1000, 0, 16)
    dirs = bytearray(128)
    struct.pack_into("<II", dirs, 8 * 3, 0x1000, len(pdata))
    section = b".pdata" + bytes(2) + struct.pack("<IIIIIIHHI", len(pdata), 0x1000, 0x200, 0x200,
                                                  0, 0, 0, 0, 0x40000040)
    head = bytes(dos) + b"PE" + bytes(2) + coff + opt + bytes(dirs) + section
    assert len(opt) + len(dirs) == 224
    return head + bytes(0x200 - len(head)) + pdata + bytes(0x200 - len(pdata))


SAMPLES["pe-armnt.dll"] = pe_armnt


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
    # A pax header ('x' or 'g') or a GNU long name or link ('L', 'K') keeps its own size; an 'x'
    # header's last size record goes on past them to the next member, and in a run of 'x' headers
    # the first that has one wins (tarfile applies the run's headers to the member from the last to
    # the first)
    heads, sizes, at, pax_size = [], [], 0, None
    while at + 512 <= len(data) and data[at] != 0:
        heads.append(at)
        size = tar_number(data[at + 124 : at + 136])
        kind = data[at + 156 : at + 157]
        if pax_size is not None and kind not in (b"x", b"g", b"L", b"K"):
            size = pax_size
        sizes.append(size)
        if kind == b"x":
            own = None
            for pos, sp, length, key, eq in pax_records(data, at + 512, size):
                if key == "size":
                    own = int(data[eq + 1 : pos + length - 1])
            if pax_size is None:
                pax_size = own
        elif kind not in (b"g", b"L", b"K"):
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
        # first header's last); the 'g', 'L' and 'K' headers among them are passed over
        run = k
        while run > 0 and data[heads[run - 1] + 156] in b"xgLK":
            run -= 1
        seen = {}
        for j in range(k - 1, run - 1, -1):
            x = heads[j]
            if data[x + 156] != ord("x"):
                continue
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


# ---- executables: PE, ELF and Mach-O, read from their specs with struct ---------------------------
#
# Each reader walks the file as its spec lays it out and records every field it reads; an array's
# count is checked, and of its items the first two and the last. A large byte range (a section's
# data, a stub, the overlay) is checked by its offset and length.


def items(n):
    """The items of an array of n that a case checks"""
    return sorted({k for k in (0, 1, n - 1) if 0 <= k < n})


class Reader:
    """Reads integers at offsets in one byte order, recording each as a field"""

    def __init__(self, f, data, big=False):
        self.f, self.d, self.e = f, data, ">" if big else "<"

    def get(self, at, code):
        return struct.unpack_from(self.e + code, self.d, at)[0]

    def num(self, path, at, code):
        v = self.get(at, code)
        self.f.leaf(path, at, struct.calcsize(code), num(v))
        return v

    def seq(self, path, at, layout):
        """Fields one after another: [(name, code)]; returns their values and the end"""
        out = {}
        for name, code in layout:
            out[name] = self.num(f"{path}.{name}", at, code)
            at += struct.calcsize(code)
        return out, at

    def bits(self, path, at, code, fields):
        """An unsigned integer read as bit fields [(width, name or None)], from its lowest bit: the
        holder is the integer's bytes; a field's bytes are those holding its bits, a power of two"""
        w = struct.calcsize(code)
        v = self.get(at, code)
        self.f.range(path, at, w)
        shift, out = 0, {}
        for width, name in fields:
            if name:
                first, last = shift // 8, (shift + width - 1) // 8
                lo = w - 1 - last if self.e == ">" else first
                span = last - first + 1
                p = 1 if span <= 1 else 2 if span <= 2 else 4 if span <= 4 else 8
                lo = min(lo, w - p)
                out[name] = (v >> shift) & ((1 << width) - 1)
                self.f.leaf(f"{path}.{name}", at + lo, p, num(out[name]))
            shift += width
        return v, out


def zstr(data, at, limit=None):
    end = data.index(b"\0", at, len(data) if limit is None else at + limit)
    return data[at:end]


def text_or_window(data, at, size):
    """A zero-ended text in a window: up to its zero, else the whole window"""
    w = data[at : at + size]
    return w[: w.index(b"\0")] if b"\0" in w else w


# -- PE ("PE Format"; winnt.h) --

PE_DIRECTORIES = [
    "export", "import", "resource", "exception", "certificate", "base_relocation", "debug",
    "architecture", "global_ptr", "tls", "load_config", "bound_import", "iat", "delay_import",
    "clr_runtime_header", "reserved",
]


def pe_fields(d):
    f = Fields()
    r = Reader(f, d)
    f.leaf("$.dos_header.e_magic", 0, 2, d[:2].hex())
    names = ["e_cblp", "e_cp", "e_crlc", "e_cparhdr", "e_minalloc", "e_maxalloc", "e_ss", "e_sp",
             "e_csum", "e_ip", "e_cs", "e_lfarlc", "e_ovno"]
    r.seq("$.dos_header", 2, [(n, "H") for n in names])
    f.leaf("$.dos_header.e_res", 28, 8, 4)
    f.leaf("$.dos_header.e_res2", 40, 20, 10)
    lfanew = r.num("$.dos_header.e_lfanew", 60, "I")
    f.range("$.dos_header", 0, 64)
    if lfanew > 64:
        f.range("$.dos_stub", 64, lfanew - 64)
    assert d[lfanew : lfanew + 4] == b"PE\0\0"
    f.leaf("$.headers.signature", lfanew, 4, "50450000")
    fh, at = r.seq("$.headers.file_header", lfanew + 4, [
        ("machine", "H"), ("number_of_sections", "H"), ("time_date_stamp", "I"),
        ("pointer_to_symbol_table", "I"), ("number_of_symbols", "I"),
        ("size_of_optional_header", "H"), ("characteristics", "H")])
    opt_at, opt_size = at, fh["size_of_optional_header"]
    magic = r.get(opt_at, "H")
    is64 = magic == 0x20B
    p = "$.headers.optional_header"
    f.range(p, opt_at, opt_size)
    word = "Q" if is64 else "I"
    layout = [("magic", "H"), ("major_linker_version", "B"), ("minor_linker_version", "B"),
              ("size_of_code", "I"), ("size_of_initialized_data", "I"),
              ("size_of_uninitialized_data", "I"), ("address_of_entry_point", "I"),
              ("base_of_code", "I")]
    if not is64:
        layout.append(("base_of_data", "I"))
    layout += [("image_base", word), ("section_alignment", "I"), ("file_alignment", "I"),
               ("major_operating_system_version", "H"), ("minor_operating_system_version", "H"),
               ("major_image_version", "H"), ("minor_image_version", "H"),
               ("major_subsystem_version", "H"), ("minor_subsystem_version", "H"),
               ("win32_version_value", "I"), ("size_of_image", "I"), ("size_of_headers", "I"),
               ("checksum", "I"), ("subsystem", "H"), ("dll_characteristics", "H"),
               ("size_of_stack_reserve", word), ("size_of_stack_commit", word),
               ("size_of_heap_reserve", word), ("size_of_heap_commit", word),
               ("loader_flags", "I"), ("number_of_rva_and_sizes", "I")]
    oh, at = r.seq(p, opt_at, layout)
    dirs = {}
    opt_end = opt_at + opt_size
    f.range(p + ".directories", at, opt_end - at)
    for k, name in enumerate(PE_DIRECTORIES):
        if k < oh["number_of_rva_and_sizes"] and at + 8 <= opt_end:
            q = f"{p}.directories.{name}"
            f.range(q, at, 8)
            dirs[name] = (r.num(q + ".rva", at, "I"), r.num(q + ".size", at + 4, "I"))
            at += 8
    headers_size, image_base = oh["size_of_headers"], oh["image_base"]
    f.computed("$.is64", num(int(is64)))
    f.computed("$.headers_size", num(headers_size))
    f.computed("$.image_base", num(image_base))
    # The section table, and the map an RVA's offset is found through
    n = fh["number_of_sections"]
    sec_at = opt_end
    f.leaf("$.headers.sections", sec_at, 40 * n, n)
    f.range("$.headers", lfanew, 24 + opt_size + 40 * n)
    intervals, raw_end = [], 0
    for k in range(n):
        s = sec_at + 40 * k
        vsize, va, rsize, rptr = struct.unpack_from("<IIII", d, s + 8)
        raw_end = max(raw_end, rptr + rsize if rsize else 0)
        length = min(vsize, rsize) if vsize else rsize
        if length:
            intervals.append((va, va + length, rptr - va))
        if k not in items(n):
            continue
        q = f"$.headers.sections[{k}]"
        f.range(q, s, 40)
        name = text_or_window(d, s, 8)
        f.leaf(q + ".name", s, len(name), name.decode("ascii"))
        r.seq(q, s + 8, [("virtual_size", "I"), ("virtual_address", "I"),
                         ("size_of_raw_data", "I"), ("pointer_to_raw_data", "I"),
                         ("pointer_to_relocations", "I"), ("pointer_to_linenumbers", "I"),
                         ("number_of_relocations", "H"), ("number_of_linenumbers", "H")])
        r.bits(q + ".characteristics", s + 36, "I", [(20, "flags"), (4, "align"), (8, "memory")])
        if rsize:
            f.range(q + ".data", rptr, rsize)
        f.computed(q + ".raw_end_so_far", num(raw_end))

    def offset(rva):
        if rva < headers_size:
            return rva
        # Where intervals overlap, the one that starts last holds the address
        best = None
        for lo, hi, delta in intervals:
            if lo <= rva < hi and (best is None or lo > best[0]):
                best = (lo, delta)
        assert best is not None, hex(rva)
        return rva + best[1]

    def present(name):
        return name in dirs and dirs[name][1] != 0

    # Exports
    if present("export"):
        e = offset(dirs["export"][0])
        q = "$.exports"
        f.range(q, e, 40)
        ex, _ = r.seq(q, e, [("characteristics", "I"), ("time_date_stamp", "I"),
                             ("major_version", "H"), ("minor_version", "H"), ("name_rva", "I"),
                             ("ordinal_base", "I"), ("number_of_functions", "I"),
                             ("number_of_names", "I"), ("address_of_functions", "I"),
                             ("address_of_names", "I"), ("address_of_name_ordinals", "I")])
        nm = zstr(d, offset(ex["name_rva"]))
        f.leaf(q + ".name", offset(ex["name_rva"]), len(nm), nm.decode())
        nf, nn = ex["number_of_functions"], ex["number_of_names"]
        fa, na, oa = (offset(ex[k]) for k in ("address_of_functions", "address_of_names",
                                              "address_of_name_ordinals"))
        f.leaf(q + ".functions", fa, 4 * nf, nf)
        lo, size = dirs["export"]
        for k in items(nf):
            rva = r.num(f"{q}.functions[{k}].rva", fa + 4 * k, "I")
            if lo <= rva < lo + size:
                s = zstr(d, offset(rva))
                f.leaf(f"{q}.functions[{k}].forwarder", offset(rva), len(s), s.decode())
        f.leaf(q + ".names", na, 4 * nn, nn)
        for k in items(nn):
            rva = r.num(f"{q}.names[{k}].rva", na + 4 * k, "I")
            s = zstr(d, offset(rva))
            f.leaf(f"{q}.names[{k}].name", offset(rva), len(s), s.decode())
        f.leaf(q + ".name_ordinals", oa, 2 * nn, nn)
        for k in items(nn):
            r.num(f"{q}.name_ordinals[{k}]", oa + 2 * k, "H")

    def thunks(q, at):
        """An import lookup table, to its zero entry (included)"""
        w = 8 if is64 else 4
        rows = []
        while True:
            v = r.get(at + w * len(rows), "Q" if is64 else "I")
            rows.append(v)
            if v & 0x7FFFFFFF == 0 and v >> (w * 8 - 1) == 0:
                break
        f.leaf(q, at, w * len(rows), len(rows))
        for k in items(len(rows)):
            t = at + w * k
            fields = [(31, "hint_name_rva"), (32, None), (1, "by_ordinal")] if is64 else [
                (31, "hint_name_rva"), (1, "by_ordinal")]
            _, b = r.bits(f"{q}[{k}].value", t, "Q" if is64 else "I", fields)
            f.range(f"{q}[{k}]", t, w)
            if b["by_ordinal"]:
                f.computed(f"{q}[{k}].ordinal", num(b["hint_name_rva"] & 0xFFFF))
            elif b["hint_name_rva"]:
                h = offset(b["hint_name_rva"])
                r.num(f"{q}[{k}].hint_name.hint", h, "H")
                s = zstr(d, h + 2)
                f.leaf(f"{q}[{k}].hint_name.name", h + 2, len(s), s.decode())

    if present("import"):
        at = offset(dirs["import"][0])
        count = 0
        while True:
            ilt, _, _, name_rva, iat = struct.unpack_from("<IIIII", d, at + 20 * count)
            count += 1
            if name_rva == 0 and iat == 0:
                break
        f.leaf("$.imports", at, 20 * count, count)
        for k in items(count):
            q, a = f"$.imports[{k}]", at + 20 * k
            f.range(q, a, 20)
            im, _ = r.seq(q, a, [("original_first_thunk", "I"), ("time_date_stamp", "I"),
                                 ("forwarder_chain", "I"), ("name_rva", "I"), ("first_thunk", "I")])
            if im["name_rva"]:
                s = zstr(d, offset(im["name_rva"]))
                f.leaf(q + ".name", offset(im["name_rva"]), len(s), s.decode())
                thunks(q + ".functions", offset(im["original_first_thunk"] or im["first_thunk"]))
    if present("delay_import"):
        at = offset(dirs["delay_import"][0])
        count = 0
        while True:
            count += 1
            if struct.unpack_from("<I", d, at + 32 * (count - 1) + 4)[0] == 0:
                break
        f.leaf("$.delay_imports", at, 32 * count, count)
        for k in items(count):
            q, a = f"$.delay_imports[{k}]", at + 32 * k
            f.range(q, a, 32)
            di, _ = r.seq(q, a, [("attributes", "I"), ("dll_name_rva", "I"),
                                 ("module_handle_rva", "I"), ("import_address_table_rva", "I"),
                                 ("import_name_table_rva", "I"),
                                 ("bound_import_address_table_rva", "I"),
                                 ("unload_information_table_rva", "I"), ("time_date_stamp", "I")])
            if di["dll_name_rva"] and di["attributes"] & 1:
                s = zstr(d, offset(di["dll_name_rva"]))
                f.leaf(q + ".name", offset(di["dll_name_rva"]), len(s), s.decode())
            if di["import_name_table_rva"] and di["attributes"] & 1:
                thunks(q + ".functions", offset(di["import_name_table_rva"]))
    # Resources: the type, name and language directories
    if present("resource"):
        base = offset(dirs["resource"][0])
        f.computed("$.resource_base", num(base))

        def directory(q, at, level):
            named, ids = struct.unpack_from("<HH", d, at + 12)
            r.seq(q, at, [("characteristics", "I"), ("time_date_stamp", "I"),
                          ("major_version", "H"), ("minor_version", "H"),
                          ("number_of_named_entries", "H"), ("number_of_id_entries", "H")])
            n = named + ids
            f.leaf(q + ".entries", at + 16, 8 * n, n)
            for k in items(n):
                e, p2 = at + 16 + 8 * k, f"{q}.entries[{k}]"
                f.range(p2, e, 8)
                name, off = struct.unpack_from("<II", d, e)
                if level == 2:
                    r.num(p2 + ".language", e, "I")
                elif name >> 31:
                    r.bits(p2 + ".name", e, "I", [(31, "string_offset"), (1, "is_string")])
                    s = base + (name & 0x7FFFFFFF)
                    length = r.num(p2 + ".name_string.length", s, "H")
                    t = d[s + 2 : s + 2 + 2 * length].decode("utf-16-le")
                    f.leaf(p2 + ".name_string.text", s + 2, 2 * length, t)
                else:
                    r.bits(p2 + ".name", e, "I", [(31, "id"), (1, "is_string")])
                r.bits(p2 + ".offset", e + 4, "I", [(31, "offset"), (1, "is_directory")])
                target = base + (off & 0x7FFFFFFF)
                if off >> 31 and level < 2:
                    directory(p2 + ".directory", target, level + 1)
                elif not off >> 31 and level == 2:
                    de, _ = r.seq(p2 + ".data", target, [("data_rva", "I"), ("size", "I"),
                                                         ("code_page", "I"), ("reserved", "I")])
                    if de["size"]:
                        f.range(p2 + ".data.data", offset(de["data_rva"]), de["size"])

        directory("$.resources", base, 0)
    # The exception table, by the machine
    machine = fh["machine"]
    if present("exception"):
        at, size = offset(dirs["exception"][0]), dirs["exception"][1]
        f.range("$.exceptions", at, size)
        if machine in (0x8664, 0x200):
            runtime_x64(r, "$.exceptions.functions", at, size // 12)
        elif machine == 0xAA64:
            runtime_arm64(r, "$.exceptions.functions", at, size // 8)
        elif machine == 0x1C4:
            runtime_armnt(r, "$.exceptions.functions", at, size // 8)
    if present("certificate"):
        at, size = dirs["certificate"]
        k, a = 0, at
        rows = []
        while a < at + size:
            length = r.get(a, "I")
            rows.append((a, length))
            a += length + (8 - length % 8) % 8
        f.leaf("$.certificates", at, min(a, at + size) - at, len(rows))
        for k in items(len(rows)):
            a, length = rows[k]
            q = f"$.certificates[{k}]"
            r.seq(q, a, [("length", "I"), ("revision", "H"), ("certificate_type", "H")])
            f.range(q + ".certificate", a + 8, length - 8)
    if present("base_relocation"):
        at, size = offset(dirs["base_relocation"][0]), dirs["base_relocation"][1]
        blocks, a = [], at
        while a < at + size:
            blocks.append(a)
            a += r.get(a + 4, "I")
        f.leaf("$.base_relocations", at, size, len(blocks))
        for k in items(len(blocks)):
            q, a = f"$.base_relocations[{k}]", blocks[k]
            page, bsize = r.num(q + ".page_rva", a, "I"), r.num(q + ".block_size", a + 4, "I")
            m = (bsize - 8) // 2
            f.leaf(q + ".entries", a + 8, 2 * m, m)
            for j in items(m):
                r.bits(f"{q}.entries[{j}]", a + 8 + 2 * j, "H", [(12, "offset"), (4, "type")])
    if present("debug") and dirs["debug"][1] >= 28:
        at, n = offset(dirs["debug"][0]), dirs["debug"][1] // 28
        f.leaf("$.debug", at, 28 * n, n)
        for k in range(n):
            q, a = f"$.debug[{k}]", at + 28 * k
            de, _ = r.seq(q, a, [("characteristics", "I"), ("time_date_stamp", "I"),
                                 ("major_version", "H"), ("minor_version", "H"), ("type", "I"),
                                 ("size_of_data", "I"), ("address_of_raw_data", "I"),
                                 ("pointer_to_raw_data", "I")])
            ptr, size = de["pointer_to_raw_data"], de["size_of_data"]
            if not ptr or not size:
                continue
            f.range(q + ".data", ptr, size)
            if de["type"] == 2:
                sig = d[ptr : ptr + 4]
                f.leaf(q + ".data.signature", ptr, 4, sig.decode())
                if sig == b"RSDS":
                    g = q + ".data.info"
                    r.seq(g + ".guid", ptr + 4, [("data1", "I"), ("data2", "H"), ("data3", "H")])
                    f.leaf(g + ".guid.data4", ptr + 12, 8, d[ptr + 12 : ptr + 20].hex())
                    r.num(g + ".age", ptr + 20, "I")
                    path = text_or_window(d, ptr + 24, size - 24)
                    f.leaf(g + ".path", ptr + 24, len(path), path.decode())
            elif de["type"] == 12:
                r.seq(q + ".data", ptr, [("pre_vc11", "I"), ("c_and_cpp", "I"), ("gs", "I"),
                                         ("sdl", "I"), ("guard_n", "I")])
    if present("tls"):
        at = offset(dirs["tls"][0])
        q = "$.tls"
        t, a = r.seq(q, at, [("start_address_of_raw_data", word),
                             ("end_address_of_raw_data", word), ("address_of_index", word),
                             ("address_of_callbacks", word), ("size_of_zero_fill", "I")])
        r.bits(q + ".characteristics", a, "I", [(20, "reserved"), (4, "align"),
                                                 (8, "reserved_high")])
        if t["address_of_callbacks"]:
            c = offset(t["address_of_callbacks"] - image_base)
            w = struct.calcsize(word)
            rows = []
            while True:
                rows.append(r.get(c + w * len(rows), word))
                if rows[-1] == 0:
                    break
            f.leaf(q + ".callbacks", c, w * len(rows), len(rows))
            for k in items(len(rows)):
                r.num(f"{q}.callbacks[{k}]", c + w * k, word)
    chpe = None
    if present("load_config"):
        at = offset(dirs["load_config"][0])
        end = at + min(r.get(at, "I"), len(d) - at)
        q = "$.load_config"
        f.range(q, at, end - at)
        lc = {}
        r.num(q + ".size", at, "I")
        a = at + 4
        for name, code in load_config_layout(word):
            if code == "integrity":
                if a + 12 <= end:
                    r.seq(q + ".code_integrity", a, [("flags", "H"), ("catalog", "H"),
                                                     ("catalog_offset", "I"), ("reserved", "I")])
                    a += 12
                continue
            size = struct.calcsize(code)
            if a + size > end:
                break
            if name == "guard_flags":
                lc[name], _ = r.bits(q + ".guard_flags", a, "I", [(28, "flags"),
                                                                  (4, "function_table_stride")])
            else:
                lc[name] = r.num(f"{q}.{name}", a, code)
            a += size
        if machine in (0x8664, 0xAA64) and lc.get("chpe_metadata_pointer"):
            chpe = offset(lc["chpe_metadata_pointer"] - image_base)
    if chpe is not None:
        q = "$.chpe_metadata"
        names = ["version", "code_map", "code_map_count", "code_ranges_to_entry_points",
                 "redirection_metadata", "os_arm64x_dispatch_call_no_redirect",
                 "os_arm64x_dispatch_ret", "os_arm64x_dispatch_call", "os_arm64x_dispatch_icall",
                 "os_arm64x_dispatch_icall_cfg", "alternate_entry_point", "auxiliary_iat",
                 "code_ranges_to_entry_points_count", "redirection_metadata_count",
                 "get_x64_information_function_pointer", "set_x64_information_function_pointer",
                 "extra_rfe_table", "extra_rfe_table_size", "os_arm64x_dispatch_fptr",
                 "auxiliary_iat_copy"]
        if r.get(chpe, "I") >= 2:
            names += ["auxiliary_delayload_iat", "auxiliary_delayload_iat_copy",
                      "hybrid_image_info_bitfield"]
        m, _ = r.seq(q, chpe, [(n, "I") for n in names])
        if m["code_map"] and m["code_map_count"]:
            c, n = offset(m["code_map"]), m["code_map_count"]
            f.leaf(q + ".code_ranges", c, 8 * n, n)
            for k in items(n):
                p2 = f"{q}.code_ranges[{k}]"
                v, _ = r.bits(p2 + ".start_offset", c + 8 * k, "I", [(2, "kind"),
                                                                       (30, "start_high")])
                r.num(p2 + ".length", c + 8 * k + 4, "I")
                f.computed(p2 + ".start", num(v & 0xFFFFFFFC))
        if m["extra_rfe_table"]:
            c = offset(m["extra_rfe_table"])
            if machine == 0x8664:
                runtime_arm64(r, q + ".extra_rfe_entries", c, m["extra_rfe_table_size"] // 8)
            else:
                runtime_x64(r, q + ".extra_rfe_entries", c, m["extra_rfe_table_size"] // 12)
    # The real kind: the header's machine, and whether the ARM64EC metadata is there
    if machine == 0x8664:
        f.computed("$.architecture", "arm64ec" if chpe is not None else "amd64")
    elif machine == 0xAA64:
        f.computed("$.architecture", "arm64x" if chpe is not None else "arm64")
    if present("clr_runtime_header"):
        at = offset(dirs["clr_runtime_header"][0])
        q = "$.clr"
        _, a = r.seq(q, at, [("cb", "I"), ("major_runtime_version", "H"),
                             ("minor_runtime_version", "H")])
        for name in ["metadata", None, "resources", "strong_name_signature", "code_manager_table",
                     "vtable_fixups", "export_address_table_jumps", "managed_native_header"]:
            if name is None:
                r.seq(q, a, [("flags", "I"), ("entry_point_token", "I")])
                a += 8
                continue
            r.seq(f"{q}.{name}", a, [("rva", "I"), ("size", "I")])
            a += 8
    if n:
        overlay = max(raw_end, headers_size)
        f.computed("$.overlay_offset", num(overlay))
        if overlay < len(d):
            f.range("$.overlay", overlay, len(d) - overlay)
    return f.f


def runtime_x64(r, q, at, n):
    r.f.leaf(q, at, 12 * n, n)
    for k in items(n):
        r.seq(f"{q}[{k}]", at + 12 * k, [("begin_address", "I"), ("end_address", "I"),
                                          ("unwind_info_address", "I")])


def runtime_arm64(r, q, at, n):
    r.f.leaf(q, at, 8 * n, n)
    for k in items(n):
        a = at + 8 * k
        r.num(f"{q}[{k}].begin_address", a, "I")
        if r.get(a + 4, "I") & 3 == 0:
            r.num(f"{q}[{k}].unwind_info_address", a + 4, "I")
        else:
            r.bits(f"{q}[{k}].packed_unwind_data", a + 4, "I", [
                (2, "flag"), (11, "function_length"), (3, "reg_f"), (4, "reg_i"), (1, "h"),
                (2, "cr"), (9, "frame_size")])


def runtime_armnt(r, q, at, n):
    """ARMv7's entries ("ARM exception handling"): the same two words as ARM64's, the packed word
    split ARMv7's way"""
    r.f.leaf(q, at, 8 * n, n)
    for k in items(n):
        a = at + 8 * k
        r.num(f"{q}[{k}].begin_address", a, "I")
        if r.get(a + 4, "I") & 3 == 0:
            r.num(f"{q}[{k}].unwind_info_address", a + 4, "I")
        else:
            r.bits(f"{q}[{k}].packed_unwind_data", a + 4, "I", [
                (2, "flag"), (11, "function_length"), (2, "ret"), (1, "h"), (3, "reg"), (1, "r"),
                (1, "l"), (1, "c"), (10, "stack_adjust")])


def load_config_layout(word):
    """IMAGE_LOAD_CONFIG_DIRECTORY32/64 after its Size"""
    w = word
    return [
        ("time_date_stamp", "I"), ("major_version", "H"), ("minor_version", "H"),
        ("global_flags_clear", "I"), ("global_flags_set", "I"),
        ("critical_section_default_timeout", "I"), ("decommit_free_block_threshold", w),
        ("decommit_total_free_threshold", w), ("lock_prefix_table", w),
        ("maximum_allocation_size", w), ("virtual_memory_threshold", w),
    ] + ([("process_affinity_mask", w), ("process_heap_flags", "I")] if w == "Q" else
         [("process_heap_flags", "I"), ("process_affinity_mask", w)]) + [
        ("csd_version", "H"), ("dependent_load_flags", "H"), ("edit_list", w),
        ("security_cookie", w), ("se_handler_table", w), ("se_handler_count", w),
        ("guard_cf_check_function_pointer", w), ("guard_cf_dispatch_function_pointer", w),
        ("guard_cf_function_table", w), ("guard_cf_function_count", w), ("guard_flags", "I"),
        ("code_integrity", "integrity"), ("guard_address_taken_iat_entry_table", w),
        ("guard_address_taken_iat_entry_count", w), ("guard_long_jump_target_table", w),
        ("guard_long_jump_target_count", w), ("dynamic_value_reloc_table", w),
        ("chpe_metadata_pointer", w), ("guard_rf_failure_routine", w),
        ("guard_rf_failure_routine_function_pointer", w),
        ("dynamic_value_reloc_table_offset", "I"), ("dynamic_value_reloc_table_section", "H"),
        ("reserved2", "H"), ("guard_rf_verify_stack_pointer_function_pointer", w),
        ("hot_patch_table_offset", "I"), ("reserved3", "I"),
        ("enclave_configuration_pointer", w), ("volatile_metadata_pointer", w),
        ("guard_eh_continuation_table", w), ("guard_eh_continuation_count", w),
        ("guard_xfg_check_function_pointer", w), ("guard_xfg_dispatch_function_pointer", w),
        ("guard_xfg_table_dispatch_function_pointer", w),
        ("cast_guard_os_determined_failure_mode", w), ("guard_memcpy_function_pointer", w),
        ("uma_function_pointers", w),
    ]


def pe_signed(x64):
    """The x64 sample with an attribute certificate table appended (a WIN_CERTIFICATE whose data
    isn't a real signature: the layout is what's read) and 16 bytes of overlay after it"""
    d = bytearray(x64)
    lfanew = struct.unpack_from("<I", d, 60)[0]
    opt = lfanew + 24
    assert struct.unpack_from("<H", d, opt)[0] == 0x20B
    cert = struct.pack("<IHH", 8 + 21, 0x200, 2) + b"not a PKCS#7 signature"[:21]
    cert += bytes((8 - len(cert) % 8) % 8)
    while len(d) % 8:
        d.append(0)
    at = len(d)
    # Data directory 4 (the certificate table) holds a file offset and a size
    struct.pack_into("<II", d, opt + 112 + 8 * 4, at, len(cert))
    return bytes(d) + cert + b"overlay bytes!!!"


# -- ELF (System V gABI; elf.h) --


def elf_fields(d):
    f = Fields()
    assert d[:4] == b"\x7fELF"
    cls, data = d[4], d[5]
    big, is64 = data == 2, cls == 2
    r = Reader(f, d, big)
    f.leaf("$.e_ident.magic", 0, 4, "7f454c46")
    r.seq("$.e_ident", 4, [("class", "B"), ("data", "B"), ("version", "B"), ("osabi", "B"),
                           ("abiversion", "B")])
    w = "Q" if is64 else "I"
    q = "$.header"
    h, _ = r.seq(q, 16, [("e_type", "H"), ("e_machine", "H"), ("e_version", "I"),
                         ("e_entry", w), ("e_phoff", w), ("e_shoff", w), ("e_flags", "I"),
                         ("e_ehsize", "H"), ("e_phentsize", "H"), ("e_phnum", "H"),
                         ("e_shentsize", "H"), ("e_shnum", "H"), ("e_shstrndx", "H")])
    shoff, shentsize = h["e_shoff"], h["e_shentsize"]

    def shdr(i):
        a = shoff + i * shentsize
        if is64:
            return dict(zip(["name", "type", "flags", "addr", "offset", "size", "link", "info",
                             "addralign", "entsize"], r_unpack(r, a, "IIQQQQIIQQ")))
        return dict(zip(["name", "type", "flags", "addr", "offset", "size", "link", "info",
                         "addralign", "entsize"], r_unpack(r, a, "IIIIIIIIII")))

    count = h["e_shnum"] or (shdr(0)["size"] if shoff else 0)
    f.computed(q + ".section_count", num(count))
    names_at = None
    if shoff and h["e_shstrndx"]:
        idx = h["e_shstrndx"] if h["e_shstrndx"] != 0xFFFF else shdr(0)["link"]
        names_at = shdr(idx)["offset"]
        f.computed(q + ".section_names", num(names_at))
    if h["e_phoff"] and h["e_phnum"]:
        n, size = h["e_phnum"], 56 if is64 else 32
        f.leaf(q + ".program_headers", h["e_phoff"], n * size, n)
        for k in range(n):
            p, a = f"{q}.program_headers[{k}]", h["e_phoff"] + k * size
            if is64:
                ph, _ = r.seq(p, a, [("p_type", "I"), ("p_flags", "I"), ("p_offset", "Q"),
                                     ("p_vaddr", "Q"), ("p_paddr", "Q"), ("p_filesz", "Q"),
                                     ("p_memsz", "Q"), ("p_align", "Q")])
            else:
                ph, _ = r.seq(p, a, [("p_type", "I"), ("p_offset", "I"), ("p_vaddr", "I"),
                                     ("p_paddr", "I"), ("p_filesz", "I"), ("p_memsz", "I"),
                                     ("p_flags", "I"), ("p_align", "I")])
            if ph["p_type"] == 3:
                s = text_or_window(d, ph["p_offset"], ph["p_filesz"])
                f.leaf(p + ".interpreter", ph["p_offset"], len(s), s.decode())
    if not shoff or not count:
        return f.f
    size = 64 if is64 else 40
    f.leaf(q + ".section_headers", shoff, count * size, count)
    for k in range(count):
        s = shdr(k)
        p, a = f"{q}.section_headers[{k}]", shoff + k * size
        f.range(p, a, size)
        layout = [("sh_name", "I"), ("sh_type", "I"), ("sh_flags", w), ("sh_addr", w),
                  ("sh_offset", w), ("sh_size", w), ("sh_link", "I"), ("sh_info", "I"),
                  ("sh_addralign", w), ("sh_entsize", w)]
        r.seq(p, a, layout)
        if names_at is not None:
            nm = zstr(d, names_at + s["name"])
            f.leaf(p + ".name", names_at + s["name"], len(nm), nm.decode())
        t = s["type"]
        if t in (0, 8) or not s["size"]:
            continue
        # A struct read in a window spans what it read: the dynamic section to its DT_NULL
        c, at, n = p + ".contents", s["offset"], s["size"]
        if t != 6:
            f.range(c, at, n)
        strings = shdr(s["link"])["offset"] if t in (2, 11, 6) else None
        if t in (2, 11):
            es = 24 if is64 else 16
            m = n // es
            f.leaf(c + ".symbols", at, m * es, m)
            for j in items(m):
                y, e = f"{c}.symbols[{j}]", at + j * es
                if is64:
                    sym, _ = r.seq(y, e, [("st_name", "I")])
                    info, other = e + 4, e + 5
                    r.num(y + ".st_shndx", e + 6, "H")
                    r.num(y + ".st_value", e + 8, "Q")
                    r.num(y + ".st_size", e + 16, "Q")
                else:
                    sym, _ = r.seq(y, e, [("st_name", "I"), ("st_value", "I"), ("st_size", "I")])
                    info, other = e + 12, e + 13
                    r.num(y + ".st_shndx", e + 14, "H")
                r.bits(y + ".st_info", info, "B", [(4, "type"), (4, "bind")])
                r.bits(y + ".st_other", other, "B", [(2, "visibility"), (6, "other")])
                if sym["st_name"]:
                    nm = zstr(d, strings + sym["st_name"])
                    f.leaf(y + ".name", strings + sym["st_name"], len(nm), nm.decode())
        elif t == 6:
            es = 16 if is64 else 8
            rows = 0
            while True:
                rows += 1
                if r.get(at + (rows - 1) * es, "q" if is64 else "i") == 0:
                    break
            f.range(c, at, rows * es)
            f.leaf(c + ".entries", at, rows * es, rows)
            for j in range(rows):
                y, e = f"{c}.entries[{j}]", at + j * es
                tag = r.num(y + ".d_tag", e, "q" if is64 else "i")
                val = r.num(y + ".d_val", e + es // 2, w)
                if tag in (1, 14, 15, 29):
                    nm = zstr(d, strings + val)
                    f.leaf(y + ".name", strings + val, len(nm), nm.decode())
        elif t in (4, 9):
            es = (24 if t == 4 else 16) if is64 else (12 if t == 4 else 8)
            m = n // es
            f.leaf(c + ".entries", at, m * es, m)
            for j in items(m):
                y, e = f"{c}.entries[{j}]", at + j * es
                r.num(y + ".r_offset", e, w)
                if is64:
                    r.bits(y + ".r_info", e + 8, "Q", [(32, "type"), (32, "symbol")])
                else:
                    r.bits(y + ".r_info", e + 4, "I", [(8, "type"), (24, "symbol")])
                if t == 4:
                    r.num(y + ".r_addend", e + es - (8 if is64 else 4), "q" if is64 else "i")
        elif t == 7:
            align = 8 if s["addralign"] == 8 else 4
            e, j = at, 0
            while e < at + n:
                y = f"{c}.notes[{j}]"
                namesz, descsz = r.num(y + ".namesz", e, "I"), r.num(y + ".descsz", e + 4, "I")
                r.num(y + ".type", e + 8, "I")
                name = text_or_window(d, e + 12, namesz)
                if namesz:
                    f.leaf(y + ".name", e + 12, len(name), name.decode())
                desc = e + 12 + namesz + (align - (12 + namesz) % align) % align
                f.leaf(y + ".desc", desc, descsz, d[desc : desc + descsz].hex())
                e = desc + descsz + (align - descsz % align) % align
                j += 1
            f.leaf(c + ".notes", at, n, j)
    return f.f


def r_unpack(r, at, codes):
    return struct.unpack_from(r.e + codes, r.d, at)


# -- Mach-O (loader.h, fat.h, nlist.h; cs_blobs.h) --

DYLIB_COMMANDS = {0xC, 0xD, 0x80000018, 0x8000001F, 0x20, 0x80000023}
STRING_COMMANDS = {0xE, 0xF, 0x27, 0x8000001C, 0x12, 0x13, 0x14, 0x15, 0x39}
LINKEDIT_COMMANDS = {0x1D, 0x1E, 0x26, 0x29, 0x2B, 0x2E, 0x80000033, 0x80000034, 0x36, 0x37, 0x38}


def macho_fields(d):
    f = Fields()
    magic = struct.unpack_from(">I", d, 0)[0]
    if magic in (0xCAFEBABE, 0xCAFEBABF):
        r = Reader(f, d, big=True)
        wide = magic == 0xCAFEBABF
        r.num("$.fat.magic", 0, "I")
        n = r.num("$.fat.nfat_arch", 4, "I")
        size = 32 if wide else 20
        f.leaf("$.fat.archs", 8, n * size, n)
        for k in range(n):
            p, a = f"$.fat.archs[{k}]", 8 + k * size
            cpu = r.num(p + ".cputype", a, "i")
            r.bits(p + ".cpusubtype", a + 4, "I", [(24, "subtype"), (8, "capabilities")])
            if wide:
                arch, _ = r.seq(p, a + 8, [("offset", "Q"), ("size", "Q"), ("align", "I"),
                                           ("reserved", "I")])
            else:
                arch, _ = r.seq(p, a + 8, [("offset", "I"), ("size", "I"), ("align", "I")])
            macho_image(f, d, p + ".macho", arch["offset"], arch["size"])
    else:
        macho_image(f, d, "$.macho", 0, len(d))
    return f.f


def macho_image(f, d, p, base, length):
    big = d[base] == 0xFE
    r = Reader(f, d, big)
    f.computed(p + ".base", num(base))
    magic = r.num(p + ".magic", base, "I")
    is64 = magic == 0xFEEDFACF
    r.num(p + ".cputype", base + 4, "i")
    r.bits(p + ".cpusubtype", base + 8, "I", [(24, "subtype"), (8, "capabilities")])
    h, at = r.seq(p, base + 12, [("filetype", "I"), ("ncmds", "I"), ("sizeofcmds", "I"),
                                 ("flags", "I")])
    if is64:
        r.num(p + ".reserved", at, "I")
        at += 4
    # The image's struct spans its header and commands: what the commands name is read at offsets
    f.range(p, base, at - base + h["sizeofcmds"])
    f.leaf(p + ".commands", at, h["sizeofcmds"], h["ncmds"])
    cmds = {}
    text_vmaddr = None
    for k in range(h["ncmds"]):
        q = f"{p}.commands[{k}]"
        cmd, size = r.get(at, "I"), r.get(at + 4, "I")
        cmds.setdefault(cmd, at)
        f.range(q, at, size)
        r.num(q + ".cmd", at, "I")
        r.num(q + ".cmdsize", at + 4, "I")
        b, body = q + ".body", at + 8
        if cmd in (0x1, 0x19):
            wide = cmd == 0x19
            w = "Q" if wide else "I"
            seg = text_or_window(d, body, 16)
            f.leaf(b + ".segname", body, len(seg), seg.decode())
            sg, a = r.seq(b, body + 16, [("vmaddr", w), ("vmsize", w), ("fileoff", w),
                                         ("filesize", w), ("maxprot", "I"), ("initprot", "I"),
                                         ("nsects", "I"), ("flags", "I")])
            if seg == b"__TEXT" and text_vmaddr is None:
                text_vmaddr = sg["vmaddr"]
            ssize = 80 if wide else 68
            f.leaf(b + ".sections", a, sg["nsects"] * ssize, sg["nsects"])
            for j in items(sg["nsects"]):
                s, e = f"{b}.sections[{j}]", a + j * ssize
                for name, off in (("sectname", 0), ("segname", 16)):
                    t = text_or_window(d, e + off, 16)
                    f.leaf(f"{s}.{name}", e + off, len(t), t.decode())
                sc, e2 = r.seq(s, e + 32, [("addr", w), ("size", w), ("offset", "I"),
                                           ("align", "I"), ("reloff", "I"), ("nreloc", "I")])
                _, fl = r.bits(s + ".flags", e2, "I", [(8, "type"), (16, "attributes"),
                                                        (8, "user_attributes")])
                r.seq(s, e2 + 4, [("reserved1", "I"), ("reserved2", "I")] +
                      ([("reserved3", "I")] if wide else []))
                if sc["offset"] and sc["size"] and fl["type"] not in (0x1, 0xC, 0x12):
                    f.range(s + ".data", base + sc["offset"], sc["size"])
        elif cmd == 0x2:
            r.seq(b, body, [("symoff", "I"), ("nsyms", "I"), ("stroff", "I"), ("strsize", "I")])
        elif cmd == 0xB:
            r.seq(b, body, [(n, "I") for n in [
                "ilocalsym", "nlocalsym", "iextdefsym", "nextdefsym", "iundefsym", "nundefsym",
                "tocoff", "ntoc", "modtaboff", "nmodtab", "extrefsymoff", "nextrefsyms",
                "indirectsymoff", "nindirectsyms", "extreloff", "nextrel", "locreloff", "nlocrel"]])
        elif cmd in DYLIB_COMMANDS:
            off = r.num(b + ".name_offset", body, "I")
            r.num(b + ".timestamp", body + 4, "I")
            for name, a in (("current_version", body + 8), ("compatibility_version", body + 12)):
                r.bits(f"{b}.{name}", a, "I", [(8, "patch"), (8, "minor"), (16, "major")])
            s = text_or_window(d, at + off, size - off)
            f.leaf(b + ".name", at + off, len(s), s.decode())
        elif cmd in STRING_COMMANDS:
            off = r.num(b + ".name_offset", body, "I")
            s = text_or_window(d, at + off, size - off)
            f.leaf(b + ".name", at + off, len(s), s.decode())
        elif cmd == 0x1B:
            f.leaf(b + ".uuid", body, 16, d[body : body + 16].hex())
        elif cmd in LINKEDIT_COMMANDS:
            ld, _ = r.seq(b, body, [("dataoff", "I"), ("datasize", "I")])
            if ld["datasize"]:
                f.range(b + ".data", base + ld["dataoff"], ld["datasize"])
        elif cmd == 0x80000028:
            r.seq(b, body, [("entryoff", "Q"), ("stacksize", "Q")])
        elif cmd == 0x32:
            r.num(b + ".platform", body, "I")
            for name, a in (("minos", body + 4), ("sdk", body + 8)):
                r.bits(f"{b}.{name}", a, "I", [(8, "patch"), (8, "minor"), (16, "major")])
            n = r.num(b + ".ntools", body + 12, "I")
            f.leaf(b + ".tools", body + 16, 8 * n, n)
            for j in range(n):
                r.num(f"{b}.tools[{j}].tool", body + 16 + 8 * j, "I")
                r.bits(f"{b}.tools[{j}].version", body + 20 + 8 * j, "I",
                       [(8, "patch"), (8, "minor"), (16, "major")])
        elif cmd == 0x2A:
            r.bits(b + ".version", body, "Q", [(10, "e"), (10, "d"), (10, "c"), (10, "b"),
                                                (24, "a")])
        elif cmd in (0x22, 0x80000022):
            di, _ = r.seq(b, body, [(n, "I") for n in [
                "rebase_off", "rebase_size", "bind_off", "bind_size", "weak_bind_off",
                "weak_bind_size", "lazy_bind_off", "lazy_bind_size", "export_off", "export_size"]])
            for name in ("rebase", "bind", "weak_bind", "lazy_bind", "export"):
                if di[name + "_size"]:
                    f.range(f"{b}.{name}", base + di[name + "_off"], di[name + "_size"])
        elif cmd not in (0x21, 0x2C, 0x2D, 0x31, 0x80000035, 0x24, 0x25, 0x2F, 0x30):
            # Any other command: its body as bytes
            f.leaf(b, body, size - 8, d[body : at + size].hex())
        at += size
    if text_vmaddr is not None:
        f.computed(p + ".text_vmaddr", num(text_vmaddr))
    if 0x2 in cmds:
        symoff, nsyms, stroff = (r.get(cmds[0x2] + 8 + o, "I") for o in (0, 4, 8))
        f.computed(p + ".string_table", num(base + stroff))
        es = 16 if is64 else 12
        if nsyms:
            f.leaf(p + ".symbols", base + symoff, nsyms * es, nsyms)
        for j in items(nsyms):
            y, e = f"{p}.symbols[{j}]", base + symoff + j * es
            strx = r.num(y + ".n_strx", e, "I")
            r.bits(y + ".n_type", e + 4, "B", [(1, "ext"), (3, "type"), (1, "pext"), (3, "stab")])
            r.num(y + ".n_sect", e + 5, "B")
            r.num(y + ".n_desc", e + 6, "H")
            r.num(y + ".n_value", e + 8, "Q" if is64 else "I")
            if strx:
                s = zstr(d, base + stroff + strx)
                f.leaf(y + ".name", base + stroff + strx, len(s), s.decode())
    if 0x26 in cmds:
        off, size = r.get(cmds[0x26] + 8, "I"), r.get(cmds[0x26] + 12, "I")
        q, a, address = p + ".function_starts", base + off, text_vmaddr
        f.range(q, a, size)
        rows = []
        while True:
            v, shift, start = 0, 0, a
            while True:
                byte = d[a]
                a += 1
                v |= (byte & 0x7F) << shift
                shift += 7
                if not byte & 0x80:
                    break
            rows.append((start, a - start, v))
            if v == 0:
                break
        f.leaf(q + ".starts", base + off, a - base - off, len(rows))
        for j, (start, n, v) in enumerate(rows):
            f.leaf(f"{q}.starts[{j}].delta", start, n, num(v))
            if v:
                address += v
                f.computed(f"{q}.starts[{j}].address", num(address))
    if 0x1D in cmds:
        macho_signature(f, d, p + ".code_signature", base + r.get(cmds[0x1D] + 8, "I"))


def macho_signature(f, d, q, at):
    """The SuperBlob (cs_blobs.h), big-endian whatever the image's byte order"""
    r = Reader(f, d, big=True)
    _, count = r.num(q + ".magic", at, "I"), None
    r.num(q + ".length", at + 4, "I")
    count = r.num(q + ".count", at + 8, "I")
    f.leaf(q + ".index", at + 12, 8 * count, count)
    for k in range(count):
        p, e = f"{q}.index[{k}]", at + 12 + 8 * k
        kind = r.num(p + ".type", e, "I")
        off = r.num(p + ".offset", e + 4, "I")
        b = at + off
        magic, length = struct.unpack_from(">II", d, b)
        if magic != 0xFADE0C02:
            f.range(p + ".blob", b, min(length, len(d) - b))
            r.seq(p + ".blob", b, [("magic", "I"), ("length", "I")])
            continue
        cd, a = r.seq(p + ".blob", b, [
            ("magic", "I"), ("length", "I"), ("version", "I"), ("flags", "I"),
            ("hash_offset", "I"), ("ident_offset", "I"), ("n_special_slots", "I"),
            ("n_code_slots", "I"), ("code_limit", "I"), ("hash_size", "B"), ("hash_type", "B"),
            ("platform", "B"), ("page_size", "B"), ("spare2", "I")])
        v = cd["version"]
        more = []
        if v >= 0x20100:
            more.append(("scatter_offset", "I"))
        if v >= 0x20200:
            more.append(("team_offset", "I"))
        if v >= 0x20300:
            more += [("spare3", "I"), ("code_limit_64", "Q")]
        if v >= 0x20400:
            more += [("exec_seg_base", "Q"), ("exec_seg_limit", "Q"), ("exec_seg_flags", "Q")]
        extra, end = r.seq(p + ".blob", a, more)
        cd.update(extra)
        # The CodeDirectory's struct spans its header; the identifier and hashes are at offsets
        f.range(p + ".blob", b, end - b)
        s = zstr(d, b + cd["ident_offset"])
        f.leaf(p + ".blob.identifier", b + cd["ident_offset"], len(s), s.decode())
        if cd.get("team_offset"):
            s = zstr(d, b + cd["team_offset"])
            f.leaf(p + ".blob.team_id", b + cd["team_offset"], len(s), s.decode())
        hs, ns, nc = cd["hash_size"], cd["n_special_slots"], cd["n_code_slots"]
        h = b + cd["hash_offset"]
        if ns:
            f.leaf(p + ".blob.special_slots", h - ns * hs, ns * hs, ns)
        if nc:
            f.leaf(p + ".blob.code_slots", h, nc * hs, nc)
            for j in items(nc):
                f.leaf(f"{p}.blob.code_slots[{j}]", h + j * hs, hs, d[h + j * hs : h + (j + 1) * hs].hex())


ORACLES = {
    "zip": zip_fields, "tar": tar_fields, "gzip": gzip_fields, "png": png_fields,
    "pe": pe_fields, "elf": elf_fields, "macho": macho_fields,
}

# A format the catalog knows and no description reads, and bytes it doesn't know
NO_VIEW = bytes.fromhex("377abcaf271c0004") + bytes(24)
# A Java class (JVMS 4.1): CAFEBABE as a fat Mach-O's, then version 52.0 and a constant pool of 3
# whose first entry is a UTF-8 tag. The catalog tells it from a fat Mach-O, and no description
# reads it
JAVA_CLASS = bytes.fromhex("cafebabe00000034000301000141") + bytes(18)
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
            "name": "Detected: a Java class, CAFEBABE as a fat Mach-O's, has no format view",
            "in": {"in": {"hex": JAVA_CLASS.hex()}},
            "error": {
                "key": "parse.format.read.errors.noView",
                "values": {"format": "Java class"},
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
        "field's offset and length from the formats' layouts, its value from Python's readers; "
        "PE, ELF and Mach-O files built with the platforms' compilers, read by readers written "
        "from their specs",
        "cases": cases(samples),
    }


def load_samples():
    return {name: built(name) for name in list(SAMPLES) + BUILT}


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
        samples.update({name: built(name) for name in BUILT})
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
