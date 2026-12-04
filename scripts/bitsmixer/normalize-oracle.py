#!/usr/bin/env python3
"""Normalise Unicode's and Remove Diacritics' expected outputs, outside the engine (the standard
library only).

    python -I -B scripts/bitsmixer/normalize-oracle.py [--write] [--check]

Two ops in src-shared/ops/text: Normalise Unicode (text.unicode.normalize: NFC, NFD, NFKC, NFKD)
and Remove Diacritics (text.unicode.remove-diacritics: NFD, every Mn dropped, NFC). This script
holds every vector case's parameters and input, and works out each expected output, or the
refusal with the byte offset it names, here, never from the engine.

**Its own UAX #15.** Python's unicodedata has its own Unicode version (unicodedata.unidata_version),
older than the repo's 18.0.0, so the normalisation is written here from UAX #15 on the repo's UCD
files (src-shared/unicode/ucd): UnicodeData.txt's decompositions, combining classes and general
categories, and DerivedNormalizationProps.txt's Full_Composition_Exclusion. It follows the
standard's text step by step, apart from the engine's code: decomposition applied until nothing
changes, the canonical ordering as the standard's exchange of adjacent marks, the composition by
the definition of blocked (every code point between the starter and the mark looked at), Hangul
by the standard's arithmetic. --check runs it on every line of NormalizationTest.txt (all its
parts) and on every assigned code point Part 1 doesn't list, before it is trusted with the
vectors.

**Python's unicodedata where it is the same.** A text whose every code point is assigned in
Python's version, with the same decomposition mapping and combining class there as in the
repo's files (and so the same composition: the stability policy freezes the exclusions of
assigned characters), is also normalised by unicodedata.normalize, and the two must agree; for
Remove Diacritics, with unicodedata.category's Mn. The cases it can't check (a character new
since Python's version) say so in the counts printed.

Without --write the vectors files (and the file their long inputs read) must equal what this
script makes; --write writes them. --check also runs NormalizationTest.txt and checks the two
ops' examples (examples.json): each step's expected text or bytes must be what this script makes
of its graph.
"""
import hashlib
import json
import os
import sys
import unicodedata

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
UCD = os.path.join(REPO, "src-shared", "unicode", "ucd")
TEXT_OPS = os.path.join(REPO, "src-shared", "ops", "text")
FOLDERS = {
    "text.unicode.normalize": "normalize",
    "text.unicode.remove-diacritics": "remove-diacritics",
}
LONG_FILE = "vietnamese-typed.txt"
FORMS = ["nfc", "nfd", "nfkc", "nfkd"]
SOURCES = {
    "text.unicode.normalize": "Made: UAX #15 (Unicode Normalization Forms) on the UCD 18.0.0 files kept in the repo, by scripts/bitsmixer/normalize-oracle.py's own implementation, checked first on every line of NormalizationTest.txt; also by Python's unicodedata.normalize for every case whose characters are unchanged between its Unicode version and 18.0.0",
    "text.unicode.remove-diacritics": "Made: NFD, every code point of general category Mn dropped, NFC (UAX #15 on the UCD 18.0.0 files kept in the repo), by scripts/bitsmixer/normalize-oracle.py's own implementation; also by Python's unicodedata for every case whose characters are unchanged between its Unicode version and 18.0.0",
}


def check(ok, what):
    if not ok:
        raise SystemExit("normalize-oracle: " + what)


# ---- the UCD ------------------------------------------------------------------------------------


def ucd_lines(name):
    with open(os.path.join(UCD, name), encoding="utf-8") as f:
        for line in f:
            line = line.split("#", 1)[0].strip()
            if line:
                yield [x.strip() for x in line.split(";")]


