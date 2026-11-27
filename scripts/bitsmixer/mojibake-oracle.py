#!/usr/bin/env python3
"""Fix mojibake's vectors (task 135), from Python's standard library only.

    python -I scripts/bitsmixer/mojibake-oracle.py            # checks the file
    python -I scripts/bitsmixer/mojibake-oracle.py --write    # writes it

The made corpus: clean pieces of the texts in src-shared/encodings/corpus (written for the task,
one per language), each made into mojibake the way it happens: text.encode('utf-8') decoded with a
wrong encoding of Auto's list, once and twice. The single-byte pages decode by the standard's
tables (encoding-oracle.py's Codec: WHATWG's Windows-1252 has the C1 controls where Python's cp1252
has nothing), the CJK ones by whatwg_cjk.py. A piece is kept only where the step can be undone: it
decodes without an error and encodes back to the same bytes (UTF-8 read as Shift_JIS often
can't). Each case expects the clean text back, and What was fixed as the steps' encodings: at each
step the first encoding of Auto's list that gives the text before it (an earlier one that gives
the same text is the same fix). And clean texts, Ã used rightly among them, must come out as they
went in, "nothing to fix".

Task 159: a Wrong encoding chosen (not Auto) is one step, taken when the whole text reads back
cleanly whatever it looks like; its words are "read as ISO-8859-1, now Windows-1253". Where it
doesn't read back cleanly, the rule above with one step at most (fix 1's parts), and when nothing
is taken the words say the first broken spot (why_not_clean). The cases: Greek in Windows-1253
and Cyrillic in Windows-1251 read as ISO-8859-1 (three each, with the same parameters, so the
lifting rule runs them as a list too), the user's all-capitals Greek (no mojibake look at all),
double mojibake undone once, and texts the pair can't read back.

Also a summary of the made corpus for the report (--summary): how many pieces each wrong encoding
could make, once and twice.
"""
import importlib.util
import json
import os
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
CORPUS = os.path.join(REPO, "src-shared", "encodings", "corpus")
OUT = os.path.join(REPO, "src-shared", "ops", "text", "fix-mojibake", "vectors", "made.json")


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


EO = load("encoding_oracle", "encoding-oracle.py")

# Auto's list, in its order (text/mojibake.cpp), and the names the words use
AUTO = ["windows-1252", "iso-8859-1", "windows-1250", "windows-1251", "windows-1253",
        "windows-1254", "windows-1255", "windows-1256", "windows-1257", "windows-1258",
        "windows-874", "ibm437", "ibm850", "ibm852", "ibm866", "ibm737", "ibm869",
        "shift_jis", "gbk", "big5"]
ENTRIES = {e["id"]: e for e in json.load(open(os.path.join(REPO, "src-shared", "encodings",
                                                            "encodings.json"), encoding="utf-8"))["encodings"]}


def short(id_):
    n = ENTRIES[id_]["name"]
    if "(" in n and n.endswith(")"):
        return n[n.rindex("(") + 1:-1]
    return n


def decode(id_, data):
    """The text, or None when it has an error unit"""
    text, bad = EO.codec_of(id_).decode(data)
    return None if bad else text


def encode(id_, text):
    data, bad = EO.codec_of(id_).encode(text)
    return None if bad else data


def misread(text, wrong):
    """text's UTF-8 read with `wrong`, when that can be undone"""
    data = text.encode("utf-8")
    m = decode(wrong, data)
    if m is None or encode(wrong, m) != data:
        return None
    return m


def first_fix(m, before):
    """The first encoding of Auto's list that reads m back to `before`"""
    for w in AUTO:
        b = encode(w, m)
        if b is None:
            continue
        try:
            if b.decode("utf-8") == before:
                return w
        except UnicodeDecodeError:
            pass
    return None


def describe(steps):
    if not steps:
        return "nothing to fix"
    parts = []
    i = 0
    while i < len(steps):
        j = i
        while j < len(steps) and steps[j] == steps[i]:
            j += 1
        n = j - i
        parts.append(short(steps[i]) + (", twice" if n == 2 else ", %d times" % n if n > 2 else ""))
        i = j
    return "UTF-8 read as " + ", then as ".join(parts)


