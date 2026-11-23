#!/usr/bin/env python3
"""The text ops' Unicode tables (task 132), from the Unicode Character Database files kept in the
repo (src-shared/unicode/ucd, Unicode 18.0.0): writes src-shared/cpp/engine/text/unicode_tables.inc.

    python -I scripts/bitsmixer/gen-unicode.py [--check]

Standard library only; it reads the UCD's text files, never Python's own unicodedata (whose
version is Python's). The tables:

- **White space:** PropList.txt's White_Space (Trim's default).
- **Case** (Change case, ENGINE.md "Case mapping"): UnicodeData.txt's simple mappings (fields 12,
  13, 14; an empty titlecase field is the uppercase one), then SpecialCasing.txt's unconditional
  full mappings (no condition field: ß to SS, ŉ to ʼN, the ligatures), which replace them. The
  conditional rows (Final_Sigma, the Lithuanian, Turkish and Azeri ones) aren't in the tables:
  final sigma is code (it needs the context), the language rows are left out (no locale).
- **Final sigma's context:** DerivedCoreProperties.txt's Cased and Case_Ignorable.
- **Simple case folding:** CaseFolding.txt's C and S rows (Replace's Ignore case).
- **Title's words:** a word is a run of letters (L*), marks (M*), decimal digits (Nd) and the two
  apostrophes (code, not a table), from UnicodeData.txt's general categories.

Every table is sorted. A mapping table is runs: code points first, first + stride, ... (count of
them) each map to itself plus delta, so A..Z is one run and the alternating Latin pairs (Ā ā) are
one run of stride 2. --check fails when the file differs from what this would write.
"""
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
UCD = os.path.join(REPO, "src-shared", "unicode", "ucd")
OUT = os.path.join(REPO, "src-shared", "cpp", "engine", "text", "unicode_tables.inc")


def lines(name):
    with open(os.path.join(UCD, name), encoding="utf-8") as f:
        for line in f:
            line = line.split("#", 1)[0].strip()
            if line:
                yield [x.strip() for x in line.split(";")]


def version():
    with open(os.path.join(UCD, "UnicodeData.txt"), encoding="utf-8"):
        pass
    with open(os.path.join(UCD, "PropList.txt"), encoding="utf-8") as f:
        first = f.readline()
    # "# PropList-18.0.0.txt"
    return first.split("-", 1)[1].rsplit(".txt", 1)[0]


def cp_range(s):
    if ".." in s:
        a, b = s.split("..")
        return int(a, 16), int(b, 16)
    return int(s, 16), int(s, 16)


def unicode_data():
    """code point -> (category, upper, lower, title) for every assigned code point"""
    out = {}
    first = None
    for f in lines("UnicodeData.txt"):
        cp = int(f[0], 16)
        name, cat = f[1], f[2]
        up = int(f[12], 16) if f[12] else None
        lo = int(f[13], 16) if f[13] else None
        ti = int(f[14], 16) if f[14] else up
        if name.endswith(", First>"):
            first = cp
            continue
        if name.endswith(", Last>"):
            for c in range(first, cp + 1):
                out[c] = (cat, None, None, None)
            first = None
            continue
        out[cp] = (cat, up, lo, ti)
    return out


def prop(name, wanted):
    got = set()
    for f in lines(name):
        if f[1] == wanted:
            a, b = cp_range(f[0])
            got.update(range(a, b + 1))
    return got


def special():
    """(cp, which) -> [code points], unconditional rows only; which: 0 lower, 1 title, 2 upper"""
    out = {}
    for f in lines("SpecialCasing.txt"):
        # code; lower; title; upper; (condition_list;)? # comment
        cond = f[4] if len(f) > 4 else ""
        if cond:
            continue
        cp = int(f[0], 16)
        for which, field in ((0, f[1]), (1, f[2]), (2, f[3])):
            out[(cp, which)] = [int(x, 16) for x in field.split()]
    return out


def folding():
    out = {}
    for f in lines("CaseFolding.txt"):
        if f[1] in ("C", "S"):
            out[int(f[0], 16)] = int(f[2], 16)
    return out


def ranges(cps):
    out, first, last = [], None, None
    for cp in sorted(cps):
        if first is not None and cp == last + 1:
            last = cp
            continue
        if first is not None:
            out.append((first, last))
        first = last = cp
    if first is not None:
        out.append((first, last))
    return out


