#!/usr/bin/env python3
"""The charset name table of src-shared/cpp/bineye/text/charset_names.cpp (MIME header decode's
charset names), made from the WHATWG Encoding Standard's labels, written out below, and IANA's
Character Sets registry (src-shared/iana/character-sets-1.csv, its README the source and date):

- WHATWG: each label to the encoding WHATWG gives it (ISO-8859-1 and US-ASCII as windows-1252,
  TIS-620 as windows-874, UTF-16 as UTF-16LE...): charset names are read as browsers read them;
- IANA: the registry's names, preferred MIME names and aliases for the charsets below, each to the
  encoding WHATWG gives that charset, or the engine's own where WHATWG has none (UTF-32 with its
  byte order, the DOS code pages), where WHATWG hasn't the name;
- Microsoft: code page names neither list has, for code pages the engine has;
- the engine's own id for an encoding no list names.

A name is taken from the first of these that has it. The CSV must be the one the README names
(its SHA-256), with --check or --write alike. --check (the default) checks that the table in
charset_names.cpp is what this script makes; --write writes it.

  python -I -B scripts/bitsmixer/charset-names.py [--check | --write]
"""
import csv
import hashlib
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CSV = os.path.join(REPO, "src-shared", "iana", "character-sets-1.csv")
CPP = os.path.join(REPO, "src-shared", "cpp", "bineye", "text", "charset_names.cpp")
README = os.path.join(REPO, "src-shared", "iana", "README.md")

# The Encoding Standard's "Names and labels", for the encodings the engine has: id -> labels
WHATWG = {
    "utf-8": "unicode-1-1-utf-8 unicode11utf8 unicode20utf8 utf-8 utf8 x-unicode20utf8",
    "ibm866": "866 cp866 csibm866 ibm866",
    "iso-8859-2": "csisolatin2 iso-8859-2 iso-ir-101 iso8859-2 iso88592 iso_8859-2 iso_8859-2:1987 l2 latin2",
    "iso-8859-3": "csisolatin3 iso-8859-3 iso-ir-109 iso8859-3 iso88593 iso_8859-3 iso_8859-3:1988 l3 latin3",
    "iso-8859-4": "csisolatin4 iso-8859-4 iso-ir-110 iso8859-4 iso88594 iso_8859-4 iso_8859-4:1988 l4 latin4",
    "iso-8859-5": "csisolatincyrillic cyrillic iso-8859-5 iso-ir-144 iso8859-5 iso88595 iso_8859-5 iso_8859-5:1988",
    "iso-8859-6": "arabic asmo-708 csiso88596e csiso88596i csisolatinarabic ecma-114 iso-8859-6 iso-8859-6-e "
                  "iso-8859-6-i iso-ir-127 iso8859-6 iso88596 iso_8859-6 iso_8859-6:1987",
    "iso-8859-7": "csisolatingreek ecma-118 elot_928 greek greek8 iso-8859-7 iso-ir-126 iso8859-7 iso88597 "
                  "iso_8859-7 iso_8859-7:1987 sun_eu_greek",
    "iso-8859-8": "csiso88598e csisolatinhebrew hebrew iso-8859-8 iso-8859-8-e iso-ir-138 iso8859-8 iso88598 "
                  "iso_8859-8 iso_8859-8:1988 visual "
                  "csiso88598i iso-8859-8-i logical",  # WHATWG's ISO-8859-8-I: the same bytes
    "iso-8859-10": "csisolatin6 iso-8859-10 iso-ir-157 iso8859-10 iso885910 l6 latin6",
    "iso-8859-13": "iso-8859-13 iso8859-13 iso885913",
    "iso-8859-14": "iso-8859-14 iso8859-14 iso885914",
    "iso-8859-15": "csisolatin9 iso-8859-15 iso8859-15 iso885915 iso_8859-15 l9",
    "iso-8859-16": "iso-8859-16",
    "koi8-r": "cskoi8r koi koi8 koi8-r koi8_r",
    "koi8-u": "koi8-ru koi8-u",
    "macintosh": "csmacintosh mac macintosh x-mac-roman",
    "windows-874": "dos-874 iso-8859-11 iso8859-11 iso885911 tis-620 windows-874",
    "windows-1250": "cp1250 windows-1250 x-cp1250",
    "windows-1251": "cp1251 windows-1251 x-cp1251",
    "windows-1252": "ansi_x3.4-1968 ascii cp1252 cp819 csisolatin1 ibm819 iso-8859-1 iso-ir-100 iso8859-1 "
                    "iso88591 iso_8859-1 iso_8859-1:1987 l1 latin1 us-ascii windows-1252 x-cp1252",
    "windows-1253": "cp1253 windows-1253 x-cp1253",
    "windows-1254": "cp1254 csisolatin5 iso-8859-9 iso-ir-148 iso8859-9 iso88599 iso_8859-9 iso_8859-9:1989 l5 "
                    "latin5 windows-1254 x-cp1254",
    "windows-1255": "cp1255 windows-1255 x-cp1255",
    "windows-1256": "cp1256 windows-1256 x-cp1256",
    "windows-1257": "cp1257 windows-1257 x-cp1257",
    "windows-1258": "cp1258 windows-1258 x-cp1258",
    "x-mac-cyrillic": "x-mac-cyrillic x-mac-ukrainian",
    "gbk": "chinese csgb2312 csiso58gb231280 gb2312 gb_2312 gb_2312-80 gbk iso-ir-58 x-gbk",
    "gb18030": "gb18030",
    "big5": "big5 big5-hkscs cn-big5 csbig5 x-x-big5",
    "euc-jp": "cseucpkdfmtjapanese euc-jp x-euc-jp",
    "iso-2022-jp": "csiso2022jp iso-2022-jp",
    "shift_jis": "csshiftjis ms932 ms_kanji shift-jis shift_jis sjis windows-31j x-sjis",
    "euc-kr": "cseuckr csksc56011987 euc-kr iso-ir-149 korean ks_c_5601-1987 ks_c_5601-1989 ksc5601 ksc_5601 "
              "windows-949",
    "utf-16be": "unicodefffe utf-16be",
    "utf-16le": "csunicode iso-10646-ucs-2 ucs-2 unicode unicodefeff utf-16 utf-16le",
}