def pieces():
    """A clean piece of each language: its first sentence or so, about 60 characters"""
    out = []
    for name in sorted(os.listdir(CORPUS)):
        if not name.endswith(".txt"):
            continue
        text = open(os.path.join(CORPUS, name), encoding="utf-8").read().split("\n")[0]
        lang = name[:-4]
        cut = 40 if lang in ("ja", "zh-hans", "zh-hant", "ko", "th") else 70
        piece = text[:cut]
        # Whole words where there are spaces
        if " " in piece and len(text) > cut:
            piece = piece[:piece.rindex(" ")]
        out.append((lang, piece))
    return out


_UNIT_ERRORS = []


def utf8_units(data):
    """UTF-8's reading of data as units, in order: (end byte, code point) or (end byte, None) for
    an error unit (Python's decoder: an unfinished sequence's maximal subpart is one unit, as
    WHATWG's)"""
    import codecs
    name = "bm-mojibake-units"
    try:
        codecs.lookup_error(name)
    except LookupError:
        def handler(e):
            _UNIT_ERRORS.append((e.start, e.end))
            return ("", e.end)
        codecs.register_error(name, handler)
    _UNIT_ERRORS.clear()
    text = data.decode("utf-8", errors=name)
    errors = list(_UNIT_ERRORS)
    units, pos, k = [], 0, 0
    chars = iter(text)
    while pos < len(data):
        if k < len(errors) and errors[k][0] == pos:
            pos = errors[k][1]
            units.append((pos, None))
            k += 1
            continue
        c = next(chars)
        pos += len(c.encode("utf-8"))
        units.append((pos, c))
    return units


def fix_parts(text, wrong):
    """Fix mojibake's step in parts (task 135 fix 1), written to ENGINE.md's rule: the text encoded
    with `wrong` a character at a time (a character it can't hold stays as it was and ends a run);
    each run's bytes read as UTF-8; the run cut where a character's bytes and a unit end together;
    a stretch with an error unit stays as it was, character for character, any other is UTF-8's
    reading. (text, places left), or None when the step changes nothing or leaves more characters
    as they were than it reads back as another text"""
    out, marks = [], []

    def run(chars):
        if not chars:
            return
        ends, data = [], b""
        for c in chars:
            data += encode(wrong, c)
            ends.append(len(data))
        units = utf8_units(data)
        si = ui = 0
        while si < len(chars):
            s0, u0 = si, ui
            a, b = ends[si], units[ui][0]
            while a != b:
                if a < b:
                    si += 1
                    a = ends[si]
                else:
                    ui += 1
                    b = units[ui][0]
            group = units[u0:ui + 1]
            src = chars[s0:si + 1]
            if any(c is None for _, c in group):
                out.extend(src)
                marks.extend([1] * len(src))
            else:
                got = [c for _, c in group]
                out.extend(got)
                # a stretch read back as another text: a place fixed
                marks.extend(([2] if got != src else [0]) * len(src))
            si += 1
            ui += 1

    chars = []
    for c in text:
        if encode(wrong, c) is None:
            run(chars)
            chars = []
            out.append(c)
            marks.append(1)
        else:
            chars.append(c)
    run(chars)
    # The marks are per character of the text, in its order: runs of 1 are places left, of 2 fixed
    places = sum(1 for i, m in enumerate(marks) if m == 1 and (i == 0 or marks[i - 1] != 1))
    # What each side weighs: the characters left, the characters read back as another text
    left_chars = marks.count(1)
    fixed_chars = marks.count(2)
    result = "".join(out)
    if result == text or left_chars > fixed_chars:
        return None
    return result, places


def quoted(c):
    """A character in words: “Ω” (U+03A9); a control character by its code point only"""
    cp = ord(c)
    u = "U+%04X" % cp
    if cp < 0x20 or 0x7F <= cp < 0xA0:
        return u
    return "\u201c%s\u201d (%s)" % (c, u)


def single_errors(right, data):
    """A single-byte page's error units: [(start, end)] of each byte it doesn't define"""
    return [(i, i + 1) for i in range(len(data)) if decode(right, data[i:i + 1]) is None]


