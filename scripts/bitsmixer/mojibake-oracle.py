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
                  "out": {"out": {"text": nice}, "what": {"text": "UTF-8 read as Windows-1252"}}})
    # A wrong encoding chosen that doesn't fit: nothing to fix
    cases.append({"name": "Shift_JIS chosen for Windows-1252's mojibake", "params": {"wrong": "shift_jis"},
                  "in": {"in": {"text": m}},
                  "out": {"out": {"text": m}, "what": {"text": "nothing to fix"}}})
    # Right encoding other than UTF-8: Windows-1251 read as KOI8-R
    ru = "Привет, как дела?"
    koi = decode("koi8-r", encode("windows-1251", ru))
    cases.append({"name": "Windows-1251 read as KOI8-R, both chosen",
                  "params": {"wrong": "koi8-r", "right": "windows-1251"}, "in": {"in": {"text": koi}},
                  "out": {"out": {"text": ru}, "what": {"text": "Windows-1251 read as KOI8-R"}}})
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
