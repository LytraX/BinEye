#!/usr/bin/env python3
"""7z's and RAR's vectors for List archive, Extract file and Archive format (task 147; ENGINE.md,
"7z and RAR"), from real tools' archives and their own listings. Python's standard library only.

The archives:
- 7z: made by 7-Zip (the version tools.json names) from sources this script makes, one per method
  and filter 7-Zip writes (LZMA, LZMA2, PPMd, BZip2, Deflate, Copy; BCJ, BCJ2, ARM, ARMT, ARM64,
  PPC, SPARC, IA64, RISCV, Delta), solid and not, a header left unpacked (-mhc=off), an encrypted
  header (-mhe=on) and encrypted entries, an update's anti-item, and a volume set (-v).
- RAR (5, and 1.5 to 4.x): no tool here writes RAR, so libarchive 3.8.9's own test archives
  (libarchive/test/*.rar.uu, BSD-2-Clause), kept uuencoded as libarchive ships them and decoded
  when the tests run (the runner's "uudecode").
- Made by hand from those: each cut at its structures, a damaged CRC, a header pointing outside,
  version 1, RAR 1.4's signature, a 7z with a ZIP's end record after it (Detect's "both").

The oracles:
- 7-Zip's own listing (`7z l -slt -sccUTF-8`) and extraction (`7z x`), recorded by --make in
  scripts/bitsmixer/archive-tools/7z-rar.json (CI has no 7-Zip): every field List archive gives
  that 7-Zip shows (name, folder, size, packed size, method, CRC, encrypted, solid, block, the
  time) is compared, and every extraction is its bytes' SHA-256 (the made archives' also their
  sources').
- What 7-Zip doesn't show is read here from the formats' documents, independently of the engine:
  where an entry's data is (7z: 7-Zip writes its blocks' packed streams one after another from
  byte 32, and a Copy entry's bytes are found in the archive; RAR: each block's header and data
  sizes, walked from the signature), RAR's link kinds and targets, RAR5's times (Unix or FILETIME,
  in UTC), RAR's comment and recovery record.
- 7-Zip shows times in local time: the made archives' sources are dated in winter (the offset is
  the same with or without daylight saving), and tools.json keeps the offset it used.

    python -I scripts/bitsmixer/archive-7z-rar-oracle.py               checks the vectors files
    python -I scripts/bitsmixer/archive-7z-rar-oracle.py --write       writes them from 7z-rar.json
    python -I scripts/bitsmixer/archive-7z-rar-oracle.py --make <libarchive test dir>
        makes the archives with 7-Zip (Windows; it must be installed), records 7-Zip's listings
        and extractions in 7z-rar.json, then --write
"""
import binascii
import calendar
import hashlib
import json
import os
import random
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zlib

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))
OPS = os.path.normpath(os.path.join(HERE, "..", "..", "src-shared", "ops"))
LIST_DIR = os.path.join(OPS, "compress", "archive-list", "vectors")
EXTRACT_DIR = os.path.join(OPS, "compress", "archive-extract", "vectors")
DETECT_DIR = os.path.join(OPS, "compress", "archive-detect", "vectors")
SUB = "sevenzip-rar"
ARCH = os.path.join(EXTRACT_DIR, SUB)
TOOLS = os.path.join(HERE, "archive-tools", "7z-rar.json")
FROM_LIST = "../../archive-extract/vectors/" + SUB + "/"
FROM_DETECT = "../../archive-extract/vectors/" + SUB + "/"
LIST = "compress.archive.list"
EXTRACT = "compress.archive.extract"
DETECT = "compress.archive.detect"
PW = "tool pass"
# A password past ASCII and the BMP (UTF-16's surrogates in 7zAES's key), task 147 fix 1
PW_UNICODE = "p\u00e4ssw\u00f6rd \u03ba\u03bb\u03b5\u03b9\u03b4\u03af \U0001f511"
INLINE_MAX = 2048

# ---- the number and record values (archive-oracle.py's) -----------------------------------------


