#!/usr/bin/env python3
"""Read QR's oracle: pictures of QR codes whose bytes are known before they are drawn, in Python's
standard library, that writes the op's vectors and examples.

  python -I -B scripts/bitsmixer/qr-read-oracle.py --check     the codes' own checks, then the files
  python -I -B scripts/bitsmixer/qr-read-oracle.py --write     writes the vectors and examples
  python -I -B scripts/bitsmixer/qr-read-oracle.py --pictures <dir>
      writes each picture as a PNG, to look at and for another reader

Nothing is taken from the engine or its library. The codes come from
  - qr-oracle.py's encoder (ISO/IEC 18004), which is checked against the standard's worked examples;
    the segments that Generate QR doesn't write (Kanji, Hanzi, FNC1, a sequence, any ECI) are written
    below from the standard's clause 7.4 and GB/T 18284;
  - seven other generators, one text drawn by each: the modules, kept here as bits. read() below
    reads them out module by module and has to find the text named here, every codeword as the
    encoder makes it;
  - the tests of ZXing-C++ for Micro QR and rMQR: the modules, with the text those tests name.
Pictures are drawn by drawn() below: every pixel is the mean of 16 points looked up in the flat
picture through a projection of four corners, all of them whole numbers, so no sine is asked for.
"""

import argparse
import base64
import importlib.util
import json
from pathlib import Path
import struct
import zlib

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


qr = load("qr-oracle")
values = load("image-oracle")
Image = values.Image

OPS = values.OPS
SOURCE = "scripts/bitsmixer/qr-read-oracle.py"
OP = "image.qr.read"
FOLDER = "image/qr-read"
MESSAGE = "Meet at the old mill at noon on Monday."
TICKET = "https://example.com/ticket?id=4821&seat=12C"

# ---- modules that other programs drew --------------------------------------------------------------

# (name, columns, rows, the modules row after row with the leftmost in the high bit, text, details)
OTHERS = [
    ("node-qrcode", 33, 33,
     "fe623d3fc11092506ebae3abb7512495dbac7ca2ec1591bd07faaaaafe01d53a00be245b3e28cb7c9be9d1f2928d"
     "26af01d460a9f8c36f69271e3de7b99dd21a0fe49f5140d8facf5a9bdaa7eb1e8ca111dbc0618349ccee3e533649"
     "69cb0550953b8faef4d2fc804e3c45ff94d2ea905bff31cbac79efd5d6792656eb2621d104760e1cfecbc2d100",
     TICKET, {}),
    ("qrcode-generator", 33, 33,
     "fe623d3fc11092506ebae3abb7512495dbac7ca2ec1591bd07faaaaafe01d53a00be245b3e28cb7c9be9d1f2928d"
     "26af01d460a9f8c36f69271e3de7b99dd21a0fe49f5140d8facf5a9bdaa7eb1e8ca111dbc0618349ccee3e533649"
     "69cb0550953b8faef4d2fc804e3c45ff94d2ea905bff31cbac79efd5d6792656eb2621d104760e1cfecbc2d100",
     TICKET, {}),
    ("qrcode-svg", 33, 33,
     "fea3c7bfc12eb8106ead5c6bb75818c5dba97a5aec1576e507faaaaafe00efa8003f4464ded49343df79e5802040"
     "8a5d5e2330f7b57847ab26e2bda19cf6f06f487f2b6a759a8479437875959a9510bb097b0abfa357a7a87bc868ba"
     "ac5aa70b928262760d9bfc8013dbc77fb1d92a90583f115bab8b8fd5d6d2ecdaebddd5d5048c8691fe54cdc400",
     TICKET, {}),
    ("qrcode.react", 29, 29,
     "fe2333fc123cd06ea462bb749745dba4b72ec11e8907faaaafe012df00ef8cc620aaf2525e8e00ef79dad92a6365"
     "e59ed933262882177812cbaaa62e7e592ef1736cfeb1a6f95ed3ab6d75f8007b0c5ffa9aeb705ebd19baa84f85d2"
     "e265eeaf8273055fb42fefb79980",
     TICKET, {}),
    ("uqr", 29, 29,
     "fe2333fc123cd06ea462bb749745dba4b72ec11e8907faaaafe012df00ef8cc620aaf2525e8e00ef79dad92a6365"
     "e59ed933262882177812cbaaa62e7e592ef1736cfeb1a6f95ed3ab6d75f8007b0c5ffa9aeb705ebd19baa84f85d2"
     "e265eeaf8273055fb42fefb79980",
     TICKET, {}),
    ("python-qrcode", 33, 33,
     "fe623d3fc11092506ebae3abb7512495dbac7ca2ec1591bd07faaaaafe01d53a00be245b3e28cb7c9be9d1f2928d"
     "26af01d460a9f8c36f69271e3de7b99dd21a0fe49f5140d8facf5a9bdaa7eb1e8ca111dbc0618349ccee3e533649"
     "69cb0550953b8faef4d2fc804e3c45ff94d2ea905bff31cbac79efd5d6792656eb2621d104760e1cfecbc2d100",
     TICKET, {}),
    ("segno", 29, 29,
     "fe9e63fc1327906e8ba4bb7418b5dba52b2ec1145107faaaafe016b200da73da0d624dad91cc7128f0f1b4937db0"
     "b0b8a085fd2efe66b2ba34553227b94462dcc5b09de4f3ab1808ccfa84ff0040f463f93deb10440b12baad1fd5d6"
     "79086e9a456f05104bdfe9abe800",
     TICKET, {}),
    ("segno, Micro QR", 11, 11,
     "feb05aea5d0baf04ffa003ce6a33c180",
     "12345", {"kind": "Micro QR", "version": "M1"}),
    ("Micro QR M1", 11, 11,
     "feb042ebdd3ba305bfa004c109f67e80",
     "123", {"kind": "Micro QR", "version": "M1"}),
    ("rMQR R7x43-M", 43, 7,
     "feaaaeaaaaf04b9f702b16eaeabde97fdd30f8fc511ba338fe532b05f777c3f47faaabaaaaf8",
     "ABCDEFG", {"kind": "rMQR", "version": "R7x43", "errorCorrection": "M"}),
    ("rMQR R7x139-H", 139, 7,
     "feaaaabaaaaaabaaaaaabaaaaaabaaaaaaf05ba895b22bb3dd9b20d572318d596f2106e84f89f00aec2eb76b95e2"
     "3fac0e2093afdd3c46a19966176b2ca325c902a968c6211baf7d2fdaf21eb9e5fc77e9641cbfebc8ab0519a4d57a"
     "8b5d254e31d2de6a45f3b02c7faaaaaeaaaaaaeaaaaaaeaaaaaaeaaaaaf8",
     "1234567890,ABCDEFGHIJKLMOPQRSTUVW", {"kind": "rMQR", "version": "R7x139", "errorCorrection": "H"}),
    ("rMQR R9x59-H", 59, 9,
     "feaabaaaabaaaaf0427dd2ff521796eb72ef200fe5f4dd7ad18f6624b82ba10b7eac58af3f05249d4465eca47f9f"
     "3f5ba1e425a801cf6e17f5b9b1eaaabaaaabaaabe0",
     "ABCDEFGHIJKLMN", {"kind": "rMQR", "version": "R9x59", "errorCorrection": "H"}),
    ("rMQR R9x77-M", 77, 9,
     "feaaaaeaaaaabaaaaabc13b71deed7fd73d7b76ea53979996c0ef5625b7517e46f4eb4cdaeae6ba0f28f7b075bf5"
     "076fc12b70931437512437c7f858d3d2824ce58276a00be035fb1f05831f71eaaaaaeaaaaabaaaaaf8",
     "__ABCDEFGH__1234567890___ABCDEFGHIJK", {"kind": "rMQR", "version": "R9x77", "errorCorrection": "M"}),
    ("rMQR R11x27-H", 27, 11,
     "feaaaaf04c0256e84d11dd7b4fcba5663b05cb3cbf8232f8008891f22b7eb6fdcf47aaaaaf80",
     "ABCDEF", {"kind": "rMQR", "version": "R11x27", "errorCorrection": "H"}),
    ("rMQR R13x27-M", 27, 13,
     "feaaaaf0436e36eb26dcdd35a8cbafea070469cdbf88a13807698eeda5b3ee428446d235aac44aa11eaaaabe",
     "AB貫12345AB", {"kind": "rMQR", "version": "R13x27", "errorCorrection": "M", "encodings": ["shift_jis"],
      "encodingRule": "stated"}),
    ("rMQR R15x59-M", 59, 15,
     "feaabaaaabaaaaf04775f037515476ebb4ee91df3039dd416507484fb70bac73150cdbbd1f052a09dcf5d8483f93"
     "9e86f458ef8805c10f82300f1acd45f1ab0d1a832da3f0e0328ce2ba863ff691b69edf9ad712875c538f1f12c3a5"
     "0cfb26eb2261dfdc9d912c7aaaaeaaaaeaaaf8",
     # The test names it H; the symbol's format information is M's
     "01095240000591092112345678p901\x1d101234567p\x1d17231120", {"kind": "rMQR", "version": "R15x59", "errorCorrection": "M", "gs1": True}),
    ("rMQR R17x99-H", 99, 17,
     "feaaabaaaaaaeaaaaabaaaaaf045f752d4cf962dd5a5c15896ea8e0ebb825bd29038fa16b2dd1a684627a7c90d76"
     "a0247e8ba165548a70dfa11cbf45553305917cc5cb143a73a7982ac7bfad0353b2f093ab5e64402d7806db26425d"
     "841383cd4816cec05c8bddf39c5489d3345264e8fa47d3016f105f5a658b001ad898e6fd3e61e545e644fc32bb39"
     "9a2b2ab1de059d5787cb893081b35642b7fad91156affe142c28b785cb5453be1a97d47db13de584cdbdd02daf17"
     "35add9d574e2f3053eb4a955e0f1eaaaabaaaaaaeaaaaabaaaabe0",
     "1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890________________________", {"kind": "rMQR", "version": "R17x99", "errorCorrection": "H"}),
]