def why_not_clean(text, wrong, right):
    """The words for a chosen pair's first broken spot: a character `wrong` can't hold, else the
    first unit `right` doesn't read in the text's bytes ("" when it reads back cleanly)"""
    data, ends = b"", []
    for i, c in enumerate(text):
        b = encode(wrong, c)
        if b is None:
            return "character %d, %s, isn't in %s" % (i + 1, quoted(c), short(wrong))
        data += b
        ends.append(len(data))
    if right == "utf-8":
        errs = []
        pos = 0
        for end, c in utf8_units(data):
            if c is None:
                errs.append((pos, end))
            pos = end
    else:
        errs = single_errors(right, data)
    if not errs:
        return ""
    off, end = errs[0]
    k = next(i for i, e in enumerate(ends) if e > off)
    hexs = " ".join("%02X" % x for x in data[off:end])
    return "character %d, %s, %s %s in %s, which %s doesn't read" % (
        k + 1, quoted(text[k]), "gives" if end <= ends[k] else "starts", hexs, short(wrong),
        short(right))


def chosen_words(wrong, right, places=0):
    return "read as %s, now %s" % (short(wrong), short(right)) + left_words(places)


def left_words(places):
    return "" if places == 0 else "; 1 place left as it was" if places == 1 else \
        "; %d places left as they were" % places


def broken(m1, piece, at):
    """m1 (the piece's UTF-8 read as Windows-1252) with the last character of some characters'
    mojibake dropped, as a copy loses a byte's character: `at` names which (indexes into the
    piece's non-ASCII characters; negative from the end)"""
    spans, pos = [], 0
    for c in piece:
        n = len(c.encode("utf-8"))
        if n > 1:
            spans.append((pos, pos + n))
        pos += n
    drop = {spans[i][1] - 1 for i in at}
    return "".join(c for i, c in enumerate(m1) if i not in drop)


CLEAN = [
    ("Portuguese with Ã used rightly", "SÃO PAULO e a ação da população"),
    ("French with « » and …", "Il a dit : « Ça va… »"),
    ("a lone Ã before a space", "Ã é a vogal"),
    ("German", "Größe, Maß und Fuß"),
    ("ASCII", "Plain ASCII, nothing to fix."),
    ("CJK", "日本語のテキスト"),
]


