#!/usr/bin/env python3
"""Decode image's oracle for JPEGs: a writer of its own after ITU-T T.81, for what
common encoders don't write (odd samplings, restart markers, 16-bit tables, any script of scans, a
height given later), and Pillow, whose reader is libjpeg-turbo, for what each file's pixels are.

  python -B scripts/bitsmixer/jpeg-oracle.py --check     the vectors as written, compared
  python -B scripts/bitsmixer/jpeg-oracle.py --write     writes them
  python -B scripts/bitsmixer/jpeg-oracle.py --random <dir> [--count 2000] [--seed 1] [--large 160]
      writes random cases into <dir>/image/decode/vectors, files by this writer and by Pillow's, sound
      and cut off. <dir> is a copy of src-shared/ops without its vectors, in a copy of src-shared, for
      bm-engine-tests --ops <dir> --op image.file.decode --vectors
  python -B scripts/bitsmixer/jpeg-oracle.py --bench <dir>
      writes pictures of 12 and 50 megapixels by Pillow's writer, for the runner's --bench-pictures

Nothing is taken from the engine. The image value is image-oracle.py's, from ENGINE.md's table. The
pixels are Pillow's (libjpeg-turbo with its defaults), but for what it doesn't read: a height
given after the first scan, a file without its end mark or cut off, where they're those of the same
file with everything in its place; and samplings that aren't a whole number of times apart, where each component is read alone, as a grey
picture, and put together here.
"""

import argparse
import base64
import heapq
import importlib.util
import io
import json
from math import cos, pi, sqrt
from pathlib import Path
import random
import struct

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("png_oracle", HERE / "png-oracle.py")
base = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(base)
values = base.values

SOURCE = "scripts/bitsmixer/jpeg-oracle.py"
FOLDER = base.FOLDER
file_in, error, offset = base.file_in, base.error, base.offset

