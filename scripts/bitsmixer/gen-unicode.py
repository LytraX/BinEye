#!/usr/bin/env python3
"""The text ops' Unicode tables, from the Unicode Character Database files kept in the
repo (src-shared/unicode/ucd, Unicode 18.0.0): writes src-shared/cpp/bineye/text/unicode_tables.inc.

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
- **Normalisation** (Normalise Unicode and Remove Diacritics, ENGINE.md "Normalisation", UAX #15):
  UnicodeData.txt's canonical combining classes (field 3) and decomposition mappings (field 5, one
  level: the code applies them again until nothing changes), the primary composites (the canonical
  mappings of two code points, less DerivedNormalizationProps.txt's Full_Composition_Exclusion),
  the code points that can compose with the one before them (NFC_QC=Maybe, checked against the
  composites), and, for each of the two decompositions, the code points before which a text can't
  be cut. Hangul syllables are code (the standard's arithmetic), never in the tables.
- **Nonspacing marks:** general category Mn (what Remove Diacritics drops).

Every table is sorted. A mapping table is runs: code points first, first + stride, ... (count of
them) each map to itself plus delta, so A..Z is one run and the alternating Latin pairs (Ā ā) are
one run of stride 2. The normalisation's own facts are checked here against the UCD's derived
properties before they are written: no composite is NFC_QC=No; the code points that can compose
with the one before them, with the chained composites, are NFC_QC=Maybe and NFKC_QC=Maybe; and a
code point of combining class 0 whose quick check is Yes is never one a text can't be cut before.
--check fails when the file differs from what this would write.
"""
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
UCD = os.path.join(REPO, "src-shared", "unicode", "ucd")
OUT = os.path.join(REPO, "src-shared", "cpp", "bineye", "text", "unicode_tables.inc")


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


def normalization_data():
    """code point -> (ccc, decomposition, compat) for every code point with a nonzero combining
    class or a decomposition mapping; the mapping is one level, as UnicodeData.txt gives it"""
    out = {}
    for f in lines("UnicodeData.txt"):
        cp = int(f[0], 16)
        ccc = int(f[3])
        dec, compat = [], False
        if f[5]:
            parts = f[5].split()
            if parts[0].startswith("<"):
                compat = True
                parts = parts[1:]
            dec = [int(x, 16) for x in parts]
        if ccc or dec:
            out[cp] = (ccc, dec, compat)
    return out


S_BASE, L_BASE, V_BASE, T_BASE = 0xAC00, 0x1100, 0x1161, 0x11A7
L_COUNT, V_COUNT, T_COUNT = 19, 21, 28
S_COUNT = L_COUNT * V_COUNT * T_COUNT