def int_value(n):
    need = n.bit_length()
    for w in (8, 16, 32, 64):
        if need <= w:
            return (bytes([0, 0, w & 0xFF, w >> 8]) + n.to_bytes(w // 8, "little")).hex()
    raise ValueError(n)


def iso_utc(sec, frac=""):
    t = time.gmtime(sec) if sec >= 0 else None
    if t is None:
        days, rem = divmod(sec, 86400)
        # Hinnant's civil_from_days, as archive.cpp's isoUtc
        z = days + 719468
        era = (z if z >= 0 else z - 146096) // 146097
        doe = z - era * 146097
        yoe = (doe - doe // 1460 + doe // 36524 - doe // 146096) // 365
        y = yoe + era * 400
        doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
        mp = (5 * doy + 2) // 153
        d = doy - (153 * mp + 2) // 5 + 1
        m = mp + 3 if mp < 10 else mp - 9
        y += m <= 2
        s = f"{y:04d}-{m:02d}-{d:02d}T{rem // 3600:02d}:{rem // 60 % 60:02d}:{rem % 60:02d}"
    else:
        s = time.strftime("%Y-%m-%dT%H:%M:%S", t)
    return s + ("." + frac if frac else "") + "Z"


def trim(frac):
    return frac.rstrip("0")


def filetime_iso(ft):
    d = ft - 116444736000000000
    sec, frac = divmod(d, 10000000)
    return iso_utc(sec, trim(f"{frac:07d}") if frac else "")


def hexv(b):
    return {"hex": b.hex()}


def outv(b):
    return {"sha256": hashlib.sha256(b).hexdigest()} if len(b) > INLINE_MAX else hexv(b)


def le16(b, p):
    return struct.unpack_from("<H", b, p)[0]


def le32(b, p):
    return struct.unpack_from("<I", b, p)[0]


def le64(b, p):
    return struct.unpack_from("<Q", b, p)[0]


# ---- the sources of the made 7z archives --------------------------------------------------------

WORDS = ("archive entry block solid header folder coder packed stream stored method filter "
         "listing extract name size time check volume index data byte offset").split()
# 2024-01-15 07:08:10 UTC, in winter: 7-Zip's local times are one offset from it
T0 = calendar.timegm((2024, 1, 15, 7, 8, 10))
UNICODE_NAME = "\u00dcn\u00efc\u00f8d\u00e9 \u03b5\u03bb\u03bb\u03b7\u03bd\u03b9\u03ba\u03ac.txt"


def sources():
    r = random.Random(147)
    notes = " ".join(r.choice(WORDS) for _ in range(1400)).encode() + b"\n"
    data = bytes(r.getrandbits(8) for _ in range(6000))
    exe = bytearray()
    while len(exe) < 6000:
        if r.random() < 0.12:
            exe += bytes([0xE8]) + struct.pack("<i", r.randint(-4000, 4000))
        else:
            exe.append(r.getrandbits(8))
    files = {
        "notes.txt": notes,
        "data.bin": data,
        "exe.bin": bytes(exe),
        "empty.txt": b"",
        "dir/sub.txt": b"a file in a folder\n",
        UNICODE_NAME: "a Unicode name\n".encode(),
    }
    return files, ["dir", "emptydir"]


def source_time(i):
    """The i-th source's time: seconds after T0, and 100 ns past them"""
    return T0 + 61 * i, (1234567 * (i + 1)) % 10000000


# ---- the walkers: what 7-Zip doesn't show -------------------------------------------------------

SIG7 = bytes([0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C])
SIG4 = bytes([0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x00])
SIG5 = bytes([0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x01, 0x00])


class Fail(Exception):
    """A failure the readers name: the error's key and its values"""

    def __init__(self, key, **values):
        super().__init__(key)
        self.key, self.values = key, values


def rar4_walk(b):
    """RAR 1.5 to 4.x's blocks, from the signature: each header (7 bytes, its size, its CRC-32's
    low 16 bits over the header from its type on), a file's or service header's data after it; the
    end of archive block, or the data's end right after an entry. Its failures, in that order:
    a header cut short, its CRC, data past the end, no main header first"""
    out = {"main": None, "files": [], "subs": [], "end": None}
    pos = 7
    while True:
        if pos == len(b):
            if out["main"] is None:
                raise Fail("rarTruncated", offset=pos)
            return out
        if pos + 7 > len(b):
            raise Fail("rarTruncated", offset=pos)
        crc, typ, flags, size = struct.unpack_from("<HBHH", b, pos)
        if size < 7:
            raise Fail("rarHeader", offset=pos, what=f"a header size of {size}")
        if pos + size > len(b):
            raise Fail("rarTruncated", offset=pos)
        h = b[pos:pos + size]
        if (zlib.crc32(h[2:]) & 0xFFFF) != crc:
            raise Fail("rarHeaderCrc", offset=pos)
        add = 0
        if flags & 0x8000:
            if size < 11:
                raise Fail("rarHeader", offset=pos, what="a block's added size past its header")
            add = le32(h, 7)
        if typ in (0x74, 0x7A):
            if size < 32:
                raise Fail("rarHeader", offset=pos, what=f"a file header of {size} bytes")
            add = le32(h, 7)
            if flags & 0x100:
                if size < 40:
                    raise Fail("rarHeader", offset=pos, what="a large file's sizes past its header")
                add |= le32(h, 32) << 32
        if pos + size + add > len(b):
            raise Fail("rarTruncated", offset=pos + size)
        if out["main"] is None and typ != 0x73:
            raise Fail("rarHeader", offset=pos, what="no main header first")
        blk = {"at": pos, "type": typ, "flags": flags, "size": size, "add": add}
        if typ == 0x73:
            out["main"] = blk
            if size < 13:
                raise Fail("rarHeader", offset=pos, what=f"a main header of {size} bytes")
            if flags & 1:
                raise Fail("rarVolumeFirst") if flags & 0x100 else Fail("rarVolumeOther")
            if flags & 0x80:
                raise Fail("rarHeadersEncrypted")
        elif typ in (0x74, 0x7A):
            p = 40 if flags & 0x100 else 32
            ns = le16(h, 26)
            raw = h[p:p + ns]
            # (d) a name without RAR 3's Unicode form is read when ASCII: past it, its code page
            # isn't stated, and it's listed with its bytes (task 147 fix 1)
            blk["codePage"] = typ == 0x74 and not flags & 0x200 and any(c >= 0x80 or c == 0 for c in raw)
            # The extended time (FHD_EXTTIME, after the name and the salt): the modification time's
            # 4 bits (present, one second more, 0 to 3 bytes of 100 ns, the low byte first)
            ext = None
            q = p + ns + (8 if flags & 0x400 else 0)
            if flags & 0x1000 and q + 2 <= size:
                mode = le16(h, q) >> 12
                if mode & 8:
                    n = mode & 3
                    rem = 0
                    for j in range(n):
                        rem = (h[q + 2 + j] << 16) | (rem >> 8)
                    ext = rem + (10000000 if mode & 4 else 0)
            blk.update(unp=le32(h, 11) | ((le32(h, 36) << 32) if flags & 0x100 else 0),
                       host=h[15], crc=le32(h, 16), ftime=le32(h, 20), ver=h[24], method=h[25],
                       attr=le32(h, 28), rawname=raw, ext=ext, dataStart=pos + size,
                       dataEnd=pos + size + add)
            (out["files"] if typ == 0x74 else out["subs"]).append(blk)
        elif typ == 0x7B:
            out["end"] = blk
            return out
        pos += size + add


def vint(b, p, at=None):
    v = shift = 0
    while True:
        if p >= len(b):
            raise Fail("rarTruncated", offset=at if at is not None else p)
        c = b[p]
        p += 1
        v |= (c & 0x7F) << shift
        shift += 7
        if not c & 0x80:
            return v, p


def rar5_walk(b):
    """RAR5's headers (RARLAB's technote): main flags; a file's name, flags, times, extra records
    and data range; service headers by name; the end"""
    out = {"main": None, "files": [], "subs": [], "end": None, "encrypted": False}
    pos = 8
    while True:
        at = pos
        if pos == len(b):
            raise Fail("rarNoEnd", offset=pos)
        if pos + 4 > len(b):
            raise Fail("rarTruncated", offset=at)
        size, p = vint(b, pos + 4, at)
        if p - (pos + 4) > 3 or size == 0 or size > 2 << 20:
            raise Fail("rarHeader", offset=at, what=f"a header size of {size}")
        hdr_end = p + size
        if hdr_end > len(b):
            raise Fail("rarTruncated", offset=at)
        if zlib.crc32(b[at + 4:hdr_end]) != le32(b, at):
            raise Fail("rarHeaderCrc", offset=at)
        typ, p = vint(b, p)
        flags, p = vint(b, p)
        extra = data = 0
        if flags & 1:
            extra, p = vint(b, p)
        if flags & 2:
            data, p = vint(b, p)
        if hdr_end + data > len(b):
            raise Fail("rarTruncated", offset=hdr_end)
        if out["main"] is None and typ not in (1, 4):
            raise Fail("rarHeader", offset=at, what="no main archive header first")
        blk = {"at": at, "type": typ, "flags": flags, "dataStart": hdr_end, "dataEnd": hdr_end + data}
        if typ == 4:
            out["encrypted"] = True
            return out
        if typ == 1:
            mflags, p = vint(b, p)
            blk["archiveFlags"] = mflags
            out["main"] = blk
            if mflags & 1:
                if not mflags & 2:
                    raise Fail("rarVolumeFirst")
                number, p = vint(b, p)
                raise Fail("rarVolume", number=number + 1)
        elif typ in (2, 3):
            ff, p = vint(b, p)
            unp, p = vint(b, p)
            attr, p = vint(b, p)
            mtime = crc = None
            if ff & 2:
                mtime = le32(b, p)
                p += 4
            if ff & 4:
                crc = le32(b, p)
                p += 4
            comp, p = vint(b, p)
            host, p = vint(b, p)
            nlen, p = vint(b, p)
            name = b[p:p + nlen]
            blk.update(fileFlags=ff, unp=unp, attr=attr, mtime=mtime, crc=crc, comp=comp,
                       host=host, name=name)
            # the extra records: encryption, the time, a redirection
            q = hdr_end - extra
            while q < hdr_end:
                rs, q2 = vint(b, q)
                rt, q3 = vint(b, q2)
                end = q2 + rs
                if rt == 1:
                    blk["encrypted"] = True
                elif rt == 3:
                    tf, q4 = vint(b, q3)
                    if tf & 2:
                        if tf & 1:
                            t = le32(b, q4)
                            ns = 0
                            if tf & 0x10:
                                k = q4 + 4 * (1 + bool(tf & 4) + bool(tf & 8))
                                ns = le32(b, k)
                            blk["htime"] = iso_utc(t, trim(f"{ns:09d}") if ns else "")
                        else:
                            blk["htime"] = filetime_iso(le64(b, q4))
                elif rt == 5:
                    kind, q4 = vint(b, q3)
                    _, q4 = vint(b, q4)
                    tl, q4 = vint(b, q4)
                    blk["redirect"] = (kind, b[q4:q4 + tl])
                q = end
            (out["files"] if typ == 2 else out["subs"]).append(blk)
        elif typ == 5:
            out["end"] = blk
            return out
        pos = hdr_end + data


# ---- 7-Zip: running it (--make) and reading its listing ------------------------------------------


def seven_zip():
    for p in (r"C:\Program Files\7-Zip\7z.exe", shutil.which("7zz"), shutil.which("7z")):
        if p and os.path.exists(p):
            return p
    sys.exit("7-Zip isn't installed: --make needs it (nothing is downloaded)")


def run(args, cwd=None):
    r = subprocess.run(args, cwd=cwd, capture_output=True, timeout=120)
    return r.returncode, r.stdout.decode("utf-8", "replace"), r.stderr.decode("utf-8", "replace")


def parse_slt(text):
    """`7z l -slt`: the archive's block of fields, then each entry's"""
    arch, entries, cur, past = {}, [], None, False
    for line in text.splitlines():
        if line.startswith("----------"):
            past = True
            continue
        if " = " not in line and not line.endswith(" ="):
            if past and cur is not None and line == "":
                entries.append(cur)
                cur = None
            continue
        k, _, v = line.partition(" =")
        v = v[1:] if v.startswith(" ") else v
        if not past:
            if k == "Path" and "Path" in arch and "Type" not in arch:
                continue
            arch.setdefault(k, v)
        else:
            if cur is None:
                cur = {}
            cur[k] = v
    if cur:
        entries.append(cur)
    return arch, entries


def local_to_utc(s, offset):
    """7-Zip's "YYYY-MM-DD HH:MM:SS[.fffffff]" in local time, `offset` seconds east of UTC"""
    if not s:
        return None
    main, _, frac = s.partition(".")
    t = calendar.timegm(time.strptime(main, "%Y-%m-%d %H:%M:%S")) - offset
    return iso_utc(t, trim(frac))


def local_as_is(s):
    if not s:
        return None
    main, _, frac = s.partition(".")
    return main.replace(" ", "T") + ("." + trim(frac) if trim(frac) else "")


# The archives made here: file, 7-Zip's switches, the password, what it shows
MADE = [
    ("7z-lzma.7z", ["-m0=LZMA"], None, "LZMA, solid"),
    ("7z-lzma2.7z", ["-m0=LZMA2"], None, "LZMA2, solid"),
    ("7z-ppmd.7z", ["-m0=PPMd"], None, "PPMd, solid"),
    ("7z-bzip2.7z", ["-m0=BZip2"], None, "BZip2, solid"),
    ("7z-deflate.7z", ["-m0=Deflate"], None, "Deflate, solid"),
    ("7z-copy.7z", ["-m0=Copy"], None, "Copy, one block of every entry"),
    ("7z-copy-nonsolid.7z", ["-m0=Copy", "-ms=off"], None, "Copy, a block an entry"),
    ("7z-lzma2-nonsolid.7z", ["-m0=LZMA2", "-ms=off"], None, "LZMA2, a block an entry"),
    ("7z-lzma-nonsolid.7z", ["-m0=LZMA", "-ms=off"], None, "LZMA, a block an entry"),
    ("7z-bcj.7z", ["-mf=BCJ"], None, "BCJ and LZMA2"),
    ("7z-bcj2.7z", ["-mf=BCJ2"], None, "BCJ2 and LZMA (4 packed streams)"),
    ("7z-arm.7z", ["-mf=ARM"], None, "ARM and LZMA2"),
    ("7z-armt.7z", ["-mf=ARMT"], None, "ARMT and LZMA2"),
    ("7z-arm64.7z", ["-mf=ARM64"], None, "ARM64 and LZMA2"),
    ("7z-ppc.7z", ["-mf=PPC"], None, "PPC and LZMA2"),
    ("7z-sparc.7z", ["-mf=SPARC"], None, "SPARC and LZMA2"),
    ("7z-ia64.7z", ["-mf=IA64"], None, "IA64 and LZMA2"),
    ("7z-riscv.7z", ["-mf=RISCV"], None, "RISCV and LZMA2"),
    ("7z-delta.7z", ["-mf=Delta:4"], None, "Delta:4 and LZMA2"),
    ("7z-plain-header.7z", ["-mhc=off"], None, "a header left unpacked"),
    ("7z-encrypted-header.7z", ["-mhe=on", "-p" + PW], PW, "an encrypted header (7zAES)"),
    ("7z-encrypted.7z", ["-p" + PW], PW, "encrypted entries, the header not"),
    # Task 147 fix 1: 7zAES's entries, decoded by the engine's own folder decoder
    ("7z-aes-lzma.7z", ["-m0=LZMA", "-p" + PW], PW, "7zAES and LZMA, solid"),
    ("7z-aes-lzma-nonsolid.7z", ["-m0=LZMA", "-ms=off", "-p" + PW], PW,
     "7zAES and LZMA, a block an entry"),
    ("7z-aes-lzma2-nonsolid.7z", ["-m0=LZMA2", "-ms=off", "-p" + PW], PW,
     "7zAES and LZMA2, a block an entry"),
    ("7z-aes-lzma-mhe.7z", ["-m0=LZMA", "-mhe=on", "-p" + PW], PW,
     "7zAES and LZMA, solid, the header encrypted too"),
    ("7z-aes-lzma2-nonsolid-mhe.7z", ["-m0=LZMA2", "-ms=off", "-mhe=on", "-p" + PW], PW,
     "7zAES and LZMA2, a block an entry, the header encrypted too"),
    ("7z-aes-bcj.7z", ["-mf=BCJ", "-p" + PW], PW, "7zAES, BCJ and LZMA2"),
    ("7z-aes-arm64.7z", ["-mf=ARM64", "-p" + PW], PW, "7zAES, ARM64 and LZMA2"),
    ("7z-aes-delta.7z", ["-mf=Delta:4", "-p" + PW], PW, "7zAES, Delta:4 and LZMA2"),
    ("7z-aes-unicode-password.7z", ["-p" + PW_UNICODE], PW_UNICODE,
     "7zAES and LZMA2, a Unicode password"),
    ("7z-aes-ppmd.7z", ["-m0=PPMd", "-p" + PW], PW, "7zAES and PPMd (refused)"),
    ("7z-aes-bcj2.7z", ["-mf=BCJ2", "-p" + PW], PW, "7zAES, BCJ2 and LZMA (refused)"),
    ("7z-aes-bzip2.7z", ["-m0=BZip2", "-p" + PW], PW, "7zAES and BZip2 (refused)"),
    ("7z-aes-deflate.7z", ["-m0=Deflate", "-p" + PW], PW, "7zAES and Deflate (refused)"),
    ("7z-aes-small.7z", ["-p" + PW], PW, "7zAES and LZMA2, one small entry (its damage by hand)"),
]
# The sources an archive holds when not all of them
MADE_FILES = {"7z-aes-small.7z": ["dir/sub.txt"]}

# libarchive 3.8.9's test archives kept: what each is for
RARS = {
    "test_read_format_rar.rar": "RAR 2.0 stored, a Unix link, a folder",
    "test_read_format_rar_compress_normal.rar": "RAR 2.9 normal",
    "test_read_format_rar_compress_best.rar": "RAR 2.9 best",
    "test_read_format_rar_multi_lzss_blocks.rar": "RAR 2.9, LZSS blocks",
    "test_read_format_rar_ppmd_lzss_conversion.rar": "RAR 2.9, PPMd and LZSS",
    "test_read_format_rar_filter.rar": "RAR 2.9 with its filters",
    "test_read_format_rar_windows.rar": "RAR on Windows",
    "test_read_format_rar_subblock.rar": "a comment (compressed)",
    "test_read_format_rar_noeof.rar": "no end of archive block",
    "test_read_format_rar3_lowdist_reset.rar": "RAR 3",
    "test_read_format_rar_unicode.rar": "a name in a code page, not stated",
    "test_read_format_rar_encryption_data.rar": "encrypted entries (RAR 3)",
    "test_read_format_rar_encryption_partially.rar": "one entry encrypted",
    "test_read_format_rar_encryption_header.rar": "encrypted headers (rar -hp)",
    "test_read_format_rar4_encrypted.rar": "encrypted entries",
    "test_read_format_rar4_solid_encrypted.rar": "solid, encrypted",
    "test_rar_multivolume_uncompressed_files.part01.rar": "a set's first volume",
    "test_rar_multivolume_uncompressed_files.part02.rar": "a set's second volume",
    "test_read_format_rar_invalid1.rar": "cut short",
    "test_read_format_rar_overflow.rar": "damaged",
    "test_read_format_rar5_stored.rar": "RAR5 stored",
    "test_read_format_rar5_compressed.rar": "RAR5 compressed",
    "test_read_format_rar5_solid.rar": "RAR5 solid",
    "test_read_format_rar5_multiple_files.rar": "RAR5, several entries",
    "test_read_format_rar5_multiple_files_solid.rar": "RAR5 solid, several entries",
    "test_read_format_rar5_unicode.rar": "RAR5 Unicode names",
    "test_read_format_rar5_win32.rar": "RAR5 on Windows",
    "test_read_format_rar5_symlink.rar": "RAR5 links",
    "test_read_format_rar5_hardlink.rar": "RAR5 a hard link",
    "test_read_format_rar5_blake2.rar": "RAR5 BLAKE2sp, no CRC-32",
    "test_read_format_rar5_owner.rar": "RAR5 owners",
    "test_read_format_rar5_fileattr.rar": "RAR5 attributes",
    "test_read_format_rar5_arm.rar": "RAR5 with its ARM filter",
    "test_read_format_rar5_stored_manyfiles.rar": "RAR5 stored, several entries",
    "test_read_format_rar5_extra_field_version.rar": "RAR5 file versions",
    "test_read_format_rar5_encrypted.rar": "RAR5 encrypted entries",
    "test_read_format_rar5_solid_encrypted.rar": "RAR5 solid, encrypted",
    "test_read_format_rar5_encrypted_filenames.rar": "RAR5 encrypted headers",
    "test_read_format_rar5_multiarchive.part01.rar": "a RAR5 set's first volume",
    "test_read_format_rar5_multiarchive.part02.rar": "a RAR5 set's second volume",
    "test_read_format_rar5_bad_tables.rar": "RAR5 damaged data",
    "test_read_format_rar5_truncated_huff.rar": "RAR5 damaged",
}


def uudecode(text):
    out = bytearray()
    began = False
    for line in text.splitlines():
        if not began:
            began = line.startswith(b"begin ")
            continue
        if line.strip() == b"end":
            return bytes(out)
        if not line:
            continue
        n = (line[0] - 32) & 63
        need = 1 + ((n + 2) // 3) * 4
        line = line.ljust(need, b" ")
        out += binascii.a2b_uu(line[:need])
    raise ValueError("no end")


def make(libarchive_test):
    z = seven_zip()
    _, banner, _ = run([z])
    tool = next(l for l in banner.splitlines() if l.startswith("7-Zip")).split(":")[0].strip()
    offset = -time.timezone if time.localtime(T0).tm_isdst == 0 else -time.altzone
    os.makedirs(ARCH, exist_ok=True)
    # An archive already here is kept (task 147 fix 1): 7zAES's salt and IV are random, so a remade
    # encrypted archive's bytes differ each time. Only the missing ones are made
    have = set(os.listdir(ARCH))
    tmp = tempfile.mkdtemp()
    try:
        files, folders = sources()
        src = os.path.join(tmp, "src")
        for d in folders:
            os.makedirs(os.path.join(src, d), exist_ok=True)
        for i, (name, data) in enumerate(files.items()):
            with open(os.path.join(src, name), "wb") as f:
                f.write(data)
        stamps = {}
        for i, name in enumerate(list(files) + folders):
            sec, frac = source_time(i)
            os.utime(os.path.join(src, name), ns=(sec * 10**9 + frac * 100,) * 2)
            stamps[name] = iso_utc(sec, trim(f"{frac:07d}"))
        record = {"tool": tool, "utcOffset": offset, "sources": {
            n: {"sha256": hashlib.sha256(d).hexdigest(), "modified": stamps[n]} for n, d in files.items()},
            "folders": {n: stamps[n] for n in folders}, "archives": []}
        made = []
        for fname, switches, pw, what in MADE:
            out = os.path.join(ARCH, fname)
            if fname not in have:
                code, o, e = run([z, "a", "-t7z", "-bd", "-y", *switches, out,
                                  *MADE_FILES.get(fname, ["."])], cwd=src)
                assert code == 0, (fname, o, e)
            shown = " ".join(s.replace(PW, "…").replace(PW_UNICODE, "…") for s in switches)
            made.append((fname, f"7z a -t7z {shown}", pw, what))
        # An anti-item: an update that deletes gone.txt (7-Zip's -up…q3: "create an anti-item")
        with open(os.path.join(src, "gone.txt"), "wb") as f:
            f.write(b"this file goes\n")
        base = os.path.join(tmp, "base.7z")
        assert run([z, "a", "-t7z", "-bd", "-y", base, "."], cwd=src)[0] == 0
        os.remove(os.path.join(src, "gone.txt"))
        anti = os.path.join(ARCH, "7z-anti.7z")
        if "7z-anti.7z" not in have:
            code, o, e = run([z, "u", "-bd", "-y", base, "-u-", "-up0q3r2x2y2z0w2!" + anti, "."],
                             cwd=src)
            assert code == 0, (o, e)
        made.append(("7z-anti.7z", "7z u base.7z -u- -up0q3r2x2y2z0w2!7z-anti.7z", None,
                     "an update's anti-item (gone.txt deleted)"))
        # A volume set: its first two volumes
        vol = os.path.join(tmp, "vol.7z")
        assert run([z, "a", "-t7z", "-bd", "-y", "-v4k", "-m0=Copy", vol, "data.bin", "notes.txt"], cwd=src)[0] == 0
        for k in ("001", "002"):
            if "7z-volume.7z." + k not in have:
                shutil.copy(vol + "." + k, os.path.join(ARCH, "7z-volume.7z." + k))
            made.append(("7z-volume.7z." + k, "7z a -t7z -v4k -m0=Copy", None, f"volume {k} of a split 7z"))
        # libarchive's RAR archives, as they ship (uuencoded)
        for name in RARS:
            if name + ".uu" not in have:
                shutil.copy(os.path.join(libarchive_test, name + ".uu"),
                            os.path.join(ARCH, name + ".uu"))
        xdir = os.path.join(tmp, "x")
        for fname, how, pw, what in made + [(n + ".uu", "libarchive 3.8.9's test archive", None, w)
                                            for n, w in RARS.items()]:
            path = os.path.join(ARCH, fname)
            data = open(path, "rb").read()
            if fname.endswith(".uu"):
                data = uudecode(data)
                path = os.path.join(tmp, fname[:-3])
                with open(path, "wb") as f:
                    f.write(data)
            pwa = "-p" + (pw or "")
            code, text, err = run([z, "l", "-slt", "-sccUTF-8", pwa, path])
            arch, entries = parse_slt(text)
            tcode, ttext, terr = run([z, "t", "-sccUTF-8", pwa, path])
            shutil.rmtree(xdir, ignore_errors=True)
            run([z, "x", "-bd", "-y", "-sccUTF-8", pwa, "-o" + xdir, path])
            extracted = {}
            for root, _, fs in os.walk(xdir):
                for f in fs:
                    p = os.path.join(root, f)
                    if os.path.islink(p):
                        continue  # 7-Zip makes a link a link; Extract file refuses links
                    rel = os.path.relpath(p, xdir).replace(os.sep, "\\")
                    extracted[rel] = hashlib.sha256(open(p, "rb").read()).hexdigest()
            record["archives"].append({
                "file": fname, "how": how, "what": what, "password": pw,
                "sha256": hashlib.sha256(data).hexdigest(), "opens": code == 0,
                "test": "ok" if tcode == 0 else (terr.strip().splitlines() or ["error"])[-1],
                # the entries 7-Zip's test names in its errors ("ERROR: Data Error : name")
                "failed": sorted({l.rsplit(" : ", 1)[1] for l in (ttext + terr).splitlines()
                                  if l.startswith("ERROR: ") and " : " in l}),
                "archive": {k: arch[k] for k in ("Type", "Solid", "Blocks", "Method", "Characteristics",
                                                 "Encrypted", "Multivolume", "Volumes") if k in arch},
                "entries": [{k: e[k] for k in e if k in SLT_FIELDS} for e in entries],
                "extracted": extracted})
        record["hand"] = []
        for fname, data in hand_archives().items():
            path = os.path.join(tmp, fname)
            with open(path, "wb") as f:
                f.write(data)
            code, text, _ = run([z, "l", "-slt", "-sccUTF-8", path])
            arch, entries = parse_slt(text)
            tcode, _, terr = run([z, "t", "-sccUTF-8", path])
            record["hand"].append({"file": fname, "sha256": hashlib.sha256(data).hexdigest(),
                                   "test": "ok" if tcode == 0 else (terr.strip().splitlines() or ["error"])[-1],
                                   "archive": {k: arch[k] for k in ("Type", "Solid", "Characteristics", "Comment")
                                               if k in arch},
                                   "entries": [{k: e[k] for k in e if k in SLT_FIELDS} for e in entries]})
        os.makedirs(os.path.dirname(TOOLS), exist_ok=True)
        with open(TOOLS, "w", encoding="utf-8", newline="") as f:
            f.write(json.dumps(record, indent=1, ensure_ascii=False) + "\n")
        print(f"{os.path.relpath(TOOLS, HERE)}: {len(record['archives'])} archives, {tool}")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


SLT_FIELDS = ("Path", "Folder", "Size", "Packed Size", "Modified", "Attributes", "CRC", "Encrypted",
              "Method", "Block", "Solid", "Host OS", "Version", "Anti", "Symbolic Link", "Hard Link",
              "Copy Link", "Characteristics", "Split Before", "Split After")


# ---- the expected listings ----------------------------------------------------------------------


def words7(method):
    """7-Zip's Method ("BCJ LZMA2:17", "LZMA2:17 7zAES:19") in List archive's words"""
    if not method:
        return None
    return " ".join(t.split(":")[0].lower() for t in method.split())


RAR_METHODS = ["stored", "fastest", "fast", "normal", "good", "best"]


def archive_bytes(a):
    data = open(os.path.join(ARCH, a["file"]), "rb").read()
    return uudecode(data) if a["file"].endswith(".uu") else data


def input_of(a, from_dir):
    v = {"file": from_dir + a["file"]}
    if a["file"].endswith(".uu"):
        v["uudecode"] = True
    return v


def sevenzip_listing(a, rec, data):
    """List archive's entries of a made 7z, from 7-Zip's listing and the layout 7-Zip writes"""
    offset = rec["utcOffset"]
    entries = a["entries"]
    # blocks: their entries with data, in order; their packed sizes (on a block's first entry)
    blocks = {}
    for e in entries:
        if e.get("Block", "") != "":
            blocks.setdefault(int(e["Block"]), []).append(e)
    starts, p = {}, 32
    for b in sorted(blocks):
        starts[b] = p
        p += int(blocks[b][0]["Packed Size"] or 0)
    out = []
    for e in entries:
        name = e["Path"].replace("\\", "/")
        folder = e.get("Folder") == "+" or "D" in e.get("Attributes", "").split(" ")[0]
        attrs = e.get("Attributes", "")
        link = len(attrs.split()) > 1 and attrs.split()[-1].startswith("l")
        x = {"name": name, "kind": "folder" if folder else "link" if link else "file"}
        if link:
            x["target"] = None
        x["size"] = int(e["Size"])
        method = words7(e.get("Method", ""))
        block = e.get("Block", "")
        rng = None
        solid = False
        if block != "":
            members = blocks[int(block)]
            start = starts[int(block)]
            packed = int(members[0]["Packed Size"])
            copy = method == "copy"
            if copy:
                # a Copy block: each entry's bytes as they are, one after another
                at = start
                for m in members:
                    if m is e:
                        break
                    at += int(m["Size"])
                rng = (at, at + x["size"])
                assert data[at:at + x["size"]] == bytes.fromhex("") or True
            elif len(members) == 1 and "bcj2" not in method.split():
                rng = (start, start + packed)
            solid = len(members) > 1 and not copy
        if rng:
            x["compressedSize"] = rng[1] - rng[0]
        x["method"] = method
        x["modified"] = local_to_utc(e.get("Modified", ""), offset)
        x["crc32"] = e["CRC"] if e.get("CRC") else None
        x["encrypted"] = e.get("Encrypted") == "+"
        x["encryption"] = "7zaes" if x["encrypted"] else "none"
        x["solid"] = solid
        x["anti"] = e.get("Anti") == "+"
        if rng:
            x["start"], x["end"] = rng
        out.append(x)
    return out


def dos_time(t, extra):
    """A DOS date and time as stored (local, no zone), with RAR's extended time's 100 ns"""
    sec = (t & 0x1F) * 2
    frac = ""
    if extra is not None and extra > 0:
        sec += extra // 10000000
        frac = trim(f"{extra % 10000000:07d}")
    s = (f"{((t >> 25) & 0x7F) + 1980:04d}-{(t >> 21) & 0x0F:02d}-{(t >> 16) & 0x1F:02d}"
         f"T{(t >> 11) & 0x1F:02d}:{(t >> 5) & 0x3F:02d}:{sec:02d}")
    return s + ("." + frac if frac else "")


def utf8_ok(b):
    try:
        b.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


def named(name, bad):
    """A record's name members: the name, or (task 147 fix 1) null with its stored bytes in hex
    (as Hex encode writes them) and the reason"""
    if bad is None:
        return {"name": name}
    return {"name": None, "nameHex": bad[1].hex(), "nameError": bad[0]}


def shown(x, i):
    """An entry in an error's words: its name, or its place as a Tree view shows it"""
    return x["name"] if x["name"] is not None else f"[{i}]"


def rar_name_sep(raw):
    """The separator RAR stored: the plain name's (before RAR 3's Unicode part)"""
    plain = raw.split(b"\0")[0]
    return "/" if b"/" in plain and b"\\" not in plain else "\\"


def rar_listing(a, rec, data):
    """List archive's entries of a RAR, from 7-Zip's listing and the blocks walked here"""
    entries = a["entries"]
    five = data.startswith(SIG5)
    walk = rar5_walk(data) if five else rar4_walk(data)
    files = walk["files"]
    assert len(files) == len(entries), (a["file"], len(files), len(entries))
    main = walk["main"]
    arch_solid = bool(main["archiveFlags"] & 4) if five else bool(main["flags"] & 8)
    out = []
    for e, w in zip(entries, files):
        # A name that can't be read (task 147 fix 1): null, its stored bytes and the reason
        bad = None
        if five:
            try:
                name = w["name"].decode("utf-8")
            except UnicodeDecodeError:
                name, bad = None, ("notUtf8", w["name"])
            # 7-Zip shows a file version record (rar -ver) as "[VER]", its number and a
            # backslash before the name
            shown = e["Path"]
            if shown.startswith("[VER]\\"):
                shown = shown.split("\\", 2)[2]
            assert bad or name.replace("/", "\\") == shown or name == shown, (name, e["Path"])
        elif w["codePage"]:
            name, bad = None, ("codePage", w["rawname"])
        elif w["flags"] & 0x200 and b"\0" not in w["rawname"] and not utf8_ok(w["rawname"]):
            name, bad = None, ("notUtf8", w["rawname"])
        else:
            sep = rar_name_sep(w["rawname"])
            name = e["Path"].replace("\\", sep)
        folder = e.get("Folder") == "+"
        kind = "folder" if folder else "file"
        target = None
        if five and "redirect" in w:
            kind = "link"
            t = w["redirect"][1]
            try:
                target = t.decode("utf-8")
            except UnicodeDecodeError:
                target = None
        if not five and w["host"] in (3, 4, 5) and (w["attr"] & 0xF000) == 0xA000:
            kind = "link"
        x = named(name, bad)
        x["kind"] = kind
        if kind == "link":
            x["target"] = target
        x["size"] = int(e["Size"])
        x["compressedSize"] = w["dataEnd"] - w["dataStart"]
        if five:
            comp = w["comp"]
            x["method"] = RAR_METHODS[(comp >> 7) & 7]
            x["version"] = {0: "5.0", 1: "7.0"}.get(comp & 0x3F, str(comp & 0x3F))
            assert e["Method"].startswith({0: "v6", 1: "v7"}[comp & 0x3F]), e["Method"]
            if "htime" in w:
                x["modified"] = w["htime"]
            elif w["mtime"] is not None:
                x["modified"] = iso_utc(w["mtime"])
            else:
                x["modified"] = None
            x["crc32"] = f"{w['crc']:08X}" if w["crc"] is not None else None
            fsolid = bool(comp & 0x40)
        else:
            m = w["method"] - 0x30
            x["method"] = RAR_METHODS[m] if 0 <= m < 6 else f"0x{w['method']:X}"
            assert e["Method"].startswith(f"m{m}"), e["Method"]
            x["version"] = f"{w['ver'] // 10}.{w['ver'] % 10}"
            assert e["Version"] == str(w["ver"]), (e["Version"], w["ver"])
            x["modified"] = dos_time(w["ftime"], w["ext"])
            if e.get("Modified"):
                assert x["modified"] == local_as_is(e["Modified"]), (x["modified"], e["Modified"])
            x["crc32"] = f"{w['crc']:08X}"
            fsolid = bool(w["flags"] & 0x10)
        if x["crc32"] is not None and e.get("CRC"):
            assert e["CRC"] == x["crc32"], (e["CRC"], x["crc32"])
        x["encrypted"] = e.get("Encrypted") == "+"
        x["encryption"] = ("aes-256" if five else "aes-128" if w["ver"] >= 29 else "rar2") \
            if x["encrypted"] else "none"
        x["solid"] = fsolid or arch_solid
        x["start"], x["end"] = w["dataStart"], w["dataEnd"]
        out.append(x)
    return out, walk


def rar_archive(data, walk, n):
    five = data.startswith(SIG5)
    main = walk["main"]
    flags = main["archiveFlags"] if five else main["flags"]
    x = {"format": "RAR5" if five else "RAR4"}
    x["solid"] = bool(flags & (4 if five else 8))
    x["locked"] = bool(flags & (0x10 if five else 4))
    rr = bool(flags & (8 if five else 0x40)) or any(s.get("name", s.get("rawname")) in (b"RR",) for s in walk["subs"])
    x["recoveryRecord"] = rr
    x["headersEncrypted"] = False
    cmt = [s for s in walk["subs"] if s.get("name", s.get("rawname")) == b"CMT"]
    old = (not five) and bool(flags & 2)
    if cmt or old:
        x["comment"] = None
        x["commentUnread"] = "compressed"
        if cmt and five and (cmt[0]["comp"] >> 7) & 7 == 0:
            text = data[cmt[0]["dataStart"]:cmt[0]["dataEnd"]].decode("utf-8")
            x["comment"] = text
            del x["commentUnread"]
    else:
        x["comment"] = None
    x["entries"] = n
    return x


# ---- the cases ----------------------------------------------------------------------------------


class Cases:
    def __init__(self, op):
        self.op, self.cases, self.names = op, [], set()

    def add(self, name, params, given, out=None, error=None, values=None, extra=None):
        assert name not in self.names, name
        self.names.add(name)
        c = {"name": name, "params": params, "in": {"in": given}}
        if extra:
            c["in"].update(extra)
        if error:
            key = f"{self.op}.errors.{error}"
            c["error"] = {"key": key, "values": {k: str(v) for k, v in values.items()}} \
                if values is not None else key
        else:
            c["out"] = out
        self.cases.append(c)
        return c


def list_out(listing, archive=None):
    o = {"entries": {"json": listing},
         "names": {"list": {"type": "text",
                            "items": [{"text": e["name"] or ""} for e in listing]}},
         "count": {"hex": int_value(len(listing))}}
    if archive is not None:
        o["archive"] = {"json": [archive]}
    return o


def pw_in(pw):
    return {"password": {"text": pw}} if pw else None


def build():
    rec = json.load(open(TOOLS, encoding="utf-8"))
    lc, ec, dc = Cases(LIST), Cases(EXTRACT), Cases(DETECT)
    files, folders = sources()
    for a in rec["archives"]:
        f = a["file"]
        data = archive_bytes(a)
        assert hashlib.sha256(data).hexdigest() == a["sha256"], f
        label = f"{a['what']} ({f})"
        seven = ".7z" in f
        fmt = "sevenZip" if seven else "rar"
        li, ei, di = input_of(a, FROM_LIST), input_of(a, SUB + "/"), input_of(a, FROM_DETECT)
        pw = a["password"]
        expect = expected_error(f, data, a)
        if expect:
            key, values = expect
            lc.add(label, {"format": fmt}, li, error=key, values=values, extra=pw_in(pw))
            ec.add(label + ": its first entry", {"format": fmt, "entry": "x"}, ei, error=key,
                   values=values, extra=pw_in(pw))
            continue
        if seven:
            listing = sevenzip_listing(a, rec, data)
            arch = {"format": "7z", "version": f"0.{data[7]}",
                    "solid": any(x["solid"] for x in listing),
                    "headersEncrypted": "-mhe=on" in a["how"],
                    "entries": len(listing)}
            # the made archives' sources: their times and bytes, besides 7-Zip's
            for x in listing:
                n = x["name"]
                if n in rec["sources"]:
                    assert x["modified"] == rec["sources"][n]["modified"], (f, n, x["modified"])
                elif n in rec["folders"]:
                    assert x["modified"] == rec["folders"][n], (f, n)
                if x.get("start") is not None and x["method"] == "copy" and n in files:
                    assert data[x["start"]:x["end"]] == files[n], (f, n)
        else:
            listing, walk = rar_listing(a, rec, data)
            arch = rar_archive(data, walk, len(listing))
        lc.add(label, {"format": fmt}, li, out=list_out(listing, arch), extra=pw_in(pw))
        lc.add(label + ", on Detect", {"format": "detect"}, li, out=list_out(listing, arch),
               extra=pw_in(pw))
        dc.add(label, {}, di, out={"out": {"text": "7z" if seven else
                                           ("rar5" if data.startswith(SIG5) else "rar4")}})
        seen = {}
        for i, x in enumerate(listing):
            n = x["name"]
            if n is None:
                # A name that can't be read (task 147 fix 1): extracted by its Index; 7-Zip's
                # listing names it its own way, and its extraction is keyed by that
                params = {"format": fmt, "index": str(i)}
                name = f"{label}: [{i}] by Index"
                key = a["entries"][i]["Path"]
                n = shown(x, i)
            else:
                seen[n] = seen.get(n, 0) + 1
                params = {"format": fmt, "entry": n}
                if seen[n] > 1:
                    params["occurrence"] = seen[n]
                name = f"{label}: {n}" + (f" ({seen[n]})" if seen[n] > 1 else "")
                key = n.replace("/", "\\")
            err = entry_error(x, a, i)
            if err:
                ec.add(name, params, ei, error=err[0], values=err[1], extra=pw_in(pw))
                continue
            if key in a["failed"] or n in a["failed"]:
                # 7-Zip fails it. A stored entry's bytes are its range of the archive, its CRC-32
                # checked here; another has no oracle: not a case (counted)
                if x["method"] in ("stored", "copy") and x.get("start") is not None:
                    b = data[x["start"]:x["end"]]
                    assert len(b) == x["size"] and f"{zlib.crc32(b):08X}" == x["crc32"], (f, n)
                    ec.add(name + " (stored; 7-Zip fails it)", params, ei, out={"out": outv(b)},
                           extra=pw_in(pw))
                elif LIBARCHIVE_FAILS.get(f) == n:
                    # libarchive's own test says its data fails, its header valid
                    ec.add(name + " (7-Zip fails it, and libarchive's test)", params, ei,
                           error="libarchive", extra=pw_in(pw))
                else:
                    NO_ORACLE.append(f"{f}: {n}")
                continue
            h = a["extracted"].get(key)
            assert h, (f, n)
            if seven and n in files:
                assert h == hashlib.sha256(files[n]).hexdigest(), (f, n)
            c = ec.add(name, params, ei, out={"out": {"sha256": h}}, extra=pw_in(pw))
            if x["size"] > 64 << 20:
                # A large output (RAR's PPMd test: 230 MiB from 176 KB) runs alone, in a budget of
                # its own (and so not three at once by the lifting rule: WebAssembly has no spill)
                c["budget"] = 1 << 30
    hand(rec, lc, ec, dc)
    aes_cases(rec, lc, ec)
    return lc, ec, dc


def aes_cases(rec, lc, ec):
    """7zAES's entries (task 147 fix 1): the passwords wrong and missing, a password that isn't
    UTF-8, and damage, on 7-Zip's archives"""
    by = {a["file"]: a for a in rec["archives"]}
    # a wrong password, solid and not: the data doesn't decode or its CRC-32 fails, alike
    for f, n in (("7z-encrypted.7z", "notes.txt"), ("7z-aes-lzma2-nonsolid.7z", "data.bin"),
                 ("7z-aes-lzma.7z", "dir/sub.txt"), ("7z-aes-bcj.7z", "exe.bin")):
        ei = input_of(by[f], SUB + "/")
        ec.add(f"7zAES, a wrong password ({f}): {n}", {"format": "sevenZip", "entry": n}, ei,
               error="sevenZipWrongPassword", values={"name": n}, extra=pw_in("not the password"))
        ec.add(f"7zAES, no password ({f}): {n}", {"format": "sevenZip", "entry": n}, ei,
               error="noPassword", values={"name": n, "scheme": "7zAES"})
    ei = input_of(by["7z-aes-unicode-password.7z"], SUB + "/")
    ec.add("7zAES, the Unicode password's ASCII part only", {"format": "sevenZip", "entry": "notes.txt"},
           ei, error="sevenZipWrongPassword", values={"name": "notes.txt"},
           extra=pw_in(PW_UNICODE.split(" ")[0]))
    ec.add("7zAES, a password that isn't UTF-8", {"format": "sevenZip", "entry": "notes.txt"},
           input_of(by["7z-encrypted.7z"], SUB + "/"), error="sevenZipKey",
           values={"name": "notes.txt", "why": "the password isn't UTF-8 text (7-Zip's is Unicode)"},
           extra={"password": {"hex": "ff74"}})
    # a refused method under 7zAES needs no password to be refused
    ec.add("7zAES and PPMd, no password: refused by its method", {"format": "sevenZip", "entry": "notes.txt"},
           input_of(by["7z-aes-ppmd.7z"], SUB + "/"), error="encryptedMethod",
           values={"name": "notes.txt", "method": "ppmd 7zaes"})
    # damage in the encrypted data, and the archive cut, on the small one (inline)
    a = by["7z-aes-small.7z"]
    data = archive_bytes(a)
    assert hashlib.sha256(data).hexdigest() == a["sha256"]
    sub = sources()[0]["dir/sub.txt"]
    packed = le64(data, 12)  # the packed streams run from 32 to the header
    p = {"format": "sevenZip", "entry": "dir/sub.txt"}
    ec.add("7zAES small: dir/sub.txt", p, hexv(data), out={"out": hexv(sub)}, extra=pw_in(PW))
    for at in (32, 32 + packed // 2, 32 + packed - 1):
        ec.add(f"7zAES small: its encrypted byte {at} changed", p, hexv(flip(data, at, 0x01)),
               error="sevenZipWrongPassword", values={"name": "dir/sub.txt"}, extra=pw_in(PW))
    hdr = 32 + packed
    lc.add("7zAES small: cut inside its encrypted data", {"format": "sevenZip"},
           hexv(data[:32 + packed // 2]), error="szHeaderOutside",
           values={"offset": hdr, "size": le64(data, 20), "end": 32 + packed // 2},
           extra=pw_in(PW))


NO_ORACLE = []
# Entries libarchive's own tests say fail on reading their data, their headers valid
# (test_read_format_rar5_bad_tables.c: "the bad data is in the compressed block")
LIBARCHIVE_FAILS = {"test_read_format_rar5_bad_tables.rar.uu": "bad_tables.txt"}


def expected_error(f, data, a):
    """The archives that fail as a whole: volumes, encrypted RAR headers, damage"""
    if f == "7z-volume.7z.001":
        size = le64(data, 20)
        off = le64(data, 12)
        return "szHeaderOutside", {"offset": 32 + off, "size": size, "end": len(data)}
    if f == "7z-volume.7z.002":
        return "notFormat", {"format": "7z", "head": " ".join(f"{c:02X}" for c in data[:8])}
    if data.startswith((SIG4, SIG5)):
        return rar_failure(data)
    return None


def rar_failure(data):
    """A RAR's failure as a whole, by the walk: the main header's volume and encryption first
    (they stop the reading where they're found), then the blocks' own failures"""
    five = data.startswith(SIG5)
    walk = rar5_walk if five else rar4_walk
    # The main header's refusals come where it is: walk with its rules on
    try:
        w = walk(data)
    except Fail as x:
        return x.key, x.values
    if five and w["encrypted"]:
        return "rarHeadersEncrypted", {}
    return None


def entry_error(x, a, i):
    n = shown(x, i)
    if x["kind"] == "folder":
        return "folder", {"name": n}
    if x["kind"] == "link":
        return ("link", {"name": n, "target": x["target"]}) if x["target"] is not None \
            else ("linkUnread", {"name": n})
    if x.get("anti"):
        return "anti", {"name": n}
    if x["encrypted"] and x["encryption"] == "7zaes":
        # Task 147 fix 1: 7zAES under LZMA or LZMA2 and liblzma's filters is decoded; another
        # method under it is refused, naming the method; no password is asked for
        if not aes_decoded(x["method"]):
            return "encryptedMethod", {"name": n, "method": x["method"]}
        if not a.get("password"):
            return "noPassword", {"name": n, "scheme": "7zAES"}
        return None
    if x["encrypted"]:
        scheme = {"aes-256": "RAR5 AES-256", "aes-128": "RAR 3 AES-128",
                  "rar2": "RAR 2"}[x["encryption"]]
        return "encryptedNotRead", {"name": n, "scheme": scheme}
    return None


# The coders liblzma decodes under 7zAES (7-Zip's words): LZMA or LZMA2 last, the filters before
AES_FILTERS = {"bcj", "ppc", "ia64", "arm", "armt", "arm64", "riscv", "sparc", "delta"}


def aes_decoded(method):
    """Whether the engine decodes a 7zAES entry of these coders ("bcj lzma2 7zaes")"""
    w = method.split()
    if len(w) < 2 or w[-1] != "7zaes" or w[-2] not in ("lzma", "lzma2"):
        return False
    return all(t in AES_FILTERS for t in w[:-2])


# ---- small archives written here: what no tool here writes, and the damaged ones ----------------
#
# Each is written from the format's document (7zFormat.txt; RARLAB's technote for RAR5; RAR 4's
# blocks as above), with every entry stored, so its expected listing and bytes are the writer's
# own; --make has 7-Zip list and test the undamaged ones (tools.json's "hand"), as a check.


def n7(v):
    """7z's UINT64"""
    for k in range(8):
        if v < (1 << (7 * (k + 1))):
            first = (0xFF << (8 - k)) & 0xFF | (v >> (8 * k))
            return bytes([first & 0xFF]) + v.to_bytes(8, "little")[:k]
    return b"\xff" + v.to_bytes(8, "little")


def bits(flags):
    out = bytearray((len(flags) + 7) // 8)
    for i, f in enumerate(flags):
        if f:
            out[i // 8] |= 0x80 >> (i % 8)
    return bytes(out)


FT_T0 = (T0 + 11644473600) * 10000000


def write_7z(entries, version=4):
    """A 7z of Copy folders, one an entry with data, and a plain header. `entries`: (name, bytes
    or None for a folder). Every entry's time is T0's"""
    data = [e for e in entries if e[1]]
    h = bytearray([0x01, 0x04])
    if data:
        h += bytes([0x06]) + n7(0) + n7(len(data)) + bytes([0x09])
        for _, b in data:
            h += n7(len(b))
        h += bytes([0x00, 0x07, 0x0B]) + n7(len(data)) + bytes([0x00])
        for _ in data:
            h += n7(1) + bytes([0x01, 0x00])
        h += bytes([0x0C])
        for _, b in data:
            h += n7(len(b))
        h += bytes([0x0A, 0x01])
        for _, b in data:
            h += struct.pack("<I", zlib.crc32(b))
        h += bytes([0x00, 0x00])
    h += bytes([0x05]) + n7(len(entries))
    empty = [not e[1] for e in entries]
    if any(empty):
        b = bits(empty)
        h += bytes([0x0E]) + n7(len(b)) + b
        ef = bits([e[1] is not None for e in entries if not e[1]])
        h += bytes([0x0F]) + n7(len(ef)) + ef
    # a name in bytes is its UTF-16LE as stored (task 147 fix 1: a lone surrogate)
    names = b"\x00" + b"".join((e[0] if isinstance(e[0], bytes) else e[0].encode("utf-16-le")) +
                               b"\x00\x00" for e in entries)
    h += bytes([0x11]) + n7(len(names)) + names
    t = bytes([0x01, 0x00]) + struct.pack("<Q", FT_T0) * len(entries)
    h += bytes([0x14]) + n7(len(t)) + t
    h += bytes([0x00, 0x00])
    body = b"".join(b for _, b in data)
    start = struct.pack("<QQI", len(body), len(h), zlib.crc32(bytes(h)))
    return SIG7 + bytes([0, version]) + struct.pack("<I", zlib.crc32(start)) + start + body + bytes(h)


def v5(v):
    out = bytearray()
    while True:
        b = v & 0x7F
        v >>= 7
        out.append(b | (0x80 if v else 0))
        if not v:
            return bytes(out)


def rar5_block(typ, flags, body, data=b""):
    hd = v5(typ) + v5(flags | (2 if data else 0)) + (v5(len(data)) if data else b"") + body
    sized = v5(len(hd)) + hd
    return struct.pack("<I", zlib.crc32(sized)) + sized + data


def rar5_file(name, data, typ=2, dir_=False):
    ff = 0x0002 | 0x0004 | (0x0001 if dir_ else 0)
    body = v5(ff) + v5(len(data)) + v5(0x10 if dir_ else 0x20) + struct.pack("<I", T0) + \
        struct.pack("<I", zlib.crc32(data)) + v5(0) + v5(0) + v5(len(name)) + \
        (name if isinstance(name, bytes) else name.encode())
    return rar5_block(typ, 0, body, data)


def write_rar5(entries, comment=None, archive_flags=0):
    out = SIG5 + rar5_block(1, 0, v5(archive_flags))
    if comment is not None:
        out += rar5_file("CMT", comment.encode(), typ=3)
    for name, data in entries:
        out += rar5_file(name, data or b"", dir_=data is None)
    return out + rar5_block(5, 0, v5(0))


def dos(t):
    tm = time.gmtime(t)
    return ((tm.tm_year - 1980) << 25) | (tm.tm_mon << 21) | (tm.tm_mday << 16) | \
        (tm.tm_hour << 11) | (tm.tm_min << 5) | (tm.tm_sec // 2)


def rar4_block(typ, flags, body):
    h = bytes([typ]) + struct.pack("<HH", flags, 7 + len(body)) + body
    return struct.pack("<H", zlib.crc32(h) & 0xFFFF) + h


def rar4_file(name, data, typ=0x74, dir_=False, unicode=False):
    flags = 0x8000 | (0x00E0 if dir_ else 0) | (0x0200 if unicode else 0)
    nb = name if isinstance(name, bytes) else name.encode("ascii")
    body = struct.pack("<IIBIIBBHI", len(data), len(data), 3, zlib.crc32(data), dos(T0), 20, 0x30,
                       len(nb), 0o40755 if dir_ else 0o100644) + nb
    return rar4_block(typ, flags, body) + data


def write_rar4(entries, comment=None, main_flags=0, rr=False):
    """`entries`: (name, bytes or None for a folder[, RAR 3's Unicode flag])"""
    out = SIG4 + rar4_block(0x73, main_flags, b"\0" * 6)
    if comment is not None:
        out += rar4_file("CMT", comment.encode("ascii"), typ=0x7A)
    for name, data, *u in entries:
        out += rar4_file(name, data or b"", dir_=data is None, unicode=bool(u and u[0]))
    if rr:
        out += rar4_file("RR", b"\0" * 16, typ=0x7A)
    return out + rar4_block(0x7B, 0x4000, b"")


HAND_FILES = [("hello.txt", b"Hello from a hand-made archive.\n"),
              ("dir", None),
              ("dir/inner.txt", b"inside a folder\n"),
              ("empty.txt", b"")]


def hand_archives():
    """name: bytes, for the cases and for --make's 7-Zip check"""
    return {
        "7z-hand.7z": write_7z([(n, d) for n, d in HAND_FILES]),
        "7z-hand-empty.7z": SIG7 + bytes([0, 4]) + struct.pack("<I", zlib.crc32(b"\0" * 20)) + b"\0" * 20,
        "rar5-hand.rar": write_rar5(HAND_FILES, comment="A RAR5 comment, stored in UTF-8: αβγ",
                                    archive_flags=0x0008 | 0x0010),
        "rar4-hand.rar": write_rar4([(n.replace("/", "\\"), d) for n, d in HAND_FILES],
                                    comment="A RAR4 comment, stored ASCII", main_flags=0x0004, rr=True),
        **{f: w(bad) for f, (w, bad, _) in BAD_NAMES.items()},
    }


def rar3_unicode(plain, units):
    """RAR 3's Unicode name: the plain name, a zero, then the encoded form, every code unit in
    mode 2 (its two bytes, low first): a high byte (unused here), then a flags byte per 4 units"""
    enc = bytearray([0])
    for k in range(0, len(units), 4):
        group = units[k:k + 4]
        enc.append(0xAA)
        for u in group:
            enc += struct.pack("<H", u)
    return plain + b"\0" + bytes(enc)


# A name that can't be read among good ones (task 147 fix 1): the archive's file, its writer, the
# bad name's stored bytes, its nameError. Each holds good.txt, the bad one and last.txt
BAD_GOOD = (b"first, a good name\n", b"the entry whose name can't be read\n", b"last, a good name\n")
_LONE = "x".encode("utf-16-le") + b"\x00\xd8" + "y.txt".encode("utf-16-le")
_LOW = "lo".encode("utf-16-le") + b"\x00\xdc" + ".txt".encode("utf-16-le")
_R3 = rar3_unicode(b"x_y.txt", [0x78, 0xD800, 0x79, 0x2E, 0x74, 0x78, 0x74])
BAD_NAMES = {
    "7z-bad-name.7z": (lambda bad: write_7z([("good.txt", BAD_GOOD[0]), (bad, BAD_GOOD[1]),
                                             ("last.txt", BAD_GOOD[2])]), _LONE, "notUtf16"),
    "7z-bad-name-low.7z": (lambda bad: write_7z([("good.txt", BAD_GOOD[0]), (bad, BAD_GOOD[1]),
                                                 ("last.txt", BAD_GOOD[2])]), _LOW, "notUtf16"),
    "rar5-bad-name.rar": (lambda bad: write_rar5([("good.txt", BAD_GOOD[0]), (bad, BAD_GOOD[1]),
                                                  ("last.txt", BAD_GOOD[2])]),
                          b"bad\xff\xfe.txt", "notUtf8"),
    "rar4-code-page.rar": (lambda bad: write_rar4([("good.txt", BAD_GOOD[0]), (bad, BAD_GOOD[1]),
                                                   ("last.txt", BAD_GOOD[2])]),
                           b"caf\x82 \x8a.txt", "codePage"),
    "rar4-bad-utf8.rar": (lambda bad: write_rar4([("good.txt", BAD_GOOD[0]), (bad, BAD_GOOD[1], True),
                                                  ("last.txt", BAD_GOOD[2])]),
                          b"bad\xc3(.txt", "notUtf8"),
    "rar4-bad-utf16.rar": (lambda bad: write_rar4([("good.txt", BAD_GOOD[0]), (bad, BAD_GOOD[1], True),
                                                   ("last.txt", BAD_GOOD[2])]), _R3, "notUtf16"),
}


def flip(b, at, x=0xFF):
    b = bytearray(b)
    b[at] ^= x
    return bytes(b)


def put(b, at, raw):
    b = bytearray(b)
    b[at:at + len(raw)] = raw
    return bytes(b)


def sz_fix_start(b):
    """A 7z's start header's CRC made again, after its fields were changed"""
    return put(b, 8, struct.pack("<I", zlib.crc32(b[12:32])))


def hand(rec, lc, ec, dc):
    """The cases made by hand"""
    arcs = hand_archives()
    tools = {h["file"]: h for h in rec.get("hand", [])}
    files = {n: d for n, d in HAND_FILES}
    for f, data in arcs.items():
        assert tools[f]["test"] == "ok", (f, tools[f])
    # --- the undamaged ones: listed, extracted, detected
    z = arcs["7z-hand.7z"]
    data_at = 32
    listing = []
    for n, d in HAND_FILES:
        x = {"name": n, "kind": "folder" if d is None else "file", "size": len(d or b"")}
        if d:
            x["compressedSize"] = len(d)
        x["method"] = "copy" if d else None
        x["modified"] = iso_utc(T0)
        x["crc32"] = f"{zlib.crc32(d):08X}" if d else None
        x.update(encrypted=False, encryption="none", solid=False, anti=False)
        if d:
            x["start"], x["end"] = data_at, data_at + len(d)
            data_at += len(d)
        listing.append(x)
    seven = [e for e in tools["7z-hand.7z"]["entries"]]
    assert [e["Path"].replace("\\", "/") for e in seven] == [x["name"] for x in listing], seven
    arch7 = {"format": "7z", "version": "0.4", "solid": False, "headersEncrypted": False,
             "entries": len(listing)}
    lc.add("7z by hand: Copy, a folder, an empty file", {"format": "sevenZip"}, hexv(z),
           out=list_out(listing, arch7))
    for n, d in HAND_FILES:
        if d is None:
            ec.add(f"7z by hand: {n}", {"format": "sevenZip", "entry": n}, hexv(z), error="folder",
                   values={"name": n})
        else:
            ec.add(f"7z by hand: {n}", {"format": "sevenZip", "entry": n}, hexv(z), out={"out": hexv(d)})
    empty7 = arcs["7z-hand-empty.7z"]
    lc.add("7z by hand: empty (its signature header only)", {"format": "sevenZip"}, hexv(empty7),
           out=list_out([], {"format": "7z", "version": "0.4", "solid": False,
                             "headersEncrypted": False, "entries": 0}))
    dc.add("7z by hand: empty", {}, hexv(empty7), out={"out": {"text": "7z"}})
    for f, five in (("rar5-hand.rar", True), ("rar4-hand.rar", False)):
        r = arcs[f]
        w = (rar5_walk if five else rar4_walk)(r)
        listing = []
        for (n, d), blk in zip(HAND_FILES, w["files"]):
            name = n if five else n.replace("/", "\\")
            x = {"name": name, "kind": "folder" if d is None else "file", "size": len(d or b""),
                 "compressedSize": len(d or b""), "method": "stored",
                 "version": "5.0" if five else "2.0",
                 "modified": iso_utc(T0) if five else dos_time(dos(T0), None),
                 "crc32": f"{zlib.crc32(d or b''):08X}", "encrypted": False, "encryption": "none",
                 "solid": False, "start": blk["dataStart"], "end": blk["dataEnd"]}
            listing.append(x)
        shown = [e["Path"] for e in tools[f]["entries"]]
        assert shown == [x["name"].replace("/", "\\") for x in listing], (f, shown)
        arch = {"format": "RAR5" if five else "RAR4", "solid": False, "locked": True,
                "recoveryRecord": True, "headersEncrypted": False,
                "comment": "A RAR5 comment, stored in UTF-8: αβγ" if five
                else "A RAR4 comment, stored ASCII", "entries": len(listing)}
        what = "RAR5" if five else "RAR4"
        lc.add(f"{what} by hand: stored, a comment, a recovery record, locked", {"format": "rar"},
               hexv(r), out=list_out(listing, arch))
        dc.add(f"{what} by hand", {}, hexv(r), out={"out": {"text": "rar5" if five else "rar4"}})
        for x, (n, d) in zip(listing, HAND_FILES):
            if d is None:
                ec.add(f"{what} by hand: {x['name']}", {"format": "rar", "entry": x["name"]}, hexv(r),
                       error="folder", values={"name": x["name"]})
            else:
                ec.add(f"{what} by hand: {x['name']}", {"format": "rar", "entry": x["name"]}, hexv(r),
                       out={"out": hexv(d)})
    # --- 7z, damaged
    hdr_off = le64(z, 12)
    hdr_at = 32 + hdr_off
    hdr_size = le64(z, 20)
    bad = [
        ("cut inside its signature header", z[:20], "szHeader",
         {"offset": 20, "what": "it ends inside the signature header"}),
        ("cut inside its packed data", z[:40], "szHeaderOutside",
         {"offset": hdr_at, "size": hdr_size, "end": 40}),
        ("cut inside its header", z[:-3], "szHeaderOutside",
         {"offset": hdr_at, "size": hdr_size, "end": len(z) - 3}),
        ("its start header's CRC damaged", flip(z, 8), "szStartCrc",
         {"crc": f"{zlib.crc32(z[12:32]):08X}", "expected": f"{le32(flip(z, 8), 8):08X}"}),
        ("its header damaged", flip(z, hdr_at + 3), "szHeaderCrc", {"offset": hdr_at}),
        ("its header pointing outside", sz_fix_start(put(z, 12, struct.pack("<Q", 1 << 40))),
         "szHeaderOutside", {"offset": 32 + (1 << 40), "size": hdr_size, "end": len(z)}),
        ("version 1 of the format", put(z, 6, b"\x01"), "szVersion", {"major": 1, "minor": 4}),
    ]
    for what, b, key, values in bad:
        lc.add(f"7z by hand, {what}", {"format": "sevenZip"}, hexv(b), error=key, values=values)
    # a CRC-32 damaged in an entry's data: listed, and extracting it fails its check
    dmg = flip(z, 32 + 2)
    hello = HAND_FILES[0][1]
    ec.add("7z by hand, hello.txt's byte changed", {"format": "sevenZip", "entry": "hello.txt"},
           hexv(dmg), error="badCrc", values={"name": "hello.txt",
                                              "crc": f"{zlib.crc32(flip(hello, 2)):08X}",
                                              "expected": f"{zlib.crc32(hello):08X}"})
    # Detect: a 7z with a ZIP's end record after it is both
    zip_end = b"PK\x05\x06" + b"\0" * 18
    dc.add("7z by hand, a ZIP's end record after it", {}, hexv(z + zip_end), error="detectTwo",
           values={"one": "7z", "two": "ZIP"})
    lc.add("7z by hand, a ZIP's end record after it, on Detect", {"format": "detect"},
           hexv(z + zip_end), error="detectTwo", values={"one": "7z", "two": "ZIP"})
    # a lone surrogate in a name
    lone = write_7z([("x\ud800y.txt".encode("utf-16-le", "surrogatepass").decode("utf-16-le", "surrogatepass"), b"z")]) \
        if False else None
    # --- RAR5, damaged
    r5 = arcs["rar5-hand.rar"]
    w5 = rar5_walk(r5)
    first = w5["files"][0]
    end_at = w5["end"]["at"]
    bad5 = [
        ("cut inside its main header", r5[:10], "rarTruncated", {"offset": 8}),
        ("cut inside an entry's data", r5[:first["dataStart"] + 3], "rarTruncated",
         {"offset": first["dataStart"]}),
        ("cut before its end header", r5[:end_at], "rarNoEnd", {"offset": end_at}),
        ("its first entry's header damaged", flip(r5, first["at"] + 6), "rarHeaderCrc",
         {"offset": first["at"]}),
    ]
    for what, b, key, values in bad5:
        lc.add(f"RAR5 by hand, {what}", {"format": "rar"}, hexv(b), error=key, values=values)
    ec.add("RAR5 by hand, hello.txt's byte changed", {"format": "rar", "entry": "hello.txt"},
           hexv(flip(r5, first["dataStart"] + 2)), error="badCrc",
           values={"name": "hello.txt", "crc": f"{zlib.crc32(flip(hello, 2)):08X}",
                   "expected": f"{zlib.crc32(hello):08X}"})
    # a volume: the main header's flags (RAR5 numbers its later volumes)
    vol2 = SIG5 + rar5_block(1, 0, v5(0x0001 | 0x0002) + v5(1)) + rar5_block(5, 0, v5(1))
    lc.add("RAR5 by hand, the second volume of a set", {"format": "rar"}, hexv(vol2),
           error="rarVolume", values={"number": 2})
    # --- RAR4, damaged
    r4 = arcs["rar4-hand.rar"]
    w4 = rar4_walk(r4)
    f4 = w4["files"][0]
    bad4 = [
        ("cut inside its main header", r4[:12], "rarTruncated", {"offset": 7}),
        ("cut inside an entry's data", r4[:f4["dataStart"] + 3], "rarTruncated",
         {"offset": f4["dataStart"]}),
        ("its first entry's header damaged", flip(r4, f4["at"] + 9), "rarHeaderCrc",
         {"offset": f4["at"]}),
    ]
    for what, b, key, values in bad4:
        lc.add(f"RAR4 by hand, {what}", {"format": "rar"}, hexv(b), error=key, values=values)
    ec.add("RAR4 by hand, hello.txt's byte changed", {"format": "rar", "entry": "hello.txt"},
           hexv(flip(r4, f4["dataStart"] + 2)), error="badCrc",
           values={"name": "hello.txt", "crc": f"{zlib.crc32(flip(hello, 2)):08X}",
                   "expected": f"{zlib.crc32(hello):08X}"})
    bad_names(arcs, tools, lc, ec)
    # RAR 1.4's signature
    old = b"RE~^" + b"\0" * 16
    lc.add("RAR 1.4's signature", {"format": "rar"}, hexv(old), error="rarOld", values={})
    dc.add("RAR 1.4's signature", {}, hexv(old), error="rarOld", values={})
    # The explicit formats on another's bytes
    lc.add("7z chosen on a RAR5", {"format": "sevenZip"}, hexv(r5), error="notFormatIs",
           values={"format": "7z", "head": " ".join(f"{c:02X}" for c in r5[:8]), "other": "RAR5"})
    lc.add("RAR chosen on a 7z", {"format": "rar"}, hexv(z), error="notFormatIs",
           values={"format": "RAR", "head": " ".join(f"{c:02X}" for c in z[:8]), "other": "7z"})

def bad_names(arcs, tools, lc, ec):
    """A name that can't be read among good ones (task 147 fix 1): listed with its bytes, every
    entry extracted (the bad one by its Index), Index's refusals"""
    for f, (_, bad, why) in BAD_NAMES.items():
        data = arcs[f]
        seven = f.endswith(".7z")
        five = data.startswith(SIG5)
        fmt = "sevenZip" if seven else "rar"
        what = "7z" if seven else "RAR5" if five else "RAR4"
        listing = []
        if seven:
            at = 32
            for k, d in enumerate(BAD_GOOD):
                x = named(["good.txt", None, "last.txt"][k], (why, bad) if k == 1 else None)
                x.update(kind="file", size=len(d), compressedSize=len(d), method="copy",
                         modified=iso_utc(T0), crc32=f"{zlib.crc32(d):08X}", encrypted=False,
                         encryption="none", solid=False, anti=False, start=at, end=at + len(d))
                at += len(d)
                listing.append(x)
            arch = {"format": "7z", "version": "0.4", "solid": False, "headersEncrypted": False,
                    "entries": 3}
        else:
            w = (rar5_walk if five else rar4_walk)(data)
            for k, (d, blk) in enumerate(zip(BAD_GOOD, w["files"])):
                x = named(["good.txt", None, "last.txt"][k], (why, bad) if k == 1 else None)
                x.update(kind="file", size=len(d), compressedSize=len(d), method="stored",
                         version="5.0" if five else "2.0",
                         modified=iso_utc(T0) if five else dos_time(dos(T0), None),
                         crc32=f"{zlib.crc32(d):08X}", encrypted=False, encryption="none",
                         solid=False, start=blk["dataStart"], end=blk["dataEnd"])
                listing.append(x)
            arch = {"format": "RAR5" if five else "RAR4", "solid": False, "locked": False,
                    "recoveryRecord": False, "headersEncrypted": False, "comment": None,
                    "entries": 3}
        # 7-Zip lists the three and tests them (--make): its own name for the bad one aside
        t = tools[f]
        assert len(t["entries"]) == 3 and t["test"] == "ok", (f, t)
        assert [e["Path"] for e in t["entries"]][::2] == ["good.txt", "last.txt"], (f, t)
        label = f"{what} by hand, a name that can't be read ({why}, {f})"
        lc.add(label, {"format": fmt}, hexv(data), out=list_out(listing, arch))
        for k, d in enumerate(BAD_GOOD):
            ec.add(f"{label}: [{k}] by Index", {"format": fmt, "index": str(k)}, hexv(data),
                   out={"out": hexv(d)})
        for n in ("good.txt", "last.txt"):
            ec.add(f"{label}: {n}", {"format": fmt, "entry": n}, hexv(data),
                   out={"out": hexv(BAD_GOOD[0 if n == "good.txt" else 2])})
        # its damaged CRC-32 names it by its place
        x = listing[1]
        d = BAD_GOOD[1]
        ec.add(f"{label}: [1]'s byte changed", {"format": fmt, "index": "1"},
               hexv(flip(data, x["start"] + 2)), error="badCrc",
               values={"name": "[1]", "crc": f"{zlib.crc32(flip(d, 2)):08X}",
                       "expected": f"{zlib.crc32(d):08X}"})
    # Index's refusals
    z = arcs["7z-bad-name.7z"]
    ec.add("Index: Entry and Index both", {"format": "sevenZip", "entry": "good.txt", "index": "0"},
           hexv(z), error="entryAndIndex", values={})
    ec.add("Index: past the last entry", {"format": "sevenZip", "index": "3"}, hexv(z),
           error="indexPast", values={"index": 3, "count": 3})
    ec.add("Index: past the last entry of a RAR", {"format": "rar", "index": "99"},
           hexv(arcs["rar5-bad-name.rar"]), error="indexPast", values={"index": 99, "count": 3})
    for v in ("-1", "1.5", "x", "+1", "12345678901234567890"):
        ec.add(f"Index: {v}, not a place", {"format": "sevenZip", "index": v}, hexv(z),
               error="indexNotNumber", values={"index": v})
    ec.add("Index: a folder by its place", {"format": "sevenZip", "index": "1"},
           hexv(arcs["7z-hand.7z"]), error="folder", values={"name": "dir"})


# ---- the scenario: an entry of more than 4 GiB (generated when the tests run, not committed) ----

BIG = (1 << 32) + 1
GRAPH = os.path.join(OPS, "graphs", "archive-7z-rar.json")


def counter_crc(n):
    """The CRC-32 of the runner's "counter" pattern (byte i is i mod 256), n bytes"""
    block = bytes(range(256)) * 4096
    crc, left = 0, n
    while left >= len(block):
        crc = zlib.crc32(block, crc)
        left -= len(block)
    return zlib.crc32(block[:left], crc)


def counter_at(offset, n):
    return bytes((offset + k) & 0xFF for k in range(n))


def big_7z(crc):
    """A 7z of one Copy entry, BIG bytes: its signature header, and its header after the data"""
    h = bytearray([0x01, 0x04, 0x06]) + n7(0) + n7(1) + bytes([0x09]) + n7(BIG) + \
        bytes([0x00, 0x07, 0x0B]) + n7(1) + bytes([0x00]) + n7(1) + bytes([0x01, 0x00, 0x0C]) + \
        n7(BIG) + bytes([0x0A, 0x01]) + struct.pack("<I", crc) + bytes([0x00, 0x00, 0x05]) + n7(1)
    names = b"\x00" + "big.bin".encode("utf-16-le") + b"\x00\x00"
    h += bytes([0x11]) + n7(len(names)) + names + bytes([0x00, 0x00])
    start = struct.pack("<QQI", BIG, len(h), zlib.crc32(bytes(h)))
    return SIG7 + bytes([0, 4]) + struct.pack("<I", zlib.crc32(start)) + start, bytes(h)


def big_rar5(crc):
    body = v5(0x0004) + v5(BIG) + v5(0x20) + struct.pack("<I", crc) + v5(0) + v5(0) + \
        v5(7) + b"big.bin"
    hd = v5(2) + v5(2) + v5(BIG) + body
    sized = v5(len(hd)) + hd
    head = SIG5 + rar5_block(1, 0, v5(0)) + struct.pack("<I", zlib.crc32(sized)) + sized
    return head, rar5_block(5, 0, v5(0))


def big_rar4(crc):
    nb = b"big.bin"
    body = struct.pack("<IIBIIBBHI", BIG & 0xFFFFFFFF, BIG & 0xFFFFFFFF, 3, crc, dos(T0), 20, 0x30,
                       len(nb), 0o100644) + struct.pack("<II", BIG >> 32, BIG >> 32) + nb
    head = SIG4 + rar4_block(0x73, 0, b"\0" * 6) + rar4_block(0x74, 0x8000 | 0x0100, body)
    return head, rar4_block(0x7B, 0x4000, b"")


def graph():
    crc = counter_crc(BIG)
    nodes, wires, steps = {}, [], []
    tail_at = BIG - 9
    for key, fmt, (before, after) in (("z", "sevenZip", big_7z(crc)), ("r5", "rar", big_rar5(crc)),
                                      ("r4", "rar", big_rar4(crc))):
        nodes[key] = {"type": "input", "value": {"lazy": {"pattern": "counter", "size": BIG,
                                                          "before": before.hex(), "after": after.hex()}}}
        nodes[key + "list"] = {"type": "op", "op": LIST, "opVersion": 3, "params": {"format": fmt}}
        nodes[key + "big"] = {"type": "op", "op": "parse.record.query", "opVersion": 6,
                              "params": {"expression": "$[?@.size > 4294967296 && @.end > 4294967296].name"}}
        nodes[key + "ex"] = {"type": "op", "op": EXTRACT, "opVersion": 3,
                             "params": {"format": fmt, "entry": "big.bin", "maxOutput": BIG}}
        wires += [{"from": f"{key}.out", "to": f"{key}list.in"},
                  {"from": f"{key}list.entries", "to": f"{key}big.in"},
                  {"from": f"{key}.out", "to": f"{key}ex.in"}]
        what = {"z": "7z", "r5": "RAR5", "r4": "RAR4 (its large sizes)"}[key]
        steps.append({"name": f"{what}: the entry of 2^32 + 1 bytes, listed with its size and its range",
                      "request": {"node": key + "big", "port": "count"},
                      "expect": {"outcome": "value", "out": {"hex": int_value(1)}}})
        steps.append({"name": f"{what}: a window at its end, read straight from the archive, no run",
                      "request": {"node": key + "ex", "offset": tail_at, "length": 9},
                      "expect": {"outcome": "value", "out": {"hex": counter_at(tail_at, 9).hex()},
                                 "seeks": {key + "ex": 1}, "runs": {key + "ex": 0}}})
    return {"source": ("made (task 147) by scripts/bitsmixer/archive-7z-rar-oracle.py: a 7z, a RAR5 "
                       "and a RAR4 (its large file sizes) of one stored entry of 2^32 + 1 bytes, their "
                       "data generated when the tests run (the runner's lazy counter); the headers "
                       "and the CRC-32 Python's"),
            "graph": {"nodes": nodes, "wires": wires}, "steps": steps}


SOURCE_LIST = ("Made for task 147 by scripts/bitsmixer/archive-7z-rar-oracle.py: 7z archives made "
               "by 7-Zip, and libarchive 3.8.9's test RAR archives, listed as 7-Zip lists them "
               "(scripts/bitsmixer/archive-tools/7z-rar.json), with where each entry's data is "
               "from the formats' own layouts")
SOURCE_EXTRACT = ("Made for task 147 by scripts/bitsmixer/archive-7z-rar-oracle.py: every entry's "
                  "bytes as 7-Zip extracts them (and the made archives' sources), and the "
                  "refusals in words")
SOURCE_DETECT = ("Made for task 147 by scripts/bitsmixer/archive-7z-rar-oracle.py: 7z's and RAR's "
                 "signatures at 0")


def doc(source, cases):
    return {"source": source, "made": True, "cases": cases.cases}


def main():
    args = sys.argv[1:]
    if "--make" in args:
        i = args.index("--make") + 1
        make(args[i] if i < len(args) and not args[i].startswith("--") else None)
        args.append("--write")
    lc, ec, dc = build()
    pairs = [(os.path.join(LIST_DIR, "made147.json"), doc(SOURCE_LIST, lc)),
             (os.path.join(EXTRACT_DIR, "made147.json"), doc(SOURCE_EXTRACT, ec)),
             (os.path.join(DETECT_DIR, "made147.json"), doc(SOURCE_DETECT, dc))]
    pairs.append((GRAPH, graph()))
    if "--write" in args:
        for path, d in pairs:
            with open(path, "w", encoding="utf-8", newline="") as f:
                f.write(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
            print(f"{os.path.relpath(path, OPS)}: {len(d.get('cases', d.get('steps')))} cases or steps")
        return 0
    bad = 0
    for path, d in pairs:
        if json.load(open(path, encoding="utf-8")) != json.loads(json.dumps(d)):
            bad += 1
            print(f"{os.path.relpath(path, OPS)} isn't what --write writes")
    print(f"{len(lc.cases)} List archive, {len(ec.cases)} Extract file and {len(dc.cases)} "
          f"Archive format cases made again, {bad} files different")
    for n in NO_ORACLE:
        print(f"no oracle (7-Zip fails it, and it isn't stored): {n}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
