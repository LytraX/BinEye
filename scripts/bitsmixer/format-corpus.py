#!/usr/bin/env python3
"""Build independent format fixtures in a scratch directory using the standard library."""
import argparse
import bz2
import gzip
import io
import json
import lzma
from pathlib import Path
import sqlite3
import struct
import tarfile
import wave
import zipfile
import zlib


OPS = Path(__file__).resolve().parents[2] / "src-shared" / "ops"


def make_zip(entries, comment=b"", prefix=b""):
    file = io.BytesIO(prefix)
    file.seek(0, io.SEEK_END)
    with zipfile.ZipFile(file, "w") as archive:
        for name, content in entries:
            archive.writestr(zipfile.ZipInfo(name), content)
        archive.comment = comment
    return file.getvalue()


def make_tar(kind):
    file = io.BytesIO()
    with tarfile.open(fileobj=file, mode="w", format=kind) as archive:
        item = tarfile.TarInfo("sample")
        item.size = 3
        archive.addfile(item, io.BytesIO(b"tar"))
    return file.getvalue()


def pe(wide, offset=128):
    """Microsoft PE Format, DOS stub, COFF, optional header, and section table."""
    header = bytearray(offset + 24 + (240 if wide else 224) + 40)
    header[:2] = b"MZ"
    struct.pack_into("<I", header, 60, offset)
    header[offset:offset + 4] = b"PE\0\0"
    struct.pack_into("<HHIIIHHH", header, offset + 4, 0x8664 if wide else 0x14C,
                     1, 0, 0, 0, 240 if wide else 224, 2, 0x20B if wide else 0x10B)
    return bytes(header)


def elf(wide, big):
    endian = ">" if big else "<"
    head = b"\x7fELF" + bytes([2 if wide else 1, 2 if big else 1, 1]) + bytes(9)
    return head + struct.pack(endian + ("HHIQQQIHHHHHH" if wide else "HHIIIIIHHHHHH"),
                              2, 62 if wide else 3, 1, 0, 0, 0, 0,
                              64 if wide else 52, 0, 0, 0, 0, 0)


def thin(wide, big):
    return struct.pack((">" if big else "<") + ("8I" if wide else "7I"),
                       0xFEEDFACF if wide else 0xFEEDFACE, 0x1000007 if wide else 7,
                       3, 1, 0, 0, 0, *([0] if wide else []))


def fat(wide):
    arch = thin(True, False)
    start = 4096
    table = struct.pack(">II", 0xCAFEBABF if wide else 0xCAFEBABE, 1)
    table += struct.pack(">IIQQII" if wide else ">IIIII", 0x1000007, 3, start, len(arch),
                         12, *([0] if wide else []))
    return table.ljust(start, b"\0") + arch


def java_class():
    def utf8(s):
        return b"\1" + struct.pack(">H", len(s)) + s
    return (bytes.fromhex("CAFEBABE000000340005") + utf8(b"Sample") + b"\7\0\1" +
            utf8(b"java/lang/Object") + b"\7\0\3" + struct.pack(">7H", 33, 2, 4, 0, 0, 0, 0))


def dex():
    header = bytearray(112)
    header[:8] = b"dex\n035\0"
    struct.pack_into("<III", header, 32, 112, 112, 0x12345678)
    return bytes(header)


def png():
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    return (bytes.fromhex("89504E470D0A1A0A") +
            chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(b"\0\x20\x40\x80")) + chunk(b"IEND", b""))


def compressed_vectors(add, directory):
    directories = {
        "deflate-compress": "gzip",
        "bzip2-compress": "bzip2",
        "xz-compress": "xz",
        "zstd-compress": "zstd",
    }
    for name, default in directories.items():
        folder = OPS / "compress" / name / "vectors"
        op = json.loads((folder.parent / "op.json").read_bytes())["id"]
        for file in sorted(folder.glob("*.json")):
            cases = json.loads(file.read_bytes()).get("cases", [])
            for i, case in enumerate(cases):
                format_id = case.get("params", {}).get("format", default)
                if format_id == "raw" or "back" not in case:
                    continue
                label = f"{op} / {file.relative_to(OPS).as_posix()} / {case['name']}"
                digest = 1469598103934665603
                for byte in label.encode("utf-8"):
                    digest = ((digest ^ byte) * 1099511628211) & ((1 << 64) - 1)
                data = (directory / f"{digest:016x}.bin").read_bytes()
                add(f"{name}-{file.stem}-{i}.bin", format_id, data)