# IANA registry entries (by Name) -> the engine encoding WHATWG gives that charset, or the engine's
# own where WHATWG has none (UTF-32 with a byte order, the DOS code pages)
IANA = {
    "US-ASCII": "windows-1252", "UTF-8": "utf-8", "UTF-16": "utf-16le", "UTF-16LE": "utf-16le",
    "UTF-16BE": "utf-16be", "UTF-32LE": "utf-32le", "UTF-32BE": "utf-32be",
    "ISO_8859-1:1987": "windows-1252", "ISO_8859-2:1987": "iso-8859-2", "ISO_8859-3:1988": "iso-8859-3",
    "ISO_8859-4:1988": "iso-8859-4", "ISO_8859-5:1988": "iso-8859-5", "ISO_8859-6:1987": "iso-8859-6",
    "ISO_8859-6-E": "iso-8859-6", "ISO_8859-6-I": "iso-8859-6", "ISO_8859-7:1987": "iso-8859-7",
    "ISO_8859-8:1988": "iso-8859-8", "ISO_8859-8-E": "iso-8859-8", "ISO_8859-8-I": "iso-8859-8",
    "ISO_8859-9:1989": "windows-1254", "ISO-8859-10": "iso-8859-10", "ISO-8859-13": "iso-8859-13",
    "ISO-8859-14": "iso-8859-14", "ISO-8859-15": "iso-8859-15", "ISO-8859-16": "iso-8859-16",
    "TIS-620": "windows-874", "windows-874": "windows-874",
    **{"windows-125%d" % i: "windows-125%d" % i for i in range(9)},
    "macintosh": "macintosh", "IBM437": "ibm437", "IBM850": "ibm850", "IBM852": "ibm852",
    "IBM866": "ibm866", "IBM869": "ibm869", "KOI8-R": "koi8-r", "KOI8-U": "koi8-u",
    "Shift_JIS": "shift_jis", "Windows-31J": "shift_jis",
    "Extended_UNIX_Code_Packed_Format_for_Japanese": "euc-jp", "ISO-2022-JP": "iso-2022-jp",
    "GBK": "gbk", "GB2312": "gbk", "GB_2312-80": "gbk", "GB18030": "gb18030", "Big5": "big5",
    "Big5-HKSCS": "big5", "EUC-KR": "euc-kr", "KS_C_5601-1987": "euc-kr",
}

