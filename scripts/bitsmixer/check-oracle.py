#!/usr/bin/env python3
"""The Check monitor's ops' vectors, from Python's standard library only.

    python -I scripts/bitsmixer/check-oracle.py            # checks the vectors files
    python -I scripts/bitsmixer/check-oracle.py --write    # writes them

- **Size:** len() of the bytes (a text's UTF-8 bytes).
- **Length:** len() of the str: its code points.
- **Equal:** == on bytes, and how many bytes from the start they share by a plain loop (where
  they first differ, else the shorter one's size).
- **Compare text:** Python's comparison of str, which is by code points. Ignore case: both texts
  folded first by CaseFolding.txt's simple folding, text-oracle.py's FOLD (the one
  that proves Contains text's Ignore case; Python's lower() and casefold() aren't it), then
  compared as str: equality and order.
- **Equal and Contains bytes with Ignore ASCII case**: bytes.lower(), which maps
  A-Z and nothing else, on both sides, then == and the loop, or `in`, startswith and endswith.
- **Within:** two integers by Python's ints; a float among A and B in Python's floats (binary64,
  float(int) rounding to nearest even as Words' ITOF does), the difference's absolute value then
  compared exactly with the tolerance by fractions.Fraction. The tolerance is read as Text to
  number reads it (Auto: an integer without a fraction or an exponent).
- **Contains bytes:** `in`, bytes.startswith and bytes.endswith.
- **Is valid UTF-8:** bytes.decode('utf-8', 'strict') succeeding (Python's decoder refuses the
  WHATWG decoder's errors: overlongs, surrogates, past U+10FFFF, a cut sequence).
- **Kinds of the matches:** a Query's matches (query-oracle.py's record) and the kinds of the
  nodes its walker finds on json's own tree.
- **The summary:** its rule written out: passed when every row is true and none isn't checked.
- **Equal records:** two records (json-oracle.py's and csv-oracle.py's) and == on Python's json
  values of the same texts, a bool never equal to a number.

Large inputs are the runner's generated values (`generate`, with `set` to plant a difference or a
pattern), made here by the same xorshift64* as op-oracle.py's, so nothing large is committed.
Numbers are written as number values (ENGINE.md, "The number value").
"""
import importlib.util
import json
import math
import os
import struct
import sys
from fractions import Fraction

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")
MASK = (1 << 64) - 1
MIB = 1 << 20


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(REPO, "scripts", "bitsmixer", file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ---- values --------------------------------------------------------------------------------------

def int_value(n, chosen=False):
    flags = 2 if chosen else 0
    for w in (8, 16, 32, 64, 128, 256, 512, 1024):
        if 0 <= n < (1 << w):
            return bytes([0, flags, w & 255, w >> 8]) + n.to_bytes(w // 8, "little")
        if n < 0 and n >= -(1 << (w - 1)):
            return bytes([0, flags | 1, w & 255, w >> 8]) + (n % (1 << w)).to_bytes(w // 8, "little")
    raise ValueError(n)


def float_bits_value(bits):
    return bytes([1, 1, 64, 0]) + bits.to_bytes(8, "little")


def float_value(d):
    return bytes([1, 1, 64, 0]) + struct.pack("<d", d)


def num(x, chosen=False):
    return {"hex": (int_value(x, chosen) if isinstance(x, int) else float_value(x)).hex()}


def boolean(b):
    return {"hex": "01" if b else "00"}


def random_bytes(size, seed):
    """lib/generate.mjs's `random`: xorshift64* from the seed (op-oracle.py's)"""
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & MASK
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & MASK
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & MASK
        out[i:i + 8] = v.to_bytes(8, "little")[: min(8, size - i)]
    return bytes(out)


def made(size, seed, sets=()):
    """A generated value and its bytes: `random` with bytes set after"""
    data = bytearray(random_bytes(size, seed))
    for o, b in sets:
        data[o] = b
    g = {"pattern": "random", "size": size, "seed": seed}
    if sets:
        g["set"] = [list(s) for s in sets]
    return {"generate": g}, bytes(data)


def raw(data):
    return {"hex": data.hex()}


def case(name, params, ins, out=None, error=None):
    c = {"name": name, "params": params, "in": ins}
    if error is not None:
        c["error"] = error
    else:
        c["out"] = out
    return c


# ---- Size and Length -----------------------------------------------------------------------------

def size_cases():
    cases = []
    for name, v in [("empty", b""), ("one byte", b"\0"), ("abc", b"abc"), ("255 bytes", bytes(255)),
                    ("256 bytes: a 16-bit size", bytes(range(256))),
                    ("65536 bytes: a 32-bit size", None)]:
        if v is None:
            cases.append(case(name, {}, {"in": {"generate": {"pattern": "counter", "size": 65536}}},
                              {"out": num(65536)}))
            continue
        cases.append(case(name, {}, {"in": raw(v)}, {"out": num(len(v))}))
    for name, t in [("a text: its UTF-8 bytes", "héllo wörld"), ("an emoji is 4 bytes", "😀"),
                    ("Greek", "Οδυσσευς")]:
        cases.append(case(name, {}, {"in": {"text": t}}, {"out": num(len(t.encode("utf-8")))}))
    g, data = made(3 * MIB + 5, 41)
    cases.append(case("3 MiB and 5 bytes, past the store's chunks", {}, {"in": g}, {"out": num(len(data))}))
    return cases


def length_cases():
    texts = [
        ("empty", ""),
        ("ASCII", "hello"),
        ("an accented letter, one code point", "é"),
        ("e and a combining accent: 2", "é"),
        ("an emoji: 1", "😀"),
        ("a family emoji joined by ZWJ: 7", "👨‍👩‍👧‍👦"),
        ("Greek", "Οδυσσευς και ο σοφος"),
        ("CJK", "日本語のテキスト"),
        ("U+FFFF and U+10000", "￿\U00010000"),
        ("line breaks and a tab count", "a\r\nb\tc\n"),
        ("a NUL counts", "a\0b"),
        ("40,000 code points of every UTF-8 length, past the runner's 4 KiB pieces", "aé€😀" * 10000),
    ]
    return [case(n, {}, {"in": {"text": t}}, {"out": num(len(t))}) for n, t in texts]


TEXT = load("text_oracle", "text-oracle.py")
ARCHIVE = load("archive_oracle", "archive-oracle.py")


def folded(t):
    return "".join(TEXT.FOLD.get(c, c) for c in t)


def words_value(size, seed):
    """The runner's generated `words` (ASCII text) and its bytes"""
    return {"generate": {"pattern": "words", "size": size, "seed": seed}}, ARCHIVE.words(size, seed)


# ---- Equal ---------------------------------------------------------------------------------------

def same_for(a, b):
    """How many bytes from the start a and b share"""
    n = min(len(a), len(b))
    for i in range(n):
        if a[i] != b[i]:
            return i
    return n


def equal_case(name, ia, a, ib, b):
    return case(name, {}, {"a": ia, "b": ib}, {"out": boolean(a == b), "same": num(same_for(a, b))})


def equal_cases():
    cases = []
    small = [
        ("both empty", b"", b""),
        ("equal", b"abc", b"abc"),
        ("the first byte differs", b"xbc", b"abc"),
        ("the last byte differs", b"abc", b"abd"),
        ("a is the start of b", b"ab", b"abc"),
        ("b is the start of a", b"abc", b"ab"),
        ("empty and one byte", b"", b"\0"),
        ("0x3A against 0x3B", b"\x00" * 500 + b"\x3a", b"\x00" * 500 + b"\x3b"),
    ]
    for name, a, b in small:
        cases.append(equal_case(name, raw(a), a, raw(b), b))
    for name, a, b in [("two texts, equal", "héllo", "héllo"), ("two texts, a code point differs", "héllo", "hello")]:
        cases.append(equal_case(name, {"text": a}, a.encode(), {"text": b}, b.encode()))
    size = 3 * MIB + 7
    ga, a = made(size, 5)
    for name, at in [("equal, 3 MiB", None), ("the first byte of 3 MiB", 0),
                     ("in the middle of a 64 KiB window", 65536 + 32768),
                     ("at a 64 KiB window's last byte", 65535), ("at the next window's first", 65536),
                     ("across the 1 MiB chunk: its last byte", MIB - 1),
                     ("across the 1 MiB chunk: the next one's first", MIB),
                     ("the last byte of 3 MiB", size - 1)]:
        sets = [] if at is None else [(at, a[at] ^ 0x5A)]
        gb, b = made(size, 5, sets)
        cases.append(equal_case(name, ga, a, gb, b))
    gs, s = made(2 * MIB, 5)
    cases.append(equal_case("3 MiB against its first 2 MiB", ga, a, gs, s))
    cases += equal_fold_cases()
    return cases


def equal_fold_case(name, ia, a, ib, b):
    la, lb = a.lower(), b.lower()
    return case(name, {"ignoreCase": True}, {"a": ia, "b": ib},
                {"out": boolean(la == lb), "same": num(same_for(la, lb))})


def equal_fold_cases():
    """Ignore ASCII case: A-Z and a-z, nothing else (bytes.lower())"""
    cases = []
    sha = bytes.fromhex("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08")
    small = [
        ("a hex digest against it in upper case", sha.hex().encode(), sha.hex().upper().encode()),
        ("upper against lower", b"HELLO, World", b"hello, world"),
        ("a letter differs", b"HELLO", b"HELLA"),
        ("@ and ` aren't letters", b"@[", b"`{"),
        ("bytes past ASCII aren't folded", "É".encode("latin-1"), "é".encode("latin-1")),
        ("UTF-8's É and é differ", "É".encode(), "é".encode()),
        ("a is the start of b, in another case", b"AB", b"abc"),
        ("both empty", b"", b""),
        ("0x41 against 0x61 after 500 bytes", b"\x00" * 500 + b"A", b"\x00" * 500 + b"a"),
        ("0x41 against 0x62 after 63 bytes (the end of a block)", b"x" * 63 + b"A", b"x" * 63 + b"b"),
    ]
    for name, a, b in small:
        cases.append(equal_fold_case("ignore ASCII case, " + name, raw(a), a, raw(b), b))
    # 3 MiB of text, one side upper-cased by a run in the middle and at the chunk's edges
    size = 3 * MIB + 5
    gw, w = words_value(size, 141)
    for name, at in [("equal", None), ("across the 1 MiB chunk", MIB - 2), ("at a 64 KiB window's edge", 65535),
                     ("the last byte", size - 1)]:
        b = bytearray(w)
        sets = []
        if at is not None:
            for k in range(at, min(size, at + 4)):
                if 97 <= b[k] <= 122:
                    sets.append((k, b[k] - 32))
        # A real difference after the case changes, in all but "equal"
        diff = [] if name == "equal" else [(size - 1, ord("#"))]
        gb = {"generate": {"pattern": "words", "size": size, "seed": 141, "set": [list(x) for x in sets + diff]}}
        for o, v in sets + diff:
            b[o] = v
        cases.append(equal_fold_case("ignore ASCII case, 3 MiB of words, " + name, gw, w, gb, bytes(b)))
    return cases


# ---- Compare text --------------------------------------------------------------------------------

OPS_CMP = {"eq": lambda a, b: a == b, "ne": lambda a, b: a != b, "lt": lambda a, b: a < b,
           "le": lambda a, b: a <= b, "gt": lambda a, b: a > b, "ge": lambda a, b: a >= b}


def compare_text_cases():
    return compare_exact_cases() + compare_fold_cases()


def compare_fold_cases():
    """Ignore case: both folded by the simple folding, then compared as str"""
    pairs = [
        ("ASCII, other case", "Hello", "hELLO"),
        ("Z and a: folded, a comes first", "Z", "a"),
        ("Greek", "ΚΑΛΗΜΈΡΑ ΚΌΣΜΕ", "καλημέρα κόσμε"),
        ("Greek final sigma against capital sigma", "ΟΔΟΣ", "οδος"),
        ("Cyrillic", "ПРИВЕТ, МИР", "привет, мир"),
        ("Kelvin sign (3 bytes) against k (1 byte)", "\u212a", "k"),
        ("Kelvin sign then more", "\u212aelvin b", "kelvin a"),
        ("ß isn't SS (simple folding)", "straße", "STRASSE"),
        ("ẞ (capital sharp s) is ß", "STRAẞE", "straße"),
        ("Armenian", "ԲԱՐԵՒ", "բարեւ"),
        ("Deseret (past the BMP)", "\U00010400", "\U00010428"),
        ("a different letter after a fold", "ÀB", "àc"),
        ("a is the start of b", "ABC", "abcd"),
        ("both empty", "", ""),
        ("a long ASCII run, a letter differs late", "THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG A",
         "the quick brown fox jumps over the lazy dog b"),
        ("@ [ ` { aren't letters, eight at a time", "@@@@[[[[````{{{{ABCDEFGH", "````{{{{@@@@[[[[abcdefgh"),
        ("A to Z and a to z, eight at a time", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz"),
        ("equal Greek past 16 bytes, then a fold", "αβγδεζηθικλμνξοπ Σ", "αβγδεζηθικλμνξοπ σ"),
        ("equal Greek past 16 bytes, then a difference", "αβγδεζηθικλμνξοπρ", "αβγδεζηθικλμνξοπσ"),
    ]
    cases = []
    for name, a, b in pairs:
        fa, fb = folded(a), folded(b)
        for op, f in OPS_CMP.items():
            cases.append(case(f"ignore case, {name}, {op}", {"operation": op, "ignoreCase": True},
                              {"a": {"text": a}, "b": {"text": b}}, {"out": boolean(f(fa, fb))}))
    # Folds that change the length, across the store's chunks and the op's 64 KiB blocks: a
    # Kelvin sign on one side where the other has k, at each edge, then a difference or none
    for name, size in [("before a 64 KiB block's end", 65534), ("at a 64 KiB block's end", 65535),
                       ("across the 1 MiB chunk", MIB - 1), ("past 3 MiB", 3 * MIB)]:
        gw, w = words_value(size, 7)
        t = w.decode()
        for tail_a, tail_b, what in [("k end", "K end", "equal"), ("k end a", "K end b", "a differs after")]:
            a = t + "\u212a" + tail_a
            b = t + "k" + tail_b
            fa, fb = folded(a), folded(b)
            for op in ("eq", "lt", "gt"):
                cases.append(case(f"ignore case, {what} a Kelvin sign {name}, {op}",
                                  {"operation": op, "ignoreCase": True},
                                  {"a": {"concat": [gw, {"text": "\u212a" + tail_a}]},
                                   "b": {"concat": [gw, {"text": "k" + tail_b}]}},
                                  {"out": boolean(OPS_CMP[op](fa, fb))}))
    return cases


def compare_exact_cases():
    pairs = [
        ("both empty", "", ""),
        ("a and empty", "a", ""),
        ("app and apple", "app", "apple"),
        ("Z before a", "Z", "a"),
        ("item10 before item9", "item10", "item9"),
        ("é after z", "é", "z"),
        ("U+FFFF before U+1F600 (code points, not UTF-16)", "￿", "😀"),
        ("equal", "abc", "abc"),
        ("long, the last differs, past the 4 KiB pieces", "x" * 9000 + "a", "x" * 9000 + "b"),
    ]
    cases = []
    for name, a, b in pairs:
        for op, f in OPS_CMP.items():
            cases.append(case(f"{name}, {op}", {"operation": op}, {"a": {"text": a}, "b": {"text": b}},
                              {"out": boolean(f(a, b))}))
    return cases


# ---- Within --------------------------------------------------------------------------------------

def read_tolerance(text):
    """Text to number's Auto on the plain forms the vectors use: (kind, value) or the error"""
    t = text.strip()
    if any(c in t for c in ".eE") and not t.lower().startswith(("0x", "0b", "0o")):
        try:
            return float(t)
        except ValueError:
            return ("notNumber", {"text": text})
    try:
        return int(t, 0)
    except ValueError:
        return ("notNumber", {"text": text})


def shown(x):
    if isinstance(x, int):
        return str(x)
    return repr(x)


def within(a, b, tol):
    if isinstance(a, int) and isinstance(b, int):
        d = Fraction(abs(a - b))
    else:
        fa, fb = float(a), float(b)
        d = abs(fa - fb)
        if math.isnan(d):
            return False
        if math.isinf(d):
            return False if not math.isinf(tol) else True
        d = Fraction(d)
    return d <= Fraction(tol)


def within_cases():
    rows = [
        ("integers, inside", 5, 7, "2"),
        ("integers, a tie at the tolerance", 7, 5, "2"),
        ("integers, outside", 5, 8, "2"),
        ("integers, 0 is equality", 9, 9, "0"),
        ("integers, 0 and different", 9, 10, "0"),
        ("negative integers", -3, 3, "6"),
        ("2^100 and 2^100 + 1, within 1", 2 ** 100, 2 ** 100 + 1, "1"),
        ("1024-bit extremes, exactly", -(2 ** 1023), 2 ** 1023 - 1, str(2 ** 1024 - 1)),
        ("1024-bit extremes, one short", -(2 ** 1023), 2 ** 1023 - 1, str(2 ** 1024 - 2)),
        ("integers, a float tolerance", 10, 11, "0.5"),
        ("integers, a float tolerance, a tie", 10, 11, "1.0"),
        ("0.1 + 0.2 within 0.005 of 0.3", 0.1 + 0.2, 0.3, "0.005"),
        ("0.1 + 0.2 isn't 0.3 at 0", 0.1 + 0.2, 0.3, "0"),
        ("floats, a tie at the tolerance", 1.5, 1.0, "0.5"),
        ("floats, just outside", 1.5, 1.0, "0.49999999999999994"),
        ("59.97 within 0.005 of a 59.97 sum", 19.99 + 19.99 + 19.99, 59.97, "0.005"),
        ("an integer and a float", 10, 10.25, "0.25"),
        ("an integer and a float, outside", 10, 10.25, "0.2"),
        ("2^53 + 1 and the float 2^53 in binary64: equal", 2 ** 53 + 1, float(2 ** 53), "0"),
        ("-0.0 and 0.0", -0.0, 0.0, "0"),
        ("a NaN is within nothing", math.nan, 1.0, "1e308"),
        ("a NaN against itself", math.nan, math.nan, "0"),
        ("∞ and ∞: ∞ − ∞ is a NaN", math.inf, math.inf, "0"),
        ("∞ and 1", math.inf, 1.0, "1e308"),
        ("a tiny tolerance", 1.0, 1.0 + 2 ** -52, "1e-15"),
        ("a hex tolerance", 0, 255, "0xFF"),
        ("the tolerance -0 is 0", 3, 3, "-0"),
    ]
    cases = []
    for name, a, b, tol in rows:
        t = read_tolerance(tol)
        cases.append(case(name, {"tolerance": tol}, {"a": num(a, True), "b": num(b, True)},
                          {"out": boolean(within(a, b, t))}))
    for name, tol, err, values in [
        ("a negative tolerance", "-1", "negative", {"value": "-1"}),
        ("a negative float tolerance", "-0.5", "negative", {"value": "-0.5"}),
        ("a tolerance that isn't a number", "abc", "notNumber", {"text": "abc"}),
    ]:
        cases.append(case(name, {"tolerance": tol}, {"a": num(1, True), "b": num(2, True)},
                          error={"key": "math.compare.within.errors." + err, "values": values}))
    return cases


# ---- Contains bytes ------------------------------------------------------------------------------

WHERE = {"anywhere": lambda d, p: p in d, "start": lambda d, p: d.startswith(p),
         "end": lambda d, p: d.endswith(p)}


def contains_cases():
    png = bytes.fromhex("89504E470D0A1A0A")
    small = [
        ("a PNG's signature", png + b"\0\0\0\rIHDR", png),
        ("a GIF isn't a PNG", b"GIF89a....", png),
        ("the pattern is the whole input", b"abc", b"abc"),
        ("a pattern longer than the input", b"ab", b"abc"),
        ("an empty input", b"", b"a"),
        ("in the middle", b"xxabcxx", b"abc"),
        ("at the end", b"xxxxabc", b"abc"),
        ("a near match before the match (KMP)", b"aabaabaaab", b"aabaaab"),
        ("text bytes", "naïve café".encode(), "café".encode()),
    ]
    cases = []
    for name, data, pat in small:
        for where, f in WHERE.items():
            cases.append(case(f"{name}, {where}", {"pattern": raw(pat), "where": where},
                              {"in": raw(data)}, {"out": boolean(f(data, pat))}))
    size = 3 * MIB + 3
    pat = bytes.fromhex("DEADBEEFCAFE")
    for name, at in [("across the 1 MiB chunk", MIB - 3), ("at the start", 0), ("at the end", size - len(pat)),
                     ("across a 4 KiB piece", 4096 * 5 - 2), ("not there", None)]:
        sets = [] if at is None else [(at + k, pat[k]) for k in range(len(pat))]
        g, data = made(size, 77, sets)
        for where, f in WHERE.items():
            cases.append(case(f"3 MiB, {name}, {where}", {"pattern": raw(pat), "where": where},
                              {"in": g}, {"out": boolean(f(data, pat))}))
    for where in WHERE:
        cases.append(case(f"an empty pattern, {where}", {"pattern": {"hex": ""}, "where": where},
                          {"in": raw(b"abc")}, error="bytes.test.contains.errors.patternEmpty"))
    # Ignore ASCII case: bytes.lower() on both sides
    fold = [
        ("a hex digest's start in upper case", b"9f86d081884c7d659a2feaa0", b"9F86D0"),
        ("PNG's IHDR as ihdr", png + b"\0\0\0\rIHDR", b"ihdr"),
        ("upper in the input, lower in the pattern", b"xxHELLOxx", b"hello"),
        ("a near match in mixed case (KMP)", b"AaBaAbAaAb", b"aabaaab"),
        ("a letter's other case first, then the letter", b"..Ab..ab", b"aB"),
        ("a pattern that starts with a digit", b"x1Ax", b"1a"),
        ("@ isn't `", b"x@x", b"`"),
        ("UTF-8's É isn't é", "CAFÉ".encode(), "café".encode()),
    ]
    for name, data, pat in fold:
        for where, f in WHERE.items():
            cases.append(case(f"ignore ASCII case, {name}, {where}",
                              {"pattern": raw(pat), "where": where, "ignoreCase": True},
                              {"in": raw(data)}, {"out": boolean(f(data.lower(), pat.lower()))}))
    size = 3 * MIB + 3
    gw, w = words_value(size, 99)
    for name, at in [("across the 1 MiB chunk", MIB - 3), ("at the start", 0), ("at the end", size - 6),
                     ("not there", None)]:
        pat = b"QzQzQz"
        sets = [] if at is None else [(at + k, b"qZqZqZ"[k]) for k in range(6)]
        data = bytearray(w)
        for o, v in sets:
            data[o] = v
        g = {"generate": {"pattern": "words", "size": size, "seed": 99}}
        if sets:
            g["generate"]["set"] = [list(x) for x in sets]
        for where, f in WHERE.items():
            cases.append(case(f"ignore ASCII case, 3 MiB of words, {name}, {where}",
                              {"pattern": raw(pat), "where": where, "ignoreCase": True},
                              {"in": g}, {"out": boolean(f(bytes(data).lower(), pat.lower()))}))
    return cases


# ---- Is valid UTF-8 ------------------------------------------------------------------------------

def utf8_cases():
    rows = [
        ("empty", ""),
        ("ASCII", "68656c6c6f"),
        ("two bytes: é", "c3a9"),
        ("three bytes: €", "e282ac"),
        ("four bytes: 😀", "f09f9880"),
        ("U+10FFFF, the last", "f48fbfbf"),
        ("a byte order mark", "efbbbf61"),
        ("control characters and NUL", "00010a0d1b7f"),
        ("U+D7FF, before the surrogates", "ed9fbf"),
        ("U+E000, after them", "ee8080"),
        ("U+0080, the first two-byte", "c280"),
        ("U+0800, the first three-byte", "e0a080"),
        ("U+10000, the first four-byte", "f0908080"),
        ("a lone continuation byte", "80"),
        ("C0 80: an overlong NUL", "c080"),
        ("C1 BF: an overlong", "c1bf"),
        ("E0 80 80: an overlong", "e08080"),
        ("E0 9F BF: an overlong U+07FF", "e09fbf"),
        ("F0 80 80 80: an overlong", "f0808080"),
        ("F0 8F BF BF: an overlong U+FFFF", "f08fbfbf"),
        ("ED A0 80: a high surrogate", "eda080"),
        ("ED BF BF: a low surrogate", "edbfbf"),
        ("a surrogate pair as two (CESU-8)", "eda0bdedb880"),
        ("F4 90 80 80: past U+10FFFF", "f4908080"),
        ("F5: never in UTF-8", "f5808080"),
        ("FE", "fe"),
        ("FF", "ff"),
        ("a two-byte sequence cut at the end", "61c3"),
        ("a three-byte sequence cut at the end", "61e282"),
        ("a four-byte sequence cut at the end", "61f09f98"),
        ("a lead byte then ASCII", "c341"),
        ("a three-byte lead then a two-byte lead", "e2c3a9"),
        ("valid then invalid at the end", "68c3a96c6c6fff"),
    ]
    cases = []
    for name, hx in rows:
        data = bytes.fromhex(hx)
        try:
            data.decode("utf-8", "strict")
            ok = True
        except UnicodeDecodeError:
            ok = False
        cases.append(case(name, {}, {"in": raw(data)}, {"out": boolean(ok)}))
    long_text = ("aé€😀" * 8000).encode()
    cases.append(case("80 KiB of text, every length, past the runner's pieces", {},
                      {"in": {"text": long_text.decode()}}, {"out": boolean(True)}))
    cut = long_text + b"\xf0\x9f"
    cases.append(case("20 KiB of text, then a cut emoji", {}, {"in": raw(cut[-20000:])},
                      {"out": boolean(False)}))
    g, data = made(MIB + 9, 3)
    try:
        data.decode("utf-8")
        ok = True
    except UnicodeDecodeError:
        ok = False
    cases.append(case("1 MiB of random bytes", {}, {"in": g}, {"out": boolean(ok)}))
    return cases


# ---- Kinds of the matches ------------------------------------------------------------------------

KIND = {"string": "string", "number": "number", "true": "bool", "false": "bool", "null": "null",
        "object": "object", "array": "array"}


def kinds_cases():
    qo = load("query_oracle", "query-oracle.py")
    doc = ('{"version": "1.2.3", "port": 8080, "debug": false, "tags": ["a", 1, true, null, {}, []],'
           ' "items": [{"price": 2.5}, {"price": "3"}, {"price": null}], "nested": {"deep": {"x": 1}}}')
    root = qo.jo.scan(doc)
    queries = [
        ("a string", "$.version"),
        ("a number", "$.port"),
        ("a bool", "$.debug"),
        ("every kind of an array's items", "$.tags[*]"),
        ("the prices: number, string, null", "$.items[*].price"),
        ("an object", "$.nested"),
        ("no match: an empty list", "$.missing"),
        ("the root", "$"),
        ("everything", "$..*"),
    ]
    cases = []
    for name, q in queries:
        rec, _count = qo.query_expected(doc, q)
        found = qo.walk(root, q)
        items = [{"text": KIND[n.kind]} for n in found]
        cases.append(case(name, {}, {"in": raw(rec)},
                          {"out": {"list": {"type": "text", "items": items}}}))
        cases[-1]["types"] = {"in": "record"}
    return cases


# ---- Equal records -------------------------------------------------------------------------------

def same_value(x, y):
    """json's values equal as the Check means it: Python's == (an object's names in any order, a
    list's items in order, an int and a float exactly), but a bool is never a number"""
    def kind(v):
        if isinstance(v, bool):
            return "bool"
        if v is None:
            return "null"
        if isinstance(v, (int, float)):
            return "number"
        return type(v).__name__
    if kind(x) != kind(y):
        return False
    if isinstance(x, list):
        return len(x) == len(y) and all(same_value(a, b) for a, b in zip(x, y))
    if isinstance(x, dict):
        return x.keys() == y.keys() and all(same_value(x[k], y[k]) for k in x)
    return x == y


def record_equal_cases():
    jo = load("json_oracle", "json-oracle.py")
    co = load("csv_oracle", "csv-oracle.py")

    def from_json(text):
        return jo.record(text.encode("utf-8"))[0], json.loads(text)

    def from_csv(text):
        data = text.encode("utf-8")
        r = co.read(data, "comma", True, 1)
        return co.record(data, r), co.values_of(data, r)

    deep_a = "[" * 400 + "1" + "]" * 400
    deep_b = "[" * 400 + "1.0" + "]" * 400
    pairs = [
        ("the same text", from_json('{"a": 1, "b": [true, null]}'), from_json('{"a": 1, "b": [true, null]}')),
        ("a record's names in another order", from_json('{"a": 1, "b": 2}'), from_json('{"b": 2, "a": 1}')),
        ("a value differs", from_json('{"a": 1, "b": 2}'), from_json('{"a": 1, "b": 3}')),
        ("a name missing", from_json('{"a": 1, "b": 2}'), from_json('{"a": 1}')),
        ("a name more", from_json('{"a": 1}'), from_json('{"a": 1, "c": 2}')),
        ("another name, as many", from_json('{"a": 1}'), from_json('{"c": 1}')),
        ("a list's items in another order", from_json("[1, 2]"), from_json("[2, 1]")),
        ("a list longer", from_json("[1, 2]"), from_json("[1, 2, 3]")),
        ("numbers by value: 1, 1.0, 1e0, 10E-1", from_json("[1, 1, 1, 1]"), from_json("[1.0, 1e0, 10E-1, 1.000]")),
        ("-0 and 0", from_json("[-0, -0.0]"), from_json("[0, 0.0]")),
        ("an integer past 2^53 and the float nearest it", from_json("[9007199254740993]"),
         from_json("[9007199254740992.0]")),
        ("a wide integer, itself", from_json("[123456789012345678901234567890]"),
         from_json("[123456789012345678901234567890]")),
        ("text and a number", from_json('["1"]'), from_json("[1]")),
        ("true and 1", from_json("[true]"), from_json("[1]")),
        ("null and false", from_json("[null]"), from_json("[false]")),
        ("text by its characters: an escape and the character", from_json('["\\u0041\\n"]'),
         from_json('["A\\n"]')),
        ("text differs in case", from_json('["a"]'), from_json('["A"]')),
        ("a name twice: its last value", from_json('{"a": 1, "a": 2}'), from_json('{"a": 2}')),
        ("a name twice, against its first value", from_json('{"a": 1, "a": 2}'), from_json('{"a": 1}')),
        ("a name written with an escape", from_json('{"\\u0061": 1}'), from_json('{"a": 1}')),
        ("an empty record and an empty list", from_json("{}"), from_json("[]")),
        ("400 levels deep, 1 and 1.0", from_json(deep_a), from_json(deep_b)),
        ("CSV and JSON: the same records of text", from_csv("name,age\r\nAda,36\r\n"),
         from_json('[{"age": "36", "name": "Ada"}]')),
        ("CSV and JSON: a number isn't text", from_csv("name,age\nAda,36\n"),
         from_json('[{"name": "Ada", "age": 36}]')),
        ("CSV and CSV: quoted and unquoted fields, other line breaks", from_csv('name,age\r\n"Ada",36\r\n'),
         from_csv('"name","age"\nAda,"36"\n')),
    ]
    cases = []
    for name, (ra, va), (rb, vb) in pairs:
        cases.append(case(name, {}, {"a": raw(ra), "b": raw(rb)}, {"out": boolean(same_value(va, vb))}))
        cases[-1]["types"] = {"a": "record", "b": "record"}
    return cases


# ---- The summary ---------------------------------------------------------------------------------

def summary_cases():
    rows = [
        ("no rows, none not checked: passed", [], 0),
        ("no rows, one not checked", [], 1),
        ("three true", [True, True, True], 0),
        ("one false of three", [True, False, True], 0),
        ("all false", [False, False], 0),
        ("one absent (its source failed)", [True, None, True], 0),
        ("true but two not checked", [True], 2),
        ("64 true", [True] * 64, 0),
        ("64 rows, the last false", [True] * 63 + [False], 0),
        ("64 not checked", [], 64),
    ]
    cases = []
    for name, vals, nc in rows:
        ins = {f"row{k + 1}": boolean(v) for k, v in enumerate(vals) if v is not None}
        failures = sum(1 for v in vals if v is not True) + nc
        cases.append(case(name, {"rows": len(vals), "notChecked": nc}, ins,
                          {"passed": boolean(failures == 0), "failures": num(failures)}))
    return cases


FILES = {
    "bytes/size": size_cases,
    "text/length": length_cases,
    "bytes/equal": equal_cases,
    "text/compare": compare_text_cases,
    "math/within": within_cases,
    "bytes/contains": contains_cases,
    "text/valid-utf8": utf8_cases,
    "record/path-kinds": kinds_cases,
    "record/test-equal": record_equal_cases,
    "math/checks": summary_cases,
}
SOURCE = ("Made for task 134: every expected value is from Python's standard library "
          "(scripts/bitsmixer/check-oracle.py): len() of bytes and of str, == on bytes and a loop "
          "for the first difference, str's comparison (code points), ints, floats and "
          "fractions.Fraction for Within, `in`, startswith and endswith, decode('utf-8', 'strict'), "
          "json's kinds on query-oracle.py's walker, and the summary's rule written out")
# Files made later, with their own source
SOURCES = {
    "record/test-equal": "Made from the Check monitor's = on two records: each expected value is == on "
    "Python's json values (a bool never a number) of the records json-oracle.py and csv-oracle.py "
    "write (scripts/bitsmixer/check-oracle.py)",
}


def main():
    write = "--write" in sys.argv
    problems = 0
    total = 0
    for folder, make in FILES.items():
        doc = {"source": SOURCES.get(folder, SOURCE), "made": True, "cases": make()}
        names = [c["name"] for c in doc["cases"]]
        dup = {n for n in names if names.count(n) > 1}
        assert not dup, dup
        total += len(doc["cases"])
        path = os.path.join(OPS, folder, "vectors", "made.json")
        if write:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="") as f:
                json.dump(doc, f, ensure_ascii=False, indent=2)
                f.write("\n")
            print("wrote", os.path.relpath(path, REPO), len(doc["cases"]), "cases",
                  os.path.getsize(path), "bytes")
            continue
        try:
            have = json.load(open(path, encoding="utf-8"))
        except FileNotFoundError:
            have = None
        if have != doc:
            print("differs:", os.path.relpath(path, REPO))
            problems += 1
    print("%d cases, %d problems" % (total, problems))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
