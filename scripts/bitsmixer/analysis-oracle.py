#!/usr/bin/env python3
"""The analysis ops' vectors, examples and graph scenarios (ENGINE.md, "Index of Coincidence, Chi
Square and the score", "XOR and ROT brute force", "Distance"), from this file's own oracle and
Python's standard library.

- IoC, Chi Square and the score: written plainly here — the letter histogram case-folded, the
  chi-squared sums in core/text_score.h's order (each product divided before it is added, so the
  bits are the engine's), the penalty for the bytes that aren't text. Each chi-squared is also
  checked against the same sum in exact rational arithmetic, to 1e-9.
- XOR brute force: the columns solved one by one (the byte value 0 to 255 giving the best score
  over the column, ties to the lowest), Auto's length by the smallest normalised Hamming distance
  (lengths 1 to 40, the first 4 pairs of the sample's blocks), the crib, and the record's tree.
- ROT brute force: every shift scored over the sample (the input's first 1 MiB) and sorted by
  (score, shift); the rotations are the ROT13 and ROT47 ops' own tables.
- Distance: Hamming by popcount, Levenshtein by the dynamic program's table, row by row.

The paragraph is the opening of the Declaration of Independence (the United States, 1776; public
domain). The record numbers' text is core/floats.cpp's shortest, ported step for step; the
previews are core/text_score.h's preview's.

    python -I -B scripts/bitsmixer/analysis-oracle.py            checks the made files
    python -I -B scripts/bitsmixer/analysis-oracle.py --write    writes them
"""
import argparse
import json
import os
import re
import struct
from fractions import Fraction

HERE = os.path.dirname(os.path.abspath(__file__))
OPS = os.path.normpath(os.path.join(HERE, "..", "..", "src-shared", "ops"))
SOURCE = "scripts/bitsmixer/analysis-oracle.py"
MADE = "python -I -B " + SOURCE + " --write"
MASK = (1 << 64) - 1

# ---- the score (core/text_score.h) -------------------------------------------------------------------

# The published English letter frequencies, A to Z: Robert Lewand, Cryptological Mathematics
# (Mathematical Association of America, 2000), p. 36, as tabulated by Wikipedia's "Letter
# frequency". They sum to 0.99999.
FREQ = [
    0.08167, 0.01492, 0.02782, 0.04253, 0.12702, 0.02228, 0.02015, 0.06094, 0.06966, 0.00153,
    0.00772, 0.04025, 0.02406, 0.06749, 0.07507, 0.01929, 0.00095, 0.05987, 0.06327, 0.09056,
    0.02758, 0.00978, 0.02360, 0.00150, 0.01974, 0.00074,
]
# What each byte that isn't text adds to the score
PENALTY = 4


def is_text_byte(b):
    """Whether a byte is text for the score: printable ASCII or tab, line feed, carriage return"""
    return (0x20 <= b <= 0x7E) or b in (0x09, 0x0A, 0x0D)


def counts_of(bs):
    """The letter histogram (case-folded) and the count of the bytes that aren't text"""
    counts = [0] * 26
    non_text = 0
    for b in bs:
        if not is_text_byte(b):
            non_text += 1
        low = b | 0x20
        if 0x61 <= low <= 0x7A:
            counts[low - 0x61] += 1
    return counts, non_text


def chi_squared(counts):
    """The letter chi-squared, in core/text_score.h's order: each product divided before it is
    added, so no fused multiply-add can form and the bits are the engine's. 0 for no letters"""
    letters = sum(counts)
    if letters == 0:
        return 0.0
    n = float(letters)
    total = 0.0
    for i in range(26):
        e = n * FREQ[i]
        d = float(counts[i]) - e
        total += d * d / e
    return total


def chi_squared_exact(counts):
    """The same sum in exact rational arithmetic, for the check against chi_squared"""
    letters = sum(counts)
    if letters == 0:
        return 0.0
    total = Fraction(0)
    for i in range(26):
        p = Fraction(str(FREQ[i]))
        e = Fraction(letters) * p
        d = Fraction(counts[i]) - e
        total += d * d / e
    return float(total)


def score(counts, non_text):
    """The text-likeness score: the letter chi-squared plus the penalty. Lower is more text-like"""
    return chi_squared(counts) + float(PENALTY * non_text)


# ---- the index and the statistic ------------------------------------------------------------------------


def letter_counts(bs):
    """The 26 letter counts of the bytes, case-folded"""
    counts = [0] * 26
    for b in bs:
        low = b | 0x20
        if 0x61 <= low <= 0x7A:
            counts[low - 0x61] += 1
    return counts


def byte_counts(bs):
    """The 256 byte counts"""
    counts = [0] * 256
    for b in bs:
        counts[b] += 1
    return counts


def ioc(counts):
    """The index of coincidence: the sum over the counted symbols of n (n − 1), over n (n − 1),
    in the symbols' order. None for fewer than two counted symbols"""
    total = sum(counts)
    if total < 2:
        return None
    n = float(total)
    denom = n * (n - 1.0)
    ic = 0.0
    for c in counts:
        c = float(c)
        ic += c * (c - 1.0) / denom
    return ic


def chi_uniform(counts):
    """Chi Square against uniform bytes: each of the 256 values expected total/256 times, in the
    bytes' order. None for an empty input"""
    total = sum(counts)
    if total == 0:
        return None
    e = float(total) / 256.0
    chi = 0.0
    for c in counts:
        d = float(c) - e
        chi += d * d / e
    return chi


# ---- the paragraph, the random bytes, the numbers' text --------------------------------------------------