def fixtures(out, compressed):
    lines = ["# sample filename, exact ranked IDs, optional timing"]

    def add(name, expected, data, time=False):
        (out / name).write_bytes(data)
        lines.append(f"{name}\t{expected or '-'}" + ("\ttime" if time else ""))

    payload = b"format fixture\n" * 12
    add("sample.png", "png", png(), True)
    add("sample.zip", "zip", make_zip([("data", payload)]), True)
    add("empty.zip", "zip", make_zip([]))
    add("long-comment.zip", "zip", make_zip([("data", payload)], b"x" * 65535), True)
    add("last-marker-in-comment.zip", "zip", make_zip([("data", payload)], b"PK\5\6" + bytes(18)))
    tar = make_tar(tarfile.USTAR_FORMAT)
    add("ustar.tar", "tar", tar)
    add("gnu.tar", "tar", make_tar(tarfile.GNU_FORMAT))
    add("tar-and-zip.bin", "zip,tar", tar + make_zip([("data", payload)]))
    add("sample.gz", "gzip", gzip.compress(payload, mtime=0))
    add("sample.zlib", "zlib", zlib.compress(payload))
    add("sample.bz2", "bzip2", bz2.compress(payload))
    add("sample.xz", "xz", lzma.compress(payload))
    add("sample.lzma", "lzma", lzma.compress(payload, format=lzma.FORMAT_ALONE))
    add("skip.zst", "zstd-skippable", bytes.fromhex("5F2A4D1803000000") + b"xyz")
    add("raw-block.zst", "zstd", bytes.fromhex("28B52FFD2003190000") + b"xyz")
    add("signature.7z", "7z", bytes.fromhex("377ABCAF271C0004") + bytes(24))
    add("signature4.rar", "rar4", bytes.fromhex("526172211A0700"))
    add("signature5.rar", "rar5", bytes.fromhex("526172211A070100"))
    add("generic.asf", "asf", bytes.fromhex("3026B2758E66CF11A6D900AA0062CE6C") + bytes(14))
    add("generic.heif", "heif", struct.pack(">I4s4sI", 16, b"ftyp", b"mif1", 0))
    add("sample.exe", "pe32", pe(False), True)
    add("sample64.exe", "pe32+", pe(True), True)
    add("far-header.exe", "pe32+", pe(True, 1024 * 1024 + 16))
    add("sfx.exe", "pe32,zip", pe(False) + make_zip([("data", payload)]), True)
    add("corrected-offsets.exe", "pe32+,zip", make_zip([("data", payload)], prefix=pe(True)))
    add("weak.bin", "mz", b"MZ")
    for wide in (False, True):
        for big in (False, True):
            bits = 64 if wide else 32
            endian = "be" if big else "le"
            add(f"elf{bits}-{endian}", f"elf{bits}", elf(wide, big))
            add(f"macho{bits}-{endian}", f"macho{bits}", thin(wide, big))
        add(f"universal-{'64' if wide else '32'}", "macho-fat", fat(wide))
    add("Sample.class", "class", java_class())
    add("invalid-cafebabe", "", bytes.fromhex("CAFEBABE000000340000"))
    add("sample.dex", "dex", dex())
    add("sample.wasm", "wasm", bytes.fromhex("0061736D01000000"))
    add("sample.pdf", "pdf", b" " * 999 + b"%PDF-1.7\n")
    add("pdf-outside-window.bin", "", b" " * 1024 + b"%PDF-1.7\n")
    add("sample.rtf", "rtf", b"{\\rtf1 example}")
    for name, part in (("docx", "word/document.xml"), ("xlsx", "xl/workbook.xml"),
                       ("pptx", "ppt/presentation.xml")):
        add(f"sample.{name}", name, make_zip([("[Content_Types].xml", b"<Types/>"),
                                              (part, b"<sample/>")]))
    add("sample.jar", "jar", make_zip([("META-INF/MANIFEST.MF", b"Manifest-Version: 1.0\r\n")]))
    add("sample.apk", "apk", make_zip([("AndroidManifest.xml", b"x"), ("classes.dex", dex())]))
    add("sample.epub", "epub", make_zip([("mimetype", b"application/epub+zip")]))
    add("sample.odt", "odf", make_zip([("mimetype", b"application/vnd.oasis.opendocument.text")]))
    add("sample.cfb", "cfb", bytes.fromhex("D0CF11E0A1B11AE1"))
    database_path = out / "sample.sqlite"
    with sqlite3.connect(database_path) as database:
        database.executescript("DROP TABLE IF EXISTS words; CREATE TABLE words (word);"
                               "INSERT INTO words VALUES ('sample');")
    database.close()
    add("sample.sqlite", "sqlite", database_path.read_bytes())
    sound = io.BytesIO()
    with wave.open(sound, "wb") as wav:
        wav.setparams((1, 2, 44100, 0, "NONE", "not compressed"))
        wav.writeframes(bytes(2048))
    add("sample.wav", "wav", sound.getvalue())
    add("sample.iso", "iso9660", bytes(32768) + b"\1CD001\1" + bytes(2041))
    add("sample.lnk", "lnk", bytes.fromhex("4C0000000114020000000000C000000000000046") + bytes(56))
    add("sample.mid", "midi", bytes.fromhex("4D54686400000006000000010060"
                                           "4D54726B0000000400FF2F00"))
    add("sample.ttf", "ttf", bytes.fromhex("000100000001001000000000"))
    add("sample.otf", "otf", b"OTTO" + bytes(8))
    add("sample.ttc", "ttc", b"ttcf" + bytes.fromhex("0002000000000001"))
    add("sample.woff", "woff", b"wOFF" + bytes(40))
    add("sample.woff2", "woff2", b"wOF2" + bytes(44))
    add("sample.pem", "pem", b"-----BEGIN CERTIFICATE-----\nAQID\n-----END CERTIFICATE-----\n")
    add("sample.dmg", "dmg", bytes(1024) + b"koly" + struct.pack(">II", 4, 512) + bytes(500))
    for name, content in (("abc", b"abc"), ("data.json", b'{"x": 1}'),
                          ("rows.csv", b"a,b\nx,y\n"), ("data.yaml", b"---\nx: 1\n")):
        add(name, "", content)
    if compressed:
        compressed_vectors(add, compressed)
    (out / "corpus.tsv").write_bytes(("\n".join(lines) + "\n").encode("utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--compressed", type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    fixtures(args.out, args.compressed)
