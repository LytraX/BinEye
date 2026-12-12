#!/usr/bin/env python3
"""The regex ops' vectors, from Python's standard library only.

    python -I scripts/bitsmixer/regex-oracle.py            # checks the files below
    python -I scripts/bitsmixer/regex-oracle.py --write    # writes them

Python's re is the oracle for the patterns both it and RE2 read the same way. Where they differ,
the vectors avoid it or pin it:

- **\\d, \\w, \\s, \\b:** RE2's are ASCII. Python's are Unicode on a str pattern, so every pattern is
  compiled here with re.ASCII. That also makes re's IGNORECASE ASCII-only, so the Ignore case cases
  (non-ASCII letters) use no \\d, \\w, \\s or \\b and are compiled without re.ASCII. RE2's \\s has no
  \\v; no text holds a \\v.
- **$:** Python's (without MULTILINE) also matches before a final \\n; RE2's only at the end. No
  text a $ pattern runs on ends with \\n.
- **Case folding:** RE2 folds by Unicode's simple case folding orbits (k K and the Kelvin sign;
  σ ς Σ); Python's IGNORECASE by lower() and its own extra pairs. The Ignore case cases are ones
  both agree on (checked when this script runs: it compares re's matches with the expectation it
  writes, and the engine's runner compares RE2's).
- **Unicode classes:** re has no \\p{...}: none here (the templates' vectors pin RE2's).
- **Named groups:** (?P<name>...), which both read.
- **The empty matches:** the regex ops' rule is JavaScript's and Python's 3.7+ (finditer, sub,
  split): x* in "abxd" gives "", "", "x", "", "". Python is the oracle for it.
- **Replace's template:** $1, ${name}, $0, $$ are turned into re.sub's \\g<1>, \\g<name>, \\g<0>
  and a literal $, so re.sub is the oracle.
- **Split:** re.split, with patterns that have no capturing group (re.split would put the groups
  in the result); Most items N is maxsplit N - 1.

Refusals are made by hand (re has backreferences and lookaround; RE2 refuses them): their key and
the character they point at.

**Bytes:** the ops take bytes too, each byte a character (RE2's Latin-1 mode). The
oracle is re on a bytes pattern: the pattern's characters (U+0000 to U+00FF) as those bytes
(latin-1), the texts bytes. re's bytes patterns are ASCII for \d, \w, \s, \b and IGNORECASE,
as the ops are on bytes. Every text case says its input is text ("types"), since the ports take
bytes now; their expected values are as they were.

The Matches record is checked through Format JSON (minified), in a graph scenario
(src-shared/ops/graphs/regex-matches.json): json.dumps of each match's {text, start, end, groups}
with start and end in code points.
"""
import json
import os
import re
import sys

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")
SOURCE = ("Every expected value is from Python's re (scripts/bitsmixer/"
          "regex-oracle.py: finditer, search, sub, split, with re.ASCII for \\d \\w \\s \\b), "
          "the refusals by hand")


def flags_of(p):
    f = 0
    if p.get("ignoreCase"):
        f |= re.IGNORECASE
    if p.get("multiLine"):
        f |= re.MULTILINE
    if p.get("dotAll"):
        f |= re.DOTALL
    if p.get("ascii", True):
        f |= re.ASCII
    return f


def val(s):
    if isinstance(s, bytes):
        return {"hex": s.hex()}
    if all(c.isprintable() or c == " " for c in s):
        return {"text": s}
    return {"hex": s.encode("utf-8").hex()}


TEXT = {"in": "text"}


