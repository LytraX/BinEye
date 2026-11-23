#!/usr/bin/env python3
"""Change case's vectors (task 132), from Python's standard library only.

    python -I scripts/bitsmixer/case-oracle.py            # checks the vectors files below
    python -I scripts/bitsmixer/case-oracle.py --write    # writes them

- **Upper and Lower, the whole table:** Python's str.upper() and str.lower() are Unicode's full
  default mappings with final sigma, but from Python's own UCD (unicodedata.unidata_version),
  which isn't the engine's (src-shared/unicode/ucd). So only the code points both agree on are
  compared: assigned in Python's version, with the same general category, the same full upper and
  lower mapping (read from the engine's UCD files by this script's own parser, SpecialCasing's
  unconditional rows over UnicodeData's) and the same Cased and Case_Ignorable. The rest are left
  out, and counted (--stats). Private use, surrogates and noncharacters aren't characters to
  compare; the big uncased ideographic and syllabic blocks are sampled (every 64th), since a
  lookup there can only give the code point back. Each code point is on its own line, so none is
  another's context (a lone Σ lowers to σ).
- **Final sigma:** made texts, lowered by Python's str.lower(), which applies the standard's
  Final_Sigma (the same test as the op's).
- **Title:** this script's own rule, the op's (Python's str.title() splits words elsewhere): a word
  is a run of L*, M*, Nd and the apostrophes ' and ’; its first cased code point to its titlecase
  mapping (Python's str.title() of that one character), the rest lowered as str.lower() lowers the
  whole text (final sigma in context). Made texts only, of code points both versions agree on.
- **Upper first and Lower first** (task 133): this script's own rule, the op's. The first letter
  is the text's first code point of general category L* (unicodedata.category). Upper first: that
  letter to its titlecase (str.title() of the one character), everything else lowered as
  str.lower() lowers the whole text (final sigma in context). Lower first: that letter lowered as
  str.lower() lowers it in the whole text (final sigma's test), everything else str.upper() of
  each character. No letter: str.lower() or str.upper() of the whole. Python's str.capitalize()
  isn't the rule: it takes the first character, letter or not.
"""
import json
import os
import sys
import unicodedata

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
UCD = os.path.join(REPO, "src-shared", "unicode", "ucd")
VEC = os.path.join(REPO, "src-shared", "ops", "text", "case", "vectors")


def ucd_lines(name):
    with open(os.path.join(UCD, name), encoding="utf-8") as f:
        for line in f:
            line = line.split("#", 1)[0].strip()
            if line:
                yield [x.strip() for x in line.split(";")]


def ucd():
    """The engine's UCD as this script reads it: category, full lower and upper, cased, ignorable"""
    cat, lower, upper = {}, {}, {}
    first = None
    for f in ucd_lines("UnicodeData.txt"):
        cp = int(f[0], 16)
        if f[1].endswith(", First>"):
            first = cp
            continue
        if f[1].endswith(", Last>"):
            for c in range(first, cp + 1):
                cat[c] = f[2]
            continue
        cat[cp] = f[2]
        if f[12]:
            upper[cp] = chr(int(f[12], 16))
        if f[13]:
            lower[cp] = chr(int(f[13], 16))
    for f in ucd_lines("SpecialCasing.txt"):
        if len(f) > 4 and f[4]:
            continue
        cp = int(f[0], 16)
        lower[cp] = "".join(chr(int(x, 16)) for x in f[1].split())
        upper[cp] = "".join(chr(int(x, 16)) for x in f[3].split())
    props = {"Cased": set(), "Case_Ignorable": set()}
    for f in ucd_lines("DerivedCoreProperties.txt"):
        if f[1] in props:
            a, _, b = f[0].partition("..")
            props[f[1]].update(range(int(a, 16), int(b or a, 16) + 1))
    return cat, lower, upper, props["Cased"], props["Case_Ignorable"]


CAT, LOWER, UPPER, CASED, IGNORABLE = ucd()


def py_cased(c):
    return c.islower() or c.isupper() or c.istitle()


def py_ignorable(cp):
    # Python doesn't expose Case_Ignorable; its lower() uses it only for final sigma. Its
    # definition (DerivedCoreProperties): Mn, Me, Cf, Lm, Sk, or Word_Break MidLetter,
    # MidNumLet, Single_Quote. Compared by category only; the Word_Break ones are agreed when
    # the UCD has them and their category is the same (a short list, unchanged since 6.0)
    return unicodedata.category(chr(cp)) in ("Mn", "Me", "Cf", "Lm", "Sk")


SAMPLED = ("CJK UNIFIED IDEOGRAPH", "CJK COMPATIBILITY IDEOGRAPH", "HANGUL SYLLABLE", "TANGUT",
           "YI SYLLABLE", "NUSHU", "KHITAN", "EGYPTIAN HIEROGLYPH", "CUNEIFORM", "ANATOLIAN",
           "BAMUM", "LINEAR B")


