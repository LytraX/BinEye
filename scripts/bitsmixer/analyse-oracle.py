#!/usr/bin/env python3
"""Entropy's, Byte frequency's and Strings' vectors (task 140; ENGINE.md, "Entropy and byte
frequency", "Strings"), from this file's own oracle and Python's standard library.

- Entropy: Shannon entropy in bits per byte, the sum over the byte values seen of (c / n) log2(n / c),
  in the bytes' order. The logarithm is core/entropy.h's, step for step (frexp, then the atanh series,
  IEEE's basic operations only), so the expected numbers are the engine's to the bit on every
  platform; each one is also checked against math.log2's within 1e-12.
- Byte frequency: collections.Counter.
- Strings: the rule of GNU strings' default (printable is 0x20 to 0x7E and tab), written here: ASCII
  runs, UTF-16LE runs (a printable byte then 0, at either alignment), in the order they start.

    python -I scripts/bitsmixer/analyse-oracle.py            checks the made vectors
    python -I scripts/bitsmixer/analyse-oracle.py --write    writes them
"""
import collections
import json
import math
import os
import struct
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
OPS = os.path.normpath(os.path.join(HERE, "..", "..", "src-shared", "ops"))
MASK = (1 << 64) - 1


def random_bytes(size, seed):
    """op-oracle.py's (lib/generate.mjs's `random`)"""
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
    """lib/generate.mjs's `words`: text-like bytes, words picked by `random`'s bytes two at a time"""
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
    if g["pattern"] == "words":
        return words(g["size"], g.get("seed", 0))
    if g["pattern"] == "random":
        return random_bytes(g["size"], g.get("seed", 0))
    if g["pattern"] == "counter":
        return bytes(i & 0xFF for i in range(g["size"]))
    raise ValueError(g)


# ---- entropy, as core/entropy.h computes it --------------------------------------------------------

INV = [1.0 / (2 * k + 1) for k in range(13)]
LOG2E = 1.44269504088896340736


def log2(x):
    m, e = math.frexp(x)
    if m < 0.70710678118654752440:
        m = m * 2.0
        e = e - 1
    s = (m - 1.0) / (m + 1.0)
    s2 = s * s
    p = INV[12]
    for k in range(11, -1, -1):
        t = p * s2
        p = t + INV[k]
    lnm = 2.0 * s
    lnm = lnm * p
    return float(e) + lnm * LOG2E


def bits(counts, n):
    if n == 0:
        return 0.0
    total = float(n)
    h = 0.0
    for b in range(256):
        if not counts[b]:
            continue
        c = float(counts[b])
        p = c / total
        h = h + p * log2(total / c)
    return min(max(h, 0.0), 8.0)


def bits_libm(counts, n):
    return 0.0 if n == 0 else -sum(c / n * math.log2(c / n) for c in counts if c)


def entropy_of(data):
    counts = [0] * 256
    for b in data:
        counts[b] += 1
    h = bits(counts, len(data))
    assert abs(h - bits_libm(counts, len(data))) < 1e-12, "the series against math.log2"
    return h


def float_value(d):
    return "01014000" + struct.pack("<d", d).hex()