def int_value(n):
    for w in (8, 16, 32, 64):
        if 0 <= n < (1 << w):
            return bytes([0, 0, w & 255, w >> 8]) + n.to_bytes(w // 8, "little")
    raise ValueError(n)


def op_params(p):
    return {k: v for k, v in p.items() if k != "ascii"}


# (name, pattern, params, texts): params as the op's, plus "ascii": False for the Ignore case ones
PATTERNS = [
    ("digits", r"\d+", {}, ["a1b22c333", "no digits", "", "٣ isn't an ASCII digit 3"]),
    ("words", r"\w+", {}, ["one, two; three", "café au lait", "  "]),
    ("named groups", r"(?P<user>[a-z]+)@(?P<host>[a-z.]+)", {},
     ["ada@example.org, bob@mail.example", "nobody here", "x@y"]),
    ("a group that takes no part", r"(a)|(b)", {}, ["ab", "ba", "c"]),
    ("empty matches", r"x*", {}, ["abxd", "", "xx"]),
    ("multi-line anchors", r"^\w+", {"multiLine": True}, ["one\ntwo\nthree", "  indented\nnext"]),
    ("without multi-line", r"^\w+", {}, ["one\ntwo\nthree", "  indented"]),
    ("$ at each line", r"\w+$", {"multiLine": True}, ["one\ntwo\nthree"]),
    ("dot and newlines", r"a.c", {}, ["a\nc abc a c", "axc"]),
    ("dot matches newline", r"a.c", {"dotAll": True}, ["a\nc abc a c", "axc"]),
    ("dot on code points", r".", {}, ["a😀é", "Ωμ"]),
    ("non-greedy", r"<.+?>", {}, ["<a><b>text</b>", "<>"]),
    ("leftmost first", r"ab|a", {}, ["abab a", "b"]),
    ("repeats", r"[0-9]{2,3}", {}, ["1 12 123 1234 12345"]),
    ("a negated class", r"[^,]+", {}, ["a,b,,c", ",,"]),
    ("word boundaries", r"\bcat\b", {}, ["cat concat cat. cats", "Cat"]),
    ("ignore case ASCII", r"the", {"ignoreCase": True}, ["The THE the tHe"]),
    ("ignore case Greek", r"σοφος", {"ignoreCase": True, "ascii": False}, ["ΣΟΦΟΣ Σοφος σοφος"]),
    ("ignore case Cyrillic", r"привет", {"ignoreCase": True, "ascii": False},
     ["Привет ПРИВЕТ привет"]),
    ("Greek text", r"κ[αά]λ\S*", {}, ["Καλημέρα καλημέρα κάλλος"]),
]

REPLACE = [
    ("swap two words", r"(\w+) (\w+)", "$2 $1", ["hello world, good day"]),
    ("named", r"(?P<user>[a-z]+)@(?P<host>[a-z.]+)", "${host}: ${user}", ["ada@example.org; bob@x.y"]),
    ("whole match and dollars", r"\d+", "[$0] $$$&", ["a1 b22", "none"]),
    ("$12 is group 1 then 2 when there's no group 12", r"(a)(b)", "$12-${1}2", ["ab ab"]),
    ("a group that takes no part", r"(a)|(b)", "<$1|$2>", ["ab"]),
    ("empty matches", r"x*", "-", ["abxd", ""]),
    ("delete", r"\s+", "", [" a  b\tc\n"]),
    ("Greek", r"ά", "α", ["Καλημέρα κάλλος"]),
]

# Bytes: (name, pattern, params, inputs); the pattern's characters are bytes
PNG = b"\x89PNG\r\n\x1a\n"
MADE = b"GIF89a\x00\x01" + PNG + b"\x00\x00\x00\rIHDR\xff\xfe" + PNG + b"\x89PN" + b"caf\xc3\xa9 \xe9t\xe9"
BYTES = [
    ("a PNG signature", "\\x89PNG", {}, [MADE, b"no png", b"\x89PN"]),
    ("high bytes", "[\\x80-\\xff]+", {}, [MADE, b"ascii only"]),
    ("dot is any byte but a newline", ".", {}, [b"a\x00\xffb\nc"]),
    ("dot matches newline", ".", {"dotAll": True}, [b"a\x00\xffb\nc"]),
    ("ASCII digits and words", "\\w+", {}, [b"caf\xe9 au 12\xb2 _x", b"\xc3\xa9t\xc3\xa9"]),
    ("ASCII white space", "\\s+", {}, [b"a \t\xa0b\x85c\r\n"]),
    ("word boundaries", "\\bab\\b", {}, [b"ab \xe9ab ab\xe9 xab"]),
    ("a NUL inside", "a\\x00b", {}, [b"a\x00b ab a\x00\x00b"]),
    ("runs between NULs", "[^\\x00]+", {}, [b"one\x00two\x00\x00three"]),
    ("ignore case is ASCII only", "caf\u00e9", {"ignoreCase": True}, [b"CAF\xe9 caf\xc9 Caf\xe9"]),
    ("ignore case in a class", "[a-c\u00e0]+", {"ignoreCase": True}, [b"ABCabc\xe0\xc0 xyz"]),
    ("ignore case of an escape", "\\x41\\x62", {"ignoreCase": True}, [b"ab AB aB Ab"]),
    ("a character up to U+00FF is that byte", "\u00e9", {}, [b"\xe9 \xc3\xa9", "caf\u00e9".encode("utf-8")]),
    ("UTF-8 as its bytes", "\\xc3\\xa9", {}, [b"\xe9 \xc3\xa9"]),
    ("empty matches step a byte", "x*", {}, [b"a\xffxb", b""]),
    ("multi-line anchors", "^\\w+", {"multiLine": True}, [b"one\ntwo\xff\nthree"]),
    # A [: with no :] after it is a [ of the class, folded with the rest (RE2
    # and re read it alike, re with a FutureWarning)
    ("ignore case, a [: with no :] after it", "x[[:a-c]+", {"ignoreCase": True}, [b"X[:aBc] x:Ca[ xy"]),
    # A class's last - after \\ is a lone -, and one ending a range is the range's end: the
    # other case of the class's letters goes beside it, never into a range with it
    ("ignore case, a class ending in \\\\-", "[a\\\\-]+", {"ignoreCase": True}, [b"XA\\-YA xa-"]),
    ("ignore case, a range ending in -", "[a+--]+", {"ignoreCase": True}, [b"A+,-./@ a.", b"./@"]),
    # POSIX names, which re lacks: the expected values are re's for the equivalent set (POSIX_AS_RE).
    # A [: with no :] after [:upper:] is a [ and a :; a negated name with Ignore case holds no
    # ASCII letter (RE2 folds, then negates, as re does for [^A-Z])
    ("ignore case, [:upper:] then a [: with no :]", "[[:upper:][:-]+", {"ignoreCase": True}, [b"ab[:-X x"]),
    ("ignore case, [:upper:] then [: last", "[[:upper:][:]+", {"ignoreCase": True}, [b"b[: 1"]),
    ("ignore case, [:^upper:]", "[[:^upper:]]+", {"ignoreCase": True}, [b"a1B!", b"a"]),
    ("ignore case, [:^lower:]", "[[:^lower:]]+", {"ignoreCase": True}, [b"A1b!", b"A"]),
]
POSIX_AS_RE = {
    "[[:upper:][:-]+": "[A-Z\\[:\\-]+",
    "[[:upper:][:]+": "[A-Z\\[:]+",
    "[[:^upper:]]+": "[^A-Z]+",
    "[[:^lower:]]+": "[^a-z]+",
}
BYTES_REPLACE = [
    ("NULs to dots", "\\x00", ".", [b"a\x00b\x00\x00c"]),
    ("groups swapped", "(\\w+)=(\\w+)", "$2=$1", [b"a=1\xff b=2"]),
    ("a replacement character is a byte", "\\xe9", "e\u00e8", [b"caf\xe9 \xe9t\xe9"]),
    ("high bytes to a mark", "[\\x80-\\xff]", "?", [MADE]),
]
BYTES_SPLIT = [
    ("at NULs", "\\x00", {}, [b"one\x00two\x00\x00three", b""]),
    ("at runs of high bytes", "[\\x80-\\xff]+", {}, [b"ab\xff\xfecd\x80e"]),
    ("empty matches split between bytes", "x*", {}, [b"a\xffb"]),
]


def bytes_flags(p):
    f = 0
    if p.get("ignoreCase"):
        f |= re.IGNORECASE
    if p.get("multiLine"):
        f |= re.MULTILINE
    if p.get("dotAll"):
        f |= re.DOTALL
    return f


def brx(pat, p):
    """re on a bytes pattern: the pattern's characters as those bytes"""
    return re.compile(POSIX_AS_RE.get(pat, pat).encode("latin-1"), bytes_flags(p))


def bytes_refusals(op):
    """A character past U+00FF in a pattern on bytes: byteChar, at it"""
    return [{"name": "bytes: refused, a character past U+00FF", "params": {"pattern": "a\u03a9"},
             "in": {"in": {"hex": "61"}},
             "error": {"key": "%s.errors.byteChar" % op, "values": {"at": "2", "fragment": "\u03a9"}}}]


SPLIT = [
    ("commas with spaces", r"\s*,\s*", {}, ["a , b,c ,d", "", "no commas"]),
    ("runs of white space", r"\s+", {}, [" a  b\tc ", "one"]),
    ("empty matches split between characters", r"x*", {}, ["abc", "axbc"]),
    ("lines of any break", r"\r\n|\r|\n", {}, ["one\r\ntwo\rthree\nfour"]),
    ("Greek", r"[,.] ?", {}, ["άλφα, βήτα. γάμμα"]),
]


def py_template(t):
    out, i = [], 0
    while i < len(t):
        c = t[i]
        if c != "$":
            out.append("\\\\" if c == "\\" else c)
            i += 1
            continue
        n = t[i + 1]
        if n == "$":
            out.append("$")
            i += 2
        elif n == "&":
            out.append("\\g<0>")
            i += 2
        elif n.isdigit():
            j = i + 2
            g = int(n)
            if j < len(t) and t[j].isdigit() and g * 10 + int(t[j]) <= GROUPS[0]:
                g = g * 10 + int(t[j])
                j += 1
            out.append("\\g<%d>" % g)
            i = j
        elif n == "{":
            k = t.index("}", i)
            out.append("\\g<%s>" % t[i + 2:k])
            i = k + 1
    return "".join(out)


GROUPS = [0]


def find_cases():
    cases = []
    for name, pat, p, texts in PATTERNS:
        rx = re.compile(pat, flags_of(p))
        for k, t in enumerate(texts):
            ms = list(rx.finditer(t))
            cases.append({"name": "%s %d" % (name, k + 1), "params": dict(op_params(p), pattern=pat),
                          "in": {"in": val(t)}, "types": TEXT,
                          "out": {"count": {"hex": int_value(len(ms)).hex()},
                                  "values": {"list": {"type": "text",
                                                      "items": [val(m.group(0)) for m in ms]}}}})
            if rx.groups:
                g = 1
                cases.append({"name": "%s %d, group 1" % (name, k + 1),
                              "params": dict(op_params(p), pattern=pat, group="1"),
                              "in": {"in": val(t)}, "types": TEXT,
                              "out": {"values": {"list": {"type": "text",
                                                          "items": [val(m.group(g) or "") for m in ms]}}}})
            if rx.groupindex:
                gname = next(iter(rx.groupindex))
                cases.append({"name": "%s %d, group %s" % (name, k + 1, gname),
                              "params": dict(op_params(p), pattern=pat, group=gname),
                              "in": {"in": val(t)}, "types": TEXT,
                              "out": {"values": {"list": {"type": "text",
                                                          "items": [val(m.group(gname) or "") for m in ms]}}}})
    for name, pat, p, texts in BYTES:
        rx = brx(pat, p)
        for k, t in enumerate(texts):
            ms = list(rx.finditer(t))
            cases.append({"name": "bytes: %s %d" % (name, k + 1), "params": dict(p, pattern=pat),
                          "in": {"in": val(t)},
                          "out": {"count": {"hex": int_value(len(ms)).hex()},
                                  "values": {"list": {"type": "bytes",
                                                      "items": [val(m.group(0)) for m in ms]}}}})
            if rx.groups:
                cases.append({"name": "bytes: %s %d, group 1" % (name, k + 1),
                              "params": dict(p, pattern=pat, group="1"), "in": {"in": val(t)},
                              "out": {"values": {"list": {"type": "bytes",
                                                          "items": [val(m.group(1) or b"") for m in ms]}}}})
    cases += bytes_refusals("text.regex.find")
    cases += refusals("text.regex.find")
    cases.append({"name": "refused: a group named text", "params": {"pattern": "(?P<text>a)"},
                  "in": {"in": val("a")}, "types": TEXT,
                  "error": {"key": "text.regex.find.errors.groupReserved", "values": {"name": "text"}}})
    cases.append({"name": "refused: Values' group 3 of 2", "params": {"pattern": "(a)(b)", "group": "3"},
                  "in": {"in": val("ab")}, "types": TEXT,
                  "error": {"key": "text.regex.find.errors.groupUnknown", "values": {"group": "3"}}})
    cases.append({"name": "Most matches: past it", "params": {"pattern": "a", "maxMatches": 2},
                  "in": {"in": val("aaa")}, "types": TEXT,
                  "error": {"key": "text.regex.find.errors.limitMatches", "values": {"limit": "2"}}})
    return cases


def test_cases():
    cases = []
    for name, pat, p, texts in PATTERNS:
        rx = re.compile(pat, flags_of(p))
        for k, t in enumerate(texts):
            hit = rx.search(t) is not None
            cases.append({"name": "%s %d" % (name, k + 1), "params": dict(op_params(p), pattern=pat),
                          "in": {"in": val(t)}, "types": TEXT,
                          "out": {"out": {"hex": "01" if hit else "00"}}})
    for k, t in enumerate(["2026-11-23", "23/11/2026", "2026-11-23 and more"]):
        hit = re.search(r"^\d{4}-\d\d-\d\d$", t, re.ASCII) is not None
        cases.append({"name": "a whole date %d" % (k + 1), "params": {"pattern": r"^\d{4}-\d\d-\d\d$"},
                      "in": {"in": val(t)}, "types": TEXT, "out": {"out": {"hex": "01" if hit else "00"}}})
    for name, pat, p, texts in BYTES:
        rx = brx(pat, p)
        for k, t in enumerate(texts):
            hit = rx.search(t) is not None
            cases.append({"name": "bytes: %s %d" % (name, k + 1), "params": dict(p, pattern=pat),
                          "in": {"in": val(t)}, "out": {"out": {"hex": "01" if hit else "00"}}})
    return cases + bytes_refusals("text.regex.test") + refusals("text.regex.test")


def replace_cases():
    cases = []
    for name, pat, tmpl, texts in REPLACE:
        rx = re.compile(pat, re.ASCII)
        GROUPS[0] = rx.groups
        pt = py_template(tmpl)
        for which in ("all", "first"):
            for k, t in enumerate(texts):
                out = rx.sub(pt, t, count=0 if which == "all" else 1)
                cases.append({"name": "%s %d, %s" % (name, k + 1, which),
                              "params": {"pattern": pat, "with": tmpl, "which": which},
                              "in": {"in": val(t)}, "types": TEXT, "out": {"out": val(out)}})
    for name, pat, p, texts in PATTERNS[:6]:
        rx = re.compile(pat, flags_of(p))
        for k, t in enumerate(texts):
            cases.append({"name": "<$0> around %s %d" % (name, k + 1),
                          "params": dict(op_params(p), pattern=pat, **{"with": "<$0>"}),
                          "in": {"in": val(t)}, "types": TEXT, "out": {"out": val(rx.sub("<\\g<0>>", t))}})
    for name, pat, tmpl, texts in BYTES_REPLACE:
        rx = brx(pat, {})
        GROUPS[0] = rx.groups
        pt = py_template(tmpl).encode("latin-1")
        for which in ("all", "first"):
            for k, t in enumerate(texts):
                out = rx.sub(pt, t, count=0 if which == "all" else 1)
                cases.append({"name": "bytes: %s %d, %s" % (name, k + 1, which),
                              "params": {"pattern": pat, "with": tmpl, "which": which},
                              "in": {"in": val(t)}, "out": {"out": val(out)}})
    cases += bytes_refusals("text.regex.replace")
    cases.append({"name": "bytes: refused, a replacement character past U+00FF",
                  "params": {"pattern": "a", "with": "x\u03a9"}, "in": {"in": {"hex": "61"}},
                  "error": {"key": "text.regex.replace.errors.replacementByte",
                            "values": {"at": "2", "fragment": "\u03a9"}}})
    cases += refusals("text.regex.replace")
    for tmpl, at, frag, key in (("$x", "1", "$x", "replacementDollar"), ("a$", "2", "$", "replacementDollar"),
                                ("$3", "1", "$3", "replacementGroup"), ("${nope}", "1", "${nope}", "replacementGroup"),
                                ("é$€", "2", "$€", "replacementDollar")):
        cases.append({"name": "refused: the replacement %s" % tmpl,
                      "params": {"pattern": "(a)(b)", "with": tmpl}, "in": {"in": val("ab")}, "types": TEXT,
                      "error": {"key": "text.regex.replace.errors." + key,
                                "values": {"at": at, "fragment": frag}}})
    return cases


def split_cases():
    cases = []
    for name, pat, p, texts in SPLIT:
        rx = re.compile(pat, flags_of(p))
        assert rx.groups == 0
        for k, t in enumerate(texts):
            items = rx.split(t)
            cases.append({"name": "pattern: %s %d" % (name, k + 1),
                          "params": dict(op_params(p), by="pattern", pattern=pat),
                          "in": {"in": dict(val(t))}, "types": {"in": "text"},
                          "out": {"out": {"list": {"type": "text", "items": [val(i) for i in items]}}}})
            kept = [i for i in items if i]
            cases.append({"name": "pattern: %s %d, no empty items" % (name, k + 1),
                          "params": dict(op_params(p), by="pattern", pattern=pat, keepEmpty=False),
                          "in": {"in": dict(val(t))}, "types": {"in": "text"},
                          "out": {"out": {"list": {"type": "text", "items": [val(i) for i in kept]}}}})
    t = "a, b, c, d"
    cases.append({"name": "pattern: most items 2", "params": {"by": "pattern", "pattern": r",\s*", "limit": 2},
                  "in": {"in": val(t)}, "types": {"in": "text"},
                  "out": {"out": {"list": {"type": "text",
                                           "items": [val(i) for i in re.split(r",\s*", t, maxsplit=1)]}}}})
    for name, pat, p, texts in BYTES_SPLIT:
        rx = brx(pat, p)
        for k, t in enumerate(texts):
            items = rx.split(t)
            cases.append({"name": "pattern on bytes: %s %d" % (name, k + 1),
                          "params": dict(p, by="pattern", pattern=pat), "in": {"in": val(t)},
                          "types": {"in": "bytes"},
                          "out": {"out": {"list": {"type": "bytes", "items": [val(i) for i in items]}}}})
    for c in bytes_refusals("list.split.split"):
        c["params"]["by"] = "pattern"
        c["types"] = {"in": "bytes"}
        cases.append(c)
    for c in refusals("list.split.split"):
        c["params"]["by"] = "pattern"
        c["types"] = {"in": "text"}
        cases.append(c)
    return cases


def refusals(op):
    """Made by hand: what RE2 refuses, the character it points at"""
    out = []
    for name, pat, key, at, frag in (
        ("a backreference", r"(a)\1", "backreference", "4", "\\1"),
        ("a named backreference", r"(?P<x>a)\k<x>", "backreference", "9", "\\k<x>"),
        ("lookahead", r"a(?=b)", "lookaround", "2", "(?="),
        ("negative lookahead", r"a(?!b)", "lookaround", "2", "(?!"),
        ("lookbehind", r"é(?<=é)b", "lookaround", "2", "(?<="),
        ("negative lookbehind", r"(?<!a)b", "lookaround", "1", "(?<!"),
        ("a missing paren", r"a(b(c)", "missingParen", "2", "("),
        ("a missing bracket", r"[ab", "missingBracket", "1", "[ab"),
        ("an unexpected paren", r"(a)b)", "unexpectedParen", "5", ")"),
        ("a trailing backslash", "ab\\", "trailingBackslash", "3", ""),
        ("nothing to repeat", r"*a", "repeatArgument", "1", "*"),
        ("a repeat past 1000", r"a{1001}", "repeatSize", "2", "{1001}"),
    ):
        values = {"at": at, "fragment": frag} if frag else {"at": at}
        out.append({"name": "refused: %s" % name, "params": {"pattern": pat}, "in": {"in": val("ab")},
                    "types": TEXT, "error": {"key": "%s.errors.%s" % (op, key), "values": values}})
    out.append({"name": "refused: an empty pattern", "params": {"pattern": ""}, "in": {"in": val("ab")},
                "types": TEXT, "error": {"key": "%s.errors.patternEmpty" % op, "values": {}}})
    out.append({"name": "refused: a program too large", "params": {"pattern": r"\pL{1000}\pN{1000}"},
                "in": {"in": val("ab")}, "types": TEXT, "error": "%s.errors.patternTooLarge" % op})
    return out


def graph():
    """Find all's Matches, through Format JSON (minified), against json.dumps of the matches"""
    nodes, wires, steps = {}, [], []
    cases = [
        ("named", r"(?P<user>[a-z]+)@(?P<host>[a-z.]+)", "ada@example.org, «bob@mail.example»"),
        ("numbered", r"(\d+)-(\d+)?", "1-2 33- x 4-55"),
        ("empty", r"x*", "abx"),
        ("escapes", r"[^,]+", "say \"hi\",a\\b,tab\there,λ"),
        ("none", r"z", "abc"),
    ]
    for k, (name, pat, text) in enumerate(cases):
        rx = re.compile(pat, re.ASCII)
        ms = []
        for m in rx.finditer(text):
            d = {"text": m.group(0), "start": m.start(), "end": m.end()}
            names = {v: n for n, v in rx.groupindex.items()}
            for g in range(1, rx.groups + 1):
                d[names.get(g, str(g))] = m.group(g)
            ms.append(d)
        want = json.dumps(ms, ensure_ascii=False, separators=(",", ":"))
        nodes["in%d" % k] = {"type": "input", "value": {"text": text, "valueType": "text"}}
        nodes["find%d" % k] = {"type": "op", "op": "text.regex.find", "opVersion": 1, "params": {"pattern": pat}}
        nodes["json%d" % k] = {"type": "op", "op": "format.json.format", "opVersion": 1,
                               "params": {"style": "minified"}}
        wires.append({"from": "in%d.out" % k, "to": "find%d.in" % k})
        wires.append({"from": "find%d.matches" % k, "to": "json%d.in" % k})
        steps.append({"name": "%s: the matches as JSON" % name,
                      "request": {"node": "json%d" % k, "offset": 0, "length": len(want.encode("utf-8"))},
                      "expect": {"outcome": "value", "out": {"text": want},
                                 "size": len(want.encode("utf-8"))}})
    return {"source": "made: Find all's Matches record through Format JSON (minified); the "
                      "expected JSON is json.dumps of Python's re.finditer matches (scripts/bitsmixer/"
                      "regex-oracle.py), start and end in code points",
            "graph": {"nodes": nodes, "wires": wires}, "steps": steps}


FILES = {
    os.path.join(OPS, "text", "regex-find", "vectors", "made.json"): lambda: {"source": SOURCE, "made": True, "cases": find_cases()},
    os.path.join(OPS, "text", "regex-test", "vectors", "made.json"): lambda: {"source": SOURCE, "made": True, "cases": test_cases()},
    os.path.join(OPS, "text", "regex-replace", "vectors", "made.json"): lambda: {"source": SOURCE, "made": True, "cases": replace_cases()},
    os.path.join(OPS, "list", "split", "vectors", "pattern.json"): lambda: {"source": SOURCE, "made": True, "cases": split_cases()},
    os.path.join(OPS, "graphs", "regex-matches.json"): graph,
}


TEMPLATES = os.path.join(REPO, "src-shared", "regex", "templates.json")
OPEN, CLOSE = "«", "»"


def marked(text):
    """A template's match text: the text without its marks, and the marked spans in code points"""
    plain, spans, at = [], [], None
    for c in text:
        if c == OPEN:
            at = len(plain)
        elif c == CLOSE:
            spans.append((at, len(plain)))
        else:
            plain.append(c)
    return "".join(plain), spans


def check_templates():
    """Each template's vectors against Python's re (re.ASCII; its flags)"""
    with open(TEMPLATES, encoding="utf-8") as f:
        doc = json.load(f)
    problems, texts = 0, 0
    for t in doc["templates"]:
        rx = re.compile(t["pattern"], flags_of(t["flags"]))
        for m in t["match"]:
            plain, want = marked(m)
            got = [x.span() for x in rx.finditer(plain)]
            texts += 1
            if got != want:
                print("template %s: %r: re finds %s, marked %s" % (t["id"], plain, got, want))
                problems += 1
        for n in t["noMatch"]:
            got = [x.span() for x in rx.finditer(n)]
            texts += 1
            if got:
                print("template %s: %r must find nothing, re finds %s" % (t["id"], n, got))
                problems += 1
        if len(t["match"]) < 10 or len(t["noMatch"]) < 10:
            print("template %s: fewer than 10 texts of each" % t["id"])
            problems += 1
    print("templates: %d, %d texts, %d problems against Python's re" % (len(doc["templates"]), texts,
                                                                       problems))
    return problems


def main():
    write = "--write" in sys.argv
    problems = check_templates()
    for path, make in FILES.items():
        doc = make()
        if "cases" in doc:
            names = [c["name"] for c in doc["cases"]]
            dup = {n for n in names if names.count(n) > 1}
            assert not dup, dup
        if write:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="") as f:
                json.dump(doc, f, ensure_ascii=False, indent=2)
                f.write("\n")
            print("wrote", os.path.relpath(path, REPO), len(doc.get("cases", doc.get("steps", []))))
            continue
        with open(path, encoding="utf-8") as f:
            if json.load(f) != doc:
                print("differs:", os.path.relpath(path, REPO))
                problems += 1
    print("%d problems" % problems)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