def agreed():
    """The code points to compare, and the counts left out by reason"""
    keep, out = [], {"not assigned in Python's version": 0, "another category": 0,
                     "another mapping": 0, "another Cased or Case_Ignorable": 0,
                     "sampled (uncased blocks)": 0}
    for cp in range(0x110000):
        c = chr(cp)
        pc = unicodedata.category(c)
        if pc in ("Cn", "Co", "Cs"):
            if pc == "Cn" and cp in CAT:
                out["not assigned in Python's version"] += 1
            continue
        if CAT.get(cp) != pc:
            out["another category"] += 1
            continue
        if c.lower() != LOWER.get(cp, c) or c.upper() != UPPER.get(cp, c):
            out["another mapping"] += 1
            continue
        ign_ucd = cp in IGNORABLE
        if py_cased(c) != (cp in CASED) or (py_ignorable(cp) and not ign_ucd):
            out["another Cased or Case_Ignorable"] += 1
            continue
        name = unicodedata.name(c, "")
        if name.startswith(SAMPLED) and c.lower() == c and c.upper() == c and cp % 64:
            out["sampled (uncased blocks)"] += 1
            continue
        keep.append(cp)
    return keep, out


def val(s):
    if all(c.isprintable() or c == " " for c in s):
        return {"text": s}
    return {"hex": s.encode("utf-8").hex()}


def word_char(c):
    return unicodedata.category(c)[0] in "LM" or unicodedata.category(c) == "Nd" or c in "'’"


def title(s):
    low = s.lower()
    out, in_word, titled = [], False, False
    for i, c in enumerate(s):
        if not word_char(c):
            in_word = False
            out.append(c)
            continue
        if not in_word:
            titled = False
        in_word = True
        if not titled and py_cased(c):
            titled = True
            out.append(c.title())
        elif c == "Σ":
            # lowered in context: str.lower() maps everything else one code point at a time
            out.append(low[len(s[:i].lower())])
        else:
            out.append(c.lower())
    return "".join(out)


def lowered_at(s, low, i):
    """s[i] lowered as str.lower() lowers it in the whole text s (final sigma in context)"""
    c = s[i]
    if c == "Σ":
        return low[len(s[:i].lower())]
    return c.lower()


def first_letter(s):
    for i, c in enumerate(s):
        if unicodedata.category(c)[0] == "L":
            return i
    return None


def upper_first(s):
    i = first_letter(s)
    if i is None:
        return s.lower()
    low = s.lower()
    return "".join(c.title() if j == i else lowered_at(s, low, j) for j, c in enumerate(s))


def lower_first(s):
    i = first_letter(s)
    if i is None:
        return s.upper()
    low = s.lower()
    return "".join(lowered_at(s, low, j) if j == i else c.upper() for j, c in enumerate(s))


TEXTS = [
    ("Greek with final sigma", "ΟΔΥΣΣΕΥΣ ΚΑΙ Ο ΚΥΚΛΩΠΑΣ, ΣΟΦΟΣ."),
    ("German ß and ẞ", "Die Straße, der Fuß, GROẞ und groß"),
    ("ligatures and ŉ", "ﬁne ﬀ ﬃ ﬆ ŉ ǰ"),
    ("Armenian ligature", "ﬓ ﬔ և Երևան"),
    ("dotted and dotless i, no locale", "İstanbul ıiIi"),
    ("titlecase digraphs", "ǄǅǆǇǈǉǊǋǌ ǆungla"),
    ("Cherokee and Deseret", "ᏣᎳᎩ ꮳꮃꭹ 𐐔𐐯𐑅𐐨𐑉𐐯𐐻"),
    ("Georgian (title is itself)", "ქართული ᲥᲐᲠᲗᲣᲚᲘ"),
    ("apostrophes keep a word", "don't o’clock rock'n'roll"),
    ("digits start a word", "3rd 21ST 4x4"),
    ("sigma after an ignorable mark", "ΑΣ' ΆΣ ΣΑ Σ"),
    ("Cyrillic and Latin mixed", "мАшИнА and mAcHiNe"),
    ("empty", ""),
]

# Upper first's and Lower first's own texts (task 133), with the brief's examples
FIRST_TEXTS = [
    ("the brief's hELLO wORLD", "hELLO wORLD"),
    ("a quote before the first letter", '"hello'),
    ("the brief's Hello", "Hello"),
    ("a titlecase digraph first", "ǆungla ǄUNGLA"),
    ("ß first", "ßtraße"),
    ("Greek, final sigma after the first letter", "ΣΟΦΟΣ ΚΑΙ ΣΟΦΟΣ"),
    ("Greek in lower case", "οδυσσευς και ο σοφος"),
    ("a lone sigma first", "Σ"),
    ("digits and spaces before it", "  123 abc DEF"),
    ("no letter, cased symbols", "123 ⒶⒷ ⓐⓑ"),
    ("no letter at all", "12-34 !?"),
    ("the first of the text, not of each line", "first line\nsecond line"),
    ("a mark is not a letter", "́abc"),
    ("Cyrillic", "мАшИнА"),
    ("dotted capital I first", "İstanbul"),
]


