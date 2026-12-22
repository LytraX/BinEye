#!/usr/bin/env python3
"""The Diff monitor's ops' vectors (text.diff.lines, bytes.diff.ranges, text.diff.patch), from
Python's standard library only.

    python -I -B scripts/bitsmixer/diff-oracle.py --check     # checks the committed vectors
    python -I -B scripts/bitsmixer/diff-oracle.py --write     # writes them
    python -I -B scripts/bitsmixer/diff-oracle.py --generated <dir> --runner <bm-engine-tests>
        [--node <node>] [--count <n>] [--seed <n>]

- **Lines:** a value's lines end after each LF in its unit (the line index's rule, at offsets that
  are a multiple of the unit); a line keeps its newline. A line's key is its bytes; Ignore line
  endings takes off a last LF unit and then a last CR unit; Ignore white space and Ignore case
  read the key's code points (UTF-8 by surrogateescape, UTF-16 with its pairs joined and a lone
  surrogate kept, UTF-32 as its units, a cut unit's bytes as U+DC00 + byte), drop White_Space and
  fold by CaseFolding.txt's simple folding (text-oracle.py's WS and FOLD).
- **The diff:** this file's own Myers, in linear space (the middle snake, divide and conquer),
  written from the 1986 paper as the op is, so its hunks are the op's to the byte, and the budget's
  rule: the whole's middle snake searched to half the budget, past it the greedy forward pass to
  d = budget and the diff up to its furthest point. Every case is then proven two ways that don't
  rest on that code: **applying the hunks to a gives b** (each unchanged line's key equal to the
  line it stands for, and with no option the bytes themselves), and **the edit count is the
  fewest**: an independent greedy forward pass (the paper's section 3, no divide and conquer)
  finds D, and removed + added must equal it (up to the stop point when the budget stopped it,
  and the whole's D must be over the budget then).
- **Bytes:** a plain loop over the common length; differing runs closer than 16 bytes joined.
- **The patch:** the diff written out as a list of lines, each kept, removed or added; a pair kept
  equal becomes a removed and an added line when only one of the two has a line break, or a BOM.
  The groups and their numbers are counted from that list, never taken from the hunks. Each patch
  is applied here (this file's own reading of the unified format), and `--generated` has Git's own
  `git apply` and, where there is one, GNU `patch` apply every one that says it's exact.

The committed vectors are hand-written cases. `--generated` makes cases at test time (random lines
from a small vocabulary, shuffles, repeats, CRLF and LF mixed, empty values, one side empty, no
last newline, UTF-16 and UTF-32, each side in its own UTF encoding with or without its BOM,
budgets) into a scratch ops folder of the three ops alone and runs
the engine's test runner on it (`--runner`: bm-engine-tests.exe, or bm-engine-tests.cjs with
`--node`), so they're never committed.
"""
import argparse
import concurrent.futures
import importlib.util
import json
import os
import random
import shutil
import struct
import subprocess
import sys

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")
LINES_DIR = os.path.join("text", "diff-lines")
BYTES_DIR = os.path.join("bytes", "diff-ranges")
PATCH_DIR = os.path.join("text", "diff-patch")
BUDGET = 10000
JOIN = 16


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(REPO, "scripts", "bitsmixer", file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


TEXT = load("text_oracle", "text-oracle.py")
WS = {ord(c) for c in TEXT.WS}
FOLD = {ord(k): ord(v) for k, v in TEXT.FOLD.items()}

# unit: (width, the byte of LF's 0A in it, big-endian)
UNITS = {"byte": (1, 0, False), "utf16le": (2, 0, False), "utf16be": (2, 1, True),
         "utf32le": (4, 0, False), "utf32be": (4, 3, True)}
# A side's encoding (encodingA, encodingB: Detect encoding's names, the UTFs here): its unit, and
# the BOM it's read after when it has one
ENCODINGS = {"utf-8": "byte", "utf-16le": "utf16le", "utf-16be": "utf16be",
             "utf-32le": "utf32le", "utf-32be": "utf32be"}
BOMS = {"byte": bytes([0xEF, 0xBB, 0xBF]), "utf16le": bytes([0xFF, 0xFE]),
        "utf16be": bytes([0xFE, 0xFF]), "utf32le": bytes([0xFF, 0xFE, 0, 0]),
        "utf32be": bytes([0, 0, 0xFE, 0xFF])}
CODECS = {"byte": "utf-8", "utf16le": "utf-16-le", "utf16be": "utf-16-be",
          "utf32le": "utf-32-le", "utf32be": "utf-32-be"}


# ---- values --------------------------------------------------------------------------------------

def u64s(*ns):
    return b"".join(struct.pack("<Q", n) for n in ns)


def int_value(n):
    for w in (8, 16, 32, 64):
        if 0 <= n < (1 << w):
            return bytes([0, 0, w & 255, w >> 8]) + n.to_bytes(w // 8, "little")
    raise ValueError(n)


def hexv(b):
    return {"hex": bytes(b).hex()}


# ---- lines and keys ------------------------------------------------------------------------------

def unit_is(u, unit, c):
    w, at, _ = UNITS[unit]
    return len(u) == w and all(u[i] == (c if i == at else 0) for i in range(w))


def split_lines(data, unit):
    """The lines, each with its newline; a last partial unit stays in the last line"""
    w = UNITS[unit][0]
    out, start = [], 0
    end = len(data) - len(data) % w
    for i in range(0, end, w):
        if unit_is(data[i:i + w], unit, 0x0A):
            out.append(data[start:i + w])
            start = i + w
    if start != len(data):
        out.append(data[start:])
    return out


def code_points(b, unit):
    w, _, big = UNITS[unit]
    if w == 1:
        return [ord(c) for c in b.decode("utf-8", "surrogateescape")]
    order = "big" if big else "little"
    units = [int.from_bytes(b[i:i + w], order) for i in range(0, len(b) - len(b) % w, w)]
    out, i = [], 0
    while i < len(units):
        u = units[i]
        i += 1
        if w == 2 and 0xD800 <= u <= 0xDBFF and i < len(units) and 0xDC00 <= units[i] <= 0xDFFF:
            out.append(0x10000 + ((u - 0xD800) << 10) + (units[i] - 0xDC00))
            i += 1
            continue
        out.append(u)
    out += [0xDC00 + x for x in b[len(b) - len(b) % w:]]
    return out


def line_key(line, unit, opts, normalized):
    w = UNITS[unit][0]
    k = bytes(line)
    # The ending: an LF, and a CR before it; a CR with no LF after it is the line's own. It's
    # compared unless line endings are ignored, whatever the other options (they're the content's)
    ending = b""
    if len(k) % w == 0 and len(k) >= w and unit_is(k[-w:], unit, 0x0A):
        ending = k[-w:]
        if len(k) >= 2 * w and unit_is(k[-2 * w:-w], unit, 0x0D):
            ending = k[-2 * w:]
    content = k[:len(k) - len(ending)]
    if not normalized:
        return content if opts.get("ignoreLineEndings") else k
    out = []
    for cp in code_points(content, unit):
        real = cp <= 0x10FFFF
        if opts.get("ignoreWhitespace") and real and cp in WS:
            continue
        if opts.get("ignoreCase") and real:
            cp = FOLD.get(cp, cp)
        out.append(cp)
    if not opts.get("ignoreLineEndings") and ending:
        out += [0x0D, 0x0A] if len(ending) == 2 * w else [0x0A]
    return tuple(out)


# ---- Myers, in linear space (the op's algorithm) -------------------------------------------------

def middle(A, B, r, cap):
    a0, a1, b0, b1 = r
    N, M = a1 - a0, b1 - b0
    max_d = (N + M + 1) // 2
    D = min(max_d, cap + 1)
    off, ln = D + 1, 2 * D + 3
    v1, v2 = [-1] * ln, [-1] * ln
    v1[off + 1] = v2[off + 1] = 0
    delta = N - M
    front = delta % 2 != 0
    k1s = k1e = k2s = k2e = 0
    for d in range(D):
        for k1 in range(-d + k1s, d - k1e + 1, 2):
            o = off + k1
            x1 = v1[o + 1] if (k1 == -d or (k1 != d and v1[o - 1] < v1[o + 1])) else v1[o - 1] + 1
            y1 = x1 - k1
            while x1 < N and y1 < M and A[a0 + x1] == B[b0 + y1]:
                x1 += 1
                y1 += 1
            v1[o] = x1
            if x1 > N:
                k1e += 2
            elif y1 > M:
                k1s += 2
            elif front:
                o2 = off + delta - k1
                if 0 <= o2 < ln and v2[o2] != -1 and x1 >= N - v2[o2]:
                    return "found", x1, y1, 2 * d - 1
        for k2 in range(-d + k2s, d - k2e + 1, 2):
            o = off + k2
            x2 = v2[o + 1] if (k2 == -d or (k2 != d and v2[o - 1] < v2[o + 1])) else v2[o - 1] + 1
            y2 = x2 - k2
            while x2 < N and y2 < M and A[a0 + N - x2 - 1] == B[b0 + M - y2 - 1]:
                x2 += 1
                y2 += 1
            v2[o] = x2
            if x2 > N:
                k2e += 2
            elif y2 > M:
                k2s += 2
            elif not front:
                o1 = off + delta - k2
                if 0 <= o1 < ln and v1[o1] != -1:
                    x1 = v1[o1]
                    if x1 >= N - x2:
                        return "found", x1, off + x1 - o1, 2 * d
    return ("over" if D < max_d else "nocommon"), 0, 0, N + M


def trim(A, B, r):
    a0, a1, b0, b1 = r
    while a0 < a1 and b0 < b1 and A[a0] == B[b0]:
        a0 += 1
        b0 += 1
    while a0 < a1 and b0 < b1 and A[a1 - 1] == B[b1 - 1]:
        a1 -= 1
        b1 -= 1
    return a0, a1, b0, b1


def greedy_reach(A, B, r, budget):
    """The furthest point (x + y largest) of the d-paths at d = budget from the range's start;
    of points as far along, the one nearest the line from the start to the range's end
    (|x*M - y*N| smallest), the first in diagonal order when they're as near"""
    a0, a1, b0, b1 = r
    N, M = a1 - a0, b1 - b0
    off = budget + 1
    v = [-1] * (2 * budget + 3)
    best = (0, 0)
    for d in range(budget + 1):
        reach = None
        for k in range(-d, d + 1, 2):
            if k < -M or k > N:
                continue
            x = -1
            if d == 0:
                x = 0
            else:
                down, right = v[off + k + 1], v[off + k - 1]
                if down >= 0 and down - k <= M:
                    x = down
                if right >= 0 and right + 1 <= N and right + 1 > x:
                    x = right + 1
            if x < 0:
                continue
            y = x - k
            while x < N and y < M and A[a0 + x] == B[b0 + y]:
                x += 1
                y += 1
            v[off + k] = x
            if (
                reach is None
                or x + y > reach[0] + reach[1]
                or (
                    x + y == reach[0] + reach[1]
                    and abs(x * M - y * N) < abs(reach[0] * M - reach[1] * N)
                )
            ):
                reach = (x, y)
        if reach is not None:
            best = reach
    return a0 + best[0], b0 + best[1]


def myers(A, B, budget):
    """The op's hunks [a, an, b, bn], whether it stopped, and where"""
    hunks = []

    def edit(r):
        a0, a1, b0, b1 = r
        if a0 == a1 and b0 == b1:
            return
        if hunks and hunks[-1][0] + hunks[-1][1] == a0 and hunks[-1][2] + hunks[-1][3] == b0:
            hunks[-1][1] += a1 - a0
            hunks[-1][3] += b1 - b0
            return
        hunks.append([a0, a1 - a0, b0, b1 - b0])

    half = (budget + 1) // 2
    stack = []
    stop = None
    r = trim(A, B, (0, len(A), 0, len(B)))
    a0, a1, b0, b1 = r
    if a0 == a1 or b0 == b1:
        if (a1 - a0) + (b1 - b0) > budget:
            stop = greedy_reach(A, B, r, budget)
            stack.append((a0, stop[0], b0, stop[1]))
        else:
            edit(r)
    else:
        s, sx, sy, dist = middle(A, B, r, half)
        if s == "over" or dist > budget:
            stop = greedy_reach(A, B, r, budget)
            stack.append((a0, stop[0], b0, stop[1]))
        elif s == "nocommon":
            edit(r)
        else:
            stack.append((a0 + sx, a1, b0 + sy, b1))
            stack.append((a0, a0 + sx, b0, b0 + sy))
    while stack:
        r = trim(A, B, stack.pop())
        a0, a1, b0, b1 = r
        if a0 == a1 or b0 == b1:
            edit(r)
            continue
        s, sx, sy, _ = middle(A, B, r, half)
        if s != "found":
            edit(r)
            continue
        stack.append((a0 + sx, a1, b0 + sy, b1))
        stack.append((a0, a0 + sx, b0, b0 + sy))
    return hunks, stop


# ---- the proofs that don't rest on the code above ------------------------------------------------

def fewest(A, B, limit=None):
    """D by the paper's greedy forward pass (section 3): the fewest lines removed and added; None
    when it's over `limit`"""
    N, M = len(A), len(B)
    top = N + M if limit is None else min(N + M, limit)
    off = top + 1
    v = [0] * (2 * top + 3)
    for d in range(top + 1):
        for k in range(-d, d + 1, 2):
            if k == -d or (k != d and v[off + k - 1] < v[off + k + 1]):
                x = v[off + k + 1]
            else:
                x = v[off + k - 1] + 1
            y = x - k
            while x < N and y < M and A[x] == B[y]:
                x += 1
                y += 1
            v[off + k] = x
            if x >= N and y >= M:
                return d
    return None


def prove(a_lines, b_lines, ka, kb, hunks, stop, budget, raw):
    """Applying the hunks to a gives b, and their edit count is the fewest"""
    end_a, end_b = (len(ka), len(kb)) if stop is None else stop
    i = j = 0
    made = []
    for a, an, b, bn in hunks:
        assert a - i == b - j and a >= i, "unchanged runs differ in length"
        for t in range(a - i):
            assert ka[i + t] == kb[j + t], "an unchanged line differs"
        made += a_lines[i:a]
        made += b_lines[b:b + bn]
        i, j = a + an, b + bn
    assert end_a - i == end_b - j, "the last unchanged run differs in length"
    for t in range(end_a - i):
        assert ka[i + t] == kb[j + t], "an unchanged line differs"
    made += a_lines[i:end_a]
    if raw:
        assert b"".join(made) == b"".join(b_lines[:end_b]), "applied, a isn't b"
    edits = sum(an + bn for _, an, _, bn in hunks)
    assert edits == fewest(ka[:end_a], kb[:end_b]), "not the fewest"
    if stop is None:
        assert edits <= budget
    else:
        assert edits <= budget
        assert fewest(ka, kb, budget) is None, "stopped within the budget"


def side(data, params, which):
    """A side's unit and the bytes its lines are in: after its encoding's BOM, when it has one"""
    unit = params.get("unit", "byte")
    enc = params.get("encoding" + which, "")
    if not enc:
        return unit, data
    unit = ENCODINGS[enc]
    if data.startswith(BOMS[unit]):
        data = data[len(BOMS[unit]):]
    return unit, data


def diff_lines(a, b, params):
    ua, a = side(a, params, "A")
    ub, b = side(b, params, "B")
    budget = params.get("budget", BUDGET)
    # Keys as code points when the sides can't be compared byte for byte: white space or case
    # ignored, or two different units
    normalized = bool(params.get("ignoreWhitespace") or params.get("ignoreCase") or ua != ub)
    a_lines, b_lines = split_lines(a, ua), split_lines(b, ub)
    ka = [line_key(x, ua, params, normalized) for x in a_lines]
    kb = [line_key(x, ub, params, normalized) for x in b_lines]
    ids = {}
    A = [ids.setdefault(k, len(ids)) for k in ka]
    B = [ids.setdefault(k, len(ids)) for k in kb]
    hunks, stop = myers(A, B, budget)
    raw = ua == ub and not any(
        params.get(o) for o in ("ignoreWhitespace", "ignoreCase", "ignoreLineEndings"))
    prove(a_lines, b_lines, ka, kb, hunks, stop, budget, raw)
    removed = sum(h[1] for h in hunks)
    added = sum(h[3] for h in hunks)
    stopped = stop is not None
    sa, sb = stop if stopped else (len(A), len(B))
    out = {
        "out": hexv(b"".join(u64s(*h) for h in hunks)),
        "summary": hexv(u64s(len(A), len(B), len(hunks), removed, added, int(stopped), sa, sb)),
        "same": hexv(b"\x01" if not hunks and not stopped else b"\x00"),
        # Past the budget, the hunks up to where it stopped
        "changes": hexv(int_value(len(hunks))),
    }
    return out


def diff_bytes(a, b):
    n = min(len(a), len(b))
    ranges, count = [], 0
    for i in range(n):
        if a[i] != b[i]:
            count += 1
            if ranges and i - ranges[-1][1] < JOIN:
                ranges[-1][1] = i + 1
            else:
                ranges.append([i, i + 1])
    # Between two ranges, at least JOIN equal bytes
    for (_, e), (s, _) in zip(ranges, ranges[1:]):
        assert s - e >= JOIN and a[e:s] == b[e:s]
    return {
        "out": hexv(b"".join(u64s(s, e) for s, e in ranges)),
        "summary": hexv(u64s(len(a), len(b), len(ranges), count)),
        "same": hexv(b"\x01" if len(a) == len(b) and not ranges else b"\x00"),
        "changes": hexv(int_value(len(ranges) + (1 if len(a) != len(b) else 0))),
    }


# ---- the patch -----------------------------------------------------------------------------------

NO_NEWLINE = b"\n\\ No newline at end of file\n"


def written_lines(data, enc):
    """A side as the patch writes it, line by line: a UTF-8 one's own bytes, any other as UTF-8
    without its BOM (an error unit a U+FFFD); and whether its first line has a BOM"""
    unit = ENCODINGS[enc] if enc else "byte"
    if unit == "byte":
        # A side whose encoding nobody detected is a text: its BOM is a character like any other
        bom = bool(enc) and data.startswith(BOMS["byte"])
        return split_lines(data, "byte"), bom
    if data.startswith(BOMS[unit]):
        data = data[len(BOMS[unit]):]
    return [x.decode(CODECS[unit], "replace").encode("utf-8") for x in split_lines(data, unit)], False


def unified(a, b, params, names=("A", "B")):
    """The patch from a to b, and the hunks it has; the diff is `diff_lines`' own"""
    found = diff_lines(a, b, params)
    raw = bytes.fromhex(found["out"]["hex"])
    hunks = [struct.unpack_from("<4Q", raw, i) for i in range(0, len(raw), 32)]
    summary = struct.unpack("<8Q", bytes.fromhex(found["summary"]["hex"]))
    assert not summary[5], "stopped: no patch"
    if not hunks:
        return b"", b""
    la, bom_a = written_lines(a, params.get("encodingA", ""))
    lb, bom_b = written_lines(b, params.get("encodingB", ""))
    script, i, j = [], 0, 0
    if (bom_a and len(a) == 3) or (bom_b and len(b) == 3):
        # A BOM alone is a line the line diff never saw: nothing is kept
        script = [("-", x) for x in la] + [("+", x) for x in lb]
        i, j = len(la), len(lb)
        hunks = []
    for ha, han, hb, hbn in hunks + [(len(la), 0, len(lb), 0)] if hunks else []:
        while i < ha:
            x, y = la[i], lb[j]
            broken = x.endswith(b"\n") != y.endswith(b"\n")
            bom = (bom_a and i == 0) != (bom_b and j == 0)
            script += [("-", x), ("+", y)] if broken or bom else [(" ", x)]
            i, j = i + 1, j + 1
        assert (i, j) == (ha, hb)
        script += [("-", x) for x in la[ha:ha + han]] + [("+", x) for x in lb[hb:hb + hbn]]
        i, j = i + han, j + hbn
    # A run of changes: its removed lines, then its added ones
    ordered, run = [], []
    for row in script + [(" ", None)]:
        if row[0] != " ":
            run.append(row)
            continue
        ordered += [r for r in run if r[0] == "-"] + [r for r in run if r[0] == "+"]
        run = []
        if row[1] is not None:
            ordered.append(row)
    changed = [k for k, row in enumerate(ordered) if row[0] != " "]
    shown = sorted({k for c in changed for k in range(max(0, c - 3), min(len(ordered), c + 4))})
    out = [b"--- " + names[0].encode() + b"\n+++ " + names[1].encode() + b"\n"]
    # Lines of a and of b before each row
    before = [(0, 0)]
    for kind, _ in ordered:
        x, y = before[-1]
        before.append((x + (kind != "+"), y + (kind != "-")))

    def numbers(first, count):
        return str(first + 1) if count == 1 else f"{first + (count > 0)},{count}"

    k = 0
    while k < len(shown):
        e = k
        while e + 1 < len(shown) and shown[e + 1] == shown[e] + 1:
            e += 1
        (a0, b0), (a1, b1) = before[shown[k]], before[shown[e] + 1]
        out.append(f"@@ -{numbers(a0, a1 - a0)} +{numbers(b0, b1 - b0)} @@\n".encode())
        for kind, line in ordered[shown[k]:shown[e] + 1]:
            out.append(kind.encode() + line + (b"" if line.endswith(b"\n") else NO_NEWLINE))
        k = e + 1
    # The runs of changes, as the line diff writes its hunks
    kept, k = [], 0
    while k < len(ordered):
        e = k
        while e < len(ordered) and ordered[e][0] != " ":
            e += 1
        if e > k:
            (a0, b0), (a1, b1) = before[k], before[e]
            kept.append(u64s(a0, a1 - a0, b0, b1 - b0))
        k = max(e, k + 1)
    return b"".join(out), b"".join(kept)


def apply_patch(a, patch):
    """`a` with a patch applied, read from the patch's own text"""
    if not patch:
        return a
    lines, rows = split_lines(a, "byte"), split_lines(patch, "byte")
    out, at, k = [], 0, 2
    while k < len(rows):
        assert rows[k].startswith(b"@@ -"), rows[k]
        old, new = rows[k].split(b" ")[1:3]
        start, _, count = old[1:].partition(b",")
        first = int(start) - (count != b"0")
        out += lines[at:first]
        at = first
        k += 1
        while k < len(rows) and not rows[k].startswith(b"@@ -"):
            kind, line = rows[k][:1], rows[k][1:]
            k += 1
            if k < len(rows) and rows[k].startswith(b"\\"):
                line, k = line[:-1], k + 1
            if kind != b"+":
                assert lines[at] == line, "the context isn't a's"
                at += 1
            if kind != b"-":
                out.append(line)
    return b"".join(out + lines[at:])


def patch_case(name, a, b, names=None, gates=None, wired=True, error=None, **params):
    """A case of the patch op: its sides, and the line diff's own answer as it's wired in"""
    own = {k: v for k, v in params.items() if k.startswith("encoding")}
    if names:
        own.update(nameA=names[0], nameB=names[1])
    ins = {"a": value(a), "b": value(b)}
    if wired:
        found = diff_lines(a, b, params)
        ins.update(hunks=found["out"], summary=found["summary"])
    case = {"name": name, "params": own, "in": with_gates(ins, gates or {})}
    if error:
        return {**case, "error": error}
    text, hunks = unified(a, b, params, names or ("A", "B"))
    if text and exact(a, b, params):
        side_a, side_b = as_written(a, params, "A"), as_written(b, params, "B")
        assert apply_patch(side_a, text) == side_b, name
    return {**case, "out": {"out": value(text), "patchHunks": hexv(hunks)}}


def as_written(data, params, which):
    return b"".join(written_lines(data, params.get("encoding" + which, ""))[0])


def exact(a, b, params):
    """Whether the patch gives b byte for byte: nothing is ignored, or what is ignored doesn't
    differ in a pair of lines kept equal but in having a line break"""
    if not any(params.get(o) for o in ("ignoreWhitespace", "ignoreCase", "ignoreLineEndings")):
        return True
    la = written_lines(a, params.get("encodingA", ""))[0]
    lb = written_lines(b, params.get("encodingB", ""))[0]
    bom = BOMS["byte"]
    raw = bytes.fromhex(diff_lines(a, b, params)["out"]["hex"])
    i = j = 0
    for k in list(range(0, len(raw), 32)) + [None]:
        ha, han, hb, hbn = (len(la), 0, len(lb), 0) if k is None else struct.unpack_from("<4Q", raw, k)
        while i < ha and j < hb:
            x, y = la[i], lb[j]
            if x.endswith(b"\n") == y.endswith(b"\n") and x.removeprefix(bom) != y.removeprefix(bom):
                return False
            i, j = i + 1, j + 1
        i, j = ha + han, hb + hbn
    return True


# ---- the committed cases -------------------------------------------------------------------------

def value(b):
    try:
        t = b.decode("utf-8")
        if all(c >= " " or c in "\n\r\t" for c in t):
            return {"text": t}
    except UnicodeDecodeError:
        pass
    return {"hex": b.hex()}


# Auto's gates (textA, textB: the detections' verdicts). A verdict is text when its first byte isn't
# 0; an empty one is not text. The line diff reads nothing when a wired gate isn't text; the byte
# diff reads nothing when one is wired and every wired one is text
def gate_text(v):
    return len(v) > 0 and v[0] != 0


def lines_gated(gates):
    return any(not gate_text(v) for v in gates.values())


def bytes_gated(gates):
    return bool(gates) and all(gate_text(v) for v in gates.values())


def gated_lines_out():
    return {"out": hexv(b""), "summary": hexv(u64s(*[0] * 8)), "same": hexv(bytes(1)),
            "changes": hexv(int_value(0))}


def gated_bytes_out():
    return {"out": hexv(b""), "summary": hexv(u64s(0, 0, 0, 0)), "same": hexv(bytes(1)),
            "changes": hexv(int_value(0))}


def with_gates(ins, gates):
    for k, v in gates.items():
        ins[k] = {"hex": v.hex()}
    return ins


def lines_case(name, a, b, gates=None, **params):
    gates = gates or {}
    out = gated_lines_out() if lines_gated(gates) else diff_lines(a, b, params)
    return {"name": name, "params": params, "in": with_gates({"a": value(a), "b": value(b)}, gates),
            "out": out}


def bytes_case(name, a, b, gates=None):
    gates = gates or {}
    out = gated_bytes_out() if bytes_gated(gates) else diff_bytes(a, b)
    return {"name": name, "params": {}, "in": with_gates({"a": value(a), "b": value(b)}, gates),
            "out": out}


def numbered(n, prefix="line"):
    return "".join(f"{prefix} {i}\n" for i in range(1, n + 1))


JSON_A = '{\n  "name": "BinEye",\n  "version": "4.2.0",\n  "port": 8080,\n  "debug": false,\n  "tags": ["hex", "text"]\n}\n'
JSON_B = '{\n  "name": "BinEye",\n  "version": "4.3.0",\n  "port": 8081,\n  "debug": true,\n  "tags": ["hex", "text"]\n}\n'


def lines_cases():
    t = str.encode
    c = []
    c.append(lines_case("both empty", b"", b""))
    c.append(lines_case("equal", t("a\nb\nc\n"), t("a\nb\nc\n")))
    c.append(lines_case("one line changed in the middle", t("a\nb\nc\n"), t("a\nB\nc\n")))
    c.append(lines_case("a line added at the start", t("b\nc\n"), t("a\nb\nc\n")))
    c.append(lines_case("a line added at the end", t("a\nb\n"), t("a\nb\nc\n")))
    c.append(lines_case("a line removed", t("a\nb\nc\nd\n"), t("a\nc\nd\n")))
    c.append(lines_case("a empty: every line added", b"", t("x\ny\n")))
    c.append(lines_case("b empty: every line removed", t("x\ny\nz\n"), b""))
    c.append(lines_case("no common line", t("a\nb\nc\n"), t("x\ny\n")))
    c.append(lines_case("no last newline: the last line differs", t("a\nb"), t("a\nb\n")))
    c.append(lines_case("no last newline, ignoring line endings: same", t("a\nb"), t("a\nb\n"),
                        ignoreLineEndings=True))
    c.append(lines_case("CRLF against LF: every line differs", t("a\r\nb\r\nc\r\n"), t("a\nb\nc\n")))
    c.append(lines_case("CRLF against LF, ignoring line endings: same", t("a\r\nb\r\nc\r\n"),
                        t("a\nb\nc\n"), ignoreLineEndings=True))
    c.append(lines_case("CRLF against LF, ignoring line endings, one line changed",
                        t("a\r\nb\r\nc\r\n"), t("a\nB\nc\n"), ignoreLineEndings=True))
    c.append(lines_case("a lone CR isn't a newline", t("a\rb\nc\n"), t("a\nb\nc\n")))
    c.append(lines_case("ignoring line endings, a last CR with no LF after it is the line's own",
                        t("a\nb\r"), t("a\nb"), ignoreLineEndings=True))
    c.append(lines_case("ignoring line endings, a last CR LF is an ending",
                        t("a\nb\r\n"), t("a\nb"), ignoreLineEndings=True))
    c.append(lines_case("ignoring line endings, a CR before a CR LF is the line's own",
                        t("a\r\r\nb\n"), t("a\nb\n"), ignoreLineEndings=True))
    c.append(lines_case("white space differs", t("if (x) {\n  y();\n}\n"), t("if(x){\n\ty();\n}\n")))
    c.append(lines_case("white space ignored", t("if (x) {\n  y();\n}\n"), t("if(x){\n\ty();\n}\n"),
                        ignoreWhitespace=True))
    c.append(lines_case("white space ignored, endings compared: CRLF against LF differ",
                        t("a b\r\nc\n"), t("ab\nc\n"), ignoreWhitespace=True))
    c.append(lines_case("white space ignored, endings compared: a lone CR is the line's white space",
                        t("a\rb\nc\n"), t("ab\nc\n"), ignoreWhitespace=True))
    c.append(lines_case("case ignored, endings compared: CRLF against LF differ",
                        t("A\r\nb\n"), t("a\nb\n"), ignoreCase=True))
    c.append(lines_case("white space ignored: U+3000 and NBSP are White_Space",
                        t("a　b\nc d\n"), t("ab\ncd\n"), ignoreWhitespace=True))
    c.append(lines_case("case differs", t("Hello\nWorld\n"), t("hello\nWORLD\n")))
    c.append(lines_case("case ignored", t("Hello\nWorld\n"), t("hello\nWORLD\n"), ignoreCase=True))
    c.append(lines_case("case ignored: simple folding (Σ, ς and σ; ß isn't ss)",
                        t("ΣΑΣ\nstraße\n"), t("σας\nSTRASSE\n"), ignoreCase=True))
    c.append(lines_case("all three ignored", t("A  b\r\nC\n"), t("ab\nc\r\n"), ignoreWhitespace=True,
                        ignoreCase=True, ignoreLineEndings=True))
    c.append(lines_case("invalid UTF-8 kept as its bytes, ignoring case",
                        bytes.fromhex("41ff0a42c30a"), bytes.fromhex("61ff0a62c30a"), ignoreCase=True))
    c.append(lines_case("invalid UTF-8 bytes that differ still differ, ignoring case",
                        bytes.fromhex("41ff0a"), bytes.fromhex("41fe0a"), ignoreCase=True))
    c.append(lines_case("repeated lines: the fewest changes", t("a\nb\na\nb\na\n"), t("b\na\nb\na\nb\n")))
    c.append(lines_case("blank lines and braces", t("{\n\n}\n{\n\n}\n"), t("{\n\n\n}\n{\n}\n")))
    c.append(lines_case("the paper's example (ABCABBA, CBABAC)", t("A\nB\nC\nA\nB\nB\nA\n"),
                        t("C\nB\nA\nB\nA\nC\n")))
    c.append(lines_case("a JSON with three changed values", t(JSON_A), t(JSON_B)))
    c.append(lines_case("UTF-16 LE: 0A 00 at even offsets only", "a\nb\nc\n".encode("utf-16-le"),
                        "a\nB\nc\n".encode("utf-16-le"), unit="utf16le"))
    c.append(lines_case("UTF-16 LE: a 0A byte inside a unit isn't a newline",
                        "ੁ\nx\n".encode("utf-16-le"), "ੁ\ny\n".encode("utf-16-le"),
                        unit="utf16le"))
    c.append(lines_case("UTF-16 BE, ignoring case and line endings",
                        "Ab\r\nc\n".encode("utf-16-be"), "aB\nC\n".encode("utf-16-be"),
                        unit="utf16be", ignoreCase=True, ignoreLineEndings=True))
    c.append(lines_case("UTF-16 LE with a pair and a lone surrogate, ignoring case",
                        "\U0001F600A\n".encode("utf-16-le") + bytes.fromhex("00d80a00"),
                        "\U0001F600a\n".encode("utf-16-le") + bytes.fromhex("00d80a00"),
                        unit="utf16le", ignoreCase=True))
    c.append(lines_case("UTF-16 LE: an odd last byte stays in the last line",
                        "a\nb".encode("utf-16-le") + b"\x01", "a\nb".encode("utf-16-le"),
                        unit="utf16le"))
    c.append(lines_case("UTF-32 LE", "x\ny\n".encode("utf-32-le"), "x\nz\n".encode("utf-32-le"),
                        unit="utf32le"))
    c.append(lines_case("UTF-32 BE, ignoring white space", "x y\n".encode("utf-32-be"),
                        "xy\n".encode("utf-32-be"), unit="utf32be", ignoreWhitespace=True))
    # The budget, small here (the op's default is 10,000)
    many_a = numbered(20)
    many_b = "".join(f"line {i}\n" if i % 3 else f"changed {i}\n" for i in range(1, 21))
    c.append(lines_case("budget 12: 12 changed lines exactly, within it", t(many_a),
                        t(many_b), budget=12))
    c.append(lines_case("budget 11: one over, it stops with the hunks up to there", t(many_a),
                        t(many_b), budget=11))
    c.append(lines_case("budget 3: everything added past it", b"", t(numbered(10)), budget=3))
    c.append(lines_case("budget 4: no common line past it", t(numbered(5, "a")), t(numbered(5, "b")),
                        budget=4))
    c.append(lines_case("budget 1: one line changed is two", t("a\nb\n"), t("a\nc\n"), budget=1))
    big_a = numbered(3000)
    big_b = big_a.replace("line 700\n", "line 700!\n").replace("line 2999\n", "")
    c.append(lines_case("3,000 lines, past the runner's pieces: one changed, one removed",
                        t(big_a), t(big_b)))
    c.append(lines_case("a blank first line, white space ignored: an empty key", t("\nend\n  \n"),
                        t("\nEND\n"), ignoreWhitespace=True, ignoreLineEndings=True))
    one, zero, empty = bytes([1]), bytes([0]), b""
    c.append(lines_case("gates both text: compared", t("a\nb\n"), t("a\nc\n"),
                        gates={"textA": one, "textB": one}))
    c.append(lines_case("gate B empty (not text): reads nothing", t("a\nb\n"), t("a\nc\n"),
                        gates={"textA": one, "textB": empty}))
    c.append(lines_case("gate A false: reads nothing", t("a\n"), t("b\n"), gates={"textA": zero}))
    return c


def bytes_cases():
    c = []
    c.append(bytes_case("both empty", b"", b""))
    c.append(bytes_case("equal", b"abc", b"abc"))
    c.append(bytes_case("one byte differs", b"abcdef", b"abXdef"))
    c.append(bytes_case("15 equal bytes between two differing ones: one range", b"a" * 40,
                        b"a" * 3 + b"X" + b"a" * 15 + b"X" + b"a" * 20))
    c.append(bytes_case("16 equal bytes between two differing ones: two ranges", b"a" * 40,
                        b"a" * 3 + b"X" + b"a" * 16 + b"X" + b"a" * 19))
    c.append(bytes_case("b longer: one more change", b"abc", b"abcdef"))
    c.append(bytes_case("a longer and a byte differs", bytes(range(20)), bytes([0, 9]) + bytes(range(2, 10))))
    c.append(bytes_case("a empty", b"", b"xyz"))
    c.append(bytes_case("every byte differs", bytes(range(100)), bytes(255 - x for x in range(100))))
    c.append(bytes_case("a run across a 64-byte block's edge", bytes(200),
                        bytes(60) + b"\x01" * 8 + bytes(132)))
    c.append(bytes_case("differences in many blocks", bytes(range(256)) * 4,
                        bytes((x ^ (1 if x % 50 == 0 else 0)) for x in range(256)) * 4))
    one, empty = bytes([1]), b""
    c.append(bytes_case("gates both text: reads nothing", b"abc", b"abd",
                        gates={"textA": one, "textB": one}))
    c.append(bytes_case("gate B empty (not text): compared", b"abc", b"abd",
                        gates={"textA": one, "textB": empty}))
    return c


def patch_cases():
    t = str.encode
    bom = BOMS["byte"]
    utf8 = {"encodingA": "utf-8", "encodingB": "utf-8"}
    ends = {"ignoreLineEndings": True}
    c = []
    c.append(patch_case("one line changed", t("a\nb\nc\n"), t("a\nB\nc\n")))
    c.append(patch_case("equal: no text", t("a\nb\n"), t("a\nb\n")))
    c.append(patch_case("both empty: no text", b"", b""))
    c.append(patch_case("a empty: every line added", b"", t("x\ny\n")))
    c.append(patch_case("b empty: every line removed", t("x\ny\nz\n"), b""))
    c.append(patch_case("one line each, no line break in either", t("x"), t("y")))
    c.append(patch_case("names given", t("a\n"), t("b\n"), names=("old name.txt", "Σ.txt")))
    twenty = numbered(20)
    c.append(patch_case("six equal lines between two changes: one group", t(twenty),
                        t(twenty.replace("line 5\n", "5\n").replace("line 12\n", "12\n"))))
    c.append(patch_case("seven equal lines between two changes: two groups", t(twenty),
                        t(twenty.replace("line 5\n", "5\n").replace("line 13\n", "13\n"))))
    c.append(patch_case("a line added at the start and one at the end", t(twenty),
                        t("first\n" + twenty + "last\n")))
    c.append(patch_case("the last line break added", t("a\nb"), t("a\nb\n")))
    c.append(patch_case("the last line break removed", t("a\nb\n"), t("a\nb")))
    c.append(patch_case("no last line break in either: context", t("a\nb"), t("A\nb")))
    c.append(patch_case("line endings ignored, a last line without a break kept equal with one that has it",
                        t("a\nb\nx"), t("A\nb\nx\n"), **ends))
    c.append(patch_case("line endings ignored, a's last line kept equal with one inside b",
                        t("a\nx"), t("A\nx\ny\n"), **ends))
    c.append(patch_case("line endings ignored, b's last line kept equal with one inside a",
                        t("a\nx\ny\nz\n"), t("A\nx"), **ends))
    c.append(patch_case("line endings ignored, CRLF against LF: a's lines are the context",
                        t("a\r\nb\r\nc\r\n"), t("a\nB\nc\n"), **ends))
    c.append(patch_case("a BOM on one side: the first line is changed", bom + t("a\nb\nc\n"),
                        t("a\nb\nC\n"), **utf8))
    c.append(patch_case("a BOM on both sides: the first line is context", bom + t("a\nb\n"),
                        bom + t("a\nB\n"), **utf8))
    c.append(patch_case("a BOM, the first line kept equal with b's second", bom + t("a\nb\n"),
                        t("new\na\nb\n"), **utf8))
    c.append(patch_case("a BOM on b, its first line kept equal with a's second", t("z\nx \n"),
                        bom + t("x \ny\n"), **utf8))
    c.append(patch_case("a BOM alone against lines", bom, t("x\ny\n"), **utf8))
    c.append(patch_case("lines against a BOM alone", t("x"), bom, **utf8))
    c.append(patch_case("only a BOM differs: the Diff says same, no text", bom + t("a\n"), t("a\n"),
                        **utf8))
    c.append(patch_case("a text's BOM is a character", bom + t("a\nb\n"), t("a\nb\n")))
    c.append(patch_case("UTF-16 LE with a BOM against UTF-8: written as UTF-8",
                        BOMS["utf16le"] + "é\nb\n\U0001F600".encode("utf-16-le"), t("é\nB\n\U0001F600"),
                        encodingA="utf-16le", encodingB="utf-8"))
    c.append(patch_case("UTF-16 BE: a 0A byte inside a unit is no line break",
                        "ਁ\na\n".encode("utf-16-be"), "ਁ\nb\n".encode("utf-16-be"),
                        encodingA="utf-16be", encodingB="utf-16be"))
    c.append(patch_case("UTF-16 LE: an odd last byte is a U+FFFD",
                        "a\nb".encode("utf-16-le") + b"\x01", "a\nb".encode("utf-16-le"),
                        encodingA="utf-16le", encodingB="utf-16le"))
    c.append(patch_case("UTF-32, both orders",
                        BOMS["utf32le"] + "x\ny\n".encode("utf-32-le"), "x\nz".encode("utf-32-be"),
                        encodingA="utf-32le", encodingB="utf-32be"))
    c.append(patch_case("invalid UTF-8 stays as its bytes", bytes.fromhex("41ff0a620a"),
                        bytes.fromhex("41ff0a630a"), **utf8))
    big_a = numbered(3000)
    big_b = big_a.replace("line 700\n", "line 700!\n").replace("line 2999\n", "")
    c.append(patch_case("3,000 lines, past the runner's pieces", t(big_a), t(big_b)))
    one, zero, empty = bytes([1]), bytes([0]), b""
    c.append(patch_case("gates both text", t("a\n"), t("b\n"), gates={"textA": one, "textB": one}))
    none = "text.diff.patch.errors.bytes"
    c.append(patch_case("no line diff wired: bytes are compared", t("a\n"), t("b\n"), wired=False,
                        error=none))
    c.append(patch_case("gate A false: bytes are compared", t("a\n"), t("b\n"),
                        gates={"textA": zero}, error=none))
    c.append(patch_case("gate B empty: bytes are compared", t("a\n"), t("b\n"),
                        gates={"textA": one, "textB": empty}, error=none))
    c.append(patch_case("the budget stopped the diff: no patch", t(numbered(5, "a")),
                        t(numbered(5, "b")), budget=4,
                        error={"key": "text.diff.patch.errors.stopped", "values": {"a": "3", "b": "3"}}))
    return c


SOURCE_LINES = ("Made: hand-written cases; every expected value from scripts/bitsmixer/diff-oracle.py "
                "(Python's standard library): its own Myers in linear space, and each case proven by "
                "applying the hunks to a (b again) and by the paper's greedy forward pass (the fewest "
                "changes); the keys' folding and White_Space from the UCD's CaseFolding.txt and "
                "PropList.txt (text-oracle.py). More cases are generated at test time (--generated)")
SOURCE_BYTES = ("Made: hand-written cases; every expected value from scripts/bitsmixer/diff-oracle.py "
                "(Python's standard library): a plain loop over the common length, runs closer than "
                "16 bytes joined")

SOURCE_PATCH = ("Made: hand-written cases; every expected value from scripts/bitsmixer/diff-oracle.py "
                "(Python's standard library): the unified format written from the diff's list of lines, "
                "each exact patch applied to a (b again). Git's `git apply` and GNU patch apply the "
                "generated ones (--generated)")

FILES = {LINES_DIR: (SOURCE_LINES, lines_cases), BYTES_DIR: (SOURCE_BYTES, bytes_cases),
         PATCH_DIR: (SOURCE_PATCH, patch_cases)}


def docs():
    out = {}
    for folder, (source, make) in FILES.items():
        cases = make()
        names = [x["name"] for x in cases]
        assert len(set(names)) == len(names), "duplicate names"
        out[folder] = {"source": source, "made": True, "cases": cases}
    return out


def write_json(path, doc):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
        f.write("\n")


# ---- generated at test time ----------------------------------------------------------------------

WORDS = ["alpha", "beta", "gamma", "delta", "{", "}", "", "  return x;", "end", "Alpha", "BETA",
         "  ", "\tgamma", "é", "Σ", "x y", "x  y"]


def gen_lines(rng, n, crlf=0.0, vocab=None):
    vocab = vocab or WORDS
    out = []
    for _ in range(n):
        w = rng.choice(vocab)
        out.append(w + ("\r\n" if rng.random() < crlf else "\n"))
    return out


def mutate(rng, lines, edits):
    lines = list(lines)
    for _ in range(edits):
        kind = rng.randrange(5)
        if kind == 0 and lines:
            del lines[rng.randrange(len(lines))]
        elif kind == 1:
            lines.insert(rng.randrange(len(lines) + 1), rng.choice(WORDS) + "\n")
        elif kind == 2 and lines:
            lines[rng.randrange(len(lines))] = rng.choice(WORDS) + "!\n"
        elif kind == 3 and len(lines) > 2:
            i = rng.randrange(len(lines) - 1)
            j = rng.randrange(i, min(len(lines), i + 6))
            seg = lines[i:j]
            rng.shuffle(seg)
            lines[i:j] = seg
        elif lines:
            i = rng.randrange(len(lines))
            lines[i:i] = [lines[i]] * rng.randrange(1, 4)
    return lines


def generated_cases(count, seed):
    rng = random.Random(seed)
    lines, byte_cases = [], []
    for n in range(count):
        shape = n % 10
        size = rng.choice([0, 1, 2, 5, 20, 60, 200])
        a = gen_lines(rng, size, crlf=0.3 if shape == 3 else 0.0)
        if shape == 0:
            b = []
        elif shape == 1:
            a, b = [], gen_lines(rng, size)
        elif shape == 2:
            b = list(a)
            rng.shuffle(b)
        elif shape == 3:
            b = [x.replace("\r\n", "\n") for x in a]
        else:
            b = mutate(rng, a, rng.randrange(0, 12))
        params = {}
        if rng.random() < 0.3:
            params["ignoreWhitespace"] = True
        if rng.random() < 0.3:
            params["ignoreCase"] = True
        if shape == 3 or rng.random() < 0.2:
            params["ignoreLineEndings"] = rng.random() < 0.7
        if rng.random() < 0.25:
            params["budget"] = rng.randrange(1, 30)
        ta, tb = "".join(a), "".join(b)
        if shape == 5 and ta.endswith("\n"):
            ta = ta[:-1]
        unit = "byte"
        if shape == 6:
            unit = rng.choice(["utf16le", "utf16be", "utf32le", "utf32be"])
        if shape == 7:
            # Each side in its own encoding (Detect encoding's), with or without its BOM
            sides = []
            for which, text in (("A", ta), ("B", tb)):
                enc = rng.choice(sorted(ENCODINGS))
                params["encoding" + which] = enc
                u = ENCODINGS[enc]
                sides.append((BOMS[u] if rng.random() < 0.5 else b"") + text.encode(CODECS[u]))
            ba, bb = sides
        elif unit == "byte":
            ba, bb = ta.encode("utf-8"), tb.encode("utf-8")
        else:
            codec = {"utf16le": "utf-16-le", "utf16be": "utf-16-be", "utf32le": "utf-32-le",
                     "utf32be": "utf-32-be"}[unit]
            ba, bb = ta.encode(codec), tb.encode(codec)
            params["unit"] = unit
        lines.append({"name": f"generated {n} (shape {shape}, seed {seed})", "params": params,
                      "in": {"a": {"hex": ba.hex()}, "b": {"hex": bb.hex()}},
                      "out": diff_lines(ba, bb, params)})
        # Bytes: a random value and a copy with a few planted changes, maybe cut or grown
        ra = bytes(rng.randrange(256) for _ in range(rng.choice([0, 1, 15, 16, 17, 100, 3000])))
        rb = bytearray(ra)
        for _ in range(rng.randrange(0, 6)):
            if rb:
                i = rng.randrange(len(rb))
                rb[i] ^= rng.randrange(1, 256)
        if rng.random() < 0.3:
            rb += bytes(rng.randrange(256) for _ in range(rng.randrange(1, 40)))
        elif rng.random() < 0.2 and rb:
            del rb[rng.randrange(len(rb)):]
        byte_cases.append({"name": f"generated {n} (seed {seed})", "params": {},
                           "in": {"a": {"hex": ra.hex()}, "b": {"hex": bytes(rb).hex()}},
                           "out": diff_bytes(ra, bytes(rb))})
    return lines, byte_cases


def generated_patches(count, seed):
    """Cases of the patch op: line ends, no last line break, BOMs, an empty side, a side in UTF-16 or
    UTF-32; and for `git apply`, each that's exact: a, the patch, b"""
    rng = random.Random(seed + 1)
    cases, files, stops, sames = [], [], 0, 0
    while len(cases) < count:
        n = len(cases)
        lines = gen_lines(rng, rng.choice([0, 1, 2, 5, 20, 60, 200]), crlf=rng.choice([0, 0, 0.3, 1]))
        other = mutate(rng, lines, rng.randrange(1, 12))
        if n % 8 == 0:
            other = gen_lines(rng, rng.randrange(1, 9))
            lines = []
        elif n % 8 == 1:
            lines, other = lines or ["x\n"], []
        ta, tb = "".join(lines), "".join(other)
        params = {}
        sides = []
        for which, text in (("A", ta), ("B", tb)):
            if rng.random() < 0.4:
                text = text[:-2] if text.endswith("\r\n") else text[:-1]
            enc = rng.choice(["", "utf-8", "utf-8", "utf-8", "utf-16le", "utf-16be", "utf-32le",
                              "utf-32be"])
            u = ENCODINGS[enc] if enc else "byte"
            if enc:
                params["encoding" + which] = enc
            sides.append((BOMS[u] if enc and rng.random() < 0.5 else b"") + text.encode(CODECS[u]))
        if rng.random() < 0.3:
            params["ignoreLineEndings"] = True
        if rng.random() < 0.1:
            params["ignoreWhitespace"] = True
        a, b = sides
        case = patch_case(f"generated {n} (seed {seed})", a, b, **params)
        cases.append(case)
        text, _ = unified(a, b, params)
        if not text:
            sames += 1
        elif exact(a, b, params):
            files.append((case["name"], as_written(a, params, "A"), text, as_written(b, params, "B")))
    print(f"{len(cases)} patch cases generated: {len(files)} exact ones to apply, {sames} with no text")
    return cases, files


def outside(folder, files):
    """Each patch applied by Git's `git apply` and by GNU patch, in folders of their own"""
    work = os.path.join(os.path.abspath(folder), "apply")
    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work)
    # Not a repository above the scratch folder, and no setting of the user's
    env = {**os.environ, "GIT_CEILING_DIRECTORIES": work, "GIT_CONFIG_GLOBAL": os.devnull,
           "GIT_CONFIG_NOSYSTEM": "1"}
    tools = {"git": ["git", "-c", "core.autocrlf=false", "apply", "-p0", "p.diff"]}
    if shutil.which("patch"):
        tools["patch"] = ["patch", "--binary", "-s", "A", "p.diff"]

    def one(job):
        tool, (k, (name, a, text, b)) = job
        at = os.path.join(work, f"{tool}{k}")
        os.makedirs(at)
        # `git apply` looks for the file by the patch's second name
        target = "B" if tool == "git" else "A"
        for file, data in ((target, a), ("p.diff", text)):
            with open(os.path.join(at, file), "wb") as f:
                f.write(data)
        r = subprocess.run(tools[tool], cwd=at, env=env, capture_output=True, timeout=60)
        # A file the patch leaves empty may be removed
        made = b""
        if os.path.exists(os.path.join(at, target)):
            with open(os.path.join(at, target), "rb") as f:
                made = f.read()
        ok = r.returncode == 0 and made == b
        return tool, ok, name, (r.stdout + r.stderr).decode("utf-8", "replace")

    failed = 0
    done = dict.fromkeys(tools, 0)
    jobs = [(tool, x) for tool in tools for x in enumerate(files)]
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        for tool, ok, name, said in pool.map(one, jobs):
            done[tool] += ok
            if not ok:
                failed += 1
                if failed <= 10:
                    print(f"{tool}: {name} doesn't give b: {said.strip()}")
    print("applied, b byte for byte: " +
          ", ".join(f"{tool} {n} of {len(files)}" for tool, n in done.items()))
    return 1 if failed else 0


def run_generated(folder, runner, node, count, seed):
    ops = os.path.join(os.path.abspath(folder), "ops")
    if os.path.exists(ops):
        shutil.rmtree(ops)
    for f in ("engine.texts.en.json", "shared-params.json", "op.schema.json"):
        if os.path.exists(os.path.join(OPS, f)):
            os.makedirs(ops, exist_ok=True)
            shutil.copy(os.path.join(OPS, f), os.path.join(ops, f))
    lines, byte_cases = generated_cases(count, seed)
    patches, files = generated_patches(count, seed)
    status = outside(folder, files)
    for rel, cases in ((LINES_DIR, lines), (BYTES_DIR, byte_cases), (PATCH_DIR, patches)):
        dst = os.path.join(ops, rel)
        os.makedirs(os.path.join(dst, "vectors"), exist_ok=True)
        for f in ("op.json", "texts.en.json"):
            shutil.copy(os.path.join(OPS, rel, f), os.path.join(dst, f))
        write_json(os.path.join(dst, "vectors", "generated.json"),
                   {"source": "Generated at test time by diff-oracle.py", "made": True,
                    "cases": cases})
    print(f"{len(lines)} line cases and {len(byte_cases)} byte cases generated (seed {seed}), "
          "each proven by applying it and by the greedy pass")
    cmd = [runner] if not runner.endswith((".js", ".cjs")) else [node or "node", runner]
    # Each op folder's vectors alone (the runner's items), with the generic checks on every case
    for rel in (LINES_DIR, BYTES_DIR, PATCH_DIR):
        item = "op/" + rel.replace(os.sep, "/")
        full = cmd + ["--ops", ops.replace(os.sep, "/"), "--vectors", "--item", item]
        print("$", " ".join(full), flush=True)
        r = subprocess.run(full, timeout=900)
        status = status or r.returncode
    return status


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--generated")
    p.add_argument("--runner")
    p.add_argument("--node")
    p.add_argument("--count", type=int, default=400)
    p.add_argument("--seed", type=int, default=206)
    args = p.parse_args()
    if args.generated:
        if not args.runner:
            p.error("--generated needs --runner")
        return run_generated(args.generated, args.runner, args.node, args.count, args.seed)
    problems = total = 0
    for folder, doc in docs().items():
        path = os.path.join(OPS, folder, "vectors", "made.json")
        total += len(doc["cases"])
        if args.write:
            write_json(path, doc)
            print("wrote", os.path.relpath(path, REPO), len(doc["cases"]), "cases")
            continue
        try:
            with open(path, encoding="utf-8") as f:
                have = json.load(f)
        except FileNotFoundError:
            have = None
        if have != doc:
            print("differs:", os.path.relpath(path, REPO))
            problems += 1
    print(f"{total} cases, each proven by applying it and by the greedy pass; {problems} problems")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
