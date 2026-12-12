#!/usr/bin/env python3
"""Generate QR's oracle: an independent QR encoder (ISO/IEC 18004:2015) in Python's standard
library, checked against published examples, that writes the op's vectors and examples.

  python -I -B scripts/bitsmixer/qr-oracle.py --check     the published examples, then the files
  python -I -B scripts/bitsmixer/qr-oracle.py --write     writes the vectors and examples
  python -I -B scripts/bitsmixer/qr-oracle.py --outputs <dir>
      reads the PNGs the runner kept (BM_COMPRESS_OUT=<dir>) and compares each one's pixels with
      this encoder's matrix at the case's module size

The encoder: numeric, alphanumeric and byte segments, an ECI designator, the bit stream with its
terminator and pad codewords, Reed-Solomon over GF(256) (x^8 + x^4 + x^3 + x^2 + 1), the blocks and
their interleaving (the standard's Table 9, typed in below), the function patterns, the codewords'
placement, the eight data masks, the penalty rule, and the format and version information
(BCH codes). Nothing is taken from the engine or its library.

The penalty's third rule (a 1:1:3:1:1 dark-light-dark-light-dark run with 4 light modules on a
side) is read as the ratio at any scale n (runs n, n, 3n, n, n), with at least 4n light modules
on one side and at least n on the other, the area outside the symbol counted as light, and each
side counted once. Every mask is judged with its own format information drawn.
"""

import argparse
import hashlib
import json
from pathlib import Path
import struct
import sys
import zlib

ROOT = Path(__file__).resolve().parents[2]
OPS = ROOT / "src-shared" / "ops"
SOURCE = "scripts/bitsmixer/qr-oracle.py"
OP = "generate.qr.make"
VECTORS = "generate/qr/vectors/made.json"
EXAMPLES = "generate/qr/examples.json"
LEVELS = "LMQH"
# The format information's two bits per level (Table 12)
LEVEL_BITS = {"L": 1, "M": 0, "Q": 3, "H": 2}
ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"
# A text output or an SVG longer than this is expected by its SHA-256, not its text
INLINE_MAX = 4096

# ---- the standard's tables -----------------------------------------------------------------------