def int_value(n):
    """record::numberValue of an integer: the narrowest width of 8, 16, 32, 64 bits"""
    w = 8
    while n >= 1 << w:
        w *= 2
    return "0000" + struct.pack("<H", w).hex() + n.to_bytes(w // 8, "little").hex()


# ---- strings, by the rule ---------------------------------------------------------------------

def printable(c):
    return 0x20 <= c <= 0x7E or c == 0x09


def strings_of(data, encoding, shortest):
    found = []
    if encoding in ("ascii", "both"):
        i = 0
        while i < len(data):
            if printable(data[i]):
                j = i
                while j < len(data) and printable(data[j]):
                    j += 1
                if j - i >= shortest:
                    found.append((i, j - i, False))
                i = j
            else:
                i += 1
    if encoding in ("utf16le", "both"):
        for a in (0, 1):
            i = a
            while i + 1 < len(data):
                if printable(data[i]) and data[i + 1] == 0:
                    j = i
                    while j + 1 < len(data) and printable(data[j]) and data[j + 1] == 0:
                        j += 2
                    if (j - i) // 2 >= shortest:
                        found.append((i, j - i, True))
                    i = j
                else:
                    i += 2
    found.sort(key=lambda f: (f[0], f[2]))
    return found


# ---- the cases -----------------------------------------------------------------------------------

class Cases:
    def __init__(self):
        self.cases = []

    def add(self, name, params, data=None, gen=None, out=None, error=None):
        c = {"name": name, "params": params,
             "in": {"in": {"generate": gen} if gen else {"hex": data.hex()}}}
        if error:
            c["error"] = error
        else:
            c["out"] = out
        self.cases.append(c)


SENTENCE = b"Entropy is the average information of a byte: text sits near 4 to 5 bits."
RND = {"pattern": "random", "size": (1 << 20) + 4099, "seed": 140}


def entropy_cases():
    c = Cases()

    def case(name, block, data=None, gen=None):
        d = data if data is not None else generate(gen)
        blocks = [entropy_of(d[i:i + block]) for i in range(0, len(d), block)]
        out = {"entropy": {"hex": float_value(entropy_of(d))},
               "blocks": {"list": {"type": "number",
                                   "items": [{"hex": float_value(h)} for h in blocks]}}}
        c.add(name, {"blockSize": block}, data, gen, out)

    case("empty: 0, no blocks", 4096, b"")
    case("1 byte", 4096, b"A")
    case("one byte value, 1,000 times: 0", 4096, b"A" * 1000)
    case("all 256 values equally, 4 times each: 8", 4096, bytes(range(256)) * 4)
    case("all 256 values equally, blocks of 256: 8 each", 256, bytes(range(256)) * 4)
    case("two values equally: 1", 16, b"ab" * 40)
    case("a sentence", 16, SENTENCE)
    case("a sentence, blocks of 16 (the last short)", 16, SENTENCE)
    case("a sentence, one block larger than it", 16777216, SENTENCE)
    case("a block of exactly 16 bytes", 16, bytes(range(16)))
    case("17 bytes in blocks of 16: the last 1 byte", 16, bytes(range(17)))
    case("4 KiB and 7 of random, blocks of 4,096", 4096, random_bytes(4096 + 7, 3))
    case("plain then random: the blocks rise", 1024, b"plain text " * 300 + random_bytes(3000, 4))
    case("past 1 MiB of random, blocks of 4,096", 4096, gen=RND)
    case("past 1 MiB of a counter, blocks of 65,536", 65536,
         gen={"pattern": "counter", "size": (1 << 20) + 300})
    return c


def frequency_cases():
    c = Cases()

    def case(name, data=None, gen=None):
        d = data if data is not None else generate(gen)
        cnt = collections.Counter(d)
        out = {"counts": {"list": {"type": "number",
                                   "items": [{"int": str(cnt.get(b, 0))} for b in range(256)]}}}
        c.add(name, {}, data, gen, out)

    case("empty: 256 zeros", b"")
    case("1 byte", b"\xff")
    case("a sentence", SENTENCE)
    case("every value 4 times", bytes(range(256)) * 4)
    case("past 1 MiB of text: counts past 16 bits", gen={"pattern": "words", "size": 1100000,
                                                       "seed": 2})
    case("past 1 MiB of random", gen=RND)
    return c


def strings_cases():
    c = Cases()

    def case(name, data, encoding="ascii", shortest=4, gen=None, values=True, limit=None,
             matches=False):
        d = data if data is not None else generate(gen)
        found = strings_of(d, encoding, shortest)
        params = {"encoding": encoding, "shortest": shortest}
        # Most matches (task 144): past it, the first `limit` runs and Truncated; the last run given
        # says truncated and stoppedAt, where the first run not given starts
        stopped = None
        if limit is not None:
            params["maxMatches"] = limit
            if len(found) > limit:
                stopped = found[limit][0]
                found = found[:limit]
        out = {"count": {"hex": int_value(len(found))}}
        if values:
            out["values"] = {"list": {"type": "bytes", "items": [
                {"hex": d[s:s + n].hex()} for s, n, _ in found]}}
        if limit is not None:
            out["truncated"] = {"hex": "01" if stopped is not None else "00"}
        if matches:
            rows = []
            for s, n, wide in found:
                text = (d[s:s + n:2] if wide else d[s:s + n]).decode("ascii")
                rows.append({"text": text, "start": s, "end": s + n,
                             "encoding": "utf-16le" if wide else "ascii"})
            if stopped is not None:
                rows[-1]["truncated"] = True
                rows[-1]["stoppedAt"] = stopped
            out["matches"] = {"json": rows}
        c.add(name, params, data, gen, out)

    bin_ = b"\x00\x01\x02hello\x00\xffworld!\x7f\x80abc\x00tab\there\x00"
    case("empty", b"")
    case("1 byte", b"A", shortest=1)
    case("runs in binary", bin_)
    case("Shortest exactly: 3 and 4 characters", b"\x00abc\x00abcd\x00", shortest=4)
    case("Shortest 3", b"\x00abc\x00abcd\x00ab\x00", shortest=3)
    case("tabs are printable, line feeds aren't", b"a\tb\tc\nd\te\x0bfghij")
    case("a run to the end", b"\x00\x01the end")
    case("only printable", SENTENCE)
    w = "wide".encode("utf-16-le")
    case("UTF-16LE at an even offset", b"\x00\x00" + w + b"\x00\x00", "utf16le")
    case("UTF-16LE at an odd offset", b"\x01" + w + b"\x00\x00\x00", "utf16le")
    case("UTF-16LE: both alignments", b"\x01" + w + b"\x01\x02\x03" + "evenly".encode("utf-16-le"),
         "utf16le")
    case("UTF-16LE: a high byte not 0 ends a run", "abcd".encode("utf-16-le") + "Ā".encode(
        "utf-16-le") + "efgh".encode("utf-16-le"), "utf16le")
    case("UTF-16LE: Shortest counts characters", "abc".encode("utf-16-le") + b"\xff\xff"
         + "abcd".encode("utf-16-le"), "utf16le")
    case("both: ASCII and UTF-16LE in the order they start", b"ascii run\x00\x01" + w + b"\x00\x00"
         + b"more ascii", "both")
    case("both, Shortest 1: ASCII runs inside a UTF-16LE run", b"\x02" + "AB".encode("utf-16-le"),
         "both", 1)
    case("ASCII over UTF-16LE: single characters", "wide text".encode("utf-16-le"), "ascii", 1)
    # Runs across the store's chunks and the runner's spans (4 KiB chunks, uneven ropes)
    across = bytearray(random_bytes(10000, 9))
    for at in (4090, 8185):
        across[at:at + 14] = b"\x00ACROSS-CHUNK\x00"
    case("runs across 4 KiB boundaries", bytes(across))
    wide_across = bytearray(10000)
    wide_across[4093:4093 + 20] = "across ten".encode("utf-16-le")
    case("a UTF-16LE run across a 4 KiB boundary, odd", bytes(wide_across), "utf16le")
    case("past 1 MiB of random: the count", None, "both", 4, gen=RND, values=False)
    case("Most matches 2: the first two, truncated", b"aaaa\x00bbbb\x00cccc", limit=2,
         matches=True)
    case("Most matches 3: three, not truncated", b"aaaa\x00bbbb\x00cccc", limit=3, matches=True)
    case("Most matches 1: the first run only", b"aaaa\x00bbbb\x00cccc", limit=1, matches=True)
    case("Most matches 1, both: the ASCII run of a start, not its UTF-16LE one",
         b"\x02" + "AB".encode("utf-16-le"), "both", 1, limit=1, matches=True)
    case("Most matches 3, both: stopped among a UTF-16LE run's ASCII runs",
         b"\x02" + "ABCD".encode("utf-16-le"), "both", 1, limit=3, matches=True)
    case("Most matches 2, the last run at the end: not truncated", b"\x00aaaa\x00bbbb", limit=2,
         matches=True)
    case("Most matches 5 over runs across 4 KiB boundaries", bytes(across), limit=5, matches=True)
    case("past 1 MiB of random, Most matches 1,000: the first 1,000", None, "both", 4, gen=RND,
         values=False, limit=1000)
    case("past 1 MiB of random, Most matches 12,806: all of them", None, "both", 4, gen=RND,
         values=False, limit=12806)
    return c


FILES = [
    ("analyse/entropy", entropy_cases,
     "Made for task 140 by scripts/bitsmixer/analyse-oracle.py: Shannon entropy in bits per byte "
     "by core/entropy.h's logarithm in Python, step for step, each value checked against "
     "math.log2's"),
    ("analyse/byte-frequency", frequency_cases,
     "Made for task 140 by scripts/bitsmixer/analyse-oracle.py: Python's collections.Counter"),
    ("extract/strings", strings_cases,
     "Made for task 140 by scripts/bitsmixer/analyse-oracle.py: GNU strings' default rule "
     "(printable is 0x20 to 0x7E and tab; UTF-16LE a printable byte then 0, at either alignment), "
     "written here in Python"),
]


def main():
    # The series against known values first
    for x, want in ((1.0, 0.0), (2.0, 1.0), (256.0, 8.0), (0.5, -1.0)):
        assert log2(x) == want, (x, log2(x))
    for x in (3.0, 10.0, 1000.0, 12345.678, 1e-9, 2.0 ** 40 + 1):
        assert abs(log2(x) - math.log2(x)) < 1e-14 * max(1.0, abs(math.log2(x))), x
    bad = 0
    for folder, make, source in FILES:
        path = os.path.join(OPS, folder, "vectors", "made.json")
        cases = make()
        doc = {"source": source, "made": True, "cases": cases.cases}
        if "--write" in sys.argv:
            with open(path, "w", encoding="utf-8", newline="") as f:
                f.write(json.dumps(doc, indent=1) + "\n")
            print(f"{folder}: {len(cases.cases)} cases, {os.path.getsize(path):,} bytes")
        else:
            have = json.load(open(path, encoding="utf-8"))
            if have != json.loads(json.dumps(doc)):
                bad += 1
                print(f"DIFFERENT {folder}/vectors/made.json")
            else:
                print(f"{folder}: {len(cases.cases)} cases as the oracle says")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