def unpacked(columns, rows, bits):
    raw = bytes.fromhex(bits)
    flat = "".join(f"{b:08b}" for b in raw)
    assert len(flat) - columns * rows in range(8)
    return [[int(v) for v in flat[y * columns:(y + 1) * columns]] for y in range(rows)]


def level_and_mask(m):
    """What a QR code's own format information says, read from beside its top-left finder"""
    n = len(m)
    got = [m[i][8] for i in range(6)] + [m[7][8], m[8][8], m[8][7]] + [m[8][14 - i]
                                                                      for i in range(9, 15)]
    word = sum(b << i for i, b in enumerate(got))
    for level in qr.LEVELS:
        for mask in range(8):
            if qr.format_bits(level, mask) == word:
                return (n - 17) // 4, level, mask
    return None


def read(m):
    """The bytes of a QR code without a fault in it, from its modules alone"""
    version, level, mask = level_and_mask(m)
    plain = [row[:] for row in m]
    qr.apply_mask(plain, version, mask)
    words = qr.read_codewords(plain, version)
    data = qr.codeword_counts(version, level)[1]
    # Which codeword lies where: the encoder's own interleaving of their numbers
    places = interleaved(version, level)
    ordered = [words[places.index(i)] for i in range(data)]
    assert qr.final_codewords(ordered, version, level) == words
    bits = "".join(f"{w:08b}" for w in ordered)
    at, out = 0, b""

    def take(n):
        nonlocal at
        at += n
        return int(bits[at - n:at] or "0", 2)
    while len(bits) - at >= 4 and (mode := take(4)):
        name = {1: "numeric", 2: "alphanumeric", 4: "byte"}[mode]
        count = take(qr.count_bits(name, version))
        if name == "byte":
            out += bytes(take(8) for _ in range(count))
        elif name == "numeric":
            for i in range(0, count, 3):
                k = min(3, count - i)
                out += f"{take((4, 7, 10)[k - 1]):0{k}d}".encode()
        else:
            for _ in range(count // 2):
                out += "".join(qr.ALNUM[v] for v in divmod(take(11), 45)).encode()
            if count % 2:
                out += qr.ALNUM[take(6)].encode()
    return out


def interleaved(version, level):
    """The number of the data codeword at each place, block after block taken in turns (clause 7.6)"""
    total, data = qr.codeword_counts(version, level)
    blocks = qr.BLOCKS[level][version - 1]
    short, longs = data // blocks, data % blocks
    starts = [i * short + max(0, i - (blocks - longs)) for i in range(blocks)]
    sizes = [short + (i >= blocks - longs) for i in range(blocks)]
    return [starts[b] + i for i in range(short + 1) for b in range(blocks) if i < sizes[b]]


def rmqr_level(m):
    """What the format information beside an rMQR code's finder says (ISO/IEC 23941)"""
    bits = [m[y][11] for y in (3, 2, 1)] + [m[y][x] for x in (10, 9, 8) for y in (5, 4, 3, 2, 1)]
    word = int("".join(map(str, bits)), 2) ^ 0b011111101010110010
    assert qr.bch(word >> 12, 0b1111100100101, 12) == word
    return "H" if word >> 17 else "M"


# ---- segments ------------------------------------------------------------------------------------

GROUP = "\x1d"
MODES = {"numeric": 1, "alphanumeric": 2, "byte": 4, "kanji": 8, "hanzi": 13}


def eci(number):
    return ("eci", number)


def count_bits(mode, version):
    band = 0 if version <= 9 else 1 if version <= 26 else 2
    return (8, 10, 12)[band] if mode in ("kanji", "hanzi") else qr.count_bits(mode, version)


def pairs(data):
    return [(data[i], data[i + 1]) for i in range(0, len(data), 2)]


def segment_bits(segments, version):
    """None when a segment is longer than the version can count"""
    b = qr.Bits()
    for mode, value in segments:
        if mode == "eci":
            b.add(7, 4)
            if value < 1 << 7:
                b.add(value, 8)
            elif value < 1 << 14:
                b.add(0b10 << 14 | value, 16)
            else:
                b.add(0b110 << 21 | value, 24)
        elif mode == "gs1":
            b.add(5, 4)
        elif mode == "industry":
            b.add(9, 4)
            b.add(value, 8)
        elif mode == "sequence":
            place, of, parity = value
            b.add(3, 4)
            b.add(place - 1, 4)
            b.add(of - 1, 4)
            b.add(parity, 8)
        elif mode in ("kanji", "hanzi"):
            b.add(MODES[mode], 4)
            if mode == "hanzi":
                b.add(1, 4)  # the subset: GB 2312
            b.add(len(value) // 2, count_bits(mode, version))
            for hi, lo in pairs(value):
                if mode == "kanji":
                    v = (hi << 8 | lo) - (0x8140 if hi < 0xE0 else 0xC140)
                    b.add((v >> 8) * 0xC0 + (v & 0xFF), 13)
                else:
                    b.add((hi - (0xA1 if hi < 0xB0 else 0xA6)) * 0x60 + lo - 0xA1, 13)
        else:
            if len(value) >= 1 << count_bits(mode, version):
                return None
            b.bits += qr.stream(value, mode, version, False)
    return b.bits


def symbol(segments, level="M", version=None, mask=None, spoil=()):
    """(version, level, mask, modules). `spoil` flips every bit of these codewords, counted as they
    lie in the symbol"""
    for v in [version] if version else range(1, 41):
        bits = segment_bits(segments, v)
        room = qr.codeword_counts(v, level)[1] * 8
        if bits is not None and len(bits) <= room:
            break
    else:
        raise AssertionError("doesn't fit")
    bits += [0] * min(4, room - len(bits))
    bits += [0] * (-len(bits) % 8)
    words = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]
    for i in range(room // 8 - len(words)):
        words.append((0xEC, 0x11)[i % 2])
    final = qr.final_codewords(words, v, level)
    for i in spoil:
        final[i] ^= 0xFF
    plain = qr.base_matrix(v)
    qr.place_data(plain, v, final)

    def masked(k):
        m = [row[:] for row in plain]
        qr.apply_mask(m, v, k)
        qr.place_format(m, level, k)
        return m
    if mask is None:
        scores = [qr.penalty(masked(k)) for k in range(8)]
        mask = scores.index(min(scores))
    return v, level, mask, masked(mask)


# ---- Micro QR --------------------------------------------------------------------------------------

# By version and level (ISO/IEC 18004, Tables 7 and 9): the symbol number of the format information,
# the bits of data, the error correction codewords. A last codeword of 4 bits in M1 and M3
MICRO = {(1, ""): (0, 20, 2), (2, "L"): (1, 40, 5), (2, "M"): (2, 32, 6), (3, "L"): (3, 84, 6),
         (3, "M"): (4, 68, 8), (4, "L"): (5, 128, 8), (4, "M"): (6, 112, 10), (4, "Q"): (7, 80, 14)}
MICRO_MASKS = [qr.MASKS[k] for k in (1, 4, 6, 7)]
# Annex I's second example: 01234567 at M2-L
MICRO_ISO = ("0100000000011000101011001100001100000000", "1000011000001101001000101010111000110000")


def micro_bits(mode, data, version, level):
    """The data's bits and the correction's"""
    _, room, ec = MICRO[version, level]
    order = ("numeric", "alphanumeric", "byte", "kanji").index(mode)
    b = qr.Bits()
    b.add(order, version - 1)
    b.add(len(data), version + 2 - (order > 0) - (order == 3))
    # The same characters' bits as in a QR code, after its 4 bits of mode and its count
    b.bits += qr.stream(data, mode, 1, False)[4 + qr.count_bits(mode, 1):]
    bits = b.bits + [0] * min(2 * version + 1, room - len(b.bits))
    assert len(bits) <= room
    bits += [0] * min(-len(bits) % 8, room - len(bits))
    pads = 0
    while room - len(bits) >= 8:
        bits += [int(c) for c in f"{(0xEC, 0x11)[pads % 2]:08b}"]
        pads += 1
    bits += [0] * (room - len(bits))
    # The codeword of 4 bits counts as 8 with zeros after it
    words = [int("".join(map(str, bits[i:i + 8])).ljust(8, "0"), 2) for i in range(0, room, 8)]
    return bits, [v >> k & 1 for v in qr.ec_codewords(words, ec) for k in range(7, -1, -1)]


def micro(mode, data, version, level, mask, spoil=()):
    """`spoil`: the bits of data and error correction that are turned over"""
    n = 9 + 2 * version
    m = [[0] * n for _ in range(n)]
    free = [[x > 0 and y > 0 and not (x < 9 and y < 9) for x in range(n)] for y in range(n)]
    for y in range(7):
        for x in range(7):
            m[y][x] = int(max(abs(x - 3), abs(y - 3)) != 2)
    for i in range(8, n):
        m[0][i] = m[i][0] = 1 - i % 2
    a, b = micro_bits(mode, data, version, level)
    rest = iter([bit ^ (i in spoil) for i, bit in enumerate(a + b)])
    for i, x in enumerate(range(n - 1, 0, -2)):
        for y in range(n) if i % 2 else reversed(range(n)):
            for col in (x, x - 1):
                if free[y][col]:
                    m[y][col] = next(rest) ^ int(MICRO_MASKS[mask](y, col))
    assert next(rest, None) is None
    f = qr.bch(MICRO[version, level][0] << 2 | mask, 0b10100110111, 10) ^ 0x4445
    for i in range(8):
        m[8][1 + i] = f >> 14 - i & 1
        m[1 + i][8] = f >> i & 1
    return m


class Micro:
    def __init__(self, mode, data, version, level, mask):
        self.m = micro(mode, data, version, level, mask)
        self.bytes, self.text, self.fault = data, data.decode("utf-8"), None
        self.details = {"kind": "Micro QR", "version": f"M{version}", "mask": mask,
                        "bytes": len(data), "encodings": ["utf-8"], "encodingRule": "utf8"}
        # With a codeword of 4 bits, which costs no correction
        if version % 2:
            self.details["unusedCorrection"] = 1
        if level:
            self.details["errorCorrection"] = level


# AIM ITS/04-023's numbers, as Python and as the engine call them. No Python codec for 170 (the 646
# invariant set): only ASCII is written with it here
ENCODINGS = {
    0: ("cp437", "ibm437"), 1: ("latin-1", "iso-8859-1"), 3: ("latin-1", "iso-8859-1"),
    4: ("iso8859-2", "iso-8859-2"), 7: ("iso8859-5", "iso-8859-5"), 9: ("iso8859-7", "iso-8859-7"),
    18: ("iso8859-16", "iso-8859-16"), 20: ("shift_jis", "shift_jis"),
    21: ("cp1250", "windows-1250"), 22: ("cp1251", "windows-1251"), 23: ("cp1252", "windows-1252"),
    24: ("cp1256", "windows-1256"), 25: ("utf-16-be", "utf-16be"), 26: ("utf-8", "utf-8"),
    27: ("ascii", "utf-8"), 28: ("big5", "big5"), 29: ("gb2312", "gbk"), 30: ("euc-kr", "euc-kr"),
    31: ("gbk", "gbk"), 32: ("gb18030", "gb18030"), 33: ("utf-16-le", "utf-16le"),
    34: ("utf-32-be", "utf-32be"), 35: ("utf-32-le", "utf-32le"), 170: ("ascii", "utf-8"),
}


def is_utf8(b):
    try:
        b.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


class Code:
    """A code, and what Read QR has to say of it"""

    def __init__(self, segments, level="M", version=None, mask=None, spoil=()):
        if isinstance(segments, (str, bytes)):
            data = segments.encode() if isinstance(segments, str) else segments
            segments = [(qr.mode_of(data, False), data)]
        self.version, level, mask, self.m = symbol(segments, level, version, mask, spoil)
        self.bytes, parts = b"", []
        gs1 = any(mode == "gs1" for mode, _ in segments)
        stated = [value for mode, value in segments if mode == "eci"]
        loose = b"".join(v for mode, v in segments if mode in ("numeric", "alphanumeric", "byte"))
        rest = "utf-8" if is_utf8(loose) else "latin-1"
        now = ENCODINGS[3] if stated else (rest, {"latin-1": "iso-8859-1"}.get(rest, rest))
        self.sequence, self.fault = None, None
        for mode, value in segments:
            how = now
            if mode == "eci":
                now = ENCODINGS.get(value)
                self.fault = self.fault or (None if now else value)
                continue
            if mode == "sequence":
                self.sequence = {"place": value[0], "of": value[1], "parity": str(value[2])}
            if mode == "industry":
                # The application indicator is sent before the data (ISO/IEC 18004)
                value, mode = b"%02d" % value, "byte"
            if mode in ("gs1", "sequence"):
                continue
            if mode == "alphanumeric" and gs1:
                value = value.replace(b"%%", b"\0").replace(b"%", GROUP.encode()).replace(b"\0", b"%")
            # A stated encoding is that of the bytes, however they're packed (ISO/IEC 18004)
            if mode == "kanji" and not stated:
                how = ENCODINGS[20]
            if mode == "hanzi" and not stated:
                how = (ENCODINGS[32][0], "gb18030")
            self.bytes += value
            if how and value:
                if parts and parts[-1][0] == how:
                    parts[-1][1] += value
                else:
                    parts.append([how, value])
        self.text = "".join(value.decode(how[0], errors="replace") for how, value in parts)
        names = [how[1] for how, _ in parts]
        self.details = {"kind": "QR", "version": self.version, "errorCorrection": level,
                        "mask": mask, "bytes": len(self.bytes), "encodings": list(dict.fromkeys(names)),
                        "inverted": False, "mirrored": False}
        modes = {mode for mode, value in segments if mode not in ("eci", "gs1", "sequence", "industry")}
        if self.fault is not None:
            self.text = None
            self.details |= {"encodingRule": "bytes" if self.fault == 899 else "unknown",
                             "statedEncoding": self.fault}
        else:
            self.details["encodingRule"] = (
                "stated" if stated else "mode" if modes and modes <= {"kanji", "hanzi"}
                else "utf8" if rest == "utf-8" else "latin1")
        if gs1:
            self.details["gs1"] = True
        if self.sequence:
            self.details["sequence"] = self.sequence
        if qr.BLOCKS[level][self.version - 1] == 1:
            # What is left of the errors that the one block can correct
            ec = qr.EC_PER_BLOCK[level][self.version - 1]
            can = ec // 2
            self.details["unusedCorrection"] = 1 if not spoil else round((ec - 2 * len(spoil)) / ec, 2)
            assert len(spoil) <= can


class Drawn:
    """A code of another program's: its modules, its text and what is known of it"""

    def __init__(self, name):
        _, columns, rows, bits, self.text, details = next(o for o in OTHERS if o[0] == name)
        self.m = unpacked(columns, rows, bits)
        self.bytes = self.text.encode("shift_jis" if "shift_jis" in details.get("encodings", ())
                                      else "utf-8")
        self.details = {"kind": "QR", "encodings": ["utf-8"], "encodingRule": "utf8", **details}
        self.fault = None
        if self.details["kind"] == "rMQR":
            assert rmqr_level(self.m) == self.details["errorCorrection"], name
        if self.details["kind"] == "QR":
            straight = self.m
            facts = level_and_mask(self.m)
            if not facts:
                # qrcode-svg takes a module's row for its column: it draws the mirror's code
                straight = [list(row) for row in zip(*self.m)]
                facts = level_and_mask(straight)
                self.details["mirrored"] = True
            assert read(straight) == self.bytes, name
            self.details |= dict(zip(("version", "errorCorrection", "mask"), facts))


# ---- pictures --------------------------------------------------------------------------------------

def flat(m, unit=4, quiet=4, dark=0, light=255):
    """A code's grey picture, `unit` pixels a module and `quiet` light modules around it"""
    w = (len(m[0]) + 2 * quiet) * unit
    edge = [[light] * w for _ in range(quiet * unit)]
    body = []
    for row in m:
        line = [light] * (quiet * unit)
        for v in row:
            line += [dark if v else light] * unit
        line += [light] * (quiet * unit)
        body += [line[:] for _ in range(unit)]
    return [r[:] for r in edge] + body + [r[:] for r in edge]


def blank(w, h, v=255):
    return [[v] * w for _ in range(h)]


def placed(into, picture, x, y):
    for r, row in enumerate(picture):
        into[y + r][x:x + len(row)] = row
    return into


def solve(rows):
    """Gauss-Jordan elimination of an n x (n + 1) system"""
    n = len(rows)
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(rows[r][c]))
        rows[c], rows[p] = rows[p], rows[c]
        lead = rows[c][c]
        rows[c] = [v / lead for v in rows[c]]
        for r in range(n):
            if r != c and rows[r][c]:
                f = rows[r][c]
                rows[r] = [a - f * b for a, b in zip(rows[r], rows[c])]
    return [row[n] for row in rows]


def drawn(picture, corners, w, h, around=255):
    """The picture with its corners (top left, top right, bottom right, bottom left) put at these
    points of a w x h picture: the plane seen from an angle"""
    pw, ph = len(picture[0]), len(picture)
    system = []
    for (x, y), (u, v) in zip(corners, ((0, 0), (pw, 0), (pw, ph), (0, ph))):
        system.append([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
        system.append([0, 0, 0, x, y, 1, -v * x, -v * y, v])
    a, b, c, d, e, f, g, k = solve(system)
    out = []
    for y in range(h):
        line = []
        for x in range(w):
            total = 0
            for sy in (0.125, 0.375, 0.625, 0.875):
                for sx in (0.125, 0.375, 0.625, 0.875):
                    px, py = x + sx, y + sy
                    z = g * px + k * py + 1
                    u, v = (a * px + b * py + c) / z, (d * px + e * py + f) / z
                    total += picture[int(v)][int(u)] if 0 <= u < pw and 0 <= v < ph else around
            line.append((total + 8) // 16)
        out.append(line)
    return out


def blurred(picture, r):
    """Each pixel the mean of the (2r + 1) x (2r + 1) around it"""
    h, w = len(picture), len(picture[0])
    near = [[min(max(i + d, 0), n - 1) for d in range(-r, r + 1)] for n in (w, h)
            for i in range(n)]
    across, down = near[:w], near[w:]
    side = [[sum(row[i] for i in across[x]) for x in range(w)] for row in picture]
    n = (2 * r + 1) ** 2
    return [[(sum(side[i][x] for i in down[y]) + n // 2) // n for x in range(w)] for y in range(h)]


def numbers(seed):
    """The minimal standard generator: 16,807 to its powers, mod 2^31 - 1"""
    while True:
        seed = seed * 16807 % 2147483647
        yield seed


def noisy(picture, most, seed):
    at = numbers(seed)
    return [[min(255, max(0, v + next(at) % (2 * most + 1) - most)) for v in row] for row in picture]


def lit(picture, left, right):
    """Light that falls from the left: `left` and `right` of 256 of each pixel's value"""
    w = len(picture[0])
    return [[v * (left + (right - left) * x // w) >> 8 for x, v in enumerate(row)] for row in picture]


def turned(m, times):
    for _ in range(times):
        m = [list(row) for row in zip(*m[::-1])]
    return m


def mirrored(m):
    return [row[::-1] for row in m]


def negative(picture):
    return [[255 - v for v in row] for row in picture]


def grey1(picture):
    """In 1 bit a pixel"""
    w = len(picture[0])
    lines = []
    for row in picture:
        bits = "".join("1" if v >= 128 else "0" for v in row).ljust(-(-w // 8) * 8, "0")
        lines.append(int(bits, 2).to_bytes(len(bits) // 8, "big"))
    return Image(values.GREY1, w, len(picture), b"".join(lines))


def grey8(picture):
    return Image(values.GREY8, len(picture[0]), len(picture), bytes(v for row in picture for v in row))


def coloured(picture, fmt, dark, light, **more):
    """In another pixel format: the bytes of a dark and of a light pixel"""
    return Image(fmt, len(picture[0]), len(picture),
                 b"".join(dark if v < 128 else light for row in picture for v in row), **more)


def ink(c, unit=2, quiet=4):
    return flat(c.m, unit, quiet)


# ---- cases -----------------------------------------------------------------------------------------

def error(key, **said):
    return {"error": {"key": f"{OP}.errors.{key}", "values": {k: str(v) for k, v in said.items()}}}


def case(name, image, codes, code=None, **more):
    """`codes` in the order they're to be found; `more` goes into the first code's details"""
    details = [dict(c.details) for c in codes]
    if details:
        details[0] |= more
    out = {"count": {"hex": struct.pack("<BBHB", 0, 0, 8, len(codes)).hex()},
           "all": {"list": {"type": "bytes", "items": [hexed(c.bytes) for c in codes]}},
           "details": {"jsonSubset": details}}
    number = 1 if code is None else code
    chosen = codes[number - 1:][:1] if number > 0 else []
    if chosen:
        out["data"] = hexed(chosen[0].bytes)
        if chosen[0].fault is None:
            said = hexed(chosen[0].text.encode())
            out["text"] = {"text": chosen[0].text} if "hex" in said else said
        elif chosen[0].fault == 899:
            out["text"] = error("notText")
        else:
            out["text"] = error("unknownEncoding", number=chosen[0].fault)
    else:
        white = not codes and all(px == (255,) * 4 for row in image.rgba8() for px in row)
        gone = (error("allWhite") if white else error("none", width=image.width, height=image.height) if not codes
                else error("oneCode") if len(codes) == 1 else error("noCode", count=len(codes)))
        out |= {"data": gone, "text": gone}
    PICTURES[name] = image
    return {"name": name, "params": {} if code is None else {"code": code},
            "in": {"in": image.short or {"base64": base64.b64encode(image.value).decode()}},
            "types": {"in": "image"}, "out": out}


PICTURES = {}


def hexed(data):
    """Bytes as a vector says them: a text over and over when they're that and long"""
    for n in range(1, 41):
        if len(data) > 500 and data == (data[:n] * (len(data) // n + 1))[:len(data)]:
            return {"generate": {"pattern": "repeat", "text": data[:n].decode(), "size": len(data)}}
    return {"hex": data.hex()}


def box(x, y, w, h=None):
    h = h or w
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]


def content_cases():
    """What a code holds, each drawn straight"""
    out = []

    def add(name, segments, level="M", version=None, mask=None, unit=2, spoil=(), **more):
        c = Code(segments, level, version, mask, spoil)
        n = len(c.m) * unit
        out.append(case(name, grey1(ink(c, unit)), [c],
                        corners=box(4 * unit, 4 * unit, n), **more))
        return c
    iso = add("ISO/IEC 18004, Annex I: 01234567 at 1-M", "01234567")
    assert (iso.version, iso.bytes) == (1, b"01234567")
    for level in qr.LEVELS:
        for data in ("20261226", "HELLO WORLD $%*+-./:", "https://example.com/?a=1&b=ü"):
            add(f"{data} at level {level}", data, level)
    for version in (2, 6, 7, 9, 10, 14, 20, 21, 26, 27, 32, 39, 40):
        for level in ("L", "H") if version in (7, 40) else ("M",):
            add(f"version {version}-{level}", f"version {version}-{level}", level, version,
                unit=2 if version < 27 else 1)
    add("version 40-L with 2,953 bytes", [("byte", (b"as full as a code can be. " * 114)[:2953])], "L")
    add("7,089 digits", [("numeric", (b"0123456789" * 709)[:7089])], "L")
    for mask in range(8):
        add(f"mask {mask}", "Which mask", version=2, mask=mask)
    for unit in (1, 3, 5):
        add(f"{unit} pixels a module", TICKET, unit=unit)
    add("nothing in it", [("byte", b"")])
    add("a zero byte and every byte after it", [("byte", bytes(range(256)))])

    # Which encoding: none stated
    add("no encoding stated, UTF-8", [("byte", "Grüße, 日本 🙂".encode())])
    add("no encoding stated, not UTF-8: Latin-1", [("byte", "Grüße".encode("latin-1"))])
    add("no encoding stated, windows-1251 bytes: Latin-1 all the same",
        [("byte", "Привет".encode("cp1251"))])
    add("Kanji", [("kanji", "漢字日本語".encode("shift_jis"))])
    add("Kanji of both ranges between other text",
        [("byte", "ü ".encode()), ("kanji", "亜熙".encode("shift_jis")), ("numeric", b"2026")])
    add("Kanji after bytes that aren't UTF-8", [("byte", b"\xfc "), ("kanji", "漢字".encode("shift_jis"))])
    add("Hanzi", [("hanzi", "二维码".encode("gb2312"))])
    add("digits, capitals and bytes in one code",
        [("numeric", b"0123456789"), ("alphanumeric", b"HELLO"), ("byte", b"world")])
    # Stated
    for number, text in ((0, "½ é"), (1, "Grüße"), (3, "Grüße"), (4, "Łódź"), (7, "Привет"),
                         (9, "αβγ"), (18, "Ștefan"), (20, "日本ABC"), (21, "Łódź"),
                         (22, "Привет"), (23, "€ “x”"), (24, "سلام"), (25, "Grüße 日本"),
                         (26, "Grüße 日本"), (27, "ASCII"), (28, "中文"), (29, "中文"), (30, "한국어"),
                         (31, "镕"), (32, "㐂"), (33, "Ab 日"), (34, "A🙂"), (35, "A🙂"), (170, "ASCII")):
        add(f"ECI {number}", [eci(number), ("byte", text.encode(ENCODINGS[number][0]))])
    add("two encodings in one code", [eci(7), ("byte", "Да".encode("iso8859-5")), eci(26),
                                       ("byte", "日本".encode())])
    add("bytes before the first ECI", [("byte", b"\xfc"), eci(26), ("byte", "ü".encode())])
    add("ECI 20 with Kanji", [eci(20), ("byte", b"No. "), ("kanji", "漢字".encode("shift_jis"))])
    soft = "ほげ".encode()
    add("ECI 26, some of its bytes packed as Kanji",
        [eci(26), ("byte", soft[:1]), ("kanji", soft[1:5]), ("byte", soft[5:])])
    add("ECI 26 over bytes that aren't UTF-8", [eci(26), ("byte", b"a\xffb")])
    add("ECI 899: bytes", [eci(899), ("byte", bytes(range(8)))])
    add("ECI 40, which has no meaning", [eci(40), ("byte", b"abc")])
    add("ECI 999999", [eci(999999), ("byte", b"abc")])
    # FNC1 and sequences
    add("GS1, the group separator written as %",
        [("gs1", None), ("alphanumeric", b"0109524000059109211234%10ABC%%1")])
    add("GS1 in bytes", [("gs1", None), ("byte", b"0109524000059109211234\x1d10abc")])
    add("FNC1 in second position", [("industry", 37), ("alphanumeric", b"AA1234BBB112")])
    for place in (1, 16):
        add(f"code {place} of 16", [("sequence", (place, 16, 0xA5)), ("byte", b"part")])
    # Errors corrected: version 1-H has 17 correction codewords for its 9, and corrects 8
    for wrong in (1, 4, 8):
        add(f"{wrong} codewords of 26 spoilt", "QR", "H", 1, spoil=range(0, 3 * wrong, 3))
    return out


def damaged_none():
    c = Code("QR", "H", 1)
    m = symbol([("alphanumeric", b"QR")], "H", 1, c.details["mask"], range(0, 18, 1))[3]
    return m


def picture_cases():
    """Codes as cameras and scanners show them"""
    out = []

    def add(name, picture, codes, code=None, **more):
        out.append(case(name, picture, codes, code, **more))
    t = Code(TICKET)
    small = Code("https://example.com")
    n = len(t.m)
    assert n == 33
    for times, name in ((1, "a quarter turn"), (2, "upside down"), (3, "three quarters")):
        add(name, grey1(flat(turned(t.m, times), 2)), [t])
    add("in a mirror", grey1(flat(mirrored(t.m), 2)), [t], mirrored=True)
    add("in a mirror and a quarter turn", grey1(flat(turned(mirrored(t.m), 1), 2)), [t], mirrored=True)
    add("light on dark", grey1(negative(flat(t.m, 2))), [t], inverted=True, corners=box(8, 8, 66))
    add("light on dark in a mirror", grey1(negative(flat(mirrored(t.m), 2))), [t], inverted=True,
        mirrored=True)
    add("no quiet zone: the code fills the picture", grey1(flat(t.m, 3, 0)), [t], corners=box(0, 0, 99))
    add("one light module around it", grey1(flat(t.m, 3, 1)), [t], corners=box(3, 3, 99))
    edge = placed(blank(160, 140), flat(small.m, 3, 0), 160 - 75, 140 - 75)
    add("in the bottom right corner of the picture", grey1(edge), [small], corners=box(85, 65, 75))
    edge = placed(blank(160, 140), flat(small.m, 3, 0), 0, 30)
    add("at the left edge", grey1(edge), [small], corners=box(0, 30, 75))

    # Turned and seen from an angle: whole numbers for the four corners of the quiet zone
    flat3 = flat(small.m, 4, 4)
    tilts = {
        "turned by about 10 degrees": ((24, 2), (142, 23), (121, 141), (3, 120)),
        "turned by about 45 degrees": ((85, 0), (170, 85), (85, 170), (0, 85)),
        "turned by about 200 degrees": ((142, 121), (24, 142), (3, 24), (121, 3)),
        "seen from the left": ((5, 5), (125, 25), (125, 115), (5, 135)),
        "seen from below": ((25, 5), (115, 5), (138, 118), (2, 118)),
        "seen from a corner": ((8, 14), (130, 4), (108, 116), (24, 134)),
    }
    for name, corners in tilts.items():
        w = max(x for x, _ in corners) + 4
        h = max(y for _, y in corners) + 4
        add(name, grey8(drawn(flat3, corners, w, h)), [small])
        if "from" in name:
            add(f"{name}, in 1 bit a pixel", grey1(drawn(flat3, corners, w, h)), [small])
    big = Code("version 14-M", version=14)
    add("version 14, turned a little", grey1(drawn(flat(big.m, 4), ((20, 0), (322, 18), (304, 320),
                                                                  (2, 302)), 324, 324)), [big])
    # Light, focus and noise
    base = flat(small.m, 3, 3)
    add("out of focus", grey8(blurred(base, 1)), [small])
    add("grey on grey", grey8(flat(small.m, 3, 3, 110, 140)), [small])
    add("light from the left", grey8(lit(flat(small.m, 3, 3, 40, 250), 256, 60)), [small])
    add("noise", grey8(noisy(flat(small.m, 3, 3, 60, 190), 40, 315)), [small])
    add("noise, turned and out of focus",
        grey8(noisy(blurred(drawn(flat3, tilts["turned by about 10 degrees"], 146, 146), 1), 25, 7)),
        [small])
    # Read only once the gaps are closed, which is the search's second try
    dots = [[255 if x % 5 == 4 or y % 5 == 4 else v for x, v in enumerate(row)]
            for y, row in enumerate(flat(small.m, 5))]
    add("a light line between the modules", grey1(dots), [small])

    # Several
    names = ("top left", "top right", "in the middle", "at the bottom")
    codes = [Code(f"{i + 1}: {name}") for i, name in enumerate(names)]
    sheet = blank(260, 300)
    for c, (x, y, unit) in zip(codes, ((0, 0, 2), (150, 0, 3), (60, 104, 2), (100, 180, 3))):
        placed(sheet, flat(c.m, unit), x, y)
    # The second one's first row is 4 pixels lower: its quiet zone is 4 modules of 3 pixels
    for which in (None, 2, 3, 4):
        add(f"four codes: {names[(which or 1) - 1]}", grey1(sheet), codes, which)
    add("four codes: the fifth", grey1(sheet), codes, 5)
    for code in (0, -1, -9007199254740991):
        add(f"four codes: number {code}", grey1(sheet), codes, code)
    two = [Code("left"), Code("right")]
    row = blank(130, 60)
    for c, x in zip(two, (0, 65)):
        placed(row, flat(c.m, 2), x, 0)
    add("two codes in a row: the left one first", grey1(row), two)
    add("the same code twice", grey1(placed(placed(blank(130, 60), ink(two[0]), 0, 0), ink(two[0]),
                                            65, 0)), [two[0], two[0]])
    add("one code: the second", grey1(ink(two[0])), [two[0]], 2)
    add("one code: the largest number", grey1(ink(two[0])), [two[0]], 9007199254740991)
    add("one code: number 0", grey1(ink(two[0])), [two[0]], 0)

    # Pixel formats
    c = Code("QR")
    f = flat(c.m, 2)
    for name, fmt, dark, light in (
            ("RGB, dark blue on yellow", values.RGB8, b"\x10\x20\x60", b"\xff\xe0\x40"),
            ("BGRA", values.BGRA8, b"\x20\x10\x00\xff", b"\xf0\xff\xff\xff"),
            ("16-bit grey", values.GREY16, b"\xff\x1f", b"\x00\xe0"),
            ("16 bits a channel", values.RGBA16, b"\0\x10" * 3 + b"\xff\xff", b"\0\xf0" * 3 + b"\xff\xff"),
            ("RGB565", values.RGB565, b"\x00\x20", b"\xff\xff"),
            ("black on transparent", values.RGBA8, b"\0\0\0\xff", b"\0\0\0\0"),
            ("white on transparent", values.RGBA8, b"\xff\xff\xff\xff", b"\xff\xff\xff\0"),
            ("half transparent grey", values.RGBA8, b"\0\0\0\xc0", b"\0\0\0\x10")):
        more = {"inverted": True} if name.startswith("white") else {}
        add(name, coloured(f, fmt, dark, light), [c], **more)
    add("a palette", coloured(f, values.INDEX8, b"\0", b"\1", palette=[(0, 60, 0, 255), (220, 255, 220, 255)]),
        [c])
    add("a palette with a clear colour", coloured(f, values.INDEX8, b"\1", b"\0",
                                                  palette=[(0, 0, 0, 0), (0, 0, 0, 255)]), [c])
    add("the bottom row first", coloured(f[::-1], values.GREY8, b"\0", b"\xff", flags=values.BOTTOM_UP),
        [c], corners=box(8, 8, 42))

    # Nothing to find
    add("a white picture", grey1(blank(200, 100)), [])
    add("a white picture: number 0", grey1(blank(200, 100)), [], 0)
    add("one pixel", grey8([[0]]), [])
    at = numbers(1)
    add("only noise", grey8([[next(at) % 256 for _ in range(120)] for _ in range(90)]), [])
    add("more spoilt than can be corrected", grey1(flat(damaged_none(), 3)), [])
    cut = [row[:60] for row in flat(t.m, 3)]
    add("a code cut off", grey1(cut), [])
    three = blank(120, 120)
    finder = flat([row[:7] for row in small.m[:7]], 3, 1)
    for x, y in ((3, 3), (70, 3), (3, 70)):
        placed(three, finder, x, y)
    add("three finder patterns and nothing else", grey1(three), [])
    side = Image(values.GREY8, 65536, 1, b"a" * 65536)
    side.short = {"concat": [{"generate": {"pattern": "repeat", "text": "a", "size": 65536}},
                             {"hex": side.trailer.hex()}]}
    PICTURES["too wide"] = None
    out.append({"name": "a side over 65,535", "params": {}, "in": {"in": side.short},
                "types": {"in": "image"}, **error("tooLong", width=65536, height=1, max=65535)})
    return out


def other_cases():
    """The modules that other programs drew"""
    out = []
    for name, columns, rows, *_ in OTHERS:
        c = Drawn(name)
        more = {"corners": box(12, 12, 3 * columns, 3 * rows)}
        if c.details["kind"] != "QR" or c.details.get("mirrored"):
            more = {}
        out.append(case(name, grey1(flat(c.m, 3)), [c], **more))
    for version, level in MICRO:
        for i, (mode, data) in enumerate((("numeric", b"0123456789012345"), ("alphanumeric", b"MICRO:QR"),
                                          ("byte", "é+7".encode()))):
            if i < version:
                room = {1: 5, 2: 5 if i else 8, 3: 8, 4: 16}[version]
                c = Micro(mode, data[:room], version, level, (version + i) % 4)
                out.append(case(f"M{version}{level and '-' + level}, {mode}", grey1(flat(c.m, 3, 2)), [c]))
    for what, spoil in (("digits", (1, 4)), ("error correction", (22, 23, 27))):
        out.append(case(f"M1 with one codeword spoilt, {what}: M1 detects errors, it corrects none",
                        grey1(flat(micro("numeric", b"12345", 1, "", 2, spoil), 3, 2)), []))
    micro_qr = Drawn("segno, Micro QR")
    beside = placed(placed(blank(150, 70), ink(Code("QR")), 0, 0), flat(micro_qr.m, 2), 90, 10)
    out.append(case("a Micro QR code beside a QR code", grey1(beside), [Code("QR"), micro_qr]))
    out.append(case("Micro QR in a mirror", grey1(flat(mirrored(micro_qr.m), 3)), [micro_qr], mirrored=True))
    return out


# ---- examples --------------------------------------------------------------------------------------

def png(picture):
    """A picture in 1 bit a pixel as a PNG, its rows unfiltered"""
    image = grey1(picture)
    lines = b"".join(b"\0" + image.pixels[y * image.row_bytes:][:image.row_bytes]
                     for y in range(image.height))

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", image.width, image.height, 1, 0,
                                                             0, 0, 0))
            + chunk(b"IDAT", zlib.compress(lines, 9)) + chunk(b"IEND", b""))


def in_parts(message):
    """An animation whose frames hold 13 letters of a message each, its third empty"""
    gif = load("gif-oracle")
    texts = [message[i:i + 13] for i in range(0, len(message), 13)]
    parts = [ink(Code(text, version=1), quiet=3) for text in texts]
    side = len(parts[0])
    parts.insert(2, blank(side, side))
    pages = [gif.control(delay=50) + gif.frame([[int(v < 128) for v in row] for row in part]) for part in parts]
    return gif.gif(side, side, *pages, palette=[(255, 255, 255), (0, 0, 0)]), texts


def scenario():
    """A list of pictures, one of them without a code: it stops the node, or is left out of every output"""
    file, texts = in_parts(MESSAGE)

    def numbers(*n):
        return {"type": "number", "items": [{"hex": struct.pack("<BBHB", 0, 0, 8, k).hex()} for k in n]}

    def asks(name, port, want, skipped=0):
        return {"name": name, "request": {"node": "read", "port": port},
                "expect": {"outcome": "value", "list": {**want, "skipped": skipped}, "lift": {"items": 4}}}

    def fails(name, port, **more):
        return {"name": name, "request": {"node": "read", "port": port},
                "expect": {"outcome": "error", "error": f"{OP}.errors.allWhite", "errorNode": "read", **more}}
    said = {"type": "text", "items": [{"text": t} for t in texts]}
    return {
        "source": "made: an animation of codes with an empty frame, its message chosen before (" + SOURCE + ")",
        "graph": {"nodes": {"file": {"type": "input", "value": {"hex": file.hex()}},
                            "decode": {"type": "op", "op": "image.file.decode", "opVersion": 1},
                            "read": {"type": "op", "op": OP, "opVersion": 1}},
                  "wires": [{"from": "file.out", "to": "decode.in"}, {"from": "decode.all", "to": "read.in"}]},
        "steps": [
            asks("how many codes each has", "count", numbers(1, 1, 0, 1)),
            fails("the empty one has no text", "text", errorValues={"item": "3", "items": "4"}),
            fails("and no bytes", "data"),
            {"name": "skip", "edit": {"setParam": {"node": "read", "param": "misfit", "value": "skip"}}},
            asks("the others' texts", "text", said, 1),
            asks("it's in no list", "count", numbers(1, 1, 1), 1),
            {"name": "alone", "edits": [{"disconnect": {"to": "read.in"}},
                                        {"setParam": {"node": "decode", "param": "frame", "value": 3}},
                                        {"connect": {"from": "decode.image", "to": "read.in"}}]},
            fails("one picture is an error with Skip too", "text"),
        ],
    }


def examples():
    link = Code("https://example.com")
    sender = Code("From: 12 Mill Lane")
    parcel = Code("Parcel 4 of 7")
    label = placed(placed(blank(180, 130), ink(sender), 0, 0), flat(parcel.m, 3), 85, 40)

    def reads(file, steps, **params):
        qr_node = {"type": "op", "op": OP, "opVersion": 1, **({"params": params} if params else {})}
        return {
            "source": SOURCE,
            "graph": {
                "nodes": {"file": {"type": "input", "value": {"hex": file.hex()}},
                          "decode": {"type": "op", "op": "image.file.decode", "opVersion": 1},
                          "read": qr_node},
                "wires": [{"from": "file.out", "to": "decode.in"},
                          {"from": "decode.image", "to": "read.in"}],
            },
            "steps": steps,
        }

    def step(name, port, out):
        return {"name": name, "request": {"node": "read", "port": port},
                "expect": {"outcome": "value", "out": out}}
    made = reads(b"", [step("What Generate QR was given", "text",
                                  {"text": "Meet at 18:30, gate B"})])
    made["graph"]["nodes"]["file"] = {"type": "input", "value": {"text": "Meet at 18:30, gate B",
                                                                 "valueType": "text"}}
    made["graph"]["nodes"]["make"] = {"type": "op", "op": "generate.qr.make", "opVersion": 1}
    made["graph"]["wires"] = [{"from": "file.out", "to": "make.in"}, {"from": "make.image", "to": "decode.in"},
                              {"from": "decode.image", "to": "read.in"}]
    many = reads(in_parts(MESSAGE)[0],
                 [{**step("The parts, joined", "text", {"text": MESSAGE}), "request": {"node": "join"}}], misfit="skip")
    many["graph"]["nodes"]["join"] = {"type": "op", "op": "list.join.join", "opVersion": 1, "params": {"separator": {"hex": ""}}}
    many["graph"]["wires"] = [{"from": "file.out", "to": "decode.in"}, {"from": "decode.all", "to": "read.in"},
                              {"from": "read.text", "to": "join.in"}]
    return {
        "$schema": "../../examples.schema.json",
        "examples": [
            {"id": "link", **reads(png(ink(link, 4)), [
                step("The link", "text", {"text": link.text})])},
            {"id": "second", **reads(png(label), [
                step("The second code from the top", "text", {"text": parcel.text})], code=2)},
            {"id": "from-qr", **made},
            {"id": "in-parts", **many},
        ],
    }


# ---- the files -------------------------------------------------------------------------------------

def files():
    made = f"python -I -B {SOURCE} --write"
    said = "pictures drawn by " + SOURCE + ", their text chosen before: "
    return {
        f"{FOLDER}/vectors/contents.json": {
            "source": said + "every mode, level, encoding and kind of segment, by the encoder of "
            "qr-oracle.py (ISO/IEC 18004) and segments written from its clause 7.4 and GB/T 18284",
            "made": made, "cases": content_cases()},
        f"{FOLDER}/vectors/pictures.json": {
            "source": said + "turned, seen from an angle, out of focus, in bad light, with noise, "
            "several in a picture, in other pixel formats, and none",
            "made": made, "cases": picture_cases()},
        f"{FOLDER}/vectors/generators.json": {
            "source": said + "the modules that seven other generators drew of one text (their names "
            "are the cases'), read back by the script's own reader, and the Micro QR and rMQR symbols of ZXing-C++'s unit tests "
            "(Apache-2.0, MQRDecoderTest.cpp and RMQRDecoderTest.cpp) with the text those tests name",
            "made": made, "cases": other_cases()},
        f"{FOLDER}/examples.json": examples(),
        "graphs/image-codes-of-frames.json": scenario(),
    }


def write_compact(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
                    newline="\n")


def as_png(image):
    rows = b"".join(b"\0" + bytes(c for px in row for c in px) for row in image.rgba8())

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", image.width, image.height, 8, 6,
                                                             0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--pictures", type=Path)
    args = parser.parse_args()
    published = qr.check_published()
    assert tuple("".join(map(str, b)) for b in micro_bits("numeric", b"01234567", 2, "L")) == MICRO_ISO
    # Two programs' M1 symbols are this one's for one of the masks
    for name, digits in (("segno, Micro QR", b"12345"), ("Micro QR M1", b"123")):
        assert Drawn(name).m in [micro("numeric", digits, 1, "", k) for k in range(4)], name
    docs = files()
    if args.pictures:
        args.pictures.mkdir(parents=True, exist_ok=True)
        for i, (name, image) in enumerate(PICTURES.items()):
            if image:
                safe = "".join(c if c.isalnum() and c.isascii() else "-" for c in name)
                (args.pictures / f"{i:03d}-{safe[:60]}.png").write_bytes(as_png(image))
        return
    for name, want in docs.items():
        if args.write:
            write_compact(OPS / name, want)
        else:
            assert json.loads((OPS / name).read_text(encoding="utf-8")) == want, name
    cases = [len(d["cases"]) for d in docs.values() if "cases" in d]
    print(f"{published + 1} published checks; {' + '.join(map(str, cases))} = {sum(cases)} vectors, "
          f"{len(docs[f'{FOLDER}/examples.json']['examples'])} examples")


if __name__ == "__main__":
    main()
