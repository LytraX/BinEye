#!/usr/bin/env python3
"""The analysis ops' vectors, examples and graph scenarios (ENGINE.md, "Index of Coincidence, Chi
Square and the score", "XOR and ROT brute force", "Distance"), from this file's own oracle and
Python's standard library.

- IoC, Chi Square and the score: written plainly here — the letter histogram case-folded, the
  chi-squared sums in core/text_score.h's order (each product divided before it is added, so the
  bits are the engine's), the byte classes' chi-squared, the costs (a byte that isn't text, a
  capital) as one integer count of 1/1024ths. Each chi-squared is also checked against the same
  sum in exact rational arithmetic, to 1e-9.
- XOR brute force: the columns solved one by one (the byte value 0 to 255 giving the best score
  over the column, ties to the lowest), the key collapsed to its shortest period, Auto's candidate
  lengths by the normalised Hamming distance over every pair of the sample's blocks and its choice
  by their scores (only lengths whose columns hold 25 bytes or more), the crib, and the record's
  tree. The recovery matrix — two texts at three sizes with keys of 1, 3, 7 and 16 bytes, text in
  capitals, 300- and 400-byte texts with keys of 2 to 10 bytes, a 26-byte sentence — asserts the
  planted key and the text back wherever each key column holds at least 25 bytes; the ROT rows
  assert the shift, and measure short mixed-case ROT47 sentences (--matrix prints both).
- ROT brute force: every shift scored over the sample (the input's first 1 MiB) and sorted by
  (score, shift); the rotations are the ROT13 and ROT47 ops' own tables.
- Distance: Hamming by popcount, Levenshtein by the dynamic program's table, row by row.

The paragraph is the opening of the Declaration of Independence (the United States, 1776; public
domain); the second text a dialogue from Jane Austen's Pride and Prejudice (1813, chapter 1; public
domain); the short texts the opening of the Gettysburg Address (1863; public domain). The record
numbers' text is core/floats.cpp's shortest, ported step for step; the previews are
core/text_score.h's preview's.

    python -I -B scripts/bitsmixer/analysis-oracle.py --check    checks the made files
    python -I -B scripts/bitsmixer/analysis-oracle.py --write    writes them
    python -I -B scripts/bitsmixer/analysis-oracle.py --matrix   prints the recovery matrix
"""
import argparse
import hashlib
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
# Each byte class's share of English text, as bytes per 100 words: letters of either case,
# spaces, every other byte (core/text_score.h's kClassWeight and its reasons)
CLASS_WEIGHT = [479, 100, 20]
CLASS_TOTAL = 599
# What each byte that isn't text adds to the score
PENALTY = 4
# The costs' unit: 1/1024 of a score point, so every cost is a whole number of units and the sum
# of the costs is one integer, divided once by a power of two (exact)
COST_UNIT = 1024
# What each byte that isn't text and each capital add, in units: 4 points, and 1/1024 of one
PENALTY_UNITS = PENALTY * COST_UNIT
CAPITAL_UNITS = 1


def is_text_byte(b):
    """Whether a byte is text for the score: printable ASCII or tab, line feed, carriage return"""
    return (0x20 <= b <= 0x7E) or b in (0x09, 0x0A, 0x0D)


def class_of(b):
    """A byte's class: 0 a letter of either case, 1 space, 2 any other byte"""
    if 0x61 <= b <= 0x7A or 0x41 <= b <= 0x5A:
        return 0
    if b == 0x20:
        return 1
    return 2


# Each byte's place in the counts: its letter (case-folded, or -1), its class, whether it isn't text
LETTER_OF = [((b | 0x20) - 0x61) if 0x61 <= (b | 0x20) <= 0x7A else -1 for b in range(256)]
CLASS_OF = [class_of(b) for b in range(256)]
NON_TEXT = [0 if is_text_byte(b) else 1 for b in range(256)]


def tally_items(items):
    """The counts the score reads, from (byte, times) pairs: the letter histogram (case-folded),
    the class counts, the bytes that aren't text, the capitals, and all the bytes"""
    letters = [0] * 26
    classes = [0, 0, 0]
    non_text = capitals = total = 0
    for b, k in items:
        total += k
        classes[CLASS_OF[b]] += k
        if NON_TEXT[b]:
            non_text += k
        if 0x41 <= b <= 0x5A:
            capitals += k
        l = LETTER_OF[b]
        if l >= 0:
            letters[l] += k
    return letters, classes, non_text, capitals, total