def runs(mapping):
    """Sorted runs (first, count, stride, delta) of a code point -> code point map"""
    out = []
    cur = None  # [first, count, stride, delta, last]
    for cp in sorted(mapping):
        delta = mapping[cp] - cp
        if cur is not None and delta == cur[3] and cur[1] < 0xFFFF:
            stride = cp - cur[4]
            if cur[1] == 1 and stride <= 2:
                cur[2] = stride
            if stride == cur[2]:
                cur[1] += 1
                cur[4] = cp
                continue
        if cur is not None:
            out.append(tuple(cur[:4]))
        cur = [cp, 1, 1, delta, cp]
    if cur is not None:
        out.append(tuple(cur[:4]))
    return out


def range_table(name, rs):
    rows = []
    for k in range(0, len(rs), 4):
        rows.append("    " + " ".join("{0x%X, 0x%X}," % r for r in rs[k:k + 4]))
    return "constexpr CpRange %s[] = {\n%s\n};\n" % (name, "\n".join(rows))


def run_table(name, rs):
    rows = []
    for k in range(0, len(rs), 3):
        rows.append("    " + " ".join("{0x%X, %d, %d, %d}," % r for r in rs[k:k + 3]))
    return "constexpr CaseRun %s[] = {\n%s\n};\n" % (name, "\n".join(rows))


def build():
    data = unicode_data()
    simple = [{}, {}, {}]  # lower, title, upper
    for cp, (_, up, lo, ti) in data.items():
        for which, m in ((0, lo), (1, ti), (2, up)):
            if m is not None and m != cp:
                simple[which][cp] = m
    sp = special()
    # The full mappings: a special row replaces the simple one; a special row that is one code
    # point stays a simple mapping (its runs), more than one goes to kCaseSpecial
    multi = []
    for (cp, which), out in sorted(sp.items()):
        if len(out) == 1:
            if out[0] == cp:
                simple[which].pop(cp, None)
            else:
                simple[which][cp] = out[0]
        else:
            simple[which].pop(cp, None)
            multi.append((cp, which, out))
    assert all(len(o) <= 3 for _, _, o in multi)
    white = prop("PropList.txt", "White_Space")
    cased = prop("DerivedCoreProperties.txt", "Cased")
    ignorable = prop("DerivedCoreProperties.txt", "Case_Ignorable")
    word = {cp for cp, d in data.items() if d[0][0] in "LM" or d[0] == "Nd"}
    letter = {cp for cp, d in data.items() if d[0][0] == "L"}
    fold = folding()

    v = version()
    text = (
        "// Generated by scripts/bitsmixer/gen-unicode.py (task 132) from the Unicode Character\n"
        "// Database %s (src-shared/unicode/ucd). Don't edit.\n"
        "// kWhiteSpace: White_Space. kCased, kCaseIgnorable: final sigma's context. kWordChar:\n"
        "// L*, M*, Nd (Title's words). kLetter: L* (Upper first's and Lower first's first letter,\n"
        "// task 133). kLower, kTitle, kUpper: the full mappings of one code point\n"
        "// as runs (first, count, stride, delta); kCaseSpecial: the ones of two or three code\n"
        "// points (SpecialCasing's unconditional rows). kFold: simple case folding (C and S).\n"
        "// Sorted; ranges inclusive.\n\n" % v
    )
    text += 'constexpr const char kUnicodeVersion[] = "%s";\n\n' % v
    text += range_table("kWhiteSpace", ranges(white)) + "\n"
    text += range_table("kCased", ranges(cased)) + "\n"
    text += range_table("kCaseIgnorable", ranges(ignorable)) + "\n"
    text += range_table("kWordChar", ranges(word)) + "\n"
    text += range_table("kLetter", ranges(letter)) + "\n"
    text += run_table("kLower", runs(simple[0])) + "\n"
    text += run_table("kTitle", runs(simple[1])) + "\n"
    text += run_table("kUpper", runs(simple[2])) + "\n"
    text += run_table("kFold", runs(fold)) + "\n"
    rows = []
    for cp, which, out in multi:
        o = out + [0] * (3 - len(out))
        rows.append("    {0x%X, %d, %d, {0x%X, 0x%X, 0x%X}}," % (cp, which, len(out), *o))
    text += "constexpr CaseSpecial kCaseSpecial[] = {\n%s\n};\n" % "\n".join(rows)
    return text


def main():
    text = build()
    if "--check" in sys.argv:
        with open(OUT, encoding="utf-8", newline="") as f:
            same = f.read() == text
        print("unicode_tables.inc is up to date" if same else "unicode_tables.inc is out of date")
        sys.exit(0 if same else 1)
    with open(OUT, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    print("wrote", os.path.relpath(OUT, REPO))


if __name__ == "__main__":
    main()