# The United States, Declaration of Independence (1776), the opening of its second paragraph.
# Public domain. Its length, 209 bytes, is coprime to 42, so no key length among 1, 3, 7 and 16
# shares a factor with it and the repeated paragraph's columns stay unbiased.
PARA = (
    "We hold these truths to be self-evident, that all men are created equal, that they are "
    "endowed by their Creator with certain unalienable Rights, that among these are Life, Liberty "
    "and the pursuit of Happiness."
)
P = PARA.encode("utf-8")
# The paragraph four times over: the examples' and scenarios' XOR input, whose length-3 columns are
# then wide enough to be solved with room to spare
PARA4 = PARA * 4


def random_bytes(size, seed):
    """op-oracle.py's (lib/generate.mjs's `random`, the vectors' generate too)"""
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & MASK
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & MASK
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & MASK
        out[i:i + 8] = v.to_bytes(8, "little")[: min(8, size - i)]
    return bytes(out)


def float_value(d):
    """A number value of a float: the head number::writeFloat writes, then the double, little-
    endian (analyse-oracle.py's)"""
    return "01014000" + struct.pack("<d", d).hex()


def int_value(n):
    """A number value of an integer: the narrowest width of 8, 16, 32, 64 bits (analyse-oracle's)"""
    w = 8
    while n >= 1 << w:
        w *= 2
    return "0000" + struct.pack("<H", w).hex() + n.to_bytes(w // 8, "little").hex()


def shortest_text(d):
    """core/floats.cpp's shortest, ported step for step: the shortest digits that read back to d
    (Python's repr gives them), fixed when that isn't longer than the scientific form, scientific
    when it is; a whole number's exact digits; 0 as "0". The record numbers' text"""
    if d == 0.0:
        return "0"
    r = repr(abs(d))
    if "e" in r:
        mant, _, exp_s = r.partition("e")
        exp = int(exp_s)
    else:
        mant, exp = r, 0
    whole, _, frac = mant.partition(".")
    digits = str(int(whole + frac)) if whole + frac else "0"
    e = exp - len(frac)
    while len(digits) > 1 and digits.endswith("0"):
        digits = digits[:-1]
        e += 1
    n = len(digits)
    sci_exp = n - 1 + e
    sci_len = n + (1 if n > 1 else 0) + 2 + max(2, len(str(abs(sci_exp))))
    if e >= 0:
        fixed_len = n + e
    elif n + e > 0:
        fixed_len = n + 1
    else:
        fixed_len = 2 - (n + e) + n
    if fixed_len > sci_len:
        out = digits[0]
        if n > 1:
            out += "." + digits[1:]
        out += "e" + ("-" if sci_exp < 0 else "+") + f"{abs(sci_exp):02d}"
        return out
    if e >= 0:
        return str(int(d))
    point = n + e
    if point > 0:
        return digits[:point] + "." + digits[point:]
    return "0." + "0" * (-point) + digits


def preview(data, max_bytes):
    """core/text_score.h's preview, ported: the first max_bytes bytes, every valid UTF-8 sequence
    kept as it is and every other byte one U+FFFD, scanning on after it (a sequence cut by the
    limit is not one). The record strings' text"""
    if len(data) > max_bytes:
        data = data[:max_bytes]
    out = bytearray()
    i, n = 0, len(data)
    while i < n:
        c = data[i]
        ln, cp = 0, 0
        if c < 0x80:
            ln = 1
        elif 0xC2 <= c <= 0xDF:
            ln, cp = 2, c & 0x1F
        elif 0xE0 <= c <= 0xEF:
            ln, cp = 3, c & 0x0F
        elif 0xF0 <= c <= 0xF4:
            ln, cp = 4, c & 0x07
        ok = ln != 0 and n - i >= ln
        for k in range(1, ln):
            d = data[i + k]
            if (d & 0xC0) != 0x80:
                ok = False
                break
            cp = (cp << 6) | (d & 0x3F)
        if ok and ((ln == 3 and (cp < 0x800 or 0xD800 <= cp <= 0xDFFF)) or
                   (ln == 4 and (cp < 0x10000 or cp > 0x10FFFF))):
            ok = False
        if ok:
            out += data[i:i + ln]
            i += ln
        else:
            out += b"\xef\xbf\xbd"
            i += 1
    return out.decode("utf-8")


# ---- XOR brute force -------------------------------------------------------------------------------------

# Auto tries lengths 1 to 40, averaging the first 4 pairs of consecutive blocks (the op's)
AUTO_MAX = 40
AUTO_PAIRS = 4
# The sample scored: at most 1 MiB, and never past the input (the op's)
SAMPLE_MAX = 1 << 20
# A candidate's preview: 64 bytes of its decryption (the op's)
PREVIEW_BYTES = 64


def repeat(data, size):
    """data over and over, cut to size bytes — the vectors' repeat pattern, and how the paragraph
    is lengthened so the length-16 columns are wide enough to solve"""
    n = len(data)
    return (data * (size // n + 1))[:size]


def xor_bytes(data, key):
    return bytes(b ^ key[i % len(key)] for i, b in enumerate(data))


def auto_key_length(sample):
    """The length with the smallest normalised Hamming distance between consecutive blocks,
    lengths 1 to 40, the first 4 pairs or as many as the sample allows; ties to the lowest length.
    A length with fewer than two blocks has no distance and never wins"""
    best, best_dist = 1, 2.0
    for length in range(1, AUTO_MAX + 1):
        blocks = len(sample) // length
        if blocks < 2:
            continue
        pairs = min(AUTO_PAIRS, blocks - 1)
        bits = compared = 0
        for k in range(pairs):
            a = sample[k * length:(k + 1) * length]
            b = sample[(k + 1) * length:(k + 2) * length]
            for i in range(length):
                bits += bin(a[i] ^ b[i]).count("1")
                compared += 1
        dist = bits / compared / 8.0
        if dist < best_dist:
            best_dist, best = dist, length
    return best


def xor_column_best(sample, key_len):
    """Each column's best byte value and its score: the value 0 to 255 giving the lowest score
    over the column, ties to the lowest value (the strict < keeps the first)"""
    best = []
    for c in range(key_len):
        column = sample[c::key_len]
        best_v, best_s = 0, float("inf")
        for v in range(256):
            s = score(*counts_of(bytes(b ^ v for b in column)))
            if s < best_s:
                best_s, best_v = s, v
        best.append((best_v, best_s))
    return best


def xor_solve(data, key_len, crib=None, result_count=10, sample=None):
    """The op's answer for one length: (listed, best_key, text), listed the record's candidates in
    their order, [(key, score)]. The crib keeps only the keys whose decryption of the sample holds
    it; raises ValueError("noCrib") when no kept key holds it"""
    if sample is None:
        sample = data[:min(len(data), SAMPLE_MAX)]
    crib_b = crib.encode("utf-8") if crib else b""
    if key_len == 1:
        scores = [score(*counts_of(bytes(b ^ v for b in sample))) for v in range(256)]
        order = sorted(range(256), key=lambda v: (scores[v], v))
        listed = []
        for v in order:
            key = bytes([v])
            if crib_b and crib_b not in xor_bytes(sample, key):
                continue
            listed.append((key, scores[v]))
            if len(listed) == result_count:
                break
    else:
        key = bytes(v for v, _ in xor_column_best(sample, key_len))
        if crib_b and crib_b not in xor_bytes(sample, key):
            raise ValueError("noCrib")
        listed = [(key, score(*counts_of(xor_bytes(sample, key))))]
    if not listed:
        raise ValueError("noCrib")
    return listed, listed[0][0], xor_bytes(data, listed[0][0])


def xor_tree(listed, sample):
    """The Results record's tree: an array of the candidates, each its key in hex, its score and a
    64-byte preview of its decryption"""
    tree = []
    for key, s in listed:
        head = xor_bytes(sample[:PREVIEW_BYTES], key)
        tree.append({"object": [
            ["key", key.hex()],
            ["score", {"number": shortest_text(s)}],
            ["preview", preview(head, PREVIEW_BYTES)],
        ]})
    return tree


# ---- ROT brute force ---------------------------------------------------------------------------------------


def rot_table(alphabet, shift):
    """The rotation's table: the letters case-kept (ROT13) or the printable ASCII 33 to 126
    (ROT47); every other byte unchanged — the ROT13 and ROT47 ops' own tables"""
    table = list(range(256))
    if alphabet == "rot47":
        for k in range(94):
            table[33 + k] = 33 + (k + shift) % 94
    else:
        for k in range(26):
            table[65 + k] = 65 + (k + shift) % 26
            table[97 + k] = 97 + (k + shift) % 26
    return bytes(table)


def rot_bytes(data, alphabet, shift):
    t = rot_table(alphabet, shift)
    return bytes(t[b] for b in data)


def rot_solve(data, alphabet):
    """The op's answer: (order, scores, best, text) — every shift by (score, shift), the best
    first; the scores over the sample (the first 1 MiB); the text the whole input rotated"""
    sample = data[:min(len(data), SAMPLE_MAX)]
    max_shift = 93 if alphabet == "rot47" else 25
    scores = {s: score(*counts_of(rot_bytes(sample, alphabet, s))) for s in range(1, max_shift + 1)}
    order = sorted(range(1, max_shift + 1), key=lambda s: (scores[s], s))
    best = order[0]
    return order, scores, best, rot_bytes(data, alphabet, best)


def rot_tree(order, scores, sample, alphabet):
    """The Results record's tree: an array of every shift, best first"""
    tree = []
    for s in order:
        head = rot_bytes(sample[:PREVIEW_BYTES], alphabet, s)
        tree.append({"object": [
            ["shift", {"number": str(s)}],
            ["score", {"number": shortest_text(scores[s])}],
            ["preview", preview(head, PREVIEW_BYTES)],
        ]})
    return tree


# ---- Distance ------------------------------------------------------------------------------------------------


def hamming_bits(a, b):
    # The engine refuses inputs of different lengths, so the sum is only ever over equal lengths
    assert len(a) == len(b), (len(a), len(b))
    return sum(bin(x ^ y).count("1") for x, y in zip(a, b))


def hamming_bytes(a, b):
    assert len(a) == len(b), (len(a), len(b))
    return sum(1 for x, y in zip(a, b) if x != y)


def levenshtein(x, y):
    """The dynamic program's table, row by row: D[i][j] the fewest edits between the first i of
    x and the first j of y"""
    prev = list(range(len(y) + 1))
    cur = [0] * (len(y) + 1)
    for i in range(1, len(x) + 1):
        cur[0] = i
        for j in range(1, len(y) + 1):
            cost = 0 if x[i - 1] == y[j - 1] else 1
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
        prev, cur = cur, prev
    return prev[len(y)]


# ---- the documents' helpers ----------------------------------------------------------------------------------


def in_text(t):
    return {"text": t}


def in_hex(h):
    return {"hex": h}


def in_gen(pattern, size, seed=0):
    return {"generate": {"pattern": pattern, "size": size, "seed": seed}}


def case(name, params, inputs, out=None, error=None):
    c = {"name": name, "params": params, "in": inputs}
    if error is not None:
        c["error"] = error
    else:
        c["out"] = out
    return c


def refused(key, values=None):
    e = {"key": key}
    if values:
        e["values"] = values
    return e


def doc(source, cases):
    return {"source": source, "made": MADE, "cases": cases}


def op_node(op_id, **params):
    node = {"type": "op", "op": op_id, "opVersion": 1}
    if params:
        node["params"] = params
    return node


def input_node(**value):
    return {"type": "input", "value": value}


def graph(nodes, *wires):
    return {"nodes": nodes, "wires": [{"from": a, "to": b} for a, b in wires]}


def step(name, node, expect, port=None):
    request = {"node": node}
    if port:
        request["port"] = port
    return {"name": name, "request": request, "expect": expect}


def value_text(t):
    return {"outcome": "value", "out": {"text": t}}


def value_hex(h):
    return {"outcome": "value", "out": {"hex": h}}


def error_expect(key, values=None):
    e = {"outcome": "error", "error": key}
    if values:
        e["errorValues"] = values
    return e


def example(id_, graph_, steps):
    return {"id": id_, "source": MADE, "graph": graph_, "steps": steps}


# ---- the vectors' cases ----------------------------------------------------------------------------------------


def ioc_cases():
    r = random_bytes(4096, 3)
    return [
        case("The paragraph's letters: an English index", {}, {"in": in_text(PARA)},
             {"ioc": {"hex": float_value(ioc(letter_counts(P)))}}),
        case("The paragraph over all 256 bytes", {"alphabet": "bytes"}, {"in": in_text(PARA)},
             {"ioc": {"hex": float_value(ioc(byte_counts(P)))}}),
        case("4 KiB of random's letters: near 0.038", {}, {"in": in_gen("random", 4096, 3)},
             {"ioc": {"hex": float_value(ioc(letter_counts(r)))}}),
        case("4 KiB of random over all bytes: near 0.0039", {"alphabet": "bytes"},
             {"in": in_gen("random", 4096, 3)},
             {"ioc": {"hex": float_value(ioc(byte_counts(r)))}}),
        case("Two equal letters: 1", {}, {"in": in_text("aa")},
             {"ioc": {"hex": float_value(1.0)}}),
        case("Every byte value once: 0 over all bytes", {"alphabet": "bytes"},
             {"in": in_gen("counter", 256)}, {"ioc": {"hex": float_value(0.0)}}),
        case("Every byte value once's letters: 52 letters, each twice", {},
             {"in": in_gen("counter", 256)},
             {"ioc": {"hex": float_value(ioc(letter_counts(bytes(range(256)))))}}),
        case("A single letter is refused", {}, {"in": in_text("a1")},
             error=refused("analyse.bytes.coincidence.errors.tooFewLetters", {"count": "1"})),
        case("An empty input is refused over letters", {}, {"in": in_hex("")},
             error=refused("analyse.bytes.coincidence.errors.tooFewLetters", {"count": "0"})),
        case("An empty input is refused over bytes", {"alphabet": "bytes"}, {"in": in_hex("")},
             error=refused("analyse.bytes.coincidence.errors.tooFewBytes", {"count": "0"})),
        case("One byte is refused over bytes", {"alphabet": "bytes"}, {"in": in_hex("ff")},
             error=refused("analyse.bytes.coincidence.errors.tooFewBytes", {"count": "1"})),
    ]


def chi_cases():
    r = random_bytes(4096, 3)
    return [
        case("The paragraph's letters: small", {}, {"in": in_text(PARA)},
             {"chiSquare": {"hex": float_value(chi_squared(letter_counts(P)))}}),
        case("The paragraph over uniform bytes: the letters crowd into 26 of 256 values",
             {"against": "bytes"}, {"in": in_text(PARA)},
             {"chiSquare": {"hex": float_value(chi_uniform(byte_counts(P)))}}),
        case("4 KiB of random's letters", {}, {"in": in_gen("random", 4096, 3)},
             {"chiSquare": {"hex": float_value(chi_squared(letter_counts(r)))}}),
        case("4 KiB of random over uniform bytes: near 255", {"against": "bytes"},
             {"in": in_gen("random", 4096, 3)},
             {"chiSquare": {"hex": float_value(chi_uniform(byte_counts(r)))}}),
        case("One letter: the statistic of a single 'a'", {}, {"in": in_text("a")},
             {"chiSquare": {"hex": float_value(chi_squared(letter_counts(b"a")))}}),
        case("One byte over uniform bytes: 255", {"against": "bytes"}, {"in": in_hex("ff")},
             {"chiSquare": {"hex": float_value(chi_uniform(byte_counts(b"\xff")))}}),
        case("No letters is refused", {}, {"in": in_text("12345")},
             error=refused("analyse.bytes.chi-square.errors.noLetters")),
        case("An empty input is refused over bytes", {"against": "bytes"}, {"in": in_hex("")},
             error=refused("analyse.bytes.chi-square.errors.noBytes")),
    ]


# The planted keys the brute force is checked with: lengths 1, 3, 7 and 16
XOR_KEYS = [(b"\x5a", 1), (b"ICE", 3), (b"SECRET!", 7), (b"Old key for xor!", 16)]
# Auto's planted key: the paragraph's bytes, encrypted with this. Auto's own method settles on a
# multiple of the key's length here, and the key it returns is that key repeated, so the text still
# comes back byte for byte
AUTO_KEY = b"Old key for xor!"
# The crib: a word of the paragraph, distinctive enough that only the planted key's decryption of
# the sample holds it at length 1
CRIB = "unalienable"


def xor_cases():
    cases = []
    # The paragraph lengthened to 4 KiB — the op's default sample — so the length-16 columns are
    # wide enough to solve; every ciphertext and text below comes from it
    base = repeat(P, 4096)
    cipher = {k: xor_bytes(base, k) for k, _ in XOR_KEYS}
    for key, length in XOR_KEYS:
        params = {"keyLength": "fixed", "keyLengthNumber": length}
        listed, best, text = xor_solve(cipher[key], length)
        assert best == key, (key, best)
        cases.append(case(
            f"The paragraph with the {length}-byte key {key.hex()}: the key and the text back",
            params, {"in": in_hex(cipher[key].hex())},
            {"results": {"tree": xor_tree(listed, cipher[key])},
             "key": {"hex": key.hex()},
             "text": {"hex": text.hex()}}))
    # Auto: Auto reads a length from the bytes. On the paragraph it settles on a multiple of the
    # key's own length, and the key it returns is that key repeated, so the text comes back too
    auto_cipher = xor_bytes(base, AUTO_KEY)
    auto_len = auto_key_length(auto_cipher)
    listed, best, text = xor_solve(auto_cipher, auto_len)
    assert text == base and auto_len % len(AUTO_KEY) == 0, (auto_len, best)
    cases.append(case(
        "Auto reads a length from the bytes: the text comes back for it", {},
        {"in": in_hex(auto_cipher.hex())},
        {"results": {"tree": xor_tree(listed, auto_cipher)},
         "key": {"hex": best.hex()},
         "text": {"hex": text.hex()}}))
    # The crib at length 1: only the planted key's decryption of the sample holds the crib
    key = b"\x5a"
    held = [v for v in range(256) if CRIB.encode() in xor_bytes(cipher[key], bytes([v]))]
    assert held == [0x5a], held
    listed, best, text = xor_solve(cipher[key], 1, crib=CRIB)
    assert best == key and len(listed) == 1
    cases.append(case(
        "A crib keeps only the key whose result holds it",
        {"keyLength": "fixed", "keyLengthNumber": 1, "crib": CRIB},
        {"in": in_hex(cipher[key].hex())},
        {"results": {"tree": xor_tree(listed, cipher[key])},
         "key": {"hex": key.hex()},
         "text": {"hex": text.hex()}}))
    # The crib no key's result holds: refused, at both lengths
    for length in (1, 3):
        params = {"keyLength": "fixed", "keyLengthNumber": length, "crib": "zzzzz"}
        try:
            xor_solve(cipher[b"ICE"] if length == 3 else cipher[key], length, crib="zzzzz")
            raise AssertionError("the crib was kept")
        except ValueError as e:
            assert str(e) == "noCrib"
        cases.append(case(
            f"A crib no key's result holds is refused at length {length}", params,
            {"in": in_hex((cipher[b"ICE"] if length == 3 else cipher[key]).hex())},
            error=refused("bits.logic.xor-bruteforce.errors.noCrib")))
    # The empty input
    cases.append(case("The empty input is refused", {}, {"in": in_hex("")},
                      error=refused("bits.logic.xor-bruteforce.errors.empty")))
    # Ties: a single 'A' — every key whose decryption is a text non-letter scores 0, and the
    # lowest byte wins
    listed, best, text = xor_solve(b"A", 1)
    assert best == b"\x01" and text == b"@", (best, text)
    assert all(s == 0.0 for _, s in listed)
    assert [k for k, _ in listed] == sorted(k for k, _ in listed)
    cases.append(case(
        "A single 'A': many keys score 0, the lowest byte wins",
        {"keyLength": "fixed", "keyLengthNumber": 1}, {"in": in_hex("41")},
        {"results": {"tree": xor_tree(listed, b"A")},
         "key": {"hex": "01"},
         "text": {"hex": "40"}}))
    # Results 3: the three best keys only
    listed, best, text = xor_solve(cipher[key], 1, result_count=3)
    assert len(listed) == 3
    cases.append(case(
        "Results 3: the three best keys",
        {"keyLength": "fixed", "keyLengthNumber": 1, "resultCount": 3},
        {"in": in_hex(cipher[key].hex())},
        {"results": {"tree": xor_tree(listed, cipher[key])},
         "key": {"hex": key.hex()},
         "text": {"hex": text.hex()}}))
    # The sample: only the first 8 bytes are scored
    listed, best, text = xor_solve(b"A" * 64, 1, sample=b"A" * 8)
    cases.append(case(
        "The sample scores only its first 8 bytes",
        {"keyLength": "fixed", "keyLengthNumber": 1, "sample": 8}, {"in": in_hex("41" * 64)},
        {"results": {"tree": xor_tree(listed, b"A" * 8)},
         "key": {"hex": best.hex()},
         "text": {"hex": text.hex()}}))
    return cases


def rot_cases():
    cases = []
    order, scores, best, text = rot_solve(rot_bytes(P, "rot13", 13), "rot13")
    assert best == 13, best
    assert len(order) == 25
    cases.append(case(
        "The paragraph ROT13'd: shift 13, the text back", {},
        {"in": in_hex(rot_bytes(P, "rot13", 13).hex())},
        {"results": {"tree": rot_tree(order, scores, rot_bytes(P, "rot13", 13), "rot13")},
         "shift": {"hex": int_value(13)},
         "text": {"hex": P.hex()}}))
    order, scores, best, text = rot_solve(rot_bytes(P, "rot47", 47), "rot47")
    assert best == 47, best
    assert len(order) == 93
    cases.append(case(
        "ROT47's printable ASCII: shift 47, its own inverse, the text back", {"alphabet": "rot47"},
        {"in": in_hex(rot_bytes(P, "rot47", 47).hex())},
        {"results": {"tree": rot_tree(order, scores, rot_bytes(P, "rot47", 47), "rot47")},
         "shift": {"hex": int_value(47)},
         "text": {"hex": P.hex()}}))
    # Ties: digits — every shift leaves them alone, every score is 0, the lowest shift wins
    order, scores, best, text = rot_solve(b"1234567890", "rot13")
    assert best == 1 and all(s == 0.0 for s in scores.values())
    cases.append(case(
        "Digits: every shift scores 0, the lowest shift wins", {},
        {"in": in_text("1234567890")},
        {"results": {"tree": rot_tree(order, scores, b"1234567890", "rot13")},
         "shift": {"hex": int_value(1)},
         "text": {"hex": b"1234567890".hex()}}))
    # The empty input: accepted, shift 1
    order, scores, best, text = rot_solve(b"", "rot13")
    assert best == 1 and text == b""
    cases.append(case(
        "The empty input: shift 1, every score 0", {}, {"in": in_hex("")},
        {"results": {"tree": rot_tree(order, scores, b"", "rot13")},
         "shift": {"hex": int_value(1)},
         "text": {"hex": ""}}))
    # Bytes outside the alphabet are left alone: enough letters for the shift to be found, and
    # accented bytes and em-dashes that ROT13 must not touch
    phrase = "Café — naïve café, résumé — façade — naïve café, résumé".encode("utf-8")
    order, scores, best, text = rot_solve(rot_bytes(phrase, "rot13", 13), "rot13")
    assert best == 13 and text == phrase
    cases.append(case(
        "Bytes outside the alphabet are left alone", {},
        {"in": in_hex(rot_bytes(phrase, "rot13", 13).hex())},
        {"results": {"tree": rot_tree(order, scores, rot_bytes(phrase, "rot13", 13), "rot13")},
         "shift": {"hex": int_value(13)},
         "text": {"hex": phrase.hex()}}))
    return cases


def distance_cases():
    return [
        case("Hamming, bits: abc against abd", {}, {"a": in_text("abc"), "b": in_text("abd")},
             {"distance": {"hex": int_value(3)}}),
        case("Hamming, bits: equal inputs", {}, {"a": in_text("abc"), "b": in_text("abc")},
             {"distance": {"hex": int_value(0)}}),
        case("Hamming, bytes: abc against abd", {"measure": "hammingBytes"},
             {"a": in_text("abc"), "b": in_text("abd")},
             {"distance": {"hex": int_value(1)}}),
        case("Hamming, bits of empty inputs: 0", {}, {"a": in_hex(""), "b": in_hex("")},
             {"distance": {"hex": int_value(0)}}),
        case("Unequal lengths are refused for Hamming, bits", {},
             {"a": in_text("abc"), "b": in_text("abcd")},
             error=refused("analyse.bytes.distance.errors.lengths", {"a": "3", "b": "4"})),
        case("Unequal lengths are refused for Hamming, bytes", {"measure": "hammingBytes"},
             {"a": in_text("abc"), "b": in_text("abcd")},
             error=refused("analyse.bytes.distance.errors.lengths", {"a": "3", "b": "4"})),
        case("Levenshtein, characters: kitten and sitting",
             {"measure": "levenshtein", "unit": "characters"},
             {"a": in_text("kitten"), "b": in_text("sitting")},
             {"distance": {"hex": int_value(3)}}),
        case("Levenshtein, characters: café and cafe",
             {"measure": "levenshtein", "unit": "characters"},
             {"a": in_hex("636166c3a9"), "b": in_text("cafe")},
             {"distance": {"hex": int_value(1)}}),
        case("Levenshtein, bytes: café and cafe", {"measure": "levenshtein", "unit": "bytes"},
             {"a": in_hex("636166c3a9"), "b": in_text("cafe")},
             {"distance": {"hex": int_value(2)}}),
        case("Levenshtein, characters: ābc and abc",
             {"measure": "levenshtein", "unit": "characters"},
             {"a": in_hex("c4806263"), "b": in_text("abc")},
             {"distance": {"hex": int_value(1)}}),
        case("Levenshtein, bytes: ābc and abc", {"measure": "levenshtein", "unit": "bytes"},
             {"a": in_hex("c4806263"), "b": in_text("abc")},
             {"distance": {"hex": int_value(2)}}),
        case("Levenshtein of empty inputs: 0", {"measure": "levenshtein"},
             {"a": in_hex(""), "b": in_hex("")}, {"distance": {"hex": int_value(0)}}),
        case("Invalid UTF-8 is refused, A", {"measure": "levenshtein", "unit": "characters"},
             {"a": in_hex("ff"), "b": in_text("a")},
             error=refused("analyse.bytes.distance.errors.notUtf8", {"which": "A"})),
        case("Invalid UTF-8 is refused, B", {"measure": "levenshtein", "unit": "characters"},
             {"a": in_text("a"), "b": in_hex("80")},
             error=refused("analyse.bytes.distance.errors.notUtf8", {"which": "B"})),
        case("Past 64 KiB is refused", {"measure": "levenshtein"},
             {"a": in_gen("counter", 65537), "b": in_text("a")},
             error=refused("analyse.bytes.distance.errors.tooLong", {"a": "65537", "b": "1"})),
        case("Exactly 64 KiB is allowed", {"measure": "levenshtein", "unit": "bytes"},
             {"a": in_gen("counter", 65536), "b": in_text("a")},
             {"distance": {"hex": int_value(65535)}}),
    ]


# ---- the examples' graphs --------------------------------------------------------------------------------------


def examples():
    shown = "shown"
    to_text = op_node("bridge.number.to-text")
    # Index of Coincidence
    ioc_examples = {
        "english-text": example(
            "english-text",
            graph({"text": input_node(text=PARA),
                   "ioc": op_node("analyse.bytes.coincidence"),
                   shown: to_text},
                  ("text.out", "ioc.in"), ("ioc.ioc", f"{shown}.in")),
            [step("The index of the paragraph's letters", shown,
                  value_text(repr(ioc(letter_counts(P)))))]),
        "one-letter": example(
            "one-letter",
            graph({"text": input_node(text="a1", valueType="text"),
                   "ioc": op_node("analyse.bytes.coincidence")},
                  ("text.out", "ioc.in")),
            [step("One letter is refused", "ioc",
                  error_expect("analyse.bytes.coincidence.errors.tooFewLetters",
                               {"count": "1"}))]),
    }
    # Chi Square
    chi_examples = {
        "english-letters": example(
            "english-letters",
            graph({"text": input_node(text=PARA),
                   "chi": op_node("analyse.bytes.chi-square"),
                   shown: to_text},
                  ("text.out", "chi.in"), ("chi.chiSquare", f"{shown}.in")),
            [step("The statistic of the paragraph's letters", shown,
                  value_text(repr(chi_squared(letter_counts(P)))))],
        ),
        "empty-refused": example(
            "empty-refused",
            graph({"text": input_node(text="12345"),
                   "chi": op_node("analyse.bytes.chi-square")},
                  ("text.out", "chi.in")),
            [step("No letters is refused", "chi",
                  error_expect("analyse.bytes.chi-square.errors.noLetters"))]),
    }
    # XOR brute force: the text XORed with the key ICE, then found again
    xor_examples = {
        "ice-key": example(
            "ice-key",
            graph({"text": input_node(text=PARA4),
                   "ice": input_node(text="ICE"),
                   "xor": op_node("bits.logic.xor"),
                   "bf": op_node("bits.logic.xor-bruteforce", keyLength="fixed",
                                 keyLengthNumber=3)},
                  ("text.out", "xor.in"), ("ice.out", "xor.key"), ("xor.out", "bf.in")),
            [step("The key comes back: 494345, ICE", "bf", value_hex("494345"), port="key"),
             step("The text comes back, byte for byte", "bf", value_text(PARA4), port="text")]),
        "empty-refused": example(
            "empty-refused",
            graph({"text": input_node(text=""),
                   "bf": op_node("bits.logic.xor-bruteforce")},
                  ("text.out", "bf.in")),
            [step("An empty input is refused", "bf",
                  error_expect("bits.logic.xor-bruteforce.errors.empty"))]),
    }
    # ROT brute force: the paragraph ROT13'd, then found again
    rot_examples = {
        "rot13-found": example(
            "rot13-found",
            graph({"text": input_node(text=rot_bytes(P, "rot13", 13).decode("ascii")),
                   "bf": op_node("cipher.rot.bruteforce"),
                   shown: to_text},
                  ("text.out", "bf.in"), ("bf.shift", f"{shown}.in")),
            [step("The shift comes back: 13", shown, value_text("13")),
             step("The text comes back, byte for byte", "bf", value_text(PARA), port="text")]),
        "empty-shift": example(
            "empty-shift",
            graph({"text": input_node(text=""),
                   "bf": op_node("cipher.rot.bruteforce"),
                   shown: to_text},
                  ("text.out", "bf.in"), ("bf.shift", f"{shown}.in")),
            [step("An empty input gives shift 1", shown, value_text("1"))]),
    }
    # Distance
    distance_examples = {
        "kitten-sitting": example(
            "kitten-sitting",
            graph({"a": input_node(text="kitten"),
                   "b": input_node(text="sitting"),
                   "distance": op_node("analyse.bytes.distance", measure="levenshtein",
                                       unit="characters"),
                   shown: to_text},
                  ("a.out", "distance.a"), ("b.out", "distance.b"),
                  ("distance.distance", f"{shown}.in")),
            [step("Three edits apart", shown, value_text("3"))]),
        "lengths-refused": example(
            "lengths-refused",
            graph({"a": input_node(text="abc"),
                   "b": input_node(text="abcd"),
                   "distance": op_node("analyse.bytes.distance")},
                  ("a.out", "distance.a"), ("b.out", "distance.b")),
            [step("Three bytes against four is refused", "distance",
                  error_expect("analyse.bytes.distance.errors.lengths", {"a": "3", "b": "4"}))]),
    }
    return {
        "analyse/index-of-coincidence": ioc_examples,
        "analyse/chi-square": chi_examples,
        "bits/xor-bruteforce": xor_examples,
        "cipher/rot-bruteforce": rot_examples,
        "analyse/distance": distance_examples,
    }


# ---- the graph scenarios ------------------------------------------------------------------------------------------


def scenarios():
    # The paragraph, four times over so the length-3 columns have room, XORed with the key ICE,
    # then found again
    xor_scenario = {
        "source": "Made by scripts/bitsmixer/analysis-oracle.py: the paragraph XORed with the "
                  "key ICE, then found again — the key and the text come back (the key length "
                  "fixed at 3, the key's own)",
        "graph": graph(
            {"text": input_node(text=PARA4),
             "xor": op_node("bits.logic.xor", key={"hex": "494345"}),
             "bf": op_node("bits.logic.xor-bruteforce", keyLength="fixed", keyLengthNumber=3)},
            ("text.out", "xor.in"), ("xor.out", "bf.in")),
        "steps": [
            step("The key comes back: 494345, ICE", "bf", value_hex("494345"), port="key"),
            step("The text comes back, byte for byte", "bf", value_text(PARA4), port="text"),
        ],
    }
    # The paragraph ROT13'd, then found again
    rot_scenario = {
        "source": "Made by scripts/bitsmixer/analysis-oracle.py: the paragraph ROT13'd, then "
                  "found again — shift 13 and the text come back",
        "graph": graph(
            {"text": input_node(text=PARA),
             "rot": op_node("cipher.rot.rot13"),
             "bf": op_node("cipher.rot.bruteforce"),
             "shown": op_node("bridge.number.to-text")},
            ("text.out", "rot.in"), ("rot.out", "bf.in"), ("bf.shift", "shown.in")),
        "steps": [
            step("The shift comes back: 13", "shown", value_text("13")),
            step("The text comes back, byte for byte", "bf", value_text(PARA), port="text"),
        ],
    }
    return {
        "graphs/xor-bruteforce.json": xor_scenario,
        "graphs/rot-bruteforce.json": rot_scenario,
    }


# ---- the checks ---------------------------------------------------------------------------------------------


def verify():
    """The oracle's own checks: the index's known values, the chi-squared against exact rational
    arithmetic, the scorer, the distances' known values, and the brute force's claims"""
    # The index: the paragraph is English-like (random letters sit near 0.038, random bytes near
    # 0.0039); a 209-byte sample's index varies, so a band rather than a point
    assert 0.05 < ioc(letter_counts(P)) < 0.09
    r = random_bytes(4096, 3)
    assert abs(ioc(letter_counts(r)) - 0.038) < 0.005
    assert abs(ioc(byte_counts(r)) - 1.0 / 256.0) < 0.001
    assert ioc(letter_counts(b"a")) is None
    # The chi-squared against the same sum in exact rational arithmetic
    for bs in (P, r, b"a", b"\x00" * 100):
        counts, _ = counts_of(bs)
        got, want = chi_squared(counts), chi_squared_exact(counts)
        assert abs(got - want) <= 1e-9 * max(1.0, abs(want)), (bs[:8], got, want)
    # The scorer: text beats garbage, and the penalty is what makes a wrong column lose
    text_score = score(*counts_of(P))
    assert text_score < score(*counts_of(b"\x00" * len(P)))
    # The known distances
    assert levenshtein(list(b"kitten"), list(b"sitting")) == 3
    assert hamming_bits(b"abc", b"abd") == 3
    assert hamming_bytes(b"abc", b"abd") == 1  # the same pair: one differing byte, three bits
    assert levenshtein([0x0101], [0x0061]) == 1  # ā against a: one substitution
    # The brute force: the planted keys come back at lengths 1, 3, 7 and 16 on the paragraph
    # lengthened to 4 KiB, and the crib keeps exactly the planted key
    base = repeat(P, 4096)
    for key, length in XOR_KEYS:
        cipher = xor_bytes(base, key)
        listed, best, text = xor_solve(cipher, length)
        assert best == key and text == base, (key, best)
        listed, best, _ = xor_solve(cipher, length, crib=CRIB)
        assert best == key and len(listed) == 1, (key, best)
    # Auto reads a length from the bytes; on the paragraph it settles on a multiple of the key's
    # length, and the text still comes back byte for byte
    auto_cipher = xor_bytes(base, AUTO_KEY)
    auto_len = auto_key_length(auto_cipher)
    _, _, auto_text = xor_solve(auto_cipher, auto_len)
    assert auto_text == base and auto_len % len(AUTO_KEY) == 0, (auto_len, auto_text[:16])
    # The ties: a single 'A' scores 0 for many keys and the lowest byte wins; digits score 0 for
    # every ROT13 shift and shift 1 wins
    listed, best, _ = xor_solve(b"A", 1)
    assert best == b"\x01" and len(listed) == 10
    assert sum(1 for _, s in listed if s == 0.0) > 1
    order, scores, best, _ = rot_solve(b"1234567890", "rot13")
    assert best == 1 and order[0] == 1


def check_error_texts(files):
    """Every vector's error names one of its op's texts' errors, and its values are exactly the
    text's placeholders (the check the op-spec suite makes, here too)"""
    for folder, op_id, cases in files:
        with open(os.path.join(OPS, folder, "texts.en.json"), encoding="utf-8") as f:
            texts = json.load(f)
        for c in cases:
            error = c.get("error")
            if not isinstance(error, dict):
                continue
            key = error["key"]
            assert key.startswith(op_id + ".errors."), key
            name = key[len(op_id) + len(".errors."):]
            assert name in texts["errors"], (op_id, name)
            shown = sorted(set(re.findall(r"\{\{(\w+)\}\}", texts["errors"][name])))
            given = sorted(error.get("values", {}))
            assert shown == given, (key, shown, given)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    args = parser.parse_args()

    verify()

    vectors = [
        ("analyse/index-of-coincidence", "analyse.bytes.coincidence", ioc_cases,
         "Made for task 215 by scripts/bitsmixer/analysis-oracle.py: the index written plainly in "
         "Python — the sums over the counted symbols in the engine's order, each product divided "
         "before it is added"),
        ("analyse/chi-square", "analyse.bytes.chi-square", chi_cases,
         "Made for task 215 by scripts/bitsmixer/analysis-oracle.py: the statistic written "
         "plainly in Python — the same sums, against the published English frequencies the score "
         "uses or uniform bytes, each checked against exact rational arithmetic"),
        ("bits/xor-bruteforce", "bits.logic.xor-bruteforce", xor_cases,
         "Made for task 215 by scripts/bitsmixer/analysis-oracle.py: the columns solved one by "
         "one as the op does (the byte value 0 to 255 giving the best score over the column, ties "
         "to the lowest), Auto's length by the smallest normalised Hamming distance, the previews "
         "and the record's tree as core/text_score.h's"),
        ("cipher/rot-bruteforce", "cipher.rot.bruteforce", rot_cases,
         "Made for task 215 by scripts/bitsmixer/analysis-oracle.py: every shift scored over the "
         "sample and sorted by (score, shift), the rotations as the ROT13 and ROT47 ops' tables"),
        ("analyse/distance", "analyse.bytes.distance", distance_cases,
         "Made for task 215 by scripts/bitsmixer/analysis-oracle.py: Hamming by popcount, "
         "Levenshtein by the dynamic program's table, row by row"),
    ]
    files = {}
    made = []
    for folder, op_id, make, source in vectors:
        cases = make()
        check_error_texts([(folder, op_id, cases)])
        files[f"{folder}/vectors/made.json"] = doc(source, cases)
        made.append((folder, op_id, cases))
    ex = examples()
    for folder, by_id in ex.items():
        files[f"{folder}/examples.json"] = {"$schema": "../../examples.schema.json",
                                            "examples": list(by_id.values())}
    files.update(scenarios())

    total = 0
    for name, want in files.items():
        path = os.path.join(OPS, name)
        if args.write:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(want, ensure_ascii=False, indent=1) + "\n")
            print(f"{name}: written")
        else:
            with open(path, encoding="utf-8") as f:
                have = json.load(f)
            assert have == json.loads(json.dumps(want)), name
            print(f"{name}: as the oracle says")
        total += 1
    counts = ", ".join(f"{len(c)} {folder.split('/')[-1]}" for folder, _, c in made)
    print(f"{total} files: {counts} vectors, {len(ex)} examples' graphs, 2 graph scenarios")


if __name__ == "__main__":
    main()