#!/usr/bin/env python3
"""The text ops' made cases, from Python's standard library only.

    python -I scripts/bitsmixer/text-oracle.py            # checks the vectors files below
    python -I scripts/bitsmixer/text-oracle.py --write    # writes them

Trim, Pad text, Replace and Contains text (ENGINE.md, "The text ops"), and Line ends. Every
expected text comes from Python's own str operations, with the two sets the engine reads from the UCD read here from the same files
(src-shared/unicode/ucd), by this script's own parser:

- **Trim:** str.strip(), lstrip() and rstrip() with the characters given, or with Unicode's
  White_Space set (PropList.txt). Python's own default strip() isn't White_Space (it takes U+001C
  to U+001F, which White_Space doesn't), so it's never used without its characters;
- **Pad text:** str.rjust() (the fill at the start) and str.ljust() (at the end) for a fill of
  one character; for a longer fill, the fill repeated and cut at the length, this script's own;
- **Replace:** str.replace(find, with) for all, str.replace(find, with, 1) for the first; Ignore
  case is this script's own search over code points folded by CaseFolding.txt's C and S rows
  (Python's casefold() is the full folding, where ß is ss: the op's is the simple one);
- **Contains text**: `find in t`, str.startswith() and str.endswith(); Ignore case on
  both sides folded by the same simple folding;
- **Line ends** (ENGINE.md, "Line ends"): re.sub() over the bytes with \\r\\n|\\r|\\n (CRLF first,
  so it's one line end), and Found's counts by re.findall() checked against bytes.count().

Characters are code points, as in Python's str. Each op gets groups of three or more cases with
the same parameters, so the lifting rule's check (lift_tests.cpp) makes lists of them.
"""
import json
import os
import re
import sys

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
UCD = os.path.join(REPO, "src-shared", "unicode", "ucd")
OPS = os.path.join(REPO, "src-shared", "ops", "text")


def ucd_lines(name):
    with open(os.path.join(UCD, name), encoding="utf-8") as f:
        for line in f:
            line = line.split("#", 1)[0].strip()
            if line:
                yield [x.strip() for x in line.split(";")]


def white_space():
    out = []
    for f in ucd_lines("PropList.txt"):
        if f[1] == "White_Space":
            a, _, b = f[0].partition("..")
            for c in range(int(a, 16), int(b or a, 16) + 1):
                out.append(chr(c))
    return "".join(out)


def simple_fold():
    m = {}
    for f in ucd_lines("CaseFolding.txt"):
        if f[1] in ("C", "S"):
            m[chr(int(f[0], 16))] = chr(int(f[2], 16))
    return m


WS = white_space()
FOLD = simple_fold()


def val(s):
    if isinstance(s, bytes):
        try:
            t = s.decode("utf-8")
        except UnicodeDecodeError:
            return {"hex": s.hex()}
        s = t
    if all(c.isprintable() or c == " " for c in s):
        return {"text": s}
    return {"hex": s.encode("utf-8").hex()}


def case(name, params, text, out=None, error=None):
    c = {"name": name, "params": params, "in": {"in": val(text)}}
    if error is not None:
        c["error"] = error
    else:
        c["out"] = {"out": val(out)}
    return c


# ---- Trim -----------------------------------------------------------------------------------------

TRIM_TEXTS = [
    ("ASCII spaces", "  hello world  "),
    ("tabs and line breaks", "\t\r\n hello\n\t"),
    ("no-break and wide spaces", " 　 κείμενο  "),
    ("multi-byte at both edges", " \U0001F600 ok \U0001F600 "),
    ("nothing to trim", "édition"),
    ("white space only", " \t 　 "),
    ("empty", ""),
    ("U+001C..U+001F aren't White_Space", "\x1c\x1d word \x1e\x1f"),
    ("a comment's space after //", " TODO: check the limits"),
    ("NEL and the line separators", "\u0085 line \u0085"),
]