def full_decomposition(norm, cp, compat):
    """The full canonical (or compatibility) decomposition of one code point, Hangul included"""
    if S_BASE <= cp < S_BASE + S_COUNT:
        s = cp - S_BASE
        out = [L_BASE + s // (V_COUNT * T_COUNT), V_BASE + (s % (V_COUNT * T_COUNT)) // T_COUNT]
        if s % T_COUNT:
            out.append(T_BASE + s % T_COUNT)
        return out
    d = norm.get(cp)
    if not d or not d[1] or (d[2] and not compat):
        return [cp]
    out = []
    for c in d[1]:
        out += full_decomposition(norm, c, compat)
    return out


def derived(prop, value=None):
    """A DerivedNormalizationProps.txt property: binary (no value) or the code points with that
    value"""
    got = set()
    for f in lines("DerivedNormalizationProps.txt"):
        if f[1] == prop and (value is None or (len(f) > 2 and f[2] == value)):
            a, b = cp_range(f[0])
            got.update(range(a, b + 1))
    return got


def normalization():
    """The normalisation's tables, each checked against the UCD's derived properties"""
    norm = normalization_data()
    ccc = {cp: d[0] for cp, d in norm.items() if d[0]}
    exclusions = derived("Full_Composition_Exclusion")
    composites = {}
    for cp, (_, dec, compat) in norm.items():
        if dec and not compat and len(dec) == 2 and cp not in exclusions:
            composites[(dec[0], dec[1])] = cp
    # The derived exclusions cover the singletons and the decompositions that start with a mark
    for cp, (_, dec, compat) in norm.items():
        if dec and not compat and (len(dec) == 1 or ccc.get(dec[0], 0)):
            assert cp in exclusions, "U+%04X: a singleton or non-starter decomposition" % cp
    # Hangul's composites are the arithmetic's: a leading consonant and a vowel, a syllable and a
    # trailing consonant
    second = {b for (_, b) in composites} | set(range(V_BASE, V_BASE + V_COUNT))
    second |= set(range(T_BASE + 1, T_BASE + T_COUNT))
    nfc_no, nfc_maybe = derived("NFC_QC", "N"), derived("NFC_QC", "M")
    nfkc_no, nfkc_maybe = derived("NFKC_QC", "N"), derived("NFKC_QC", "M")
    # Maybe also holds the composites whose decomposition starts with such a code point (a
    # chained composite: U+113C2 U+113C5 composes to U+113C5 U+113C2)
    chained = {c for c in composites.values() if full_decomposition(norm, c, False)[0] in second}
    assert second | chained == nfc_maybe == nfkc_maybe, "the code points that compose back"
    assert not set(composites.values()) & nfc_no, "a composite is NFC_QC=No"
    no_cut = {}
    for compat, quick in ((False, nfc_no | nfc_maybe), (True, nfkc_no | nfkc_maybe)):
        cut = set()
        for cp in set(norm) | second | set(range(S_BASE, S_BASE + S_COUNT)):
            first = full_decomposition(norm, cp, compat)[0]
            if ccc.get(cp, 0) or cp in second or ccc.get(first, 0) or first in second:
                cut.add(cp)
        # UAX #15: a code point of class 0 whose quick check is Yes always starts a segment
        for cp in cut:
            assert ccc.get(cp, 0) or cp in quick, "U+%04X: no boundary, yet ccc 0 and Yes" % cp
        no_cut[compat] = cut
    mappings = sorted((cp, d[1], d[2]) for cp, d in norm.items() if d[1])
    return ccc, mappings, composites, second, no_cut


def class_table(ccc):
    """Runs (first, last, class) of code points next to each other with one class"""
    rs = []
    for cp in sorted(ccc):
        if rs and rs[-1][1] == cp - 1 and rs[-1][2] == ccc[cp]:
            rs[-1][1] = cp
        else:
            rs.append([cp, cp, ccc[cp]])
    rows = []
    for k in range(0, len(rs), 4):
        rows.append("    " + " ".join("{0x%X, 0x%X, %d}," % tuple(r) for r in rs[k:k + 4]))
    return "constexpr ClassRange kCombiningClass[] = {\n%s\n};\n" % "\n".join(rows)


def decomposition_tables(mappings):
    rows, cps = [], []
    for cp, dec, compat in mappings:
        assert len(dec) < 32 and len(cps) < 0x10000
        rows.append("{0x%X, %d, %d, %d}," % (cp, len(cps), len(dec), 1 if compat else 0))
        cps += dec
    text = "constexpr Decomposition kDecomposition[] = {\n%s\n};\n" % "\n".join(
        "    " + " ".join(rows[k:k + 4]) for k in range(0, len(rows), 4))
    text += "\nconstexpr uint32_t kDecompositionCps[] = {\n%s\n};\n" % "\n".join(
        "    " + " ".join("0x%X," % c for c in cps[k:k + 10]) for k in range(0, len(cps), 10))
    return text


def composition_table(composites):
    rows = ["{0x%X, 0x%X, 0x%X}," % (a, b, c) for (a, b), c in sorted(composites.items())]
    return "constexpr Composition kComposition[] = {\n%s\n};\n" % "\n".join(
        "    " + " ".join(rows[k:k + 4]) for k in range(0, len(rows), 4))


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
    ccc, mappings, composites, second, no_cut = normalization()
    nonspacing = {cp for cp, d in data.items() if d[0] == "Mn"}

    v = version()
    text = (
        "// Generated by scripts/bitsmixer/gen-unicode.py from the Unicode Character\n"
        "// Database %s (src-shared/unicode/ucd). Don't edit.\n"
        "// kWhiteSpace: White_Space. kCased, kCaseIgnorable: final sigma's context. kWordChar:\n"
        "// L*, M*, Nd (Title's words). kLetter: L* (Upper first's and Lower first's first letter).\n"
        "// kLower, kTitle, kUpper: the full mappings of one code point\n"
        "// as runs (first, count, stride, delta); kCaseSpecial: the ones of two or three code\n"
        "// points (SpecialCasing's unconditional rows). kFold: simple case folding (C and S).\n"
        "// kCombiningClass: the nonzero canonical combining classes, as runs (first, last, class).\n"
        "// kDecomposition: each decomposition mapping, one level (code point, its first in\n"
        "// kDecompositionCps, their count, compatibility or not). kComposition: the primary\n"
        "// composites (first, second, composite), sorted by the pair. kComposesBack: the code\n"
        "// points that compose with the one before (NFC_QC=Maybe). kNoBoundaryCanonical,\n"
        "// kNoBoundaryCompat: the code points a text can't be cut before, for NFC and NFD, and\n"
        "// NFKC and NFKD. kNonspacingMark: Mn. Hangul syllables are code, not tables.\n"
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
    text += "\n" + class_table(ccc)
    text += "\n" + decomposition_tables(mappings)
    text += "\n" + composition_table(composites)
    text += "\n" + range_table("kComposesBack", ranges(second))
    text += "\n" + range_table("kNoBoundaryCanonical", ranges(no_cut[False]))
    text += "\n" + range_table("kNoBoundaryCompat", ranges(no_cut[True]))
    text += "\n" + range_table("kNonspacingMark", ranges(nonspacing))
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