class Ucd:
    def __init__(self):
        self.category = {}  # assigned code point -> general category
        self.ccc = {}  # nonzero combining classes
        self.mapping = {}  # code point -> (compat, [code points]), one level
        first = None
        for f in ucd_lines("UnicodeData.txt"):
            cp = int(f[0], 16)
            if f[1].endswith(", First>"):
                first = cp
                continue
            if f[1].endswith(", Last>"):
                for c in range(first, cp + 1):
                    self.category[c] = f[2]
                continue
            self.category[cp] = f[2]
            if int(f[3]):
                self.ccc[cp] = int(f[3])
            if f[5]:
                parts = f[5].split()
                compat = parts[0].startswith("<")
                self.mapping[cp] = (compat, [int(x, 16) for x in parts[1 if compat else 0:]])
        excluded = set()
        for f in ucd_lines("DerivedNormalizationProps.txt"):
            if f[1] == "Full_Composition_Exclusion":
                a, _, b = f[0].partition("..")
                excluded.update(range(int(a, 16), int(b or a, 16) + 1))
        # The primary composites: canonical mappings, less the full composition exclusions
        self.composite = {}
        for cp, (compat, m) in self.mapping.items():
            if not compat and cp not in excluded:
                check(len(m) == 2, "U+%04X: a primary composite of two code points" % cp)
                self.composite[(m[0], m[1])] = cp

    def version(self):
        with open(os.path.join(UCD, "DerivedNormalizationProps.txt"), encoding="utf-8") as f:
            return f.readline().split("-", 1)[1].rsplit(".txt", 1)[0]


U = Ucd()

# ---- UAX #15 ------------------------------------------------------------------------------------

S_BASE, L_BASE, V_BASE, T_BASE = 0xAC00, 0x1100, 0x1161, 0x11A7
L_COUNT, V_COUNT, T_COUNT = 19, 21, 28
N_COUNT = V_COUNT * T_COUNT
S_COUNT = L_COUNT * N_COUNT


def ccc(c):
    return U.ccc.get(c, 0)