def trim_cases():
    cases = []
    for where in ("both", "start", "end"):
        for name, t in TRIM_TEXTS:
            f = {"both": t.strip, "start": t.lstrip, "end": t.rstrip}[where]
            cases.append(case("white space, %s: %s" % (where, name), {"where": where}, t, f(WS)))
    chars_cases = [
        ("dashes and underscores", "-_- title _--", "-_ "),
        ("zeros", "000120300", "0"),
        ("multi-byte characters", "«»«quoted»»", "«»"),
        ("emoji", "\U0001F600\U0001F600x\U0001F600", "\U0001F600"),
        ("nothing listed matches", "abc", "xyz"),
        ("everything goes", "aaa", "a"),
        ("empty text", "", "ab"),
        ("no characters: nothing trimmed", "  x  ", ""),
    ]
    for where in ("both", "start", "end"):
        for name, t, chars in chars_cases:
            f = {"both": t.strip, "start": t.lstrip, "end": t.rstrip}[where]
            out = f(chars) if chars else t
            cases.append(case("these characters, %s: %s" % (where, name),
                              {"where": where, "what": "these", "characters": chars}, t, out))
    # A byte that isn't UTF-8: never trimmed, nor anything past it (made by hand: Python's str
    # can't hold it)
    cases.append(case("a byte that isn't UTF-8 stops the trim", {}, b" \xff x \xfe ", b"\xff x \xfe"))
    return cases


# ---- Pad text -------------------------------------------------------------------------------------