def build():
    cases = []
    summary = {}
    for lang, piece in pieces():
        for w in AUTO:
            m1 = misread(piece, w)
            s = summary.setdefault(w, [0, 0, 0])
            if m1 is None or m1 == piece:
                s[2] += 1
                continue
            s[0] += 1
            step1 = first_fix(m1, piece)
            cases.append({"name": "%s read as %s" % (lang, w), "params": {},
                          "in": {"in": {"text": m1}},
                          "out": {"out": {"text": piece}, "what": {"text": describe([step1])}}})
            m2 = misread(m1, w)
            if m2 is None or m2 == m1:
                continue
            s[1] += 1
            step2 = first_fix(m2, m1)
            cases.append({"name": "%s read as %s, twice" % (lang, w), "params": {},
                          "in": {"in": {"text": m2}},
                          "out": {"out": {"text": piece}, "what": {"text": describe([step2, step1])}}})
    # The brief's own example, and the same with its wrong encoding chosen
    nice = "Café “nice”"
    m = misread(nice, "windows-1252")
    cases.append({"name": "the brief's CafÃ© â€œniceâ€", "params": {}, "in": {"in": {"text": m}},
                  "out": {"out": {"text": nice}, "what": {"text": "UTF-8 read as Windows-1252"}}})
    cases.append({"name": "the brief's CafÃ© â€œniceâ€, Windows-1252 chosen",
                  "params": {"wrong": "windows-1252"}, "in": {"in": {"text": m}},
                  "out": {"out": {"text": nice},
                          "what": {"text": chosen_words("windows-1252", "utf-8")}}})
    # Fix 1: the parts that decode. The user's text, its last U+009D lost (a copy from a web page
    # drops it): the rest is fixed, the broken spot left as it was, never completed
    user = "CafÃ© â€œniceâ€"
    res = fix_parts(user, "windows-1252")
    assert res == ("Café “niceâ€", 1), res
    cases.append({"name": "parts: the user's CafÃ© â€œniceâ€ without its last U+009D", "params": {},
                  "in": {"in": {"text": user}},
                  "out": {"out": {"text": res[0]},
                          "what": {"text": "UTF-8 read as Windows-1252" + left_words(res[1])}}})
    # Pieces of the corpus read as Windows-1252 with spots broken: at the start, in the middle, at
    # the end, several; and spots that outweigh the fixable ones (the text stays as it was)
    for lang, piece in pieces():
        n = sum(1 for c in piece if len(c.encode("utf-8")) > 1)
        if n < 4:
            continue
        m1 = misread(piece, "windows-1252")
        if m1 is None:
            continue
        spots = [("a broken spot at the start", [0]), ("a broken spot in the middle", [n // 2]),
                 ("a broken spot at the end", [n - 1]),
                 ("three broken spots", [0, n // 2, n - 1]),
                 ("broken spots outweighing the fixable ones", list(range(1, n)))]
        for what, at in spots:
            b = broken(m1, piece, at)
            res = fix_parts(b, "windows-1252")
            if res is None:
                assert what.startswith("broken spots outweighing"), (lang, what)
                cases.append({"name": "parts: %s, %s (unchanged)" % (lang, what), "params": {},
                              "in": {"in": {"text": b}},
                              "out": {"out": {"text": b}, "what": {"text": "nothing to fix"}}})
                continue
            cases.append({"name": "parts: %s, %s" % (lang, what), "params": {},
                          "in": {"in": {"text": b}},
                          "out": {"out": {"text": res[0]},
                                  "what": {"text": "UTF-8 read as Windows-1252" + left_words(res[1])}}})
    # A clean text with one mojibake pair among its accents: more places would be left than fixed
    mixed = "Café au lait, résumé Ã©"
    assert fix_parts(mixed, "windows-1252") is None
    cases.append({"name": "parts: clean accents with one pair among them (unchanged)", "params": {},
                  "in": {"in": {"text": mixed}},
                  "out": {"out": {"text": mixed}, "what": {"text": "nothing to fix"}}})
    # A wrong encoding chosen that doesn't fit: nothing fixed, and why (task 159)
    why = why_not_clean(m, "shift_jis", "utf-8")
    assert why.startswith("character 4, ") and why.endswith("isn't in Shift_JIS"), why
    cases.append({"name": "Shift_JIS chosen for Windows-1252's mojibake", "params": {"wrong": "shift_jis"},
                  "in": {"in": {"text": m}},
                  "out": {"out": {"text": m}, "what": {"text": "nothing fixed: " + why}}})
    # Right encoding other than UTF-8: Windows-1251 read as KOI8-R
    ru = "Привет, как дела?"
    koi = decode("koi8-r", encode("windows-1251", ru))
    cases.append({"name": "Windows-1251 read as KOI8-R, both chosen",
                  "params": {"wrong": "koi8-r", "right": "windows-1251"}, "in": {"in": {"text": koi}},
                  "out": {"out": {"text": ru}, "what": {"text": chosen_words("koi8-r", "windows-1251")}}})
    # Task 159: a chosen pair is applied when the text reads back cleanly, whatever it looks like.
    # Three texts per pair with the same parameters: the lifting rule (lift_tests.cpp) runs them as
    # a list too, item by item
    legacy = [
        ("Greek", "windows-1253", ["ΑΓΝΩΣΤΟΣ", "Άγνωστος καλλιτέχνης", "Τα καλύτερα τραγούδια, 1998"]),
        ("Cyrillic", "windows-1251", ["НЕИЗВЕСТНЫЙ", "Неизвестный исполнитель", "Лучшие песни, 1998"]),
    ]
    for lang, enc, texts in legacy:
        for i, t in enumerate(texts):
            ml = decode("iso-8859-1", encode(enc, t))
            assert ml is not None and why_not_clean(ml, "iso-8859-1", enc) == ""
            cases.append({"name": "chosen: %s in %s read as ISO-8859-1 (%d)" % (lang, enc, i + 1),
                          "params": {"wrong": "iso-8859-1", "right": enc}, "in": {"in": {"text": ml}},
                          "out": {"out": {"text": t}, "what": {"text": chosen_words("iso-8859-1", enc)}}})
    # The user's text (ΑΓΝΩΣΤΟΣ read as ISO-8859-1) under Auto: it has no mojibake look at all, so
    # Auto leaves it (unchanged by task 159)
    caps = decode("iso-8859-1", encode("windows-1253", "ΑΓΝΩΣΤΟΣ"))
    cases.append({"name": "Auto: the user's Greek capitals read as ISO-8859-1 look clean (unchanged)",
                  "params": {"right": "windows-1253"}, "in": {"in": {"text": caps}},
                  "out": {"out": {"text": caps}, "what": {"text": "nothing to fix"}}})
    # Not reversible by the chosen pair: a character ISO-8859-1 can't hold; a byte Windows-1253
    # doesn't define (D2, Latin-1's Ò). Both look clean, so the fallback (the rule with one step)
    # takes nothing either
    for name, t in [("a character ISO-8859-1 can't hold", caps + " €"),
                    ("a byte Windows-1253 doesn't define", "ÁÃÒ")]:
        why = why_not_clean(t, "iso-8859-1", "windows-1253")
        assert why, name
        cases.append({"name": "chosen, not reversible: %s" % name,
                      "params": {"wrong": "iso-8859-1", "right": "windows-1253"}, "in": {"in": {"text": t}},
                      "out": {"out": {"text": t}, "what": {"text": "nothing fixed: " + why}}})
    # ASCII only: the same in both
    cases.append({"name": "chosen: ASCII only, nothing to fix",
                  "params": {"wrong": "iso-8859-1", "right": "windows-1253"},
                  "in": {"in": {"text": "Track 01"}},
                  "out": {"out": {"text": "Track 01"}, "what": {"text": "nothing to fix"}}})
    # Double mojibake with the pair chosen: one step, as the user named one
    d1 = misread(nice, "windows-1252")
    d2 = misread(d1, "windows-1252")
    cases.append({"name": "chosen: double mojibake is undone once",
                  "params": {"wrong": "windows-1252"}, "in": {"in": {"text": d2}},
                  "out": {"out": {"text": d1}, "what": {"text": chosen_words("windows-1252", "utf-8")}}})
    # Not clean, but fix 1's parts apply (the rule, one step): the user's text without its last
    # U+009D, its broken spot left as it was
    res = fix_parts(user, "windows-1252")
    cases.append({"name": "chosen, parts: the user's CafÃ© â€œniceâ€ without its last U+009D",
                  "params": {"wrong": "windows-1252"}, "in": {"in": {"text": user}},
                  "out": {"out": {"text": res[0]},
                          "what": {"text": chosen_words("windows-1252", "utf-8", res[1])}}})
    for name, text in CLEAN + [("clean " + lang, piece) for lang, piece in pieces()]:
        cases.append({"name": "unchanged: %s" % name, "params": {}, "in": {"in": {"text": text}},
                      "out": {"out": {"text": text}, "what": {"text": "nothing to fix"}}})
    names = [c["name"] for c in cases]
    assert len(set(names)) == len(names)
    doc = {"source": ("Made for task 135 (scripts/bitsmixer/mojibake-oracle.py): the clean texts are pieces "
                      "of src-shared/encodings/corpus; each mojibake is Python's text.encode('utf-8') "
                      "decoded with a wrong encoding (the standard's tables, whatwg_cjk.py for the CJK "
                      "pages), once and twice, kept where it can be undone. What was fixed: at each step "
                      "the first encoding of Auto's list that gives the text before it."),
           "made": True, "cases": cases}
    return doc, summary


def main():
    doc, summary = build()
    if "--summary" in sys.argv:
        for w in AUTO:
            once, twice, skipped = summary[w]
            print("%-13s once %2d  twice %2d  can't be undone %2d" % (w, once, twice, skipped))
    text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    if "--write" in sys.argv:
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        with open(OUT, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        print("wrote %s: %d cases, %d bytes" % (os.path.relpath(OUT, REPO), len(doc["cases"]), len(text.encode())))
        return 0
    same = os.path.exists(OUT) and open(OUT, encoding="utf-8").read() == text
    print("made.json: %s (%d cases)" % ("same as the oracle gives" if same else "DIFFERENT", len(doc["cases"])))
    return 0 if same else 1


if __name__ == "__main__":
    sys.exit(main())