# Table 9: error correction codewords per block, by level, for versions 1..40
EC_PER_BLOCK = {
    "L": [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28,
          28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    "M": [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
          26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    "Q": [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30,
          28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    "H": [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28,
          30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
}
# Table 9: the number of error correction blocks, by level, for versions 1..40
BLOCKS = {
    "L": [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8,
          8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    "M": [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
          17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    "Q": [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20,
          23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    "H": [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25,
          25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
}
# Annex E, Table E.1: the alignment patterns' centre rows and columns, versions 2..40
ALIGNMENT = [
    [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46],
    [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70],
    [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90],
    [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102], [6, 28, 54, 80, 106],
    [6, 32, 58, 84, 110], [6, 30, 58, 86, 114], [6, 34, 62, 90, 118],
    [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130],
    [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142],
    [6, 34, 62, 90, 118, 146], [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154],
    [6, 28, 54, 80, 106, 132, 158], [6, 32, 58, 84, 110, 136, 162],
    [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170],
]

# ---- published examples, typed in by hand --------------------------------------------------------

# ISO/IEC 18004, Annex I (the worked example): "01234567", version 1-M, numeric mode
ISO_DATA = [16, 32, 12, 86, 97, 128, 236, 17, 236, 17, 236, 17, 236, 17, 236, 17]
ISO_EC = [165, 36, 212, 193, 237, 54, 199, 135, 44, 85]
# Thonky's QR Code Tutorial (thonky.com/qr-code-tutorial), "HELLO WORLD" at version 1-Q:
# "Data Encoding" and "Error Correction Coding"
THONKY_DATA = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236]
THONKY_EC = [168, 72, 22, 82, 217, 54, 156, 0, 46, 15, 180, 122, 16]
# ISO/IEC 18004, Annex C: level M with mask pattern 101, the format information after its mask
ISO_FORMAT = ("M", 5, "100000011001110")
# ISO/IEC 18004, Annex D: version 7's version information
ISO_VERSION = (7, "000111110010010100")
# Table 7: the data capacity in characters (numeric, alphanumeric, byte) of versions 1 and 40
CAPACITY = {
    (1, "L"): (41, 25, 17), (1, "M"): (34, 20, 14), (1, "Q"): (27, 16, 11), (1, "H"): (17, 10, 7),
    (40, "L"): (7089, 4296, 2953), (40, "M"): (5596, 3391, 2331),
    (40, "Q"): (3993, 2420, 1663), (40, "H"): (3057, 1852, 1273),
}

# ---- GF(256) and Reed-Solomon --------------------------------------------------------------------

EXP = [0] * 512
LOG = [0] * 256
_x = 1
for _i in range(255):
    EXP[_i] = _x
    LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    EXP[_i] = EXP[_i - 255]


def gmul(a, b):
    return 0 if a == 0 or b == 0 else EXP[LOG[a] + LOG[b]]


def generator(degree):
    """The generator polynomial (x - a^0)(x - a^1)...(x - a^(degree-1)), highest power first"""
    g = [1]
    for i in range(degree):
        nxt = [0] * (len(g) + 1)
        for j, c in enumerate(g):
            nxt[j] ^= c
            nxt[j + 1] ^= gmul(c, EXP[i])
        g = nxt
    return g


def ec_codewords(data, degree):
    """The remainder of data(x) * x^degree divided by the generator"""
    g = generator(degree)
    rem = list(data) + [0] * degree
    for i in range(len(data)):
        c = rem[i]
        if c:
            for j in range(1, len(g)):
                rem[i + j] ^= gmul(g[j], c)
    return rem[len(data):]


# ---- sizes ---------------------------------------------------------------------------------------

def size_of(version):
    return 17 + 4 * version


def function_modules(version):
    """Every module that isn't data: finders and separators, timing, alignment, format and
    version information, and the dark module"""
    n = size_of(version)
    used = [[False] * n for _ in range(n)]
    for cx, cy in ((0, 0), (n - 7, 0), (0, n - 7)):
        for y in range(cy - 1, cy + 8):
            for x in range(cx - 1, cx + 8):
                if 0 <= x < n and 0 <= y < n:
                    used[y][x] = True
    for i in range(n):
        used[6][i] = used[i][6] = True
    for cx, cy in alignment_centres(version):
        for y in range(cy - 2, cy + 3):
            for x in range(cx - 2, cx + 3):
                used[y][x] = True
    for i in range(9):
        used[8][i] = used[i][8] = True
    for i in range(8):
        used[8][n - 1 - i] = used[n - 1 - i][8] = True
    if version >= 7:
        for i in range(6):
            for j in range(3):
                used[i][n - 11 + j] = used[n - 11 + j][i] = True
    return used


def alignment_centres(version):
    if version == 1:
        return []
    pos = ALIGNMENT[version - 2]
    last = pos[-1]
    return [(x, y) for y in pos for x in pos
            if not ((x == 6 and y == 6) or (x == 6 and y == last) or (x == last and y == 6))]


def data_modules(version):
    used = function_modules(version)
    return sum(row.count(False) for row in used)


def codeword_counts(version, level):
    """(total codewords, data codewords)"""
    total = data_modules(version) // 8
    ec = EC_PER_BLOCK[level][version - 1] * BLOCKS[level][version - 1]
    return total, total - ec


# ---- the bit stream ------------------------------------------------------------------------------

def count_bits(mode, version):
    band = 0 if version <= 9 else 1 if version <= 26 else 2
    return {"numeric": (10, 12, 14), "alphanumeric": (9, 11, 13), "byte": (8, 16, 16)}[mode][band]


def mode_of(data, forced_byte):
    if forced_byte:
        return "byte"
    if all(0x30 <= b <= 0x39 for b in data):
        return "numeric"
    if all(chr(b) in ALNUM for b in data):
        return "alphanumeric"
    return "byte"


class Bits:
    def __init__(self):
        self.bits = []

    def add(self, value, length):
        for i in range(length - 1, -1, -1):
            self.bits.append((value >> i) & 1)


def stream(data, mode, version, eci):
    b = Bits()
    if eci:
        b.add(0b0111, 4)
        b.add(26, 8)  # a designator under 128: one byte, 0xxxxxxx
    b.add({"numeric": 0b0001, "alphanumeric": 0b0010, "byte": 0b0100}[mode], 4)
    b.add(len(data), count_bits(mode, version))
    if mode == "numeric":
        s = data.decode("ascii")
        for i in range(0, len(s), 3):
            group = s[i:i + 3]
            b.add(int(group), {3: 10, 2: 7, 1: 4}[len(group)])
    elif mode == "alphanumeric":
        s = data.decode("ascii")
        for i in range(0, len(s), 2):
            pair = s[i:i + 2]
            if len(pair) == 2:
                b.add(ALNUM.index(pair[0]) * 45 + ALNUM.index(pair[1]), 11)
            else:
                b.add(ALNUM.index(pair), 6)
    else:
        for byte in data:
            b.add(byte, 8)
    return b.bits


def fits(data, mode, version, level, eci):
    if len(data) >= 1 << count_bits(mode, version):
        return False
    return len(stream(data, mode, version, eci)) <= codeword_counts(version, level)[1] * 8


def data_codewords(data, mode, version, level, eci):
    bits = stream(data, mode, version, eci)
    capacity = codeword_counts(version, level)[1] * 8
    assert len(bits) <= capacity
    bits += [0] * min(4, capacity - len(bits))
    bits += [0] * (-len(bits) % 8)
    words = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]
    pad = [0xEC, 0x11]
    while len(words) < capacity // 8:
        words.append(pad[(len(words) - len(bits) // 8) % 2])
    return words


def final_codewords(words, version, level):
    """The blocks' data and error correction codewords, interleaved"""
    total, ndata = codeword_counts(version, level)
    nblocks = BLOCKS[level][version - 1]
    ec = EC_PER_BLOCK[level][version - 1]
    short = total // nblocks - ec  # data codewords in a short block
    longs = total % nblocks        # the last blocks have one more
    blocks, at = [], 0
    for i in range(nblocks):
        k = short + (1 if i >= nblocks - longs else 0)
        blocks.append(words[at:at + k])
        at += k
    assert at == ndata
    ecs = [ec_codewords(blk, ec) for blk in blocks]
    out = []
    for i in range(short + 1):
        for blk in blocks:
            if i < len(blk):
                out.append(blk[i])
    for i in range(ec):
        for e in ecs:
            out.append(e[i])
    assert len(out) == total
    return out


# ---- the symbol ----------------------------------------------------------------------------------

def bch(value, poly, length):
    """value * x^(degree of poly) plus the remainder by poly; `length` is the remainder's bits"""
    rem = value << length
    top = poly.bit_length() - 1
    for i in range(rem.bit_length() - 1, top - 1, -1):
        if rem >> i & 1:
            rem ^= poly << (i - top)
    return (value << length) | rem


def format_bits(level, mask):
    return bch(LEVEL_BITS[level] << 3 | mask, 0b10100110111, 10) ^ 0b101010000010010


def version_bits(version):
    return bch(version, 0b1111100100101, 12)


MASKS = [
    lambda i, j: (i + j) % 2 == 0,
    lambda i, j: i % 2 == 0,
    lambda i, j: j % 3 == 0,
    lambda i, j: (i + j) % 3 == 0,
    lambda i, j: (i // 2 + j // 3) % 2 == 0,
    lambda i, j: (i * j) % 2 + (i * j) % 3 == 0,
    lambda i, j: ((i * j) % 2 + (i * j) % 3) % 2 == 0,
    lambda i, j: ((i + j) % 2 + (i * j) % 3) % 2 == 0,
]


def base_matrix(version):
    """The function patterns (without format information) and the dark module"""
    n = size_of(version)
    m = [[0] * n for _ in range(n)]
    finder = ["1111111", "1000001", "1011101", "1011101", "1011101", "1000001", "1111111"]
    for cx, cy in ((0, 0), (n - 7, 0), (0, n - 7)):
        for y in range(7):
            for x in range(7):
                m[cy + y][cx + x] = int(finder[y][x])
    for i in range(8, n - 8):
        m[6][i] = m[i][6] = 1 if i % 2 == 0 else 0
    for cx, cy in alignment_centres(version):
        for y in range(-2, 3):
            for x in range(-2, 3):
                m[cy + y][cx + x] = 1 if max(abs(x), abs(y)) != 1 else 0
    m[n - 8][8] = 1
    if version >= 7:
        v = version_bits(version)
        for i in range(18):
            bit = v >> i & 1
            a, b = n - 11 + i % 3, i // 3
            m[b][a] = bit  # the top-right block: row b, column a
            m[a][b] = bit  # the bottom-left block: row a, column b
    return m


def place_format(m, level, mask):
    n = len(m)
    f = format_bits(level, mask)
    bit = [f >> i & 1 for i in range(15)]
    # Around the top-left finder: column 8 from the top, then row 8 from the right
    for i in range(6):
        m[i][8] = bit[i]
    m[7][8] = bit[6]
    m[8][8] = bit[7]
    m[8][7] = bit[8]
    for i in range(9, 15):
        m[8][14 - i] = bit[i]
    # The second copy: row 8 from the right edge, then column 8 up from the bottom
    for i in range(8):
        m[8][n - 1 - i] = bit[i]
    for i in range(8, 15):
        m[n - 15 + i][8] = bit[i]
    m[n - 8][8] = 1


def place_data(m, version, codewords):
    n = len(m)
    used = function_modules(version)
    bits = [(w >> (7 - k)) & 1 for w in codewords for k in range(8)]
    at = 0
    x = n - 1
    upward = True
    while x > 0:
        if x == 6:
            x -= 1
        for step in range(n):
            y = n - 1 - step if upward else step
            for col in (x, x - 1):
                if not used[y][col]:
                    m[y][col] = bits[at] if at < len(bits) else 0
                    at += 1
        upward = not upward
        x -= 2
    assert at >= len(bits)


def apply_mask(m, version, mask):
    used = function_modules(version)
    rule = MASKS[mask]
    for y in range(len(m)):
        for x in range(len(m)):
            if not used[y][x] and rule(y, x):
                m[y][x] ^= 1


def runs_penalty(line):
    """Rules 1 and 3 on one row or column"""
    score = 0
    run_colour, run = None, 0
    for v in line:
        if v == run_colour:
            run += 1
        else:
            run_colour, run = v, 1
        if run == 5:
            score += 3
        elif run > 5:
            score += 1
    # Rule 3 by run lengths, with the outside counted as light
    lengths, colours = [], []
    for v in line:
        if colours and colours[-1] == v:
            lengths[-1] += 1
        else:
            colours.append(v)
            lengths.append(1)
    big = 4 * len(line)
    lengths = [big] + lengths + [big]
    colours = [0] + colours + [0]
    merged_l, merged_c = [], []
    for l, c in zip(lengths, colours):
        if merged_c and merged_c[-1] == c:
            merged_l[-1] += l
        else:
            merged_c.append(c)
            merged_l.append(l)
    for i in range(1, len(merged_l) - 5):
        if merged_c[i] != 1:
            continue
        unit = merged_l[i]
        core = merged_l[i:i + 5]
        if core != [unit, unit, 3 * unit, unit, unit]:
            continue
        before, after = merged_l[i - 1], merged_l[i + 5]
        if before >= 4 * unit and after >= unit:
            score += 40
        if after >= 4 * unit and before >= unit:
            score += 40
    return score


def penalty(m):
    n = len(m)
    score = 0
    for y in range(n):
        score += runs_penalty(m[y])
    for x in range(n):
        score += runs_penalty([m[y][x] for y in range(n)])
    for y in range(n - 1):
        for x in range(n - 1):
            if m[y][x] == m[y][x + 1] == m[y + 1][x] == m[y + 1][x + 1]:
                score += 3
    dark = sum(map(sum, m))
    total = n * n
    k = 0
    while not (45 - 5 * k) * total <= dark * 100 <= (55 + 5 * k) * total:
        k += 1
    return score + 10 * k


def encode(data, level="M", version=None, mask=None, forced_byte=False, eci=False):
    """(version, mask, matrix) or None when it doesn't fit"""
    mode = mode_of(data, forced_byte)
    versions = [version] if version else range(1, 41)
    chosen = next((v for v in versions if fits(data, mode, v, level, eci)), None)
    if chosen is None:
        return None
    words = final_codewords(data_codewords(data, mode, chosen, level, eci), chosen, level)
    unmasked = base_matrix(chosen)
    place_data(unmasked, chosen, words)

    def masked(k):
        m = [row[:] for row in unmasked]
        apply_mask(m, chosen, k)
        place_format(m, level, k)
        return m

    if mask is None:
        scores = [penalty(masked(k)) for k in range(8)]
        mask = scores.index(min(scores))
    return chosen, mask, masked(mask)


def capacity(mode, level, version, eci):
    fill = {"numeric": b"0", "alphanumeric": b"A", "byte": b"a"}[mode]
    lo, hi = 0, 7089
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if fits(fill * mid, mode, version, level, eci):
            lo = mid
        else:
            hi = mid - 1
    return lo


# ---- the outputs, as the op documents them -------------------------------------------------------

def framed(m, quiet):
    n = len(m) + 2 * quiet
    return [[(m[y - quiet][x - quiet] if quiet <= x < n - quiet and quiet <= y < n - quiet else 0)
             for x in range(n)] for y in range(n)]


def text_art(f, dark_background):
    glyph = {(0, 0): " ", (0, 1): "▄", (1, 0): "▀", (1, 1): "█"}
    n = len(f)
    block = lambda x, y: int(y < n and (f[y][x] == 1) != dark_background)
    return "\n".join("".join(glyph[(block(x, y), block(x, y + 1))] for x in range(n))
                     for y in range(0, n, 2))


def svg(f, module):
    n = len(f)
    runs = []
    for y in range(n):
        x = 0
        while x < n:
            if not f[y][x]:
                x += 1
                continue
            w = 1
            while x + w < n and f[y][x + w]:
                w += 1
            runs.append(f"M{x} {y}h{w}v1h-{w}z")
            x += w
    px = n * module
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n} {n}" width="{px}" '
            f'height="{px}" shape-rendering="crispEdges">\n'
            f'<rect width="{n}" height="{n}" fill="#ffffff"/>\n'
            f'<path fill="#000000" d="{"".join(runs)}"/>\n</svg>\n')


def svg_matrix(text):
    """The dark modules an SVG's path draws, read back from its rectangles"""
    head, _, rest = text.partition('viewBox="0 0 ')
    n = int(rest.split(" ")[0])
    d = text.split(' d="')[1].split('"')[0]
    m = [[0] * n for _ in range(n)]
    for part in d.split("z")[:-1]:
        assert part.startswith("M"), part
        pos, _, tail = part[1:].partition("h")
        x, y = map(int, pos.split(" "))
        w = int(tail.split("v")[0])
        assert tail == f"{w}v1h-{w}", part
        for k in range(w):
            assert m[y][x + k] == 0, "a module drawn twice"
            m[y][x + k] = 1
    return m


def png_pixels(blob):
    """A PNG's chunks checked and its 1-bit greyscale pixels decoded: (side, rows of 0/1, 1 dark)"""
    assert blob[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG signature"
    at, chunks = 8, []
    while at < len(blob):
        n, kind = struct.unpack(">I4s", blob[at:at + 8])
        body = blob[at + 8:at + 8 + n]
        crc, = struct.unpack(">I", blob[at + 8 + n:at + 12 + n])
        assert zlib.crc32(kind + body) == crc, f"{kind} CRC"
        chunks.append((kind, body))
        at += 12 + n
    kinds = [k for k, _ in chunks]
    assert kinds[0] == b"IHDR" and kinds[-1] == b"IEND", kinds
    assert set(kinds[1:-1]) == {b"IDAT"}, f"chunks besides IHDR, IDAT, IEND: {kinds}"
    w, h, depth, colour, comp, filt, lace = struct.unpack(">IIBBBBB", chunks[0][1])
    assert (depth, colour, comp, filt, lace) == (1, 0, 0, 0, 0), "not 1-bit greyscale"
    assert w == h
    idat = [b for k, b in chunks if k == b"IDAT"]
    assert all(len(b) == 65536 for b in idat[:-1]), "an IDAT before the last isn't 64 KiB"
    raw = zlib.decompress(b"".join(idat))
    stride = 1 + (w + 7) // 8
    assert len(raw) == stride * h
    rows = []
    for y in range(h):
        line = raw[y * stride:(y + 1) * stride]
        assert line[0] == 0, "a row filter other than None"
        rows.append([0 if line[1 + x // 8] >> (7 - x % 8) & 1 else 1 for x in range(w)])
    return w, rows


# ---- the published examples ----------------------------------------------------------------------

def check_published():
    words = data_codewords(b"01234567", "numeric", 1, "M", False)
    assert words == ISO_DATA, words
    assert ec_codewords(words, 10) == ISO_EC
    words = data_codewords(b"HELLO WORLD", "alphanumeric", 1, "Q", False)
    assert words == THONKY_DATA, words
    assert ec_codewords(words, 13) == THONKY_EC
    level, mask, want = ISO_FORMAT
    assert format(format_bits(level, mask), "015b") == want
    version, want = ISO_VERSION
    assert format(version_bits(version), "018b") == want
    for (version, level), want in CAPACITY.items():
        got = tuple(capacity(mode, level, version, False)
                    for mode in ("numeric", "alphanumeric", "byte"))
        assert got == want, (version, level, got, want)
    # Every version's data modules make whole codewords plus its remainder bits (Table 1:
    # 0, 7, 0, 3 or 4), and the alignment table agrees with its rule of even spacing
    for v in range(1, 41):
        assert data_modules(v) % 8 in (0, 3, 4, 7)
        pos = ALIGNMENT[v - 2] if v > 1 else []
        if len(pos) > 2:
            steps = {b - a for a, b in zip(pos[1:], pos[2:])}
            assert len(steps) == 1 and all(s % 2 == 0 for s in steps), v
    # The ISO example's symbol: its codewords read back from the matrix's data modules
    v, k, m = encode(b"01234567", "M")
    assert v == 1
    unmasked = [row[:] for row in m]
    apply_mask(unmasked, 1, k)
    read = read_codewords(unmasked, 1)
    assert read == ISO_DATA + ISO_EC, read
    return 9 + len(CAPACITY)


def read_codewords(m, version):
    n = len(m)
    used = function_modules(version)
    bits = []
    x, upward = n - 1, True
    while x > 0:
        if x == 6:
            x -= 1
        for step in range(n):
            y = n - 1 - step if upward else step
            for col in (x, x - 1):
                if not used[y][col]:
                    bits.append(m[y][col])
        upward = not upward
        x -= 2
    return [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits) // 8 * 8, 8)]


# ---- the cases -----------------------------------------------------------------------------------

def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def expected_text(text):
    return {"text": text} if len(text.encode("utf-8")) <= INLINE_MAX else {"sha256": sha(text)}


def params_of(level="M", version=None, mask=None, mode="auto", eci=False, quiet=4,
              fmt="png", module=8, art="dark"):
    p = {}
    if level != "M":
        p["level"] = level.lower()
    if version is not None:
        p["version"] = "fixed"
        p["versionNumber"] = version
    if mask is not None:
        p["mask"] = "fixed"
        p["maskNumber"] = mask
    if mode != "auto":
        p["mode"] = mode
    if eci:
        p["eci"] = True
    if quiet != 4:
        p["quietZone"] = quiet
    if fmt != "png":
        p["format"] = fmt
    if module != 8:
        p["moduleSize"] = module
    if art != "dark":
        p["textArt"] = art
    return p


def input_of(data):
    try:
        text = data.decode("ascii")
        if text.isprintable():
            return {"text": text}
    except UnicodeDecodeError:
        pass
    return {"hex": data.hex()}


def case(name, data, level="M", version=None, mask=None, mode="auto", eci=False, quiet=4,
         fmt="png", module=8, art="dark", data_in=None):
    got = encode(data, level, version, mask, mode == "byte", eci)
    assert got is not None, name
    _, _, m = got
    f = framed(m, quiet)
    out = {"text": expected_text(text_art(f, art == "dark"))}
    if fmt == "svg":
        out["image"] = expected_text(svg(f, module))
    c = {"name": name, "params": params_of(level, version, mask, mode, eci, quiet, fmt, module, art),
         "in": {"in": data_in or input_of(data)}, "out": out}
    if fmt == "png":
        c["keep"] = True
    return c


def refusal(name, data, level="M", version=None, mode="auto", eci=False, data_in=None):
    assert encode(data, level, version, None, mode == "byte", eci) is None, name
    kind = mode_of(data, mode == "byte")
    word = {"numeric": "Numeric", "alphanumeric": "Alphanumeric", "byte": "Byte"}[kind]
    # Over what version 40 holds at the level: too long whatever the version (Auto can't help)
    fixed = version if version and len(data) <= capacity(kind, level, 40, eci) else None
    values = {"size": str(len(data)), "max": str(capacity(kind, level, fixed or 40, eci)),
              "level": level}
    if fixed:
        values["version"] = str(fixed)
    key = f"{OP}.errors.{'version' if fixed else 'tooLong'}{word}"
    return {"name": name, "params": params_of(level, version, None, mode, eci),
            "in": {"in": data_in or input_of(data)}, "error": {"key": key, "values": values}}


def counter(n):
    return bytes(i & 0xFF for i in range(n))


def cases():
    out = []
    samples = {"numeric": b"01234567890123456789", "alphanumeric": b"HELLO WORLD $%*+-./:",
               "byte": b"https://example.com/qr?x=1"}
    # Each mode at each level: PNGs at L and Q, SVGs at M and H
    for mode, data in samples.items():
        for level in LEVELS:
            fmt = "png" if level in "LQ" else "svg"
            out.append(case(f"{mode} at level {level}, {fmt.upper()}", data, level, fmt=fmt))
    # The published examples' data
    out.append(case("ISO/IEC 18004 Annex I: 01234567 at 1-M", b"01234567", "M", fmt="svg", module=1))
    out.append(case("Thonky: HELLO WORLD at 1-Q", b"HELLO WORLD", "Q", fmt="svg", module=1))
    # Versions 1, 7 (the first with version information), 10, 27 and 40, each level
    for version in (1, 7, 10, 27, 40):
        for level in LEVELS:
            fmt = "svg" if version in (7, 27) else "png"
            module = 1 if version == 40 else 2
            out.append(case(f"version {version} at level {level}", b"QR", level, version,
                            quiet=0 if version == 10 else 4, fmt=fmt, module=module))
    # Every fixed mask
    for mask in range(8):
        out.append(case(f"mask {mask}", b"Mask pattern test", "M", 2, mask, fmt="svg", module=1))
    out.append(case("mask 5 at version 7", b"QR", "Q", 7, 5, module=1))
    # The UTF-8 ECI
    out.append(case("UTF-8 ECI before a byte segment", "Grüße, 日本".encode("utf-8"), "M",
                    eci=True, fmt="svg"))
    out.append(case("UTF-8 ECI before a numeric segment", b"2026", "L", eci=True, module=1))
    # Mode Byte on digits
    out.append(case("Mode Byte on digits", b"0123456789", "M", mode="byte", fmt="svg", module=1))
    # Quiet zones and module sizes
    url = b"https://example.com"
    for quiet in (0, 4, 16):
        out.append(case(f"quiet zone {quiet}", url, "M", quiet=quiet, module=1))
    for module in (1, 8):
        out.append(case(f"module size {module}", url, "M", module=module))
    out.append(case("module size 3, SVG", url, "M", fmt="svg", module=3))
    out.append(case("text art for a light background", url, "M", art="light", fmt="svg"))
    # Empty data
    out.append(case("empty data", b"", "M", fmt="svg", module=1))
    out.append(case("empty data in byte mode", b"", "H", mode="byte", module=1))
    # The largest image: version 40, a 16-module quiet zone, 32 pixels a module
    big = counter(2953)
    out.append(case("version 40 at 32 pixels a module with a 16-module quiet zone", big, "L", 40,
                    quiet=16, module=32, data_in={"generate": {"pattern": "counter",
                                                              "size": 2953}}))
    # Each refusal's boundary: the most version 40 holds, then one more
    fill = {"numeric": b"7", "alphanumeric": b"Q", "byte": b"q"}
    for mode in ("numeric", "alphanumeric", "byte"):
        for level in LEVELS:
            most = capacity(mode, level, 40, False)
            data = fill[mode] * most
            out.append(case(f"{mode} at level {level}: the most version 40 holds", data, level,
                            fmt="svg", module=1, quiet=0))
            out.append(refusal(f"{mode} at level {level}: one more than version 40 holds",
                               data + fill[mode], level))
    most = capacity("byte", "L", 40, True)
    out.append(case("UTF-8 ECI at level L: the most version 40 holds", b"q" * most, "L", eci=True,
                    fmt="svg", module=1, quiet=0))
    out.append(refusal("UTF-8 ECI at level L: one more than version 40 holds", b"q" * (most + 1),
                       "L", eci=True))
    # A fixed version too small, at its boundary: the character count's width changes at 10 and 27
    for version, level, mode in ((1, "M", "byte"), (9, "L", "byte"), (10, "H", "byte"),
                                 (26, "Q", "numeric"), (27, "M", "alphanumeric")):
        most = capacity(mode, level, version, False)
        data = fill[mode] * most
        out.append(case(f"version {version} at level {level}: the most it holds in {mode} mode",
                        data, level, version, fmt="svg", module=1, quiet=0))
        out.append(refusal(f"version {version} at level {level}: one byte more in {mode} mode",
                           data + fill[mode], level, version))
    # A fixed version and data at version 40's capacity: the version's words up to it, the
    # too-long words one past it (Auto couldn't hold it either)
    most = capacity("byte", "M", 40, False)
    out.append(refusal("version 5 at level M: as much as version 40 holds", b"q" * most, "M", 5))
    out.append(refusal("version 5 at level M: one more than version 40 holds", b"q" * (most + 1),
                       "M", 5))
    out.append(refusal("version 3 at level L: 7,090 digits", b"7" * 7090, "L", 3))
    # More bytes than any symbol holds, read without being copied whole
    out.append(refusal("7,090 digits", b"7" * 7090, "L"))
    out.append(refusal("1 MiB of bytes", counter(1 << 20), "M",
                       data_in={"generate": {"pattern": "counter", "size": 1 << 20}}))
    out.append(refusal("1 MiB of bytes in byte mode", counter(1 << 20), "H", mode="byte",
                       data_in={"generate": {"pattern": "counter", "size": 1 << 20}}))
    return out


def step(name, port, text):
    return {"name": name, "request": {"node": "qr", "port": port},
            "expect": {"outcome": "value", "out": {"text": text}}}


def examples():
    url = b"https://example.com"
    _, _, m = encode(url, "M")
    art = text_art(framed(m, 4), True)
    _, _, m2 = encode(b"20261205", "Q")
    image = svg(framed(m2, 2), 4)
    art2 = text_art(framed(m2, 2), True)
    return {
        "$schema": "../../examples.schema.json",
        "examples": [
            {
                "id": "url",
                "source": SOURCE,
                "graph": {
                    "nodes": {
                        "data": {"type": "input", "value": {"text": url.decode(),
                                                            "valueType": "text"}},
                        "qr": {"type": "op", "op": OP, "opVersion": 1},
                    },
                    "wires": [{"from": "data.out", "to": "qr.in"}],
                },
                "steps": [step("The text art", "text", art)],
            },
            {
                "id": "numeric-svg",
                "source": SOURCE,
                "graph": {
                    "nodes": {
                        "data": {"type": "input", "value": {"text": "20261205",
                                                            "valueType": "text"}},
                        "qr": {"type": "op", "op": OP, "opVersion": 1,
                               "params": {"level": "q", "format": "svg", "quietZone": 2,
                                          "moduleSize": 4}},
                    },
                    "wires": [{"from": "data.out", "to": "qr.in"}],
                },
                "steps": [step("The SVG", "image", image), step("The text art", "text", art2)],
            },
        ],
    }


# ---- the runner's kept PNGs ----------------------------------------------------------------------

def fnv(s):
    h = 1469598103934665603
    for c in s.encode("utf-8"):
        h = ((h ^ c) * 1099511628211) & 0xFFFFFFFFFFFFFFFF
    return h


def generated(spec):
    assert spec["pattern"] == "counter"
    return counter(spec["size"])


def data_of(value):
    if "text" in value:
        return value["text"].encode("utf-8")
    if "hex" in value:
        return bytes.fromhex(value["hex"])
    return generated(value["generate"])


def check_outputs(outdir):
    doc = json.loads((OPS / VECTORS).read_text(encoding="utf-8"))
    checked = 0
    for c in doc["cases"]:
        if not c.get("keep"):
            continue
        p = c["params"]
        level = p.get("level", "m").upper()
        version = p.get("versionNumber") if p.get("version") == "fixed" else None
        mask = p.get("maskNumber") if p.get("mask") == "fixed" else None
        quiet, module = p.get("quietZone", 4), p.get("moduleSize", 8)
        _, _, m = encode(data_of(c["in"]["in"]), level, version, mask, p.get("mode") == "byte",
                         p.get("eci", False))
        f = framed(m, quiet)
        label = f"{OP} / {VECTORS} / {c['name']}"
        path = Path(outdir) / ("%016x.bin" % fnv(label))
        if not path.exists():
            sys.exit(f"MISSING {label}")
        side, rows = png_pixels(path.read_bytes())
        assert side == len(f) * module, (label, side)
        for y in range(side):
            want = [f[y // module][x // module] for x in range(side)]
            if rows[y] != want:
                sys.exit(f"DIFFERENT {label}: pixel row {y}")
        checked += 1
    print(f"{checked} PNGs decoded with zlib and struct; every pixel is the matrix's module")


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
                    newline="\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--outputs")
    args = parser.parse_args()
    published = check_published()
    if args.outputs:
        check_outputs(args.outputs)
        return
    vectors = {"source": "ISO/IEC 18004:2015 and the independent encoder in " + SOURCE +
               ", checked first against ISO/IEC 18004's worked example (Annex I), its format "
               "and version information examples (Annexes C and D), its capacity table "
               "(Table 7) and Thonky's QR Code Tutorial's HELLO WORLD 1-Q codewords; the PNGs "
               "(keep) are decoded by its --outputs with Python's zlib and struct",
               "made": f"python -I -B {SOURCE} --write", "cases": cases()}
    docs = {VECTORS: vectors, EXAMPLES: examples()}
    for name, want in docs.items():
        path = OPS / name
        if args.write:
            write_json(path, want)
        else:
            assert json.loads(path.read_text(encoding="utf-8")) == want, name
    kept = sum(1 for c in vectors["cases"] if c.get("keep"))
    print(f"{published} published checks; {len(vectors['cases'])} vectors ({kept} PNGs kept "
          f"for --outputs), {len(docs[EXAMPLES]['examples'])} examples")


if __name__ == "__main__":
    main()