def pad(t, n, side, fill):
    k = n - len(t)
    if k <= 0:
        return t
    if len(fill) == 1:
        return t.rjust(n, fill) if side == "start" else t.ljust(n, fill)
    f = (fill * (k // len(fill) + 1))[:k]
    return f + t if side == "start" else t + f


PAD_TEXTS = [
    ("ASCII", "42"),
    ("multi-byte", "Ωμέγα"),
    ("an emoji is a code point", "\U0001F600"),
    ("combining marks count apart", "é"),
    ("empty", ""),
    ("already that long", "12345678"),
    ("longer: never cut", "1234567890"),
]


def pad_cases():
    cases = []
    for side in ("start", "end"):
        for fill in (" ", "0", "·", "ab", "\U0001F600-"):
            for name, t in PAD_TEXTS:
                cases.append(case("to 8 at the %s with %r: %s" % (side, fill, name),
                                  {"length": 8, "side": side, "fill": fill}, t, pad(t, 8, side, fill)))
    cases.append(case("length 0: unchanged", {"length": 0}, "abc", "abc"))
    cases.append(case("to 3 with a fill longer than that", {"length": 3, "fill": "wxyz"}, "", "wxy"))
    cases.append(case("an empty fill is refused", {"fill": ""}, "abc",
                      error={"key": "text.pad.pad.errors.fillEmpty"}))
    return cases


# ---- Replace --------------------------------------------------------------------------------------

def fold_search(t, find, repl, first):
    """Python's own search for find in t, code points compared through the simple folding"""
    ft = [FOLD.get(c, c) for c in t]
    ff = [FOLD.get(c, c) for c in find]
    out, i, m = [], 0, len(ff)
    done = False
    while i < len(t):
        if not done and ft[i:i + m] == ff:
            out.append(repl)
            i += m
            if first:
                done = True
            continue
        out.append(t[i])
        i += 1
    return "".join(out)


REPLACE_TEXTS = [
    ("ASCII", "the cat sat on the mat, the end"),
    ("multi-byte", "Καλημέρα κόσμε, καλημέρα"),
    ("emoji", "\U0001F600 and \U0001F600 again"),
    ("no match", "nothing here"),
    ("empty", ""),
    ("at both ends", "thethe and the"),
]


def replace_cases():
    cases = []
    finds = [("the", "THE"), ("καλημέρα", "γεια"), ("\U0001F600", "\U0001F601"), ("e", "")]
    for which in ("all", "first"):
        for find, repl in finds:
            for name, t in REPLACE_TEXTS:
                out = t.replace(find, repl) if which == "all" else t.replace(find, repl, 1)
                cases.append(case("%s %r with %r: %s" % (which, find, repl, name),
                                  {"find": find, "with": repl, "which": which}, t, out))
    # Overlaps: never; left to right
    for t in ("aaa", "aaaa", "abababa"):
        for find in ("aa", "aba"):
            cases.append(case("all %r in %r: no overlaps" % (find, t), {"find": find, "with": "<>"}, t,
                              t.replace(find, "<>")))
    # Ignore case: the simple folding
    ic = [
        ("Kelvin sign and k", "K k K", "k", "x"),
        ("Greek final and medial sigma", "ΟΔΟΣ οδος οδοσ", "οδοσ", "road"),
        ("ß isn't SS (simple folding)", "Straße STRASSE", "STRASSE", "street"),
        ("Cyrillic", "Привет ПРИВЕТ привет", "привет", "hi"),
        ("ASCII mixed", "The THE the tHe", "the", "a"),
    ]
    for which in ("all", "first"):
        for name, t, find, repl in ic:
            cases.append(case("ignore case, %s: %s" % (which, name),
                              {"find": find, "with": repl, "which": which, "ignoreCase": True}, t,
                              fold_search(t, find, repl, which == "first")))
    cases.append(case("an empty Find is refused", {"find": "", "with": "x"}, "abc",
                      error={"key": "text.replace.literal.errors.findEmpty"}))
    return cases


# ---- Contains text --------------------------------------------------------------------------------

CONTAINS_TEXTS = [
    ("an error line", "2026-11-23 ERROR: disk full"),
    ("a warning line", "2026-11-23 warning: almost full"),
    ("Greek", "Καλημέρα κόσμε"),
    ("emoji at both ends", "😀 ok 😀"),
    ("empty", ""),
    ("shorter than Find", "er"),
]


def folded(t):
    return "".join(FOLD.get(c, c) for c in t)


def contains(t, find, where, ignore):
    if ignore:
        t, find = folded(t), folded(find)
    if where == "start":
        return t.startswith(find)
    if where == "end":
        return t.endswith(find)
    return find in t


def contains_cases():
    cases = []
    finds = ["error", "ERROR", "2026", "full", "κόσμε", "😀", "Καλημέρα κόσμε!"]
    for where in ("anywhere", "start", "end"):
        for ignore in (False, True):
            for find in finds:
                for name, t in CONTAINS_TEXTS:
                    params = {"find": find, "where": where}
                    if ignore:
                        params["ignoreCase"] = True
                    hit = contains(t, find, where, ignore)
                    cases.append({"name": "%s%s %r: %s" % (where, ", ignore case" if ignore else "", find, name),
                                  "params": params, "in": {"in": val(t)},
                                  "out": {"out": {"hex": "01" if hit else "00"}}})
    # The simple folding: K, k and the Kelvin sign; final and medial sigma; ß isn't SS
    ic = [("Kelvin sign", "273 K", "k", "end"), ("sigma", "ΟΔΟΣ", "οδοσ", "anywhere"),
          ("ß isn't SS", "STRASSE", "straße", "anywhere"), ("Cyrillic", "ПРИВЕТ мир", "привет", "start")]
    for name, t, find, where in ic:
        cases.append({"name": "ignore case, %s" % name,
                      "params": {"find": find, "where": where, "ignoreCase": True}, "in": {"in": val(t)},
                      "out": {"out": {"hex": "01" if contains(t, find, where, True) else "00"}}})
    # KMP's fall back: a partial match that restarts inside itself
    for t in ("aabaabaaab", "abababc", "aaaa"):
        for find in ("aabaaab", "ababc", "aaa"):
            cases.append({"name": "anywhere %r in %r" % (find, t), "params": {"find": find},
                          "in": {"in": val(t)}, "out": {"out": {"hex": "01" if find in t else "00"}}})
    # Past the runner's pieces and the store's 4 KiB chunks: a match across 4,096 bytes, at the end
    big = "." * 4094 + "error" + "." * 4000 + "end"
    for find, where in (("error", "anywhere"), ("end", "end"), ("....", "start"), ("rror", "end")):
        cases.append({"name": "8 KB: %r %s" % (find, where), "params": {"find": find, "where": where},
                      "in": {"in": val(big)},
                      "out": {"out": {"hex": "01" if contains(big, find, where, False) else "00"}}})
    # A byte that isn't UTF-8 matches only itself (made by hand: Python's str can't hold one)
    cases.append({"name": "a byte that isn't UTF-8 at the end", "params": {"find": "b", "where": "end"},
                  "in": {"in": {"hex": "61ff62"}}, "out": {"out": {"hex": "01"}}})
    cases.append({"name": "a byte that isn't UTF-8 before the end", "params": {"find": "ab", "where": "end"},
                  "in": {"in": {"hex": "61ff62"}}, "out": {"out": {"hex": "00"}}})
    cases.append({"name": "an empty Find is refused", "params": {"find": ""}, "in": {"in": val("abc")},
                  "error": {"key": "text.test.contains.errors.findEmpty"}})
    return cases


# ---- Find bytes -----------------------------------------------------------------------------------

def find_all(data, pat, overlapping):
    """Python's bytes.find in a loop: each match's start"""
    out, at = [], data.find(pat)
    while at >= 0:
        out.append(at)
        at = data.find(pat, at + (1 if overlapping else len(pat)))
    return out


def int_value(n):
    for w in (8, 16, 32, 64):
        if 0 <= n < (1 << w):
            return bytes([0, 0, w & 255, w >> 8]) + n.to_bytes(w // 8, "little")
    raise ValueError(n)


def find_bytes_cases():
    zipish = (b"PK\x03\x04" + b"\x14\x00" + b"a.txt" + b"hello" + b"PK\x03\x04" + b"\x14\x00b.txt" +
              b"world" + b"PK\x01\x02central" + b"PK\x05\x06end")
    # A run of 8,200 bytes with the pattern across 4,096 (the runner's 4 KiB chunks) and at the end
    big = bytearray(b"." * 8200)
    for at in (4094, 8196):
        big[at:at + 4] = b"PK\x03\x04"
    texts = [
        ("a ZIP-like file", zipish),
        ("across a 4 KiB chunk and at the end", bytes(big)),
        ("at the very start and end", b"PK\x03\x04...PK\x03\x04"),
        ("none", b"no signature here"),
        ("empty", b""),
        ("across the first pieces (1 and 7 bytes)", b"xPK\x03\x04yPK\x03\x04"),
    ]
    cases = []
    pats = [("PK 03 04", b"PK\x03\x04"), ("aa", b"aa"), ("one byte 00", b"\x00")]
    more = [("aa runs", b"aaaa aaa aa a"), ("zeros", b"\x00\x00\x00\x01\x00"), ("UTF-8 text", "Ωμέγα Ω".encode("utf-8"))]
    for ov in (False, True):
        for pname, pat in pats:
            for name, data in texts + more:
                offs = find_all(data, pat, ov)
                cases.append({"name": "%s in %s%s" % (pname, name, ", overlapping" if ov else ""),
                              "params": {"pattern": {"hex": pat.hex()}, "overlapping": ov},
                              "in": {"in": {"hex": data.hex()}},
                              "out": {"offsets": {"list": {"type": "number", "items": [{"int": str(o)} for o in offs]}},
                                      "count": {"hex": int_value(len(offs)).hex()}}})
    om = "Ωμ".encode("utf-8")
    cases.append({"name": "a pattern typed as text (its UTF-8 bytes)", "params": {"pattern": {"text": "Ωμ"}},
                  "in": {"in": {"hex": ("ΩμΩ Ωμ").encode("utf-8").hex()}},
                  "out": {"offsets": {"list": {"type": "number", "items": [{"int": str(o)} for o in find_all("ΩμΩ Ωμ".encode("utf-8"), om, False)]}}}})
    cases.append({"name": "an empty pattern is refused", "params": {"pattern": {"hex": ""}},
                  "in": {"in": {"hex": "00"}}, "error": {"key": "bytes.find.find.errors.patternEmpty"}})
    cases.append({"name": "Most matches: past it", "params": {"pattern": {"hex": "61"}, "maxMatches": 2},
                  "in": {"in": {"hex": "616161"}},
                  "error": {"key": "bytes.find.find.errors.limitMatches", "values": {"limit": "2"}}})
    return cases


# ---- Line ends ------------------------------------------------------------------------------------

LINE_END = re.compile(rb"\r\n|\r|\n")
LINE_END_BYTES = {"lf": b"\n", "crlf": b"\r\n", "cr": b"\r"}


def line_ends_found(data):
    """The counts by re.findall (CRLF first, so it's one line end), checked against bytes.count"""
    ends = LINE_END.findall(data)
    crlf, lf, cr = ends.count(b"\r\n"), ends.count(b"\n"), ends.count(b"\r")
    assert crlf == data.count(b"\r\n")
    assert lf == data.count(b"\n") - crlf and cr == data.count(b"\r") - crlf
    kinds = [k for k, n in (("crlf", crlf), ("lf", lf), ("cr", cr)) if n]
    kind = "none" if not kinds else "mixed" if len(kinds) > 1 else kinds[0]
    return {"tree": {"object": [["crlf", {"number": str(crlf)}], ["lf", {"number": str(lf)}],
                                ["cr", {"number": str(cr)}], ["kind", kind]]}}


def big_text(size, cuts):
    """`size` bytes of words, with the line ends given placed so they cross `cuts` (offsets)"""
    out = bytearray()
    words = b"the quick brown fox jumps over the lazy dog "
    while len(out) < size:
        out += words
    del out[size:]
    for at, end in cuts:
        out[at:at + len(end)] = end
    return bytes(out)


LINE_END_TEXTS = [
    ("no line end", b"one line, no end"),
    ("empty", b""),
    ("LF", b"one\ntwo\nthree\n"),
    ("CRLF", b"one\r\ntwo\r\nthree\r\n"),
    ("CR", b"one\rtwo\rthree\r"),
    ("mixed", b"one\r\ntwo\nthree\rfour"),
    ("a CR at the very end", b"one\r\ntwo\r"),
    ("CRLFCRLF", b"\r\n\r\n"),
    ("LFCR: an LF, then a lone CR", b"a\n\rb"),
    ("CRCRLF: a lone CR, then CRLF", b"a\r\r\nb"),
    ("line ends only, no text", b"\n\r\n\r"),
    ("UTF-8 around the line ends", "κείμενο\r\n😀\nend".encode("utf-8")),
    ("a byte that isn't UTF-8 kept", b"\xff\r\n\xfe\r"),
    # Past the store's 4 KiB chunks, which are the op's blocks too: a CRLF split by one, and a
    # lone CR as a block's last byte
    ("8,200 bytes: a CRLF across 4,096",
     big_text(8200, [(100, b"\r\n"), (4000, b"\r"), (4095, b"\r\n"), (8199, b"\n")])),
    ("8,200 bytes: a lone CR as 4 KiB's last byte",
     big_text(8200, [(4095, b"\r"), (8000, b"\n"), (8199, b"\r")])),
]


def line_ends_cases():
    cases = []
    for to in ("keep", "lf", "crlf", "cr"):
        for name, data in LINE_END_TEXTS:
            out = data if to == "keep" else LINE_END.sub(LINE_END_BYTES[to], data)
            cases.append({"name": "to %s: %s" % (to, name), "params": {"to": to},
                          "in": {"in": val(data)},
                          "out": {"text": val(out), "found": line_ends_found(data)}})
    # The default, with no parameter given, is LF
    data = b"a\r\nb\rc\n"
    cases.append({"name": "the default is LF", "params": {}, "in": {"in": val(data)},
                  "out": {"text": val(b"a\nb\nc\n"), "found": line_ends_found(data)}})
    return cases


FILES = {
    os.path.join(REPO, "src-shared", "ops", "bytes", "find", "vectors", "made.json"): find_bytes_cases,
    os.path.join(OPS, "trim", "vectors", "made.json"): trim_cases,
    os.path.join(OPS, "pad", "vectors", "made.json"): pad_cases,
    os.path.join(OPS, "replace", "vectors", "made.json"): replace_cases,
    os.path.join(OPS, "contains", "vectors", "made.json"): contains_cases,
    os.path.join(OPS, "line-ends", "vectors", "made.json"): line_ends_cases,
}
SOURCES = {
    line_ends_cases: ("Made for task 218; every expected value is from Python's re and bytes "
                      "(scripts/bitsmixer/text-oracle.py: re.sub and re.findall over \\r\\n|\\r|\\n, "
                      "the counts checked against bytes.count)"),
    contains_cases: ("Made for task 133; every expected value is from Python's str operations "
                     "(scripts/bitsmixer/text-oracle.py: in, startswith, endswith; Ignore case by "
                     "CaseFolding.txt's simple folding)"),
}
SOURCE = ("Made for task 132; every expected value is from Python's str operations "
          "(scripts/bitsmixer/text-oracle.py: strip, lstrip, rstrip with the UCD's White_Space, "
          "rjust, ljust, replace; Ignore case by CaseFolding.txt's simple folding; Find bytes by "
          "bytes.find in a loop)")


def main():
    write = "--write" in sys.argv
    problems = 0
    for path, make in FILES.items():
        doc = {"source": SOURCES.get(make, SOURCE), "made": True, "cases": make()}
        names = [c["name"] for c in doc["cases"]]
        assert len(names) == len(set(names)), "duplicate case names in " + path
        if write:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="") as f:
                json.dump(doc, f, ensure_ascii=False, indent=2)
                f.write("\n")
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
        else:
            print("ok", os.path.relpath(path, REPO), len(doc["cases"]), "cases")
    print("%d problems" % problems)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