# Microsoft's code page names for the code pages this build has, where neither list has them
MICROSOFT = {
    "cp65001": "utf-8", "cp737": "ibm737", "ibm737": "ibm737", "cp874": "windows-874",
    "cp932": "shift_jis", "cp949": "euc-kr", "ms949": "euc-kr",
    "cp950": "big5", "ms950": "big5",
}
# The engine's own id for an encoding no list names
OWN = {"x-mac-greek": "x-mac-greek"}


def table():
    rows = list(csv.DictReader(open(CSV, encoding="utf-8", newline="")))
    by = {r["Name"]: r for r in rows}
    names, source = {}, {}
    for eid, labels in WHATWG.items():
        for label in labels.split():
            assert label not in names, label
            names[label], source[label] = eid, "whatwg"
    for name, eid in IANA.items():
        r = by[name]
        for n in [name, r["Preferred MIME Name"]] + r["Aliases"].split("\n"):
            n = n.strip().lower()
            if n and n not in names:
                names[n], source[n] = eid, "iana"
    for extra, tag in ((MICROSOFT, "microsoft"), (OWN, "own")):
        for n, eid in extra.items():
            if n not in names:
                names[n], source[n] = eid, tag
    order = list(WHATWG) + ["utf-32le", "utf-32be", "ibm437", "ibm737", "ibm850", "ibm852", "ibm869",
                            "x-mac-greek"]
    assert set(names.values()) <= set(order), set(names.values()) - set(order)
    heads = {"whatwg": "WHATWG", "iana": "IANA", "microsoft": "Microsoft", "own": "this build's id"}
    lines = []
    for eid in order:
        mine = sorted(n for n in names if names[n] == eid)
        if not mine:
            continue
        lines.append("    // %s" % eid)
        for tag in heads:
            group = [n for n in mine if source[n] == tag]
            if group:
                lines.append("    // - %s" % heads[tag])
                lines += ['    {"%s", "%s"},' % (n, eid) for n in group]
    counts = {heads[t]: sum(1 for v in source.values() if v == t) for t in heads}
    return "\n".join(lines) + "\n", len(names), counts


def csv_is_the_readmes():
    """The CSV's SHA-256 against the one the README gives: a CSV fetched again, or changed by a
    checkout's line endings, isn't the registry the table was made from"""
    m = re.search(r"SHA-256: `([0-9a-f]{64})`", open(README, encoding="utf-8").read())
    if not m:
        print("charset-names: no SHA-256 in", os.path.relpath(README, REPO))
        sys.exit(1)
    got = hashlib.sha256(open(CSV, "rb").read()).hexdigest()
    if got != m.group(1):
        print("DIFFERENT:", os.path.relpath(CSV, REPO), "has SHA-256", got, "and",
              os.path.relpath(README, REPO), "gives", m.group(1))
        sys.exit(1)
    print("charset-names:", os.path.relpath(CSV, REPO), "is the README's (SHA-256", got + ")")


def main():
    args = sys.argv[1:]
    if any(a not in ("--check", "--write") for a in args) or len(args) > 1:
        print("usage: charset-names.py [--check | --write]")
        sys.exit(2)
    csv_is_the_readmes()
    made, count, counts = table()
    text = open(CPP, encoding="utf-8", newline="").read()
    open_ = "constexpr Name kNames[] = {\n"
    start = text.index(open_) + len(open_)
    end = text.index("};\n", start)
    print("charset-names: %d names, %s" % (count, ", ".join("%s %d" % kv for kv in counts.items())))
    if args == ["--write"]:
        open(CPP, "w", encoding="utf-8", newline="").write(text[:start] + made + text[end:])
        print("wrote", os.path.relpath(CPP, REPO))
    elif text[start:end] != made:
        print("DIFFERENT:", os.path.relpath(CPP, REPO), "isn't what charset-names.py makes (--write)")
        sys.exit(1)
    else:
        print("charset-names:", os.path.relpath(CPP, REPO), "is the table this script makes")


if __name__ == "__main__":
    main()