def made_cases():
    cases = []
    for to in ("upper", "lower", "title"):
        for name, t in TEXTS:
            want = {"upper": t.upper, "lower": t.lower, "title": lambda: title(t)}[to]()
            cases.append({"name": "%s: %s" % (to, name), "params": {"to": to},
                          "in": {"in": val(t)}, "out": {"out": val(want)}})
    for to, rule in (("upperFirst", upper_first), ("lowerFirst", lower_first)):
        for name, t in FIRST_TEXTS + TEXTS:
            cases.append({"name": "%s: %s" % (to, name), "params": {"to": to},
                          "in": {"in": val(t)}, "out": {"out": val(rule(t))}})
    # A byte that isn't UTF-8 is kept (made by hand: Python's str can't hold it)
    cases.append({"name": "upper: a byte that isn't UTF-8 is kept", "params": {"to": "upper"},
                  "in": {"in": {"hex": "61ff62"}}, "out": {"out": {"hex": "41ff42"}}})
    # ... and isn't a letter: the first letter is the one after it
    cases.append({"name": "upperFirst: a byte that isn't UTF-8 is kept and isn't a letter",
                  "params": {"to": "upperFirst"}, "in": {"in": {"hex": "ff61ff42"}},
                  "out": {"out": {"hex": "ff41ff62"}}})
    cases.append({"name": "lowerFirst: a byte that isn't UTF-8 is kept and isn't a letter",
                  "params": {"to": "lowerFirst"}, "in": {"in": {"hex": "ff41ff62"}},
                  "out": {"out": {"hex": "ff61ff42"}}})
    return cases


def table_cases(keep):
    text = "\n".join(chr(cp) for cp in keep)
    files = {"agreed.txt": text, "agreed-upper.txt": "\n".join(chr(cp).upper() for cp in keep),
             "agreed-lower.txt": "\n".join(chr(cp).lower() for cp in keep)}
    cases = [
        {"name": "upper: every code point both versions agree on, one a line",
         "params": {"to": "upper"}, "in": {"in": {"file": "agreed.txt"}},
         "out": {"out": {"file": "agreed-upper.txt"}}},
        {"name": "lower: every code point both versions agree on, one a line",
         "params": {"to": "lower"}, "in": {"in": {"file": "agreed.txt"}},
         "out": {"out": {"file": "agreed-lower.txt"}}},
    ]
    return files, cases


SOURCE = ("Made for task 132; every expected value is from Python's str.upper() and str.lower() "
          "(scripts/bitsmixer/case-oracle.py), on the code points Python's UCD and the engine's "
          "agree on, and Title, Upper first and Lower first (task 133) by this script's own rule")


def main():
    write = "--write" in sys.argv
    keep, out = agreed()
    if "--stats" in sys.argv or write:
        print("Python's Unicode %s, the engine's UCD %s" % (
            unicodedata.unidata_version, open(os.path.join(UCD, "PropList.txt"),
                                              encoding="utf-8").readline().strip()))
        print("compared: %d code points" % len(keep))
        for k, v in out.items():
            print("left out, %s: %d" % (k, v))
    files, tcases = table_cases(keep)
    doc_made = {"source": SOURCE, "made": True, "cases": made_cases()}
    doc_table = {"source": SOURCE, "made": True, "cases": tcases}
    problems = 0
    targets = [(os.path.join(VEC, "made.json"), doc_made), (os.path.join(VEC, "table.json"), doc_table)]
    if write:
        os.makedirs(VEC, exist_ok=True)
        for path, doc in targets:
            with open(path, "w", encoding="utf-8", newline="") as f:
                json.dump(doc, f, ensure_ascii=False, indent=2)
                f.write("\n")
        for name, text in files.items():
            with open(os.path.join(VEC, name), "wb") as f:
                f.write(text.encode("utf-8"))
        print("wrote", len(doc_made["cases"]), "made cases and the table")
        return
    for path, doc in targets:
        with open(path, encoding="utf-8") as f:
            if json.load(f) != doc:
                print("differs:", path)
                problems += 1
    for name, text in files.items():
        with open(os.path.join(VEC, name), "rb") as f:
            if f.read() != text.encode("utf-8"):
                print("differs:", name)
                problems += 1
    print("%d problems" % problems)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
