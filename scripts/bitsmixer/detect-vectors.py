#!/usr/bin/env python3
"""Detect encoding's vectors (task 135), from Python's standard library only.

    python -I scripts/bitsmixer/detect-vectors.py            # checks the file
    python -I scripts/bitsmixer/detect-vectors.py --write    # writes it

Each case's input is made here, and its expected Encoding is the encoding it was made in: a BOM, a
UTF-8 text, ASCII, ISO-2022-JP's 7 bits with its escapes, UTF-16 and UTF-32 by their zero bytes,
and 1,000 bytes of a corpus text (src-shared/encodings/corpus) in its script's usual legacy
encoding, made with encoding-oracle.py's codecs (the standard's tables, whatwg_cjk.py). Not the
cases a detector can't tell apart (Turkish in Windows-1254 reads as Windows-1252 does, letter for
letter but six): the task's report measures all of them. The Candidates record isn't pinned: its
words are the detector's own.

`samples()` is shared with encoding-oracle.py --ops, which writes Decode text's Detect cases from
it.
"""
import importlib.util
import json
import os
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
CORPUS = os.path.join(REPO, "src-shared", "encodings", "corpus")
OUT = os.path.join(REPO, "src-shared", "ops", "text", "detect", "vectors", "made.json")

# (language, encoding): 1,000 bytes of each
LEGACY = [("ja", "shift_jis"), ("ja", "euc-jp"), ("ja", "iso-2022-jp"), ("zh-hans", "gbk"),
          ("zh-hant", "big5"), ("ko", "euc-kr"), ("ru", "windows-1251"), ("el", "windows-1253"),
          ("he", "windows-1255"), ("ar", "windows-1256"), ("th", "windows-874"),
          ("de", "windows-1252"), ("pl", "windows-1250"), ("ja", "utf-16le"), ("ko", "utf-16be")]


def oracle():
    spec = importlib.util.spec_from_file_location("eo", os.path.join(HERE, "encoding-oracle.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def upto(codec, text, limit):
    """The text's first characters in the encoding, at most `limit` bytes"""
    lo, hi = 0, len(text)
    best = b""
    while lo <= hi:
        mid = (lo + hi) // 2
        b, bad = codec.encode(text[:mid])
        assert not bad
        if len(b) <= limit:
            best = b
            lo = mid + 1
        else:
            hi = mid - 1
    return best


def samples(eo=None):
    """(name, bytes, encoding id)"""
    eo = eo or oracle()
    out = [
        ("a UTF-8 BOM", bytes.fromhex("efbbbf") + "Ελληνικά".encode("utf-8"), "utf-8"),
        ("a UTF-16 LE BOM", bytes.fromhex("fffe") + "日本語".encode("utf-16-le"), "utf-16le"),
        ("a UTF-16 BE BOM", bytes.fromhex("feff") + "日本語".encode("utf-16-be"), "utf-16be"),
        ("a UTF-32 LE BOM", bytes.fromhex("fffe0000") + "Aé".encode("utf-32-le"), "utf-32le"),
        ("a UTF-32 BE BOM", bytes.fromhex("0000feff") + "Aé".encode("utf-32-be"), "utf-32be"),
        ("ASCII", b"Plain ASCII text, nothing past it.\n", "utf-8"),
        ("nothing", b"", "utf-8"),
    ]
    for lang in ("ja", "ru", "el", "fr"):
        text = open(os.path.join(CORPUS, lang + ".txt"), encoding="utf-8").read()
        out.append(("%s in UTF-8" % lang, upto(eo.codec_of("utf-8"), text, 1000), "utf-8"))
    en = open(os.path.join(CORPUS, "en.txt"), encoding="utf-8").read()
    for id_ in ("utf-16le", "utf-16be", "utf-32le", "utf-32be"):
        out.append(("English in %s, no BOM: its zero bytes" % id_, upto(eo.codec_of(id_), en, 1000), id_))
    for lang, id_ in LEGACY:
        text = open(os.path.join(CORPUS, lang + ".txt"), encoding="utf-8").read()
        out.append(("%s in %s, 1,000 bytes" % (lang, id_), upto(eo.codec_of(id_), text, 1000), id_))
    return out


def not_text():
    """(name, bytes): binary inputs, which the detector says aren't text (task 144: more than 1 % of
    control bytes); its Encoding is then UTF-8's, the one it names when nothing is text"""
    x, rnd = 144, bytearray()
    while len(rnd) < 4096:
        x = (x * 6364136223846793005 + 1442695040888963407) & ((1 << 64) - 1)
        rnd.append(x >> 56)
    exe = bytearray(512)
    exe[0:2] = b"MZ"
    exe[0x3C] = 0x80
    exe[0x4E:0x4E + 38] = b"This program cannot be run in DOS mode"
    exe[0x80:0x84] = b"PE" + bytes(2)
    return [("random bytes, 4 KiB: not text", bytes(rnd)),
            ("an executable's start: not text", bytes(exe) + bytes(rnd[:1024]))]


def build():
    cases = []
    # Found (task 144): an encoding named, but for the binaries (an empty input is ASCII only)
    for name, data, id_ in samples():
        cases.append({"name": name, "params": {}, "in": {"in": {"hex": data.hex()}},
                      "out": {"encoding": {"text": id_},
                              "found": {"hex": "01"}}})
    for name, data in not_text():
        cases.append({"name": name, "params": {}, "in": {"in": {"hex": data.hex()}},
                      "out": {"encoding": {"text": "utf-8"}, "found": {"hex": "00"}}})
    return {"source": ("Made for task 135 (scripts/bitsmixer/detect-vectors.py): each input is made in "
                       "the encoding its case expects, from the corpus (src-shared/encodings/corpus) "
                       "with encoding-oracle.py's codecs; the clear cases only, the task's report "
                       "measures them all"),
            "made": True, "cases": cases}


def main():
    doc = build()
    text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    if "--write" in sys.argv:
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        with open(OUT, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        print("wrote %s: %d cases" % (os.path.relpath(OUT, REPO), len(doc["cases"])))
        return 0
    same = os.path.exists(OUT) and open(OUT, encoding="utf-8").read() == text
    print("made.json: %s (%d cases)" % ("same as made here" if same else "DIFFERENT", len(doc["cases"])))
    return 0 if same else 1


if __name__ == "__main__":
    sys.exit(main())