# The order of figure A.6: along the diagonals, up and down in turn
ZIGZAG = sorted(range(64), key=lambda i: (i // 8 + i % 8, i // 8 if (i // 8 + i % 8) % 2 else i % 8))
SOF0, SOF1, SOF2 = 0xC0, 0xC1, 0xC2


def ceil_div(a, b):
    return -(-a // b)


# ---- the entropy coding ----------------------------------------------------------------------------

def code_lengths(counts):
    """Section K.2: a code for these symbols, none over 16 bits and none of ones alone. Returns the
    number of codes of each length and the symbols in their order"""
    heap = [(n, -s, [s]) for s, n in counts.items()] + [(0, -256, [256])]
    size = dict.fromkeys([*counts, 256], 0)
    if len(heap) == 1:
        return [0] * 16, []
    heapq.heapify(heap)
    while len(heap) > 1:
        a, b = heapq.heappop(heap), heapq.heappop(heap)
        for s in a[2] + b[2]:
            size[s] += 1
        heapq.heappush(heap, (a[0] + b[0], min(a[1], b[1]), a[2] + b[2]))
    bits = [0] * 300
    for n in size.values():
        bits[n] += 1
    for i in range(299, 16, -1):
        while bits[i]:
            j = i - 2
            while not bits[j]:
                j -= 1
            bits[i] -= 2
            bits[i - 1] += 1
            bits[j + 1] += 2
            bits[j] -= 1
    longest = max(i for i in range(17) if bits[i])
    bits[longest] -= 1  # the one of ones
    return bits[1:17], sorted(counts, key=lambda s: (size[s], s))


def flat_lengths(counts, length=None):
    """The same symbols with codes of one length, the shortest that has room or a longer one"""
    symbols = sorted(counts)
    n = max(len(symbols).bit_length(), length or 0)
    return [len(symbols) if i == n else 0 for i in range(1, 17)], symbols


def codes_of(bits, symbols):
    """Annex C: the codes that the lengths stand for"""
    out, code, k = {}, 0, 0
    for length, n in enumerate(bits, 1):
        for _ in range(n):
            out[symbols[k]] = (code, length)
            code, k = code + 1, k + 1
        code <<= 1
    return out


def size_of(v):
    return abs(v).bit_length()


def extra(v):
    """A value's own bits, after its size (F.1.2.1)"""
    n = size_of(v)
    return (v if v > 0 else v + (1 << n) - 1, n)


class Coded:
    """What a scan says, before there are codes for it: (table, symbol, bits, their number), where a
    table is (0 DC or 1 AC, its number), or None for bits alone; and marks for restarts"""

    def __init__(self):
        self.parts = []

    def symbol(self, table, symbol, bits=0, n=0):
        self.parts.append((table, symbol, bits, n))

    def raw(self, bits, n):
        if n:
            self.parts.append((None, 0, bits, n))

    def restart(self):
        self.parts.append("restart")

    def read(self):
        """A block can be read from here on"""
        self.parts.append("read")

    def tables(self, lengths=code_lengths):
        counts = {}
        for p in self.parts:
            if isinstance(p, tuple) and p[0]:
                of = counts.setdefault(p[0], {})
                of[p[1]] = of.get(p[1], 0) + 1
        return {t: lengths(c) for t, c in counts.items()}

    def data(self, tables, pad=1, first_restart=0):
        """The bytes, and for each block how many of them it takes to read it"""
        codes = {t: codes_of(*lengths) for t, lengths in tables.items()}
        out, held, have, mark = bytearray(), 0, 0, first_restart
        reads, open_ = [], 0  # those whose last byte isn't full yet wait for it

        def put(v, n):
            nonlocal held, have
            held, have = held << n | v, have + n
            while have >= 8:
                byte = held >> (have - 8) & 255
                out.append(byte)
                if byte == 255:
                    out.append(0)
                have -= 8
                while len(reads) < open_:
                    reads.append(len(out))
            held &= (1 << have) - 1

        def end():
            if have:
                n = 8 - have
                put((1 << n) - 1 if pad else 0, n)

        for p in self.parts:
            if p == "restart":
                end()
                out.extend((0xFF, 0xD0 + mark % 8))
                mark += 1
                continue
            if p == "read":
                open_ += 1
                if not have:
                    reads.append(len(out))
                continue
            table, symbol, bits, n = p
            if table:
                put(*codes[table][symbol])
            put(bits, n)
        end()
        return bytes(out), reads


# ---- a JPEG made from its coefficients -------------------------------------------------------------

class Component:
    """`blocks`: rows of blocks, 64 quantized coefficients each in the zigzag's order"""

    def __init__(self, id_, h, v, quant, blocks=None):
        self.id, self.h, self.v, self.quant, self.blocks = id_, h, v, quant, blocks


class Frame:
    def __init__(self, width, height, components, quants, sof=SOF0, precision=8):
        self.w, self.height, self.components = width, height, components
        self.quants, self.sof, self.precision = quants, sof, precision
        self.hmax = max(c.h for c in components)
        self.vmax = max(c.v for c in components)

    def size(self, c):
        """A component's samples (A.1.1)"""
        return ceil_div(self.w * c.h, self.hmax), ceil_div(self.height * c.v, self.vmax)

    def mcus(self):
        return ceil_div(self.w, 8 * self.hmax), ceil_div(self.height, 8 * self.vmax)

    def blocks(self, c):
        """The blocks it has in an interleaved scan, with those that only fill up"""
        across, down = self.mcus()
        return across * c.h, down * c.v

    def order(self, members):
        """The blocks of each MCU of a scan of these components (A.2)"""
        if len(members) == 1:
            c = members[0]
            w, h = self.size(c)
            for y in range(ceil_div(h, 8)):
                for x in range(ceil_div(w, 8)):
                    yield [(c, c.blocks[y][x])]
            return
        across, down = self.mcus()
        for my in range(down):
            for mx in range(across):
                yield [(c, c.blocks[my * c.v + y][mx * c.h + x])
                       for c in members for y in range(c.v) for x in range(c.h)]


def shifted(v, al):
    """The point transform of AC coefficients, a division (G.1.2.2)"""
    return v >> al if v >= 0 else -(-v >> al)


def scan_parts(frame, members, ss, se, ah, al, tables, restart=0):
    """What a scan says: sequential when it has all the coefficients at once"""
    out, progressive = Coded(), frame.sof == SOF2
    before = {id(c): 0 for c in members}
    run, late = 0, []  # blocks without anything more, and the bits that go with each

    def end_run(table):
        nonlocal run, late
        if run:
            n = run.bit_length() - 1
            out.symbol(table, n << 4, run - (1 << n), n)
            run = 0
        for block_bits in late:
            for b in block_bits:
                out.raw(b, 1)
            out.read()
        late = []

    def dc(c, block, table):
        v = block[0] >> al
        bits, n = extra(v - before[id(c)])
        before[id(c)] = v
        out.symbol((0, table), n, bits, n)

    def ac(block, table, from_):
        nonlocal run
        zeros = 0
        for k in range(from_, se + 1):
            v = shifted(block[k], al)
            if not v:
                zeros += 1
                continue
            if run:
                end_run(table)
            while zeros > 15:
                out.symbol(table, 0xF0)
                zeros -= 16
            bits, n = extra(v)
            out.symbol(table, zeros << 4 | n, bits, n)
            zeros = 0
        if zeros and progressive:
            run += 1
            late.append([])
            if run == 0x7FFF:
                end_run(table)
            return
        if zeros:
            out.symbol(table, 0)
        out.read()

    def refine(block, table):
        """G.1.2.3: the next bit of what is there already goes along with the next symbol"""
        nonlocal run, late
        now = [abs(block[k]) >> al for k in range(ss, se + 1)]
        last = max((i for i, v in enumerate(now) if v == 1), default=-1)
        zeros, mine = 0, []
        for i, v in enumerate(now):
            if not v:
                zeros += 1
                continue
            while zeros > 15 and i <= last:
                end_run(table)
                out.symbol(table, 0xF0)
                zeros -= 16
                for b in mine:
                    out.raw(b, 1)
                mine = []
            if v > 1:
                mine.append(v & 1)
                continue
            end_run(table)
            out.symbol(table, zeros << 4 | 1, 1 if block[ss + i] > 0 else 0, 1)
            for b in mine:
                out.raw(b, 1)
            mine, zeros = [], 0
        if zeros or mine:
            run += 1
            late.append(mine)
            if run == 0x7FFF or sum(map(len, late)) > 900:
                end_run(table)
        else:
            out.read()

    for count, mcu in enumerate(frame.order(members)):
        if restart and count and count % restart == 0:
            end_run((1, tables[0][1]))
            out.restart()
            before = dict.fromkeys(before, 0)
        for c, block in mcu:
            d, a = tables[members.index(c)]
            if not progressive:
                dc(c, block, d)
                ac(block, (1, a), 1)
            elif ss == 0:
                if ah:
                    out.raw(block[0] >> al & 1, 1)
                else:
                    dc(c, block, d)
                out.read()
            elif ah:
                refine(block, (1, a))
            else:
                ac(block, (1, a), ss)
    end_run((1, tables[0][1]))
    return out


def segment(marker, body, fill=0):
    return b"\xFF" * fill + bytes((0xFF, marker)) + struct.pack(">H", len(body) + 2) + body


def dqt(number, table, wide=None):
    wide = max(table) > 255 if wide is None else wide
    return segment(0xDB, bytes([wide << 4 | number]) +
                   b"".join(struct.pack(">H" if wide else "B", v) for v in table))


def dht(tables):
    return segment(0xC4, b"".join(bytes([kind << 4 | n, *bits, *symbols])
                                  for (kind, n), (bits, symbols) in tables.items()))


def sof(frame, height=None):
    return segment(frame.sof, struct.pack(">BHHB", frame.precision, frame.height if height is None else height,
                                          frame.w, len(frame.components)) +
                   b"".join(bytes((c.id, c.h << 4 | c.v, c.quant)) for c in frame.components))


def sos(members, tables, ss=0, se=63, ah=0, al=0):
    return segment(0xDA, bytes([len(members)]) +
                   b"".join(bytes((c.id, d << 4 | a)) for c, (d, a) in zip(members, tables)) +
                   bytes((ss, se, ah << 4 | al)))


JFIF = segment(0xE0, b"JFIF\0\1\1\0\0\1\0\1\0\0")
SOI, EOI = b"\xFF\xD8", b"\xFF\xD9"


def adobe(transform):
    return segment(0xEE, b"Adobe" + struct.pack(">HHHB", 100, 0, 0, transform))


def write_scan(frame, scan, restart=0, lengths=code_lengths, pad=1):
    """`scan`: (which components, Ss, Se, Ah, Al)"""
    which, ss, se, ah, al = scan
    members = [frame.components[i] for i in which]
    # Two tables of a kind are all that baseline has
    tables = [(min(i, 1), min(i, 1)) if frame.sof == SOF0 or len(frame.components) < 3 else (i, i) for i in which]
    if frame.sof == SOF2:
        tables = [(d if ss == 0 and not ah else 0, a if ss else 0) for d, a in tables]
    parts = scan_parts(frame, members, ss, se, ah, al, tables, restart)
    codes = parts.tables(lengths)
    if frame.sof != SOF2:  # a table that a scan names has to be there
        for d, a in tables:
            codes.setdefault((0, d), lengths({0: 1}))
            codes.setdefault((1, a), lengths({0: 1}))
    data, reads = parts.data(codes, pad)
    head = (dht(codes) if codes else b"") + sos(members, tables, ss, se, ah, al)
    return head + data, [len(head) + n for n in reads]


def jpeg(frame, scans=None, before=JFIF, restart=0, lengths=code_lengths, wide=None, pad=1, after=b"",
         between=b"", height=None, dnl=False):
    """A whole file. `scans`: one with everything when there are none"""
    return parts_of(frame, scans, before, restart, lengths, wide, pad, after, between, height, dnl)[0]


def parts_of(frame, scans=None, before=JFIF, restart=0, lengths=code_lengths, wide=None, pad=1, after=b"",
             between=b"", height=None, dnl=False):
    """The file, and where each scan's segments begin with where each of its blocks can be read"""
    places = []
    scans = scans or [(range(len(frame.components)), 0, 63, 0, 0)]
    out = SOI + before
    for n, table in frame.quants.items():
        out += dqt(n, table, wide)
    out += sof(frame, 0 if dnl else height)
    if restart:
        out += segment(0xDD, struct.pack(">H", restart))
    for i, scan in enumerate(scans):
        out += between if i else b""
        data, reads = write_scan(frame, scan, restart, lengths, pad)
        places.append((scan, len(out), [len(out) + n for n in reads], len(out) + len(data)))
        out += data
        if dnl and not i:
            out += segment(0xDC, struct.pack(">H", frame.height))
    return out + EOI + after, places


# ---- coefficients ----------------------------------------------------------------------------------

BASIS = [[(sqrt(1 / 8) if u == 0 else 1 / 2) * cos((2 * x + 1) * u * pi / 16) for x in range(8)]
         for u in range(8)]


def block_of(samples, quant):
    """The transform of A.3.3, quantized"""
    rows = [[sum(BASIS[u][x] * (row[x] - 128) for x in range(8)) for u in range(8)] for row in samples]
    out = []
    for k, i in enumerate(ZIGZAG):
        v, u = divmod(i, 8)
        out.append(round(sum(BASIS[v][y] * rows[y][u] for y in range(8)) / quant[k]))
    return out


def with_plane(frame, c, plane):
    """The component's blocks from its samples, the last row and column repeated"""
    across, down = frame.blocks(c)
    h, w = len(plane), len(plane[0])
    c.blocks = [[block_of([[plane[min(by * 8 + y, h - 1)][min(bx * 8 + x, w - 1)] for x in range(8)]
                           for y in range(8)], frame.quants[c.quant])
                 for bx in range(across)] for by in range(down)]


def with_noise(frame, c, rng, most=1800, chance=0.25):
    """Blocks of coefficients as they come. What they add up to is held down: past half the range
    again libjpeg's own versions differ"""
    across, down = frame.blocks(c)
    quant = frame.quants[c.quant]

    def one():
        block, left = [0] * 64, most
        count = rng.choice((1, 1, 2, 5, 12, 40, 64))
        for k in (0, *rng.sample(range(1, 64), min(63, count))):
            top = min(left // quant[k], 1023)
            if top and (k == 0 or rng.random() < 0.8):
                top = max(1, int(top * chance)) if rng.random() < 0.9 else top
                block[k] = rng.randint(-top, top)
                left -= abs(block[k]) * quant[k]
        return block

    c.blocks = [[one() for _ in range(across)] for _ in range(down)]


def quant_table(quality, chroma=False, most=255):
    """Annex K.1's tables are examples; these are of the same kind: coarser to the high frequencies"""
    scale = 50 / quality if quality < 50 else 2 - quality / 50
    out = []
    for i in ZIGZAG:
        v, u = divmod(i, 8)
        step = 17 + 14 * (u + v) if chroma else 12 + 2 * (u * u + v * v) / 3 + 3 * (u + v)
        out.append(max(1, min(most, round(step * scale))))
    return out


# ---- what a file's pixels are ----------------------------------------------------------------------

def pillow(blob):
    """(mode, width, height, bytes) by libjpeg-turbo"""
    from PIL import Image, ImageFile
    ImageFile.LOAD_TRUNCATED_IMAGES = False
    with Image.open(io.BytesIO(blob)) as im:
        im.load()
        return im.mode, im.width, im.height, im.tobytes()


def image_of(read, rows=None, left=0):
    mode, w, h, data = read
    h = h if rows is None else rows
    if mode == "L":
        return values.Image(values.GREY8, w, h, data[:w * h], left_out=left)
    assert mode == "RGB", mode
    px = bytearray(b"\xFF" * (w * h * 4))
    for c in range(3):
        px[c::4] = data[c:w * h * 3:3]
    return values.Image(values.RGBA8, w, h, bytes(px), left_out=left)


def outputs(image):
    return {"image": values.out_of(image.value), "palette": {"error": base.err("noPalette")},
            "frames": base.number(1), "delay": {"error": base.err("noDelay")}}


def facts_out(**facts):
    """What the file says of its picture, and the orientation as a number: 1 when it states none"""
    return {"orientation": base.number(facts.get("orientation", 1)),
            "facts": {"text": json.dumps({"frames": 1, "first": 1, **facts}, separators=(",", ":"))}}


def case(name, blob, read=None, facts=None, left=0, rows=None, **params):
    """`read`: another file's pixels, where Pillow doesn't read this one"""
    out = outputs(image_of(read or pillow(blob), rows, left))
    if facts is not None:
        out.update(facts_out(**facts))
    return {"name": name, "params": params, **file_in(blob), "out": out}


# ---- the pictures ----------------------------------------------------------------------------------

def photo(w, h, seed=1):
    """Slopes, a disc with an edge and some noise: the planes of a small colour picture"""
    rng = random.Random(seed)
    luma = [[min(255, max(0, int(60 + 120 * x / w + 40 * y / h + rng.gauss(0, 4) +
                                 (50 if (x - w * .6) ** 2 + (y - h * .4) ** 2 < (min(w, h) * .3) ** 2 else 0))))
             for x in range(w)] for y in range(h)]
    return [luma, [[int(100 + 60 * y / h) for _ in range(w)] for y in range(h)],
            [[int(170 - 80 * x / w) for x in range(w)] for _ in range(h)]]


def small_photo(w=24, h=16):
    """The example's: a sun over a dark hill, its colours at half the size as a camera has them"""
    sky = [[(250 - 6 * y, 150 + 4 * y - 3 * abs(x - 15), 60 + 7 * abs(x - 15) + 3 * y) for x in range(w)]
           for y in range(h)]
    for y in range(h):
        for x in range(w):
            if (x - 15) ** 2 + (y - 7) ** 2 < 14:
                sky[y][x] = (255, 236, 150)
            if y > 10 + 2.2 * cos(x / 4):
                sky[y][x] = (38 + x, 52 + 2 * (y - 8), 60)
    weights = [(.299, .587, .114, 0), (-.168736, -.331264, .5, 128), (.5, -.418688, -.081312, 128)]
    planes = [[[min(255, max(0, round(r * px[0] + g * px[1] + b * px[2] + add))) for px in row] for row in sky]
              for r, g, b, add in weights]
    quants = {0: quant_table(75), 1: quant_table(75, True)}
    return jpeg(frame_of(w, h, [(2, 2), (1, 1), (1, 1)], quants=quants, planes=planes))


def shrunk(plane, w, h):
    return [[plane[y * len(plane) // h][x * len(plane[0]) // w] for x in range(w)] for y in range(h)]


def frame_of(w, h, samplings, sof_=SOF0, quants=None, ids=(1, 2, 3), noise=None, planes=None, tables=None):
    """`noise`: random coefficients by this generator; else a picture"""
    quants = quants or {0: quant_table(80), 1: quant_table(80, True)}
    tables = tables or [min(i, len(quants) - 1) for i in range(len(samplings))]
    f = Frame(w, h, [Component(ids[i], a, b, tables[i]) for i, (a, b) in enumerate(samplings)], quants, sof_)
    if not noise:
        planes = planes or photo(w, h)
    for c, i in zip(f.components, range(3)):
        if noise:
            with_noise(f, c, noise)
        else:
            with_plane(f, c, shrunk(planes[i], *f.size(c)))
    return f


EACH = [((i,), 0, 63, 0, 0) for i in range(3)]
# The usual script of a progressive colour picture, one that brings each bit alone, and one without
# any bits left for later
USUAL = [((0, 1, 2), 0, 0, 0, 1), ((0,), 1, 5, 0, 2), ((2,), 1, 63, 0, 1), ((1,), 1, 63, 0, 1), ((0,), 6, 63, 0, 2),
         ((0,), 1, 63, 2, 1), ((0, 1, 2), 0, 0, 1, 0), ((2,), 1, 63, 1, 0), ((1,), 1, 63, 1, 0), ((0,), 1, 63, 1, 0)]
BITS = [((0, 1, 2), 0, 0, 0 if al == 3 else al + 1, al) for al in (3, 2, 1, 0)] + \
       [((c,), 1, 63, 0 if al == 3 else al + 1, al) for c in range(3) for al in (3, 2, 1, 0)]
PLAIN = [((i,), 0, 0, 0, 0) for i in range(3)] + [((i,), a, b, 0, 0) for i in (2, 0, 1) for a, b in ((1, 1), (2, 20), (21, 63))]


def grey_scans(scans):
    """A script's scans of the first component"""
    return [((0,), *s[1:]) for s in scans if 0 in s[0]]


def one_scan(samplings):
    return sum(h * v for h, v in samplings) <= 10


def said(samplings):
    return ", ".join(f"{h}×{v}" for h, v in samplings)


def apart(frame):
    """The picture of an RGB file whose samplings libjpeg doesn't read. A component that is a whole number of
    times apart from the picture beside two that have its size; any other alone as a grey file, and for a
    pixel the sample that its middle lies on"""
    planes = []
    most = (frame.hmax, frame.vmax)
    for c in frame.components:
        if whole_times((most, (c.h, c.v))):
            beside = frame_of(frame.w, frame.height, [most, most], quants=frame.quants, planes=[[[0]]] * 2, tables=[c.quant] * 2)
            three = Frame(frame.w, frame.height, [Component(3, c.h, c.v, c.quant, c.blocks), *beside.components], frame.quants)
            data = pillow(jpeg(three, EACH, before=adobe(0)))[3]
            planes.append([list(data[y * frame.w * 3:(y + 1) * frame.w * 3:3]) for y in range(frame.height)])
            continue
        w, h = frame.size(c)
        alone = Frame(w, h, [Component(1, 1, 1, c.quant, c.blocks)], frame.quants)
        data = pillow(jpeg(alone))[3]
        planes.append([[data[(2 * y + 1) * c.v // (2 * frame.vmax) * w + (2 * x + 1) * c.h // (2 * frame.hmax)]
                        for x in range(frame.w)] for y in range(frame.height)])
    return "RGB", frame.w, frame.height, bytes(p[y][x] for y in range(frame.height) for x in range(frame.w)
                                               for p in planes)


def whole_times(samplings):
    most = [max(s[i] for s in samplings) for i in (0, 1)]
    return all(most[i] % s[i] == 0 for s in samplings for i in (0, 1))


def sound_cases():
    out, rng = [], random.Random(321)

    def add(name, blob, *more, **params):
        out.append(case(name, blob, *more, **params))
    factors = [(h, v) for v in range(1, 5) for h in range(1, 5)]
    # Every sampling of the colours beside the brightness, in a scan for each when one can't have all
    for y in factors:
        for c in factors:
            if c[0] > y[0] or c[1] > y[1] or not whole_times((y, c)):
                continue
            samplings = (y, c, c)
            f = frame_of(19, 37, samplings, noise=rng)
            scans = None if one_scan(samplings) else EACH
            add(f"sampled {said(samplings)}", jpeg(f, scans))
    for samplings in (((1, 1), (2, 2), (1, 1)), ((2, 1), (1, 1), (2, 1)), ((2, 2), (2, 1), (1, 2)), ((1, 2), (1, 1), (1, 2)),
                      ((4, 1), (1, 1), (2, 1)), ((1, 4), (1, 2), (1, 1)), ((2, 4), (1, 1), (1, 1))):
        add(f"35 × 41, sampled {said(samplings)}", jpeg(frame_of(35, 41, samplings, noise=rng)))
    for samplings in (((3, 1), (2, 1), (1, 1)), ((3, 2), (2, 1), (2, 2)), ((4, 1), (3, 1), (1, 1)), ((1, 3), (1, 2), (1, 1)),
                      ((2, 3), (1, 2), (1, 1)), ((3, 3), (2, 2), (4, 4))):
        f = frame_of(35, 41, samplings, noise=rng)
        add(f"sampled {said(samplings)}, not whole times apart",
            jpeg(f, None if one_scan(samplings) else EACH, before=adobe(0)), apart(f))
    # Edges, where a sample has no neighbour
    for samplings in (((2, 2), (1, 1), (1, 1)), ((2, 1), (1, 1), (1, 1)), ((1, 2), (1, 1), (1, 1))):
        for w, h in ((1, 1), (2, 2), (3, 3), (4, 5), (5, 4), (6, 2), (8, 8), (15, 17), (16, 16), (17, 15), (31, 33), (32, 32)):
            add(f"{w} × {h}, {said(samplings)}", jpeg(frame_of(w, h, samplings, noise=rng)))
    for w, h, s in ((1, 1, (1, 1)), (8, 9, (1, 1)), (17, 16, (2, 2)), (9, 30, (1, 3)), (30, 9, (4, 1)), (21, 43, (3, 4))):
        add(f"grey {w} × {h}, sampled {said([s])}", jpeg(frame_of(w, h, [s], noise=rng)))
    add("a row of 3,000 pixels", jpeg(frame_of(3000, 2, [(1, 1)])))
    # Tables
    planes = photo(24, 17)
    for quality in (1, 5, 10, 25, 50, 75, 90, 95, 100):
        for sof_ in (SOF1, SOF2):
            q = {0: quant_table(quality, most=65535), 1: quant_table(quality, True, 65535)}
            f = frame_of(24, 17, ((2, 2), (1, 1), (1, 1)), sof_, q, planes=planes)
            wide = max(map(max, q.values())) > 255
            add(f"{'progressive' if sof_ == SOF2 else 'extended'}, quality {quality}{', steps of 16 bits' if wide else ''}",
                jpeg(f, USUAL if sof_ == SOF2 else None))
    steps = {0: [257 + 13 * k for k in range(64)]}
    add("steps of 16 bits in a baseline file", jpeg(frame_of(16, 16, [(1, 1)], quants=steps)))
    f = frame_of(33, 20, ((2, 1), (1, 1), (1, 1)), SOF1, {i: quant_table(q) for i, q in enumerate((90, 60, 30, 10))},
                 tables=[3, 0, 2])
    add("four tables of steps", jpeg(f))
    for name, lengths in (("of one length", flat_lengths), ("of 16 bits", lambda c: flat_lengths(c, 16)),
                          ("of 10 bits", lambda c: flat_lengths(c, 10))):
        add(f"codes {name}", jpeg(frame_of(20, 20, ((2, 2), (1, 1), (1, 1)), noise=rng), lengths=lengths))
        add(f"codes {name}, progressive",
            jpeg(frame_of(20, 20, ((2, 2), (1, 1), (1, 1)), SOF2, noise=rng), USUAL, lengths=lengths))
    # Restarts
    for n in (1, 2, 3, 5, 10):
        for name, samplings, sof_, scans in (("", ((2, 2), (1, 1), (1, 1)), SOF0, None),
                                             (", three scans", ((2, 1), (1, 1), (1, 1)), SOF0, EACH),
                                             (", progressive", ((2, 1), (1, 1), (1, 1)), SOF2, USUAL)):
            f = frame_of(49, 50, samplings, sof_, noise=rng)
            add(f"a restart after {n}{name}", jpeg(f, scans, restart=n, pad=n % 2))
    # Scans
    small = ((2, 2), (1, 1), (1, 1))
    for name, scans in (("the usual scans", USUAL), ("a bit at a time", BITS), ("whole bands", PLAIN)):
        for size in ((20, 23), (50, 33)):
            add(f"progressive, {name}, {size[0]} × {size[1]}", jpeg(frame_of(*size, small, SOF2, noise=rng), scans))
        add(f"progressive grey, {name}", jpeg(frame_of(40, 23, [(1, 1)], SOF2, noise=rng), grey_scans(scans)))
    add("progressive, a flat picture: long runs", jpeg(frame_of(700, 300, [(1, 1)], SOF2, planes=[[[90] * 700] * 300]),
                                                       grey_scans(USUAL)))
    for name, scans in (("a scan each", EACH), ("the colours together", [((0,), 0, 63, 0, 0), ((1, 2), 0, 63, 0, 0)]),
                        ("the brightness last", [((1,), 0, 63, 0, 0), ((2,), 0, 63, 0, 0), ((0,), 0, 63, 0, 0)])):
        for samplings in (small, ((2, 1), (1, 1), (1, 1)), ((1, 1), (1, 1), (1, 1))):
            add(f"{name}, {said(samplings)}", jpeg(frame_of(37, 35, samplings, noise=rng), scans))
    f = frame_of(24, 24, small, noise=rng, quants={0: quant_table(40)})
    g = frame_of(24, 24, small, quants={0: quant_table(90)})
    f.components[1].blocks = g.components[1].blocks
    parts = [write_scan(f, s)[0] for s in EACH]
    again = SOI + dqt(0, f.quants[0]) + sof(f) + parts[0] + dqt(0, g.quants[0]) + parts[1] + dqt(0, f.quants[0]) + \
        parts[2] + EOI
    add("a table of steps that changes between the scans", again)
    # Which colours they are
    for ids in ((1, 2, 3), (0, 1, 2), (82, 71, 66), (7, 7, 7), (1, 34, 35)):
        for name, before in (("", b""), (", JFIF", JFIF), (", Adobe's 0", adobe(0)), (", Adobe's 1", adobe(1)),
                             (", JFIF and Adobe's 0", JFIF + adobe(0))):
            f = frame_of(9, 9, ((1, 1),) * 3, ids=ids)
            add(f"components {ids[0]}, {ids[1]}, {ids[2]}{name}", jpeg(f, before=before))
    add("RGB with less green", jpeg(frame_of(23, 21, ((2, 2), (2, 1), (1, 1)), ids=(82, 71, 66)), before=b""))
    # The segments
    f = frame_of(30, 21, small, noise=rng)
    scan, _ = write_scan(f, (range(3), 0, 63, 0, 0))
    tables = [dqt(n, t) for n, t in f.quants.items()]
    comment = segment(0xFE, b"a comment")
    add("the frame before its tables", SOI + sof(f) + comment + b"".join(tables) + scan + EOI)
    add("two tables in a segment", SOI + segment(0xDB, tables[0][4:] + tables[1][4:]) + sof(f) + scan + EOI)
    fills = b"\xFF\xFF\xFF"
    add("fill bytes before the markers", SOI + fills + tables[0] + fills + tables[1] + fills + sof(f) + scan + fills + EOI)
    add("segments after the scan", SOI + b"".join(tables) + sof(f) + scan + comment + segment(0xE5, b"more") + EOI)
    for name, scans, samplings, sof_ in (("", None, small, SOF0), (", three scans", EACH, small, SOF0),
                                         (", progressive", USUAL, small, SOF2), (", grey", None, [(1, 1)], SOF0)):
        for restart in (0, 2):
            f = frame_of(33, 25, samplings, sof_, noise=rng)
            add(f"a height given later{name}{', restarts' if restart else ''}", jpeg(f, scans, restart=restart, dnl=True),
                pillow(jpeg(f, scans, restart=restart)))
    f = frame_of(16, 16, small, noise=rng)
    blob = jpeg(f)
    add("7 bytes after its end", blob + b"\1\2\3\4\5\6\7", pillow(blob), None, 7)
    add("5 bytes between the last row and the end", blob[:-2] + b"\1\2\3\4\5" + EOI, pillow(blob), None, 5)
    add("a restart after the last row", blob[:-2] + b"\xFF\xD0" + EOI, pillow(blob))
    add("a restart and 3 bytes after the last row", blob[:-2] + b"\xFF\xD0\1\2\3" + EOI, pillow(blob), None, 3)
    # A segment's length that isn't its own: libjpeg goes on to the next marker
    head, rest = blob[:2], blob[2:]
    exif, xmp = b"Exif\0\0" + bytes(range(1, 90)), b"http://ns.adobe.com/xap/1.0/\0<x/>"
    after = segment(0xE1, xmp)
    for name, wrong, left in (("14 bytes too long", 14, len(after) - 14), ("20 bytes too short", -20, 20),
                              ("as long as the next segment's too", len(after), 0)):
        first = segment(0xE1, exif)
        first = first[:2] + struct.pack(">H", len(exif) + 2 + wrong) + first[4:]
        odd = head + first + after + rest
        add(f"a segment that says it's {name}", odd, pillow(odd), None, left)
    at = blob.index(b"\xFF\xC0")
    for name, data in (("bytes that are no marker", b"\0\0"), ("FF 00 for a marker", b"\xFF\0")):
        odd = blob[:at] + data + blob[at:]
        add(name, odd, pillow(odd), None, len(data))
    between = jpeg(frame_of(20, 20, small, SOF2, noise=rng), USUAL, between=b"\1\2\3")
    add("3 bytes between the scans", between, pillow(between), None, 3 * (len(USUAL) - 1))
    # Codes and restarts that a scan has from the one before it
    f = frame_of(40, 40, small, noise=rng)
    parts = [scan_parts(f, [f.components[i]], 0, 63, 0, 0, [(0, 0)], 3 if i else 2) for i in range(3)]
    joined = Coded()
    joined.parts = [p for one in parts for p in one.parts]
    codes = joined.tables()
    again = SOI + b"".join(dqt(n, t) for n, t in f.quants.items()) + sof(f) + dht(codes)
    for i, part in enumerate(parts):
        again += {0: segment(0xDD, b"\0\2"), 1: segment(0xDD, b"\0\3")}.get(i, b"")
        again += sos([f.components[i]], [(0, 0)]) + part.data(codes)[0]
    add("one table of codes for three scans, and restarts that change", again + EOI)
    f = frame_of(40, 40, small, SOF2, noise=rng)
    parts = [(s, scan_parts(f, [f.components[i] for i in s[0]], *s[1:], [(0, 0)] * len(s[0]))) for s in USUAL]
    joined.parts = [p for _, one in parts for p in one.parts]
    codes = joined.tables()
    add("one table of codes for ten scans", SOI + b"".join(dqt(n, t) for n, t in f.quants.items()) + sof(f) + dht(codes) +
        b"".join(sos([f.components[i] for i in s[0]], [(0, 0)] * len(s[0]), *s[1:]) + one.data(codes)[0]
                 for s, one in parts) + EOI)
    marks = jpeg(frame_of(40, 40, small, noise=rng), restart=2)
    filled = marks
    for n in range(8):
        filled = filled.replace(bytes((0xFF, 0xD0 + n)), b"\xFF\xFF\xFF" + bytes((0xFF, 0xD0 + n)))
    add("fill bytes before the restarts", filled, pillow(marks))
    # Another writer's
    from PIL import Image
    im = Image.merge("YCbCr", [Image.frombytes("L", (90, 61), bytes(v for r in p for v in r)) for p in photo(90, 61)])
    for quality, sub, more in ((30, 2, {}), (75, 2, {"progressive": True}), (92, 1, {"optimize": True}), (100, 0, {}),
                               (3, 2, {"progressive": True}), (85, 2, {"restart_marker_rows": 1})):
        file = io.BytesIO()
        im.convert("RGB").save(file, "JPEG", quality=quality, subsampling=sub, **more)
        add(f"Pillow's, quality {quality}{''.join(', ' + k.replace('_', ' ') for k in more)}", file.getvalue())
        if quality in (30, 100):
            bare = without(file.getvalue(), 0xC4)
            add(f"Pillow's, quality {quality}, without its codes: the standard's", bare, pillow(file.getvalue()))
    file = io.BytesIO()
    im.convert("L").save(file, "JPEG")
    add("Pillow's, grey", file.getvalue())
    return out


def without(blob, code):
    """The file without its segments of this marker, up to the first scan"""
    out, at = blob[:2], 2
    while blob[at + 1] != 0xDA:
        end = at + 2 + struct.unpack(">H", blob[at + 2:at + 4])[0]
        out += blob[at:end] if blob[at + 1] != code else b""
        at = end
    return out + blob[at:]


# ---- damage ----------------------------------------------------------------------------------------

def rows_there(frame, made):
    """The picture's rows that these rows of each component's samples are enough for"""
    def needs(c, y):
        last = frame.size(c)[1] - 1
        near = (2 * y + 1) * c.v // (2 * frame.vmax)
        across = frame.hmax // c.h if frame.hmax % c.h == 0 else 0
        if c.v * 2 != frame.vmax or across > 2 or not across or (across == 2 and frame.size(c)[0] < 3):
            return near
        return max(near, min(near + 1, last) if y % 2 else near - 1)
    y = 0
    while y < frame.height and all(needs(c, y) < n for c, n in zip(frame.components, made)):
        y += 1
    return y


def cut_case(name, frame, scans, places, blob, at, whole, zeros=False):
    """The file cut at `at`, or with zeros from there on: what is refused, and what is kept of it"""
    file, size = blob[:at], len(blob)
    if zeros:
        file += bytes(size - at)
    # Zeros at the end are none of the data
    if file[-2:] == b"\0\0":
        at = len(file.rstrip(b"\0"))
    sent = [[None] * 64 for _ in frame.components]
    key, more, made = "fileEnds", {}, [0] * len(frame.components)
    for number, (scan, begins, reads, ends) in enumerate(places, 1):
        which, ss, se, ah, al = scan
        which = list(which)
        # The scan's own segments end where its data does without its blocks' bytes
        if at >= ends:
            for i in which:
                sent[i][ss:se + 1] = [al] * (se + 1 - ss)
            continue
        if at < header_end(blob, begins):
            break
        members = [frame.components[i] for i in which]
        blocks = sum(1 for n in reads if n <= at)
        if len(members) == 1:
            c = members[0]
            per_row, v = ceil_div(frame.size(c)[0], 8), 1
            high = 8 * frame.vmax // c.v if frame.vmax % c.v == 0 else 8 * frame.vmax / c.v
        else:
            per_row, v = frame.mcus()[0] * sum(c.h * c.v for c in members), None
            high = 8 * frame.vmax
        done = blocks // per_row
        if blocks == len(reads):
            # The last byte's own end
            for i in which:
                sent[i][ss:se + 1] = [al] * (se + 1 - ss)
            break
        row = min(frame.height, int(done * high) + 1)
        key = "endsInRow" if len(places) == 1 and frame.sof != SOF2 else "endsInScan"
        more = {"scan": number, "row": row, "rows": frame.height} if key == "endsInScan" else \
            {"row": row, "rows": frame.height}
        for i in which:
            c = frame.components[i]
            others = [n for k, n in enumerate(sent[i]) if not ss <= k <= se]
            if al == 0 and all(n == 0 for n in others):
                made[i] = min(frame.size(c)[1], done * 8 * (v or c.v))
        break
    for i, c in enumerate(frame.components):
        if all(n == 0 for n in sent[i]):
            made[i] = frame.size(c)[1]
    if all(n == 0 for of in sent for n in of):
        # Only the end mark isn't there
        out = case(name, file, whole, {"noEnd": True}, len(file) - at)
        return [out, {**out, "name": f"{name}, kept", "params": {"keepRows": True}}]
    rows = rows_there(frame, made)
    refused = error(name, file, key, **more, offset=offset(at))
    if not rows:
        return [refused, error(f"{name}, no row to keep", file, key, {"keepRows": True}, **more, offset=offset(at))]
    return [refused, {"name": f"{name}, kept", "params": {"keepRows": True}, **file_in(file),
                      "out": outputs(image_of(whole, rows))}]


def header_end(blob, at):
    """Where the segments at `at` give way to a scan's data"""
    while True:
        marker = blob[at + 1]
        at += 2 + struct.unpack(">H", blob[at + 2:at + 4])[0]
        if marker == 0xDA:
            return at


def cut_cases(rng, many=1):
    out = []
    small = ((2, 2), (1, 1), (1, 1))
    for name, size, samplings, sof_, scans, restart in (
            ("one scan", (20, 50), small, SOF0, None, 0), ("one scan, 2×1", (20, 30), ((2, 1), (1, 1), (1, 1)), SOF0, None, 0),
            ("one scan, 1×2", (12, 50), ((1, 2), (1, 1), (1, 1)), SOF0, None, 0),
            ("one scan with restarts", (40, 50), small, SOF0, None, 2), ("grey", (20, 30), [(1, 1)], SOF0, None, 0),
            ("three scans", (20, 50), small, SOF0, EACH, 0), ("the usual scans", (20, 50), small, SOF2, USUAL, 0),
            ("the usual scans with restarts", (30, 50), small, SOF2, USUAL, 2),
            ("whole bands", (20, 50), small, SOF2, PLAIN, 0), ("grey, progressive", (20, 40), [(1, 1)], SOF2, grey_scans(USUAL), 0)):
        f = frame_of(*size, samplings, sof_, noise=rng)
        blob, places = parts_of(f, scans, restart=restart)
        whole = pillow(blob)
        first, end = places[0][1], len(blob)
        last = places[-1][1]
        spots = {end - 1, end - 2, end - 3} | {rng.randrange(last, end) for _ in range(6 * many)} | \
            {rng.randrange(first, end) for _ in range(3 * many)}
        for at in sorted(spots):
            out += cut_case(f"{name}, cut at {at} of {end}", f, scans, places, blob, at, whole)
        for part in (10, 60):
            out += cut_case(f"{name}, the last {part} % are zeros", f, scans, places, blob, end - end * part // 100, whole, True)
        out += cut_case(f"{name}, zeros for the end mark", f, scans, places, blob, end - 2, whole, True)
    return out


def damaged_cases():
    rng = random.Random(11)
    out = cut_cases(rng)
    small = ((2, 2), (1, 1), (1, 1))

    def both(name, blob, key, **more):
        """A file that goes on after its damage: nothing of it is sure"""
        out.append(error(name, blob, key, **more))
        out.append(error(f"{name}, no row to keep", blob, key, {"keepRows": True}, **more))
    f = frame_of(20, 50, small, noise=rng)
    blob, places = parts_of(f)
    _, begins, reads, end = places[0]
    per_row = f.mcus()[0] * 6
    # Another marker in the place of data
    at = reads[per_row + 2]
    both("the end in the second row of blocks", blob[:at] + EOI, "damagedRow", row=17, rows=50, offset=offset(at))
    both("a comment in the third row of blocks", blob[:reads[2 * per_row + 1]] + segment(0xFE, b"?") + blob[end:],
         "damagedRow", row=33, rows=50, offset=offset(reads[2 * per_row + 1]))
    both("5 bytes after the last row, and no end mark", blob[:-2] + b"\1\2\3\4\5", "fileEnds", offset=offset(len(blob) + 3))
    both("5 bytes after the last row, and zeros", blob[:-2] + b"\1\2\3\4\5" + bytes(90), "fileEnds", offset=offset(len(blob) + 3))
    g = frame_of(40, 50, small, noise=rng)
    marks = jpeg(g, restart=2)
    first = marks.index(b"\xFF\xD1")
    lost = marks[:first] + b"\xFF\xD2" + marks[first + 2:]
    # MCU 4 of 3 a row
    both("a restart out of order", lost, "damagedRow", row=17, rows=50, offset=offset(first))
    # Data that no picture has
    ones = SOI + dqt(0, [1] * 64)
    grey = Frame(16, 16, [Component(1, 1, 1, 0)], {0: [1] * 64})

    def coded(name, dc, ac, bits, key, frame=grey, scan=((0,), 0, 63, 0, 0), begin=ones, tail=EOI, **more):
        """A scan of these bits, with tables of these symbols: each code has 3 bits, from 000. `at`: the first of its
        bytes that the reader hasn't looked at, where 16 bits are looked at for a code"""
        members = [frame.components[i] for i in scan[0]]
        t = dht({(0, 0): ([0, 0, len(dc)] + [0] * 13, dc), (1, 0): ([0, 0, len(ac)] + [0] * 13, ac)})
        start = begin + sof(frame) + t + sos(members, [(0, 0)] * len(members), *scan[1:])
        bits = bits.replace(" ", "")
        bits += "1" * (-len(bits) % 8)
        data = bytes(int(bits[i:i + 8], 2) for i in range(0, len(bits), 8))
        both(name, start + data + tail, key, offset=offset(len(start) + more.pop("at", 0)), **more)
    row = {"row": 1, "rows": 16}
    pad = "0" * 80
    coded("a code that isn't in the table", [0], [0], "111" + pad, "damagedRow", at=2, **row)
    coded("a DC of 12 bits", [12], [0], "000" + pad, "damagedRow", at=1, **row)
    coded("a DC past 11 bits", [11], [0], "000 11111111111 000 000 10000000000 000" + pad, "damagedRow", at=4, **row)
    coded("an AC of 11 bits", [0], [0x0B], "000 000" + pad, "damagedRow", at=1, **row)
    coded("a run past the block", [0], [0xF0], "000 000 000 000 000" + pad, "damagedRow", at=2, **row)
    coded("a coefficient past the block", [0], [0xF0, 0xF1], "000 000 000 000 001 1" + pad, "damagedRow", at=2, **row)
    coded("an end of 2 blocks in a sequential scan", [0], [0x10], "000 000" + pad, "damagedRow", at=1, **row)
    prog = Frame(16, 16, [Component(1, 1, 1, 0)], {0: [1] * 64}, SOF2)
    dc_scan = write_scan(prog_blocks(prog), ((0,), 0, 0, 0, 0))[0]
    # The scan with the damage comes after the DC's
    start = ones + sof(prog) + dc_scan

    def later(name, ac, bits, key, scan, at=0, before=b"", number=2, **more):
        t = dht({(1, 0): ([0, 0, len(ac)] + [0] * 13, ac)})
        head = start + before + t + sos(prog.components, [(0, 0)], *scan)
        bits = bits.replace(" ", "")
        bits += "1" * (-len(bits) % 8)
        data = bytes(int(bits[i:i + 8], 2) for i in range(0, len(bits), 8))
        both(name, head + data + EOI, key, scan=number, **more, offset=offset(len(head) + at))
    later("a run of blocks past the scan's end", [0x30], "000 111", "damagedScan", (1, 63, 0, 0), at=1, row=16, rows=16)
    later("an AC with more bits than are left", [0x0A], "000" + pad, "damagedScan", (1, 63, 0, 1), at=1, row=1, rows=16)
    ac = write_scan(prog, ((0,), 1, 63, 0, 1))[0]
    later("two bits where there's one", [0x02], "000" + pad, "damagedScan", (1, 63, 1, 0), at=1, before=ac, number=3, row=1,
          rows=16)
    later("too few places for a run", [0xF0], "000 000 000 000" + pad, "damagedScan", (1, 63, 1, 0), at=2, before=ac,
          number=3, row=1, rows=16)
    # What the file says of itself
    out.extend(refused_cases(f, blob, places, prog, start, ac))
    return out


def prog_blocks(frame):
    for c in frame.components:
        across, down = frame.blocks(c)
        c.blocks = [[[4] + [0] * 63 for _ in range(across)] for _ in range(down)]
    return frame


def refused_cases(f, blob, places, prog, start, ac):
    out = []

    def no(name, data, key, **more):
        out.append(error(name, data, key, **more))
    scan = blob[places[0][1]:]
    tables = b"".join(dqt(n, t) for n, t in f.quants.items())
    at = 2 + len(tables)

    def headed(head, before=SOI + tables, rest=scan):
        return before + head + rest
    good = sof(f)
    for code, key in ((0xC3, "lossless"), (0xCB, "lossless"), (0xF7, "lossless"), (0xC5, "hierarchical"),
                      (0xC6, "hierarchical"), (0xC7, "hierarchical"), (0xCD, "hierarchical"), (0xCF, "hierarchical"),
                      (0xC9, "arithmetic"), (0xCA, "arithmetic")):
        no(f"marker FF{code:02X}", headed(bytes((0xFF, code)) + good[2:]), key)
    no("a hierarchy's own header", headed(bytes((0xFF, 0xDE)) + good[2:]), "hierarchical")
    for bits in (12, 16, 2):
        no(f"{bits} bits", headed(good[:4] + bytes([bits]) + good[5:]), "depth", bits=bits)
    parts = b"".join(bytes((i, 0x11, 0)) for i in range(1, 9))

    def with_count(n, w=20, h=50):
        return segment(0xC0, struct.pack(">BHHB", 8, h, w, n) + parts[:3 * n])
    four = sos([Component(i, 1, 1, 0) for i in range(1, 5)], [(0, 0)] * 4)
    for n in (0, 2, 5):
        no(f"{n} channels", headed(with_count(n)), "channels", count=n)
    no("CMYK", headed(with_count(4), rest=four), "inks", kind="CMYK")
    no("CMYK that Adobe's segment says", headed(with_count(4) + adobe(0), rest=four), "inks", kind="CMYK")
    no("YCCK", headed(with_count(4) + adobe(2), rest=four), "inks", kind="YCCK")
    no("0 × 50", headed(with_count(3, 0)), "badSize", width=0, height=50)
    no("65,535 × 65,535", headed(with_count(3, 65535, 65535)), "tooLarge", width=65535, height=65535, max=100)
    zero = headed(sof(f, 0))
    no("no height", zero, "noHeight")
    no("no height, and the file ends", zero[:-10], "fileEnds", offset=offset(len(zero) - 10))
    no("a height of 0 given later", zero[:-2] + segment(0xDC, b"\0\0") + EOI, "badSize", width=20, height=0)
    end = len(blob) - 2
    no("another height given later", blob[:-2] + segment(0xDC, b"\0\x31") + EOI, "badSegment", chunk="DNL", offset=offset(end))
    for name, sampling in (("0×1", 1), ("1×0", 16), ("5×1", 0x51), ("1×8", 0x18)):
        no(f"sampled {name}", headed(good[:11] + bytes([sampling]) + good[12:]), "badSegment", chunk="SOF0", offset=offset(at))
    no("a table of steps past the fourth", headed(good[:12] + b"\4" + good[13:]), "badSegment", chunk="SOF0", offset=offset(at))
    no("a frame that's too short", headed(good[:3] + b"\x0E" + good[4:-3]), "badLength", chunk="SOF0", offset=offset(at), length=14)
    no("a segment of 1 byte", headed(b"\xFF\xE1\0\1"), "badLength", chunk="APP1", offset=offset(at), length=1)
    no("two frames", headed(good + good), "misplaced", chunk="SOF0", offset=offset(at + len(good)))
    no("a scan before the frame", headed(b""), "misplaced", chunk="SOS", offset=offset(at + scan.index(b"\xFF\xDA")))
    no("a second start", headed(SOI + good), "misplaced", chunk="SOI", offset=offset(at))
    no("a restart before the scan", headed(b"\xFF\xD3" + good), "misplaced", chunk="RST3", offset=offset(at))
    no("no scan", headed(good, rest=EOI), "noData")
    no("only its start", SOI + b"\xFF", "fileEnds", offset=offset(3))
    no("its start and nothing else", SOI + b"\xFF\xE0", "fileEnds", offset=offset(4))
    for name, body in (("too short", b"\0" + bytes(63)), ("no such size", b"\x20" + bytes(128)), ("no such table", b"\4" + bytes(64))):
        no(f"steps: {name}", headed(segment(0xDB, body) + good), "badSegment", chunk="DQT", offset=offset(at))
    for name, body in (("too short", b"\0" + bytes(15)), ("fewer symbols than codes", bytes([0, 0, 3] + [0] * 14 + [1])),
                       ("no such kind", bytes([0x20] + [0] * 16)), ("no such table", bytes([4] + [0] * 16)),
                       ("more codes than there can be", bytes([0, 2, 1] + [0] * 14 + [1, 2, 3])),
                       ("a code of ones", bytes([0, 2] + [0] * 15 + [1, 2]))):
        no(f"codes: {name}", headed(segment(0xC4, body) + good), "badSegment", chunk="DHT", offset=offset(at))
    no("a restart interval of 3 bytes", headed(segment(0xDD, b"\0\0\1") + good), "badSegment", chunk="DRI", offset=offset(at))
    place = at + len(good) + scan.index(b"\xFF\xDA")
    codes, rest = scan[:scan.index(b"\xFF\xDA")], scan[scan.index(b"\xFF\xDA"):]
    no("no table of steps", SOI + good + scan, "noTable", chunk="SOS", offset=offset(place - len(tables)))
    # The first table alone: with none at all they are the standard's
    first = segment(0xC4, codes[4:21 + sum(codes[5:21])])
    no("one table of codes for two", headed(good, rest=first + rest), "noTable", chunk="SOS", offset=offset(place - len(codes) + len(first)))
    bare = start.replace(start[start.index(b"\xFF\xC4"):start.index(b"\xFF\xDA")], b"") + EOI
    no("no codes in a progressive file", bare, "noTable", chunk="SOS", offset=offset(bare.index(b"\xFF\xDA")))
    for name, wrong in (("a component that isn't there", rest[:5] + b"\x09" + rest[6:]),
                        ("a component twice", rest[:7] + rest[5:6] + rest[8:]),
                        ("too short", rest[:3] + b"\x0B" + rest[4:])):
        no(f"a scan of {name}" if "comp" in name else f"a scan's header: {name}", headed(good, rest=codes + wrong),
           "badSegment", chunk="SOS", offset=offset(place))
    big = frame_of(16, 16, ((4, 2), (2, 1), (1, 1)))
    blocks = jpeg(big)
    no("11 blocks in an MCU", blocks, "badSegment", chunk="SOS", offset=offset(blocks.index(b"\xFF\xDA")))
    no("a second scan of the same", blob[:-2] + rest, "badSegment", chunk="SOS", offset=offset(end))
    one = Frame(20, 50, [f.components[0]], f.quants)
    alone = SOI + tables + good + write_scan(one, ((0,), 0, 63, 0, 0))[0]
    no("two components without a scan", alone + EOI, "noData")
    # A progressive picture's scans have an order
    for name, scan_, before in (("AC before DC", (1, 63, 0, 0), False), ("DC with AC", (0, 5, 0, 0), True), ("a band that's empty", (5, 4, 0, 0), True),
                                ("a band past the block", (1, 64, 0, 0), True), ("a second DC", (0, 0, 0, 0), True),
                                ("the last bits first", (1, 63, 1, 0), True), ("two bits at once", (1, 63, 2, 0), True)):
        head = start if before else start[:start.index(sof(prog)) + len(sof(prog))]
        t = dht({(0, 0): ([0, 1] + [0] * 14, [0]), (1, 0): ([0, 1] + [0] * 14, [0])})
        no(f"progressive: {name}", head + t + sos(prog.components, [(0, 0)], *scan_) + bytes(8) + EOI, "badSegment",
           chunk="SOS", offset=offset(len(head + t)))
    no("frame 2 of a JPEG", blob, "onePicture")
    out[-1]["params"] = {"frame": 2}
    return out


# ---- what a file says of itself --------------------------------------------------------------------

def tiff(entries, big=True):
    e = ">" if big else "<"
    return (b"MM\0*" if big else b"II*\0") + struct.pack(e + "IH", 8, len(entries)) + b"".join(
        struct.pack(e + "HHI", tag, kind, 1) + (struct.pack(e + "HH", v, 0) if kind == 3 else struct.pack(e + "I", v))
        for tag, kind, v in entries) + bytes(4)


def profile(name):
    text = name.encode() + b"\0"
    desc = b"desc" + bytes(4) + struct.pack(">I", len(text)) + text
    head = struct.pack(">I", 144 + len(desc)) + bytes(32) + b"acsp" + bytes(88)
    return head + struct.pack(">I4sII", 1, b"desc", 144, len(desc)) + desc


def facts_cases():
    out = []
    f = frame_of(9, 7, [(1, 1)])
    p = profile("Display P3")

    def says(name, before, data=b"", **facts):
        blob = jpeg(f, before=before) + data
        out.append({"name": f"says: {name}", "params": {}, **file_in(blob), "out": facts_out(**facts)})

    def icc(part, n, of):
        return segment(0xE2, b"ICC_PROFILE\0" + bytes((n, of)) + part)
    says("nothing", b"")
    says("a profile's name", icc(p, 1, 1), profile="Display P3")
    says("a profile in three parts, the last one first", icc(p[150:], 3, 3) + icc(p[:20], 1, 3) + icc(p[20:150], 2, 3),
         profile="Display P3")
    says("a profile without a name", icc(b"something", 1, 1), profile="ICC")
    exif = b"Exif\0\0"
    for big in (True, False):
        says(f"turned, {'big' if big else 'little'} end first", segment(0xE1, exif + tiff([(0x100, 4, 9), (0x112, 3, 6)], big)),
             orientation=6)
    says("upright", segment(0xE1, exif + tiff([(0x112, 3, 1)])), orientation=1)
    says("an orientation of 9", segment(0xE1, exif + tiff([(0x112, 3, 9)])))
    says("an Exif block that's cut", segment(0xE1, exif + tiff([(0x112, 3, 6)])[:15]))
    says("two more pictures", segment(0xE2, b"MPF\0" + tiff([(0xB001, 4, 3)], False)), b"picture", pictures=2)
    # MPF's index: 16 bytes for each picture, its size at 4 and its place from the index on at 8
    def index(big, pictures):
        e = ">" if big else "<"
        head = (b"MM\0*" if big else b"II*\0") + struct.pack(e + "IHHHIIHHIII", 8, 2, 0xB001, 4, 1, len(pictures), 0xB002, 7,
                                                             16 * len(pictures), 38, 0)
        return segment(0xE2, b"MPF\0" + head + b"".join(struct.pack(e + "IIIHH", 0, size, place, 0, 0) for place, size in pictures))
    one = jpeg(f, before=b"")
    size = len(jpeg(f, before=index(True, [(0, 0)] * 3)))
    for big in (True, False):
        for name, gap, tail in (("", 0, 0), (", 5 bytes between them and 7 after", 5, 7)):
            places = [size, size + len(one) + gap]
            # The index begins after SOI, the marker, the length and its name
            blob = jpeg(f, before=index(big, [(0, size), *[(at - 10, len(one)) for at in places[::-1]]])) + one + \
                bytes(range(1, gap + 1)) + one + bytes(range(1, tail + 1))
            assert len(blob) == places[1] + len(one) + tail
            out.append(case(f"two more pictures that its index names, {'big' if big else 'little'} end first{name}", blob, pillow(one),
                            {"pictures": 2}, gap + tail))
    blob = jpeg(f, before=index(True, [(0, 0), (90, 2 ** 32 - 1), (2 ** 32 - 1, 9)]))
    out.append(case("an index of pictures that aren't there", blob, pillow(one), {"pictures": 2}))
    says("everything", segment(0xE1, exif + tiff([(0x112, 3, 8)])) + icc(p, 1, 1) + segment(0xE2, b"MPF\0" + tiff([(0xB001, 4, 2)])),
         profile="Display P3", orientation=8, pictures=1)
    # Scans that leave something out: what isn't sent is 0, and nothing is made up for it
    g = frame_of(20, 20, [(1, 1)], SOF2, noise=random.Random(5))
    for name, scans in (("the DC alone", [((0,), 0, 0, 0, 0)]), ("no last bits", [((0,), 0, 0, 0, 0), ((0,), 1, 63, 0, 1)]),
                        ("five of the AC", [((0,), 0, 0, 0, 0), ((0,), 1, 5, 0, 0)])):
        low = {k: al for _, ss, se, _, al in scans for k in range(ss, se + 1)}
        there = Frame(20, 20, [Component(1, 1, 1, 0)], g.quants)
        there.components[0].blocks = [[[shifted(v, low[k]) * 2 ** low[k] if k in low else 0 for k, v in enumerate(b)]
                                       for b in row] for row in g.components[0].blocks]
        out.append(case(f"scans that bring {name}", jpeg(g, scans), pillow(jpeg(there)), {"coarse": True}))
    # The damage beside them
    h = frame_of(20, 50, ((2, 2), (1, 1), (1, 1)), noise=random.Random(6))
    blob, places = parts_of(h)
    at = places[0][2][h.mcus()[0] * 6 * 2 + 1]
    out.append({"name": "says: 31 rows kept", "params": {"keepRows": True}, **file_in(blob[:at]), "out": {"facts": {"text": json.dumps(
        {"frames": 1, "first": 1, "rows": 31, "of": 50, "damage": {"key": f"{base.OP}.errors.endsInRow", "values": {
            "row": "33", "rows": "50", "offset": offset(at)}}}, separators=(",", ":"))}}})
    return out


# ---- random cases ----------------------------------------------------------------------------------

def random_cases(count, seed, large):
    """Files of any size, sampling, quality and script; some of them cut off"""
    from PIL import Image
    rng = random.Random(seed)
    factors = [(h, v) for v in range(1, 5) for h in range(1, 5)]
    usual = [((1, 1),) * 3, ((2, 1), (1, 1), (1, 1)), ((2, 2), (1, 1), (1, 1)), ((1, 2), (1, 1), (1, 1)), ((1, 1),)]
    cases = []
    while len(cases) < count:
        n = len(cases)
        w, h = (rng.randint(1, large if rng.random() < 0.3 else 40) for _ in range(2))
        if rng.random() < 0.5:
            quality, mode = rng.randint(1, 100), rng.choice(("RGB", "RGB", "RGB", "L"))
            channels = 3 if mode == "RGB" else 1
            kind = rng.random()
            if kind < 0.3:
                data = rng.randbytes(w * h * channels)
            else:
                a, b, c = (rng.uniform(-8, 8) for _ in range(3))
                data = bytes(int(a * x + b * y + c * z * 9 + (rng.random() * 30 if kind < 0.7 else 0)) & 255
                             for y in range(h) for x in range(w) for z in range(channels))
            file = io.BytesIO()
            more = {"subsampling": rng.randint(0, 2)} if channels == 3 else {}
            if rng.random() < 0.3:
                more["restart_marker_blocks"] = rng.randint(1, 9)
            Image.frombytes(mode, (w, h), data).save(file, "JPEG", quality=quality, progressive=rng.random() < 0.5,
                                                     optimize=rng.random() < 0.5, **more)
            cases.append(case(f"{n}: Pillow's, {mode} {w} × {h}, quality {quality}, {more}", file.getvalue()))
            continue
        samplings = rng.choice(usual) if rng.random() < 0.5 else tuple(rng.choice(factors) for _ in range(3))
        quants = {i: [rng.randint(1, rng.choice((3, 20, 255, 2000))) for _ in range(64)] for i in range(2)}
        sof_ = rng.choice((SOF0, SOF1, SOF2, SOF2))
        f = frame_of(w, h, samplings, sof_, quants, noise=rng)
        if sof_ == SOF2:
            scans = random_script(rng, len(samplings))
        elif len(samplings) == 3 and (not one_scan(samplings) or rng.random() < 0.3):
            scans = rng.sample(EACH, 3)
        else:
            scans = None
        together = [s for s in scans or () if len(s[0]) > 1]
        if together and not one_scan(samplings):
            scans = [((i,), *s[1:]) for s in scans for i in s[0]]
        restart = rng.choice((0, 0, 1, 2, 3, 10, 50))
        whole = whole_times(samplings)
        blob, places = parts_of(f, scans, restart=restart, before=JFIF if whole else adobe(0),
                                lengths=rng.choice((code_lengths, flat_lengths)), pad=rng.randint(0, 1))
        read = pillow(blob) if whole else apart(f)
        name = f"{n}: {w} × {h}, {said(samplings)}, SOF{sof_ - 0xC0}, {len(scans or [0])} scans, restart {restart}"
        cases.append(case(name, blob, read))
        if rng.random() < 0.5:
            at = rng.randrange(places[rng.choice((0, -1))][1], len(blob))
            # One zero in the end mark leaves FF 00, which is data
            zeros = rng.random() < 0.5 and at < len(blob) - 1
            cases += cut_case(f"{name}, {'zeros from' if zeros else 'cut at'} {at}", f, scans, places, blob, at, read, zeros)
    return cases


def random_script(rng, count):
    low = rng.randint(0, 3)
    all_ = tuple(range(count))
    dc = [(all_, 0, 0, 0, low)] if rng.random() < 0.7 else [((i,), 0, 0, 0, low) for i in all_]
    tails = [[(all_, 0, 0, al + 1, al) for al in range(low - 1, -1, -1)]]
    for i in all_:
        cuts = sorted(rng.sample(range(2, 64), rng.randint(0, 3)))
        for a, b in zip([1, *cuts], [*[c - 1 for c in cuts], 63]):
            low = rng.randint(0, 3)
            tails.append([((i,), a, b, 0, low)] + [((i,), a, b, al + 1, al) for al in range(low - 1, -1, -1)])
    out = dc
    while any(tails):
        out.append(rng.choice([t for t in tails if t]).pop(0))
    return out


def every_colour():
    """Each Cb with each Cr, at three brightnesses: blocks of one colour, 8 to a step"""
    out = []
    for y in (0, 130, 255):
        f = Frame(2048, 2048, [Component(i, 1, 1, 0) for i in (1, 2, 3)], {0: [8] * 64})
        flat = [[v - 128] + [0] * 63 for v in range(256)]
        f.components[0].blocks = [[flat[y]] * 256 for _ in range(256)]
        f.components[1].blocks = [flat for _ in range(256)]
        f.components[2].blocks = [[flat[v]] * 256 for v in range(256)]
        out.append(case(f"every colour, brightness {y}", jpeg(f)))
    return out


# ---- the files -------------------------------------------------------------------------------------

def doc(cases, made="--write"):
    names = [c["name"] for c in cases]
    assert len(set(names)) == len(names), sorted(n for n in names if names.count(n) > 1)
    return {"source": "JPEGs made after ITU-T T.81, or by Pillow, and read by libjpeg-turbo through Pillow, "
            "by " + SOURCE + "; where each is damaged is worked out from what was written",
            "made": f"python -B {SOURCE} {made}", "cases": cases}


def files():
    return {FOLDER + "jpeg.json": doc(sound_cases() + facts_cases()), FOLDER + "jpeg-damaged.json": doc(damaged_cases())}


def bench_files(folder):
    """Slopes, edges and noise as a camera's picture has them, at a camera's usual quality"""
    from PIL import Image, ImageChops
    folder.mkdir(parents=True, exist_ok=True)
    for name, size in (("12 MP", (4032, 3024)), ("50 MP", (8192, 6144))):
        small = Image.merge("RGB", [Image.effect_noise((size[0] // 64, size[1] // 64), 160 - 30 * i) for i in range(3)])
        noise = Image.effect_noise(size, 12)
        im = ImageChops.add(small.resize(size, Image.Resampling.BICUBIC), Image.merge("RGB", [noise] * 3), 1, -128)
        for kind in ("baseline", "progressive"):
            for sub, luma in ((2, "4-2-0"), (0, "4-4-4")):
                blob = io.BytesIO()
                im.save(blob, "JPEG", quality=92, subsampling=sub, progressive=kind == "progressive")
                (folder / f"{name} {kind} {luma}.jpg").write_bytes(blob.getvalue())
                print(name, kind, luma, len(blob.getvalue()))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--random")
    parser.add_argument("--bench")
    parser.add_argument("--count", type=int, default=2000)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--large", type=int, default=160)
    args = parser.parse_args()
    if not (args.check or args.write or args.random or args.bench):
        parser.error("one of --check, --write, --random and --bench")
    if args.bench:
        bench_files(Path(args.bench))
    if args.random:
        folder = Path(args.random) / "image" / "decode" / "vectors"
        folder.mkdir(parents=True, exist_ok=True)
        cases = random_cases(args.count, args.seed, args.large) + (every_colour() if args.seed == 1 else [])
        made = f"--random <dir> --count {args.count} --seed {args.seed} --large {args.large}"
        (folder / f"random-{args.seed}.json").write_text(json.dumps(doc(cases, made)), encoding="utf-8")
        print(f"{len(cases)} cases")
    if args.check or args.write:
        base.check_or_write(files(), args.write)


if __name__ == "__main__":
    main()