def decompose(cps, compat):
    """D68/D65: each mapping applied again and again until no code point has one; Hangul
    syllables by section 3.12's arithmetic"""
    out = list(cps)
    changed = True
    while changed:
        changed, nxt = False, []
        for c in out:
            if S_BASE <= c < S_BASE + S_COUNT:
                s = c - S_BASE
                nxt += [L_BASE + s // N_COUNT, V_BASE + (s % N_COUNT) // T_COUNT]
                if s % T_COUNT:
                    nxt.append(T_BASE + s % T_COUNT)
                changed = True
            elif c in U.mapping and (compat or not U.mapping[c][0]):
                nxt += U.mapping[c][1]
                changed = True
            else:
                nxt.append(c)
        out = nxt
    return out


def reorder(cps):
    """D109, the canonical ordering algorithm: exchange two adjacent code points A B when
    ccc(A) > ccc(B) > 0, until no such pair is left"""
    out = list(cps)
    done = False
    while not done:
        done = True
        for i in range(len(out) - 1):
            a, b = ccc(out[i]), ccc(out[i + 1])
            if a > b > 0:
                out[i], out[i + 1] = out[i + 1], out[i]
                done = False
    return out


def primary(a, b):
    if L_BASE <= a < L_BASE + L_COUNT and V_BASE <= b < V_BASE + V_COUNT:
        return S_BASE + ((a - L_BASE) * V_COUNT + (b - V_BASE)) * T_COUNT
    if S_BASE <= a < S_BASE + S_COUNT and (a - S_BASE) % T_COUNT == 0 and T_BASE < b < T_BASE + T_COUNT:
        return a + (b - T_BASE)
    return U.composite.get((a, b))


def compose(cps):
    """D117, the canonical composition algorithm: each code point C after the first, if the last
    starter L before it isn't blocked from it (D115: some code point B between them with ccc(B)
    = 0 or ccc(B) >= ccc(C)) and L C has a primary composite, L becomes it and C goes"""
    out = []
    last = None  # the last starter's index in out
    for c in cps:
        if last is not None:
            blocked = any(ccc(b) == 0 or ccc(b) >= ccc(c) for b in out[last + 1:])
            p = None if blocked else primary(out[last], c)
            if p is not None:
                out[last] = p
                continue
        if ccc(c) == 0:
            last = len(out)
        out.append(c)
    return out


def nf(form, cps):
    compat = form in ("nfkc", "nfkd")
    out = reorder(decompose(cps, compat))
    return compose(out) if form in ("nfc", "nfkc") else out


def greek_dialytika(starter, c):
    """A U+0308 on a Greek letter: its starter in the decomposition in U+0370..U+03FF"""
    return c == 0x0308 and starter is not None and 0x0370 <= starter <= 0x03FF


def without_marks(cps, keep_dialytika=False):
    out, starter = [], None
    for c in reorder(decompose(cps, False)):
        if ccc(c) == 0:
            starter = c
        if U.category.get(c) == "Mn" and not (keep_dialytika and greek_dialytika(starter, c)):
            continue
        out.append(c)
    return compose(out)


def to_cps(s):
    return [ord(c) for c in s]


def to_str(cps):
    return "".join(chr(c) for c in cps)


# ---- Python's unicodedata, where its version agrees ---------------------------------------------

PY_CHECKED = {"same": 0, "newer": 0}


def unchanged(s):
    """Every code point assigned in Python's version with the general category, combining class
    and decomposition mapping the repo's files give it"""
    for ch in s:
        c = ord(ch)
        if c not in U.category or unicodedata.category(ch) != U.category[c]:
            return False
        if unicodedata.combining(ch) != ccc(c):
            return False
        d = unicodedata.decomposition(ch).split()
        compat = bool(d) and d[0].startswith("<")
        have = (compat, [int(x, 16) for x in d[1 if compat else 0:]]) if d else None
        if have != U.mapping.get(c):
            return False
    return True


def cross(kind, s, got, keep_dialytika=False):
    if not unchanged(s):
        PY_CHECKED["newer"] += 1
        return
    if kind == "remove":
        kept, starter = [], None
        for c in unicodedata.normalize("NFD", s):
            if unicodedata.combining(c) == 0:
                starter = ord(c)
            if unicodedata.category(c) != "Mn" or (keep_dialytika and greek_dialytika(starter, ord(c))):
                kept.append(c)
        want = unicodedata.normalize("NFC", "".join(kept))
    else:
        want = unicodedata.normalize(kind.upper(), s)
    check(want == got, "unicodedata disagrees on %s of %r: %r, not %r" % (kind, s, want, got))
    PY_CHECKED["same"] += 1


# ---- the ops ------------------------------------------------------------------------------------


class Refused(Exception):
    def __init__(self, key, values):
        super().__init__(key)
        self.key, self.values = key, values


def utf8_or_refuse(data):
    """The text, or the WHATWG decoder's first error at its sequence's first byte"""
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError as e:
        raise Refused("badUtf8", {"offset": str(e.start)})


def run_normalize(params, data):
    form = params.get("form", "nfc")
    s = utf8_or_refuse(data)
    got = to_str(nf(form, to_cps(s)))
    if len(s) < 5000:
        cross(form, s, got)
    return got.encode("utf-8")


def run_remove(params, data):
    keep = params.get("keepDialytika", False)
    s = utf8_or_refuse(data)
    got = to_str(without_marks(to_cps(s), keep))
    if len(s) < 5000:
        cross("remove", s, got, keep)
    return got.encode("utf-8")


OPS = {"text.unicode.normalize": run_normalize, "text.unicode.remove-diacritics": run_remove}


# ---- the vectors --------------------------------------------------------------------------------


def typed_order(s):
    """Text as a keyboard that types the base letter, then the tone, then the vowel's mark gives
    it: each character decomposed, its marks reversed (dot below after the circumflex, out of
    the canonical order)"""
    out = []
    for c in s:
        d = decompose([ord(c)], False)
        out += [d[0]] + d[1:][::-1]
    return to_str(out)


VIETNAMESE = (
    "Tiếng Việt là ngôn ngữ của người Việt và là ngôn ngữ chính thức tại Việt Nam. "
    "Hà Nội, Huế, Đà Nẵng và Thành phố Hồ Chí Minh là những thành phố lớn. "
    "Phở, bánh mì, bún chả và gỏi cuốn được nhiều người yêu thích. "
    "Chữ Quốc ngữ dùng các dấu thanh: ngang, huyền, sắc, hỏi, ngã, nặng; "
    "và các dấu phụ: ă, â, ê, ô, ơ, ư, đ. Những từ như khuyến khích, nghiêng ngả, "
    "thưởng thức, lặng lẽ, rực rỡ và mặt trời đều có nhiều dấu chồng lên nhau.\n"
)


def long_text():
    """About 100 KB of Vietnamese as typed (marks out of canonical order), an excerpt starting
    where a combining run crosses both the runner's 4 KiB pieces (byte 4096) and the ops' step of
    65,536 code points"""
    unit = typed_order(VIETNAMESE)
    body = unit * (100000 // len(unit.encode("utf-8")) + 2)

    def inside(t, k):
        return ccc(ord(t[k])) != 0 and ccc(ord(t[k - 1])) != 0

    for k in range(len(unit)):
        if ccc(ord(unit[k])):
            continue
        out = body[k:]
        at = len(out.encode("utf-8")[:4096].decode("utf-8", "ignore"))
        if inside(out, 65536) and (inside(out, at) or inside(out, at + 1)):
            return out.encode("utf-8")
    raise SystemExit("normalize-oracle: no excerpt has a run across both cuts")


def value_of(data):
    try:
        return {"text": data.decode("utf-8")}
    except UnicodeDecodeError:
        return {"hex": data.hex()}


class Cases:
    def __init__(self, op):
        self.op = op
        self.cases = []

    def add(self, name, params, data, file=None, concat=0):
        fn = OPS[self.op]
        case = {"name": name, "params": params}
        if concat:
            case["in"] = {"in": {"concat": [{"file": file}] * concat}}
        elif file:
            case["in"] = {"in": {"file": file}}
        else:
            case["in"] = {"in": value_of(data)}
        try:
            out = fn(params, data)
            if file:
                case["out"] = {"out": {"sha256": hashlib.sha256(out).hexdigest()}}
            else:
                case["out"] = {"out": value_of(out)}
        except Refused as r:
            case["error"] = {"key": f"{self.op}.errors.{r.key}", "values": r.values}
        self.cases.append(case)
        return case

    def expect(self, name, params, text, want):
        case = self.add(name, params, text.encode("utf-8"))
        check(case.get("out", {}).get("out") == {"text": want},
              f"{self.op} / {name}: {case.get('out') or case.get('error')}, not {want!r}")

    def refuse(self, name, params, data, offset):
        case = self.add(name, params, data)
        got = case.get("error", {})
        check(got.get("values") == {"offset": str(offset)},
              f"{self.op} / {name}: refused at {offset}, not {got or case['out']}")


# Each input under the four forms: (name, text)
NORMALIZE_TEXTS = [
    ("ASCII", "Hello, World! 0123456789 ~"),
    ("Latin, composed", "café crème brûlée, naïve façade, Ærøskøbing, Ångström, Dvořák, Łódź"),
    ("Latin, decomposed",
     "café crème brûlée, naïve façade, Ångström, Dvořák"),
    ("Greek, monotonic", "Ελληνικά: η γλώσσα, ο άνθρωπος, ϊ ΐ ΰ"),
    ("Greek, polytonic", "Ἀρχὴ ἥμισυ παντός· ὦ Ὀδυσσεῦ, ᾠδή ᾅδης"),
    ("Greek, iota subscript typed before the accent", "ῴ ᾀ ῇ"),
    ("Vietnamese, composed", "Tiếng Việt: người, phở, Hà Nội, Đà Nẵng, khuyến khích, rực rỡ"),
    ("Vietnamese, typed with the dot below last", typed_order("Tiếng Việt: Hà Nội, Đà Nẵng, mặt trời, ậ ệ ộ ợ ự")),
    ("Hangul, syllables", "한국어 문장: 안녕하세요, 각 갂 힣"),
    ("Hangul, conjoining jamo", "한국어 각"),
    ("Hangul, a syllable and a trailing consonant", "각 한"),
    ("Hangul, compatibility jamo", "ㄱㅏ ㅎㅏㄴ ㄲ"),
    ("compatibility: ligatures", "ﬁnancial ﬂow, ﬀ ﬃ ﬄ ﬆ"),
    ("compatibility: circled and parenthesised", "① ② ③ ⑩ ⑴ ㉑"),
    ("compatibility: full-width and half-width", "ＡＢＣ　１２３　ｈｅｌｌｏ！ ｶﾀｶﾅ ﾟ"),
    ("compatibility: signs", "Å Ω K x² ½ ㎏ ™ № ℃"),
    ("compatibility: an Arabic ligature", "محمد ﷺ"),
    ("singletons", "Å Ω K ʹ ; · `"),
    ("composition exclusions", "क़ख़ग़ ড় གྷ יִ ⫝̸"),
    ("non-starter decompositions", "ΐ ཱཱི ཱུ ཱྀ"),
    ("astral: musical symbols", "\U0001D15E \U0001D160 \U0001D157\U0001D165"),
    ("astral: mathematical letters", "\U0001D400\U0001D401\U0001D402 \U0001D7CF\U0001D7D0"),
    ("astral: emoji", "😀 👍🏽 👩‍💻 ❤️"),
    ("astral: a CJK compatibility ideograph", "\U0002F800 \U0002FA1D"),
    ("astral: a Kaithi composite", "\U00011099\U000110BA \U0001109A"),
    ("astral: Kirat Rai vowel signs typed in two parts",
     "\U00016D44\U00016D63\U00016D67 \U00016D44\U00016D67\U00016D67"),
    ("empty", ""),
]

REMOVE_TEXTS = [
    ("café", "café", "cafe"),
    ("Ελληνικά", "Ελληνικά", "Ελληνικα"),
    ("Ångström", "Ångström", "Angstrom"),
    ("naïve résumé", "naïve résumé", "naive resume"),
    ("Ångström with the Angstrom sign", "Ångström", "Angstrom"),
    ("decomposed input", "café naïve", "cafe naive"),
]
REMOVE_MORE = [
    ("the kept letters", "ø ł đ ß æ œ ı Ø Ł Đ Æ Œ ħ ŧ"),
    ("Latin", "Dvořák, Łódź, São Paulo, Zürich, Kraków, Ærøskøbing, façade, Øresund"),
    ("Vietnamese", "Tiếng Việt: người, phở, Hà Nội, Đà Nẵng, khuyến khích"),
    ("Vietnamese, typed", typed_order("Tiếng Việt: mặt trời, rực rỡ")),
    ("Greek, polytonic", "Ἀρχὴ ἥμισυ παντός· ᾠδή"),
    ("Hebrew with points", "שָׁלוֹם עֲלֵיכֶם"),
    ("Arabic with vowel marks", "مَرْحَبًا بِكُمْ"),
    ("spacing marks (Mc) kept: Hindi", "किताब पानी"),
    ("spacing marks (Mc) kept: Bengali", "কেমন আছেন"),
    ("enclosing marks (Me) kept: a keycap", "1⃣ #⃣"),
    ("an emoji keycap: its variation selector is Mn", "1️⃣"),
    ("compatibility characters stay", "ﬁ ① ＡＢＣ ½"),
    ("Hangul stays", "한국어 문장"),
    ("astral", "\U0001D15E 😀 \U0001109A"),
    ("ASCII", "Hello, World!"),
    ("empty", ""),
]

# Keep the Greek dialytika: (name, text, without it, with it)
DIALYTIKA = [
    ("Greek: Ευρωπαϊκή", "Ευρωπαϊκή", "Ευρωπαικη", "Ευρωπαϊκη"),
    ("Greek: πρωτεΐνη", "πρωτεΐνη", "πρωτεινη", "πρωτεϊνη"),
    ("Greek capitals: ΠΡΩΤΕΪΝΗ", "ΠΡΩΤΕΪΝΗ", "ΠΡΩΤΕΙΝΗ", "ΠΡΩΤΕΪΝΗ"),
    ("Greek without a dialytika: ρολόι", "ρολόι", "ρολοι", "ρολοι"),
    ("Greek, polytonic: Ἀχαΐα (U+1FD3)", "\u1f08\u03c7\u03b1\u1fd3\u03b1", "Αχαια", "Αχαϊα"),
    ("Greek, polytonic: ῒ (U+1FD2)", "\u1fd2", "ι", "ϊ"),
    ("Greek: U+0344 is a dialytika and a tonos", "\u03b9\u0344", "ι", "ϊ"),
    ("Latin: naïve", "naïve", "naive", "naive"),
    ("Greek and Latin: Ευρωπαϊκή naïve", "Ευρωπαϊκή naïve", "Ευρωπαικη naive", "Ευρωπαϊκη naive"),
]

# Other scripts' nonspacing marks named in the op's words: (name, text, want)
REMOVE_SCRIPTS = [
    ("Thai vowel and tone marks", "สวัสดี", "สวสด"),
    ("Thai, a tone mark", "ขอบคุณครับ ไม่", "ขอบคณครบ ไม"),
    ("the kana voicing marks", "が ぱ ガ", "か は カ"),
]

REFUSALS = [
    ("Latin-1 ï", b"na\xefve", 2),
    ("cut short at the end", b"caf\xc3", 3),
    ("after a combining mark", b"e\xcc\x81\xff", 3),
    ("inside a combining run, cut short", b"a\xcc\x81\xcc", 3),
    ("overlong", b"\xc0\xaf", 0),
    ("a surrogate", b"ok \xed\xa0\x80", 3),
    ("past U+10FFFF", b"x\xf4\x90\x80\x80", 1),
    ("a lone continuation byte", b"Ha Noi \x80", 7),
]


def all_cases():
    long_ = long_text()
    norm, rem = Cases("text.unicode.normalize"), Cases("text.unicode.remove-diacritics")
    for name, text in NORMALIZE_TEXTS:
        for form in FORMS:
            norm.add(f"{form}: {name}", {"form": form}, text.encode("utf-8"))
    must = [
        ("nfc", "é", "é"),
        ("nfd", "é", "é"),
        ("nfkc", "ﬁ", "fi"),
        ("nfkc", "①", "1"),
        ("nfkc", "ＡＢＣ", "ABC"),
        ("nfc", "Å", "Å"),
        ("nfc", "각", "각"),
        ("nfd", "각", "각"),
        ("nfc", "ậ", "ậ"),
        ("nfc", "क़", "क़"),
    ]
    for form, text, want in must:
        got = to_str(nf(form, to_cps(text)))
        check(got == want, f"{form}({text!r}) is {got!r}, not {want!r}")
    for name, data, at in REFUSALS:
        for form in ("nfc", "nfkd"):
            norm.refuse(f"{form}: refused, {name}", {"form": form}, data, at)
    for form in FORMS:
        norm.add(f"{form}: Vietnamese as typed, 100 KB", {"form": form}, long_, file=LONG_FILE)
    for form in ("nfc", "nfd"):
        norm.add(f"{form}: Vietnamese as typed, 1.3 MB", {"form": form}, long_ * 18,
                 file=LONG_FILE, concat=18)
    for name, text, want in REMOVE_TEXTS:
        rem.expect(name, {}, text, want)
    for name, text in REMOVE_MORE:
        rem.add(name, {}, text.encode("utf-8"))
    kept = rem.cases[len(REMOVE_TEXTS)]
    check(kept["out"]["out"]["text"] == kept["in"]["in"]["text"], "the kept letters changed")
    for name in ("spacing marks (Mc) kept: Hindi", "spacing marks (Mc) kept: Bengali",
                 "enclosing marks (Me) kept: a keycap"):
        c = next(x for x in rem.cases if x["name"] == name)
        check(c["out"]["out"] == c["in"]["in"], f"{name}: changed")
    for name, text, off, on in DIALYTIKA:
        rem.expect(f"keepDialytika off: {name}", {"keepDialytika": False}, text, off)
        rem.expect(f"keepDialytika on: {name}", {"keepDialytika": True}, text, on)
    for name, text, want in REMOVE_SCRIPTS:
        rem.expect(name, {}, text, want)
    for name, data, at in REFUSALS:
        rem.refuse(f"refused, {name}", {}, data, at)
    rem.refuse("keepDialytika on: refused, Latin-1 ï", {"keepDialytika": True}, b"na\xefve", 2)
    rem.add("Vietnamese as typed, 100 KB", {}, long_, file=LONG_FILE)
    rem.add("Vietnamese as typed, 1.3 MB", {}, long_ * 18, file=LONG_FILE, concat=18)
    rem.add("keepDialytika on: Vietnamese as typed, 100 KB", {"keepDialytika": True}, long_,
            file=LONG_FILE)
    return long_, [norm, rem]


def vectors_doc(c):
    names = [x["name"] for x in c.cases]
    check(len(names) == len(set(names)), f"{c.op}: case names once each")
    return {"source": SOURCES[c.op], "made": True, "cases": c.cases}


# ---- NormalizationTest.txt ----------------------------------------------------------------------


def normalization_test():
    """Every line's five columns under the four forms (the file's invariants), then every assigned
    code point not in Part 1 as its own normal form in all four"""
    path = os.path.join(UCD, "NormalizationTest.txt")
    with open(path, encoding="utf-8") as f:
        first = f.readline()
    check(U.version() in first, "NormalizationTest.txt is " + first.strip())
    part, lines_, part1 = None, 0, set()
    counts = {}
    for f in ucd_lines("NormalizationTest.txt"):
        if f[0].startswith("@Part"):
            part = f[0].split()[0]
            continue
        c = [[int(x, 16) for x in col.split()] for col in f[:5]]
        c1, c2, c3, c4, c5 = c
        if part == "@Part1":
            part1.add(c1[0])
        want = {
            "nfc": [(c1, c2), (c2, c2), (c3, c2), (c4, c4), (c5, c4)],
            "nfd": [(c1, c3), (c2, c3), (c3, c3), (c4, c5), (c5, c5)],
            "nfkc": [(x, c4) for x in c],
            "nfkd": [(x, c5) for x in c],
        }
        for form, pairs in want.items():
            for src, dst in pairs:
                check(nf(form, src) == dst, "%s %s: %s of %s" % (part, " ".join("%04X" % x for x in c1),
                                                                form, src))
        lines_ += 1
        counts[part] = counts.get(part, 0) + 1
    single = 0
    for cp in U.category:
        if cp in part1 or 0xD800 <= cp <= 0xDFFF:
            continue
        for form in FORMS:
            check(nf(form, [cp]) == [cp], "U+%04X isn't its own %s" % (cp, form))
        single += 1
    print("normalize-oracle: NormalizationTest.txt, %d lines (%s), 0 different; %d code points"
          " not in Part 1, each its own normal form" % (
              lines_, ", ".join("%s %d" % (k[1:], v) for k, v in counts.items()), single))


# ---- the examples -------------------------------------------------------------------------------


def value_bytes(v):
    return v["text"].encode("utf-8") if "text" in v else bytes.fromhex(v["hex"])


def run_example(ex):
    nodes = ex["graph"]["nodes"]
    src = {w["to"].split(".")[0]: w["from"].split(".")[0] for w in ex["graph"]["wires"]}
    cache = {}

    def val(n):
        if n not in cache:
            node = nodes[n]
            if node["type"] == "input":
                cache[n] = value_bytes(node["value"])
            else:
                cache[n] = OPS[node["op"]](node.get("params", {}), val(src[n]))
        return cache[n]

    bad = []
    for st in ex["steps"]:
        n = st["request"]["node"]
        want = st["expect"]
        try:
            got = val(n)
        except Refused as r:
            if want.get("error") != f"{nodes[n]['op']}.errors.{r.key}":
                bad.append(f"{st['name']}: refused {r.key} {r.values}")
            continue
        if "out" not in want or value_bytes(want["out"]) != got:
            bad.append(f"{st['name']}: {got[:60]!r}")
    return bad


def check_examples():
    ok = True
    for op, folder in FOLDERS.items():
        path = os.path.join(TEXT_OPS, folder, "examples.json")
        if not os.path.exists(path):
            print("normalize-oracle: no", os.path.relpath(path, REPO))
            ok = False
            continue
        with open(path, encoding="utf-8") as f:
            for ex in json.load(f)["examples"]:
                for b_ in run_example(ex):
                    print(f"DIFFERENT example {op}/{ex['id']}: {b_}")
                    ok = False
    return ok


def main():
    args = sys.argv[1:]
    write = "--write" in args
    if "--check" in args:
        normalization_test()
    long_, groups = all_cases()
    bad = False
    for c in groups:
        path = os.path.join(TEXT_OPS, FOLDERS[c.op], "vectors", LONG_FILE)
        have = open(path, "rb").read() if os.path.exists(path) else None
        if write and have != long_:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as f:
                f.write(long_)
            print("wrote", os.path.relpath(path, REPO))
        elif not write and have != long_:
            print("DIFFERENT:", os.path.relpath(path, REPO), "isn't what normalize-oracle.py makes (--write)")
            bad = True
    for c in groups:
        path = os.path.join(TEXT_OPS, FOLDERS[c.op], "vectors", "made.json")
        want = json.dumps(vectors_doc(c), indent=2, ensure_ascii=False) + "\n"
        if write:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(want)
            print("wrote", os.path.relpath(path, REPO), len(c.cases), "cases")
            continue
        have = open(path, encoding="utf-8").read() if os.path.exists(path) else ""
        if have != want:
            print("DIFFERENT:", os.path.relpath(path, REPO), "isn't what normalize-oracle.py makes (--write)")
            bad = True
        else:
            print("normalize-oracle:", os.path.relpath(path, REPO), len(c.cases), "cases, 0 different")
    print("normalize-oracle: Python %s's unicodedata (Unicode %s) agreed on %d outputs; %d hold a"
          " character it has differently or not at all" % (
              sys.version.split()[0], unicodedata.unidata_version, PY_CHECKED["same"], PY_CHECKED["newer"]))
    if "--check" in args:
        if check_examples():
            print("normalize-oracle: the examples' results are the oracle's")
        else:
            bad = True
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