def tally(bs):
    return tally_items((b, 1) for b in bs)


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


def class_chi_squared(classes, n):
    """The class chi-squared of all n bytes, as core/text_score.h computes it: (T·C − n·w)² over
    T·n·w per class, the difference an exact integer, squared and divided once. 0 for no bytes"""
    if n == 0:
        return 0.0
    total = 0.0
    for k in range(3):
        d = float(CLASS_TOTAL * classes[k] - n * CLASS_WEIGHT[k])
        total += d * d / float(CLASS_TOTAL * n * CLASS_WEIGHT[k])
    return total


def class_chi_squared_exact(classes, n):
    """The same sum as the textbook's (C − n·q)² / (n·q) in exact rational arithmetic"""
    if n == 0:
        return 0.0
    total = Fraction(0)
    for k in range(3):
        e = Fraction(n * CLASS_WEIGHT[k], CLASS_TOTAL)
        total += (classes[k] - e) ** 2 / e
    return float(total)


def score_tally(t):
    """The text-likeness score: the letter chi-squared, the class chi-squared, then the costs —
    the penalty and the capitals' as one integer — added in that order. Lower is more text-like"""
    letters, classes, non_text, capitals, total = t
    costs = PENALTY_UNITS * non_text + CAPITAL_UNITS * capitals
    return chi_squared(letters) + class_chi_squared(classes, total) + float(costs) / COST_UNIT


def score(bs):
    return score_tally(tally(bs))


def score_hist(items, x):
    """The score of the bytes whose histogram's non-zero bins are items, each byte XORed with x:
    the engine's scoreHistogram, the same counts as scoring every byte"""
    return score_tally(tally_items((b ^ x, k) for b, k in items))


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

# The second text, of another style: dialogue, quotation marks, semicolons, capitals in names and
# line breaks. Jane Austen, Pride and Prejudice (1813), chapter 1. Public domain. Its length,
# 425 bytes, shares no factor with 3, 7 or 16 either
AUSTEN = (
    '"My dear Mr. Bennet," said his lady to him one day, "have you heard that Netherfield Park is '
    'let at last?"\nMr. Bennet replied that he had not.\n"But it is," returned she; "for Mrs. Long '
    'has just been here, and she told me all about it."\nMr. Bennet made no answer.\n"Do you not '
    'want to know who has taken it?" cried his wife impatiently.\n"You want to tell me, and I have '
    'no objection to hearing it."\nThis was invitation enough.\n'
)
A = AUSTEN.encode("utf-8")
# Text in capitals only: a hand-written notice, three times over (300 bytes)
CAPS = (b"THE SHIP SAILS AT MIDNIGHT FROM THE NORTH PIER. BRING THE DOCUMENTS AND TELL NO ONE "
        b"ABOUT THE PLAN. ") * 3
# The short texts of 300 and 400 bytes: the opening of the Gettysburg Address (Abraham Lincoln,
# 1863; public domain, the Bliss copy), cut to each size
GETTYSBURG = (
    b"Four score and seven years ago our fathers brought forth on this continent, a new nation, "
    b"conceived in Liberty, and dedicated to the proposition that all men are created equal. Now "
    b"we are engaged in a great civil war, testing whether that nation, or any nation so conceived "
    b"and so dedicated, can long endure. We are met on a great battle-field of that war. We have "
    b"come to dedicate a portion of that field, as a final resting place for those who here gave "
    b"their lives that that nation might live. It is altogether fitting and proper that we should "
    b"do this."
)
# A sentence of 26 bytes: one key column of 26 bytes, just past the 25
SHORT = b"Call me when you get home."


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
        # A sequence cut by the end is not read past it (the engine's loop stops when not ok)
        for k in range(1, ln if ok else 1):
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

# Auto tries lengths 1 to 40 (the op's)
AUTO_MAX = 40
# Auto's candidates: every length whose distance is within a fifth of the lowest, 5 · d ≤ 6 · low
AUTO_NUM, AUTO_DEN = 5, 6
# Auto's choice: the smallest candidate scoring at most twice the lowest candidate score
AUTO_SCORE_RATIO = 2.0
# Auto's lengths: only those whose columns hold at least this many bytes (len // length >= 25);
# the matrix's line between required and measured, too
MIN_COLUMN = 25
# The sample scored: at most 1 MiB, and never past the input; 4 KiB by default (the op's)
SAMPLE_MAX = 1 << 20
SAMPLE_DEFAULT = 4096
# A candidate's preview: 64 bytes of its decryption (the op's)
PREVIEW_BYTES = 64


def repeat(data, size):
    """data over and over, cut to size bytes — the vectors' repeat pattern, and how a text is
    lengthened to the matrix's sizes"""
    n = len(data)
    return (data * (size // n + 1))[:size]


def xor_bytes(data, key):
    return bytes(b ^ key[i % len(key)] for i, b in enumerate(data))


def distances(sample):
    """Auto's distances: for each length 1 to 40 with two blocks or more, (length, bits, compared)
    — the bits differing between every pair of consecutive blocks, over the bytes compared"""
    out = []
    for length in range(1, AUTO_MAX + 1):
        blocks = len(sample) // length
        if blocks < 2:
            continue
        compared = (blocks - 1) * length
        bits = sum(bin(sample[i] ^ sample[i + length]).count("1") for i in range(compared))
        out.append((length, bits, compared))
    return out


def auto_candidates(sample):
    """Auto's candidates, in increasing order: of the lengths whose columns hold at least
    MIN_COLUMN bytes (len // length >= MIN_COLUMN), every one whose distance is within a fifth of
    the lowest, compared in integers as the op does (cross-multiplied); length 1 when no length
    qualifies"""
    ds = [d for d in distances(sample) if len(sample) // d[0] >= MIN_COLUMN]
    if not ds:
        return [1]
    low = ds[0]
    for d in ds:
        if d[1] * low[2] < low[1] * d[2]:
            low = d
    return [L for L, bits, cmp in ds if AUTO_NUM * bits * low[2] <= AUTO_DEN * low[1] * cmp]


SOLVE_MEMO = {}


def solve_length(sample, length):
    """The key for one length: each column's byte value 0 to 255 giving the lowest score over the
    column, from its histogram, ties to the lowest value (the strict < keeps the first)"""
    memo = (sample, length)
    if memo in SOLVE_MEMO:
        return SOLVE_MEMO[memo]
    key = []
    for c in range(length):
        hist = [0] * 256
        for b in sample[c::length]:
            hist[b] += 1
        items = [(b, k) for b, k in enumerate(hist) if k]
        best_v, best_s = 0, None
        for v in range(256):
            s = score_hist(items, v)
            if best_s is None or s < best_s:
                best_s, best_v = s, v
        key.append(best_v)
    SOLVE_MEMO[memo] = bytes(key)
    return bytes(key)


def shortest_period(key):
    """The key's shortest period: the shortest prefix whose repetition is the key (ICEICE is ICE)"""
    n = len(key)
    for p in range(1, n):
        if n % p == 0 and key == key[:p] * (n // p):
            return key[:p]
    return key


def xor_choose(sample, candidates):
    """The key: each candidate length solved and collapsed to its period, scored over the sample;
    the smallest whose score is at most twice the lowest. Returns (key, score, [(length, key,
    score)])"""
    tried = []
    for length in candidates:
        key = shortest_period(solve_length(sample, length))
        tried.append((length, key, score(xor_bytes(sample, key))))
    low = min(s for _, _, s in tried)
    for length, key, s in tried:
        if s <= AUTO_SCORE_RATIO * low:
            return key, s, tried
    raise AssertionError("no candidate within the ratio of the lowest")


def xor_solve(data, length=None, crib=None, result_count=10, sample_len=SAMPLE_DEFAULT):
    """The op's answer: (listed, best_key, text), listed the record's candidates in their order,
    [(key, score)]. length None is Auto. A one-byte key lists every key by score; the crib keeps
    only the keys whose decryption of the sample holds it; raises ValueError("noCrib") when no
    kept key holds it"""
    sample = data[:min(len(data), sample_len, SAMPLE_MAX)]
    crib_b = crib.encode("utf-8") if crib else b""
    candidates = auto_candidates(sample) if length is None else [length]
    key, key_score, _ = xor_choose(sample, candidates)
    if len(key) == 1:
        items = [(b, k) for b, k in enumerate(byte_counts(sample)) if k]
        scores = [score_hist(items, v) for v in range(256)]
        order = sorted(range(256), key=lambda v: (scores[v], v))
        listed = []
        for v in order:
            k = bytes([v])
            if crib_b and crib_b not in xor_bytes(sample, k):
                continue
            listed.append((k, scores[v]))
            if len(listed) == result_count:
                break
    else:
        if crib_b and crib_b not in xor_bytes(sample, key):
            raise ValueError("noCrib")
        listed = [(key, key_score)]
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
    scores = {s: score(rot_bytes(sample, alphabet, s)) for s in range(1, max_shift + 1)}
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
# Auto's planted key in the full-record case
AUTO_KEY = b"Old key for xor!"
# The crib: a word of the paragraph, distinctive enough that only the planted key's decryption of
# the sample holds it at length 1
CRIB = "unalienable"
# The recovery matrix: the two texts, each once, twice and lengthened to 4 KiB, each XORed with
# every planted key and solved with the key's own length and with Auto. Recovery — the planted key
# back, byte for byte, and the text — is required where each key column holds at least 25 bytes
# (size // length >= 25); a smaller cell is measured and reported, not asserted
TEXTS = [("the paragraph", P), ("the Austen dialogue", A)]
# Each text's crib for the matrix's crib cases
CRIBS = {"the paragraph": "unalienable", "the Austen dialogue": "Netherfield"}


# The capitals rows' keys (lengths 1, 3 and 7) and the short texts' (2, 4, 5 and 10, on Auto)
CAPS_KEYS = [b"K", b"KEY", b"SECRET!"]
SHORT_KEYS = [b"Qz", b"wolf", b"Mango", b"lighthouse"]


def matrix_cells():
    """Every cell: (text name, text, size, key, mode, required), mode "fixed" or "auto". The two
    texts at three sizes with every planted key; the capitals text with keys of 1, 3 and 7 bytes;
    the Gettysburg opening cut to 300 and 400 bytes with keys of 2, 4, 5 and 10 bytes on Auto; the
    short sentence with one byte on Auto"""
    cells = []
    for name, t in TEXTS:
        for size in (len(t), 2 * len(t), 4096):
            for key, length in XOR_KEYS:
                for mode in ("fixed", "auto"):
                    cells.append((name, t, size, key, mode, size // length >= MIN_COLUMN))
    for key in CAPS_KEYS:
        for mode in ("fixed", "auto"):
            cells.append(("the capitals text", CAPS, len(CAPS), key, mode,
                          len(CAPS) // len(key) >= MIN_COLUMN))
    for size in (300, 400):
        for key in SHORT_KEYS:
            cells.append(("the Gettysburg opening", GETTYSBURG, size, key, "auto",
                          size // len(key) >= MIN_COLUMN))
    cells.append(("the short sentence", SHORT, len(SHORT), b"K", "auto",
                  len(SHORT) >= MIN_COLUMN))
    return cells


def matrix_solve(t, size, key, mode, crib=None):
    base = repeat(t, size)
    cipher = xor_bytes(base, key)
    length = len(key) if mode == "fixed" else None
    _, best, text = xor_solve(cipher, length, crib=crib)
    return base, cipher, best, text


def xor_cases():
    cases = []
    # The paragraph lengthened to 4 KiB — the op's default sample; the full record for each key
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
    # Auto: the key's own length, the key back exactly
    auto_cipher = xor_bytes(base, AUTO_KEY)
    listed, best, text = xor_solve(auto_cipher)
    assert best == AUTO_KEY and text == base, best
    cases.append(case(
        "Auto finds the 16-byte key's own length: the key and the text back", {},
        {"in": in_hex(auto_cipher.hex())},
        {"results": {"tree": xor_tree(listed, auto_cipher)},
         "key": {"hex": best.hex()},
         "text": {"hex": text.hex()}}))
    # A fixed length twice the key's: the key found is collapsed to its period
    listed, best, text = xor_solve(cipher[b"ICE"], 6)
    assert best == b"ICE" and text == base, best
    cases.append(case(
        "A fixed length of 6 over the key ICE: ICEICE collapses to ICE",
        {"keyLength": "fixed", "keyLengthNumber": 6}, {"in": in_hex(cipher[b"ICE"].hex())},
        {"results": {"tree": xor_tree(listed, cipher[b"ICE"])},
         "key": {"hex": "494345"},
         "text": {"hex": text.hex()}}))
    # The recovery matrix: the key and a hash of the text, each cell's expectation computed here
    for name, t, size, key, mode, required in matrix_cells():
        base_m, cipher_m, best, text = matrix_solve(t, size, key, mode)
        if required:
            assert best == key and text == base_m, (name, size, key, mode, best)
        what = "the key and the text back" if required else "measured, not required"
        params = ({"keyLength": "fixed", "keyLengthNumber": len(key)} if mode == "fixed" else {})
        cases.append(case(
            f"Recovery: {name}, {size} B, the {len(key)}-byte key, "
            f"{'fixed' if mode == 'fixed' else 'Auto'}: {what}",
            params, {"in": in_hex(cipher_m.hex())},
            {"key": {"hex": best.hex()},
             "text": {"sha256": hashlib.sha256(text).hexdigest()}}))
    # The crib cases: each text once, the 7-byte key, fixed and Auto, the text's own word
    for name, t in TEXTS:
        for mode in ("fixed", "auto"):
            crib = CRIBS[name]
            base_m, cipher_m, best, text = matrix_solve(t, len(t), b"SECRET!", mode, crib=crib)
            assert best == b"SECRET!" and text == base_m, (name, mode, best)
            params = {"crib": crib}
            if mode == "fixed":
                params.update({"keyLength": "fixed", "keyLengthNumber": 7})
            cases.append(case(
                f"Recovery with the crib {crib!r}: {name}, the 7-byte key, "
                f"{'fixed' if mode == 'fixed' else 'Auto'}",
                params, {"in": in_hex(cipher_m.hex())},
                {"key": {"hex": best.hex()},
                 "text": {"sha256": hashlib.sha256(text).hexdigest()}}))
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
    # Ties: a single 'A' — every key that makes it the same class of byte scores the same, and the
    # lowest byte comes first among them
    listed, best, text = xor_solve(b"A", 1, result_count=100)
    assert best == b"\x61" and text == b" ", (best, text)
    tied = [(s, k) for k, s in listed]
    assert tied == sorted(tied) and len({s for s, _ in tied}) < len(tied)
    cases.append(case(
        "A single 'A': keys scoring the same are listed lowest byte first",
        {"keyLength": "fixed", "keyLengthNumber": 1, "resultCount": 100}, {"in": in_hex("41")},
        {"results": {"tree": xor_tree(listed, b"A")},
         "key": {"hex": best.hex()},
         "text": {"hex": text.hex()}}))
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
    listed, best, text = xor_solve(b"A" * 64, 1, sample_len=8)
    cases.append(case(
        "The sample scores only its first 8 bytes",
        {"keyLength": "fixed", "keyLengthNumber": 1, "sample": 8}, {"in": in_hex("41" * 64)},
        {"results": {"tree": xor_tree(listed, b"A" * 8)},
         "key": {"hex": best.hex()},
         "text": {"hex": text.hex()}}))
    return cases


# The ROT47 sentences: short, with capitals and punctuation, each with an all-capitals twin among
# the shifts that only the class term tells apart
ROT47_SENTENCES = [b"Hello, World! Meet me at noon.", b"attack at dawn"]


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
    for sentence in ROT47_SENTENCES:
        rotated = rot_bytes(sentence, "rot47", 47)
        order, scores, best, text = rot_solve(rotated, "rot47")
        assert best == 47 and text == sentence, (sentence, best)
        cases.append(case(
            f"ROT47 of the short {sentence.decode()!r}: shift 47, the text back",
            {"alphabet": "rot47"}, {"in": in_hex(rotated.hex())},
            {"results": {"tree": rot_tree(order, scores, rotated, "rot47")},
             "shift": {"hex": int_value(47)},
             "text": {"hex": sentence.hex()}}))
    # The capitals text under both alphabets: its own shift, not its lowercase twin
    for alphabet, shift in (("rot13", 13), ("rot47", 47)):
        rotated = rot_bytes(CAPS, alphabet, shift)
        order, scores, best, text = rot_solve(rotated, alphabet)
        assert best == shift and text == CAPS, (alphabet, best)
        cases.append(case(
            f"The capitals text under {alphabet.upper()}: shift {shift}, the text back in capitals",
            {"alphabet": alphabet}, {"in": in_hex(rotated.hex())},
            {"results": {"tree": rot_tree(order, scores, rotated, alphabet)},
             "shift": {"hex": int_value(shift)},
             "text": {"hex": CAPS.hex()}}))
    # Ties: digits — every shift leaves them alone, every score is the same, the lowest shift wins
    order, scores, best, text = rot_solve(b"1234567890", "rot13")
    assert best == 1 and len(set(scores.values())) == 1
    cases.append(case(
        "Digits: every shift scores the same, the lowest shift wins", {},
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
                   "bf": op_node("bits.logic.xor-bruteforce")},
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
    # The paragraph, four times over, XORed with the key ICE, then found again with Auto
    xor_scenario = {
        "source": "Made by scripts/bitsmixer/analysis-oracle.py: the paragraph XORed with the "
                  "key ICE, then found again with the key length on Auto — the key and the text "
                  "come back",
        "graph": graph(
            {"text": input_node(text=PARA4),
             "xor": op_node("bits.logic.xor", key={"hex": "494345"}),
             "bf": op_node("bits.logic.xor-bruteforce")},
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


def recovery_matrix():
    """The matrix's rows: (text name, size, key length, mode, required, recovered, key found)"""
    rows = []
    for name, t, size, key, mode, required in matrix_cells():
        base, _, best, text = matrix_solve(t, size, key, mode)
        rows.append((name, size, len(key), mode, required, best == key and text == base, best))
    return rows


# Short mixed-case sentences that ROT47 may hand to their twin 32 shifts away (mostly capitals,
# its first capital turned into punctuation and its last punctuation into a letter): measured, not
# asserted. The score sees too few bytes to tell them apart; ENGINE.md lists it among its limits
ROT47_MEASURED = [b"Meet me at the station at noon.", b"Hello there", b"Buy milk, eggs and bread!",
                  b"Don't forget the umbrella - it's raining.", b"We leave at dawn. Bring water.",
                  b"Remember to lock the door.", b"flag{rot47_is_not_encryption}"]

# The ROT rows: (text name, text, alphabet, shift, required)
ROT_ROWS = [("the paragraph", P, "rot13", 13, True), ("the paragraph", P, "rot47", 47, True),
            ("the capitals text", CAPS, "rot13", 13, True),
            ("the capitals text", CAPS, "rot47", 47, True)] + [
    (repr(s.decode()), s, "rot47", 47, True) for s in ROT47_SENTENCES] + [
    (repr(s.decode()), s, "rot47", 47, False) for s in ROT47_MEASURED]


def rot_matrix():
    """The ROT rows' results: (text name, alphabet, shift, required, shift found, text back, the
    right shift's place in Results)"""
    rows = []
    for name, t, alphabet, shift, required in ROT_ROWS:
        order, _, best, text = rot_solve(rot_bytes(t, alphabet, shift), alphabet)
        rows.append((name, alphabet, shift, required, best, text == t, order.index(shift) + 1))
    return rows


def verify():
    """The oracle's own checks: the index's known values, the chi-squareds against exact rational
    arithmetic, the score's claims, the distances' known values, and the brute force's recovery"""
    # The index: the paragraph is English-like (random letters sit near 0.038, random bytes near
    # 0.0039); a 209-byte sample's index varies, so a band rather than a point
    assert 0.05 < ioc(letter_counts(P)) < 0.09
    r = random_bytes(4096, 3)
    assert abs(ioc(letter_counts(r)) - 0.038) < 0.005
    assert abs(ioc(byte_counts(r)) - 1.0 / 256.0) < 0.001
    assert ioc(letter_counts(b"a")) is None
    # The chi-squareds against the same sums in exact rational arithmetic
    for bs in (P, A, r, b"a", b"\x00" * 100, b"ATTACK AT DAWN"):
        counts = letter_counts(bs)
        got, want = chi_squared(counts), chi_squared_exact(counts)
        assert abs(got - want) <= 1e-9 * max(1.0, abs(want)), (bs[:8], got, want)
        _, classes, _, _, n = tally(bs)
        got, want = class_chi_squared(classes, n), class_chi_squared_exact(classes, n)
        assert abs(got - want) <= 1e-9 * max(1.0, abs(want)), (bs[:8], got, want)
    # The score: a candidate with few or no letters never beats English — the paragraph against
    # its letters turned to punctuation, digits or control bytes, and against itself in capitals
    for text in (P, A):
        english = score(text)
        assert english < score(bytes(0x2E if 0x61 <= b <= 0x7A else b for b in text))
        assert english < score(bytes(0x31 if 0x61 <= b <= 0x7A else b for b in text))
        assert english < score(bytes(0x0D if 0x61 <= b <= 0x7A else b for b in text))
        assert english < score(text.upper())
        # A capital costs a tie-breaker's 1/1024 of a point: the text in capitals scores within
        # one point per 1024 capitals of the same text in lowercase, above it
        capitals = sum(1 for b in text.upper() if 0x41 <= b <= 0x5A)
        assert 0 < score(text.upper()) - score(text.lower()) <= capitals / 1024 + 1e-9
        assert english < score(b"!" * len(text)) and english < score(b" " * len(text))
    assert score(b"") == 0.0
    # The column the old score lost: the 7-byte key SECRET! over the paragraph once, column 0 —
    # the right byte 0x53 now beats 0x0d
    column = xor_bytes(P, b"SECRET!")[0::7]
    assert score(bytes(b ^ 0x53 for b in column)) < score(bytes(b ^ 0x0D for b in column))
    # The known distances
    assert levenshtein(list(b"kitten"), list(b"sitting")) == 3
    assert hamming_bits(b"abc", b"abd") == 3
    assert hamming_bytes(b"abc", b"abd") == 1  # the same pair: one differing byte, three bits
    assert levenshtein([0x0101], [0x0061]) == 1  # ā against a: one substitution
    # The recovery matrix: the planted key back exactly, and the text, in every required cell;
    # the crib keeps exactly the planted key at every length on the 4 KiB paragraph
    for name, size, length, mode, required, recovered, best in recovery_matrix():
        assert recovered or not required, (name, size, length, mode, best)
    base = repeat(P, 4096)
    for key, length in XOR_KEYS:
        cipher = xor_bytes(base, key)
        listed, best, _ = xor_solve(cipher, length, crib=CRIB)
        assert best == key and len(listed) == 1, (key, best)
    # Auto on the scenario's input: the key ICE, not a multiple of it
    _, best, _ = xor_solve(xor_bytes(PARA4.encode(), b"ICE"))
    assert best == b"ICE", best
    # The periods: ICEICE is ICE, a key with no shorter period stays
    assert shortest_period(b"ICEICE") == b"ICE" and shortest_period(b"ICEIC") == b"ICEIC"
    assert shortest_period(b"\x5a" * 5) == b"\x5a"
    # ROT: every required ROT row recovers its shift and the text (the paragraph, the capitals
    # text under both alphabets, two short ROT47 sentences); digits tie at 1
    for name, alphabet, shift, required, best, back, _ in rot_matrix():
        assert not required or (best == shift and back), (name, alphabet, best)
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
    mode.add_argument("--matrix", action="store_true")
    args = parser.parse_args()

    if args.matrix:
        # The recovery matrix as a table, for the reports
        print("| Text | Size | Key | Mode | Required | Recovered | Key found |")
        print("| --- | --- | --- | --- | --- | --- | --- |")
        for name, size, length, mode, required, recovered, best in recovery_matrix():
            print(f"| {name} | {size} B | {length} B | {'Fixed' if mode == 'fixed' else 'Auto'} | "
                  f"{'yes' if required else 'no'} | {'yes' if recovered else 'no'} | "
                  f"`{best.hex()}` |")
        print()
        print("| Text | Alphabet | Shift | Required | Found | Text back | Place in Results |")
        print("| --- | --- | --- | --- | --- | --- | --- |")
        for name, alphabet, shift, required, best, back, place in rot_matrix():
            print(f"| {name} | {alphabet.upper()} | {shift} | {'yes' if required else 'no'} | "
                  f"{best} | {'yes' if back else 'no'} | {place} |")
        return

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
         "to the lowest) and collapsed to the key's period, Auto's candidates by the normalised "
         "Hamming distance and its choice by their scores, the previews and the record's tree as "
         "core/text_score.h's; the recovery matrix's keys and texts asserted"),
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