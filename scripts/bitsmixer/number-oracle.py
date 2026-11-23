#!/usr/bin/env python3
"""Text to number's made cases (task 131), from Python's standard library only.

    python -I scripts/bitsmixer/number-oracle.py            # checks the vectors file below
    python -I scripts/bitsmixer/number-oracle.py --write    # writes it

The number reader's rules (bitsmixer-lists.md 5.1a; ENGINE.md, "The number reader"), read here
by this script's own regular expressions, then Python's int(), float() and Fraction:
- white space around the number (ASCII's, U+00A0, U+202F); a sign; decimal digits with a fraction
  and an exponent, or 0x, 0o, 0b and their digits;
- the decimal mark, a dot or a comma; a group separator (none, comma, dot, space, apostrophe,
  underscore) only between two digits of the whole part;
- As: Auto (an integer without a fraction or an exponent, else a float), Integer (refused when
  the value has a fractional part, never rounded), Float (binary64, correctly rounded: float()).

A number value (ENGINE.md, "The number value") is written as hex: 4 bytes of head, then the
integer's two's complement at the narrowest width of 8, 16, ... 1024 bits, or the binary64.
The errors' values are given where the case is simple enough to work them out by hand (the
position of the first character that can't be part of a number); elsewhere only the key.
"""
import json
import os
import re
import struct
import sys
from fractions import Fraction

REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
FILE = "src-shared/ops/bridge/text-to-number/vectors/made.json"
OP = "bridge.text.to-number"
SOURCE = ("Made for task 131 from bitsmixer-lists.md 5.1a's rules; every expected value is from "
          "Python's int(), float() and Fraction (scripts/bitsmixer/number-oracle.py)")

WS = " \t\n\r\v\f  "
GROUP = {"none": "", "comma": ",", "dot": ".", "space": "   ",
         "apostrophe": "'’", "underscore": "_"}
MARK = {"dot": ".", "comma": ","}


def int_value(n):
    if n == 0:
        n = 0
    for w in (8, 16, 32, 64, 128, 256, 512, 1024):
        if 0 <= n < (1 << w):
            return bytes([0, 0, w & 255, w >> 8]) + n.to_bytes(w // 8, "little")
        if -(1 << (w - 1)) <= n < 0:
            return bytes([0, 1, w & 255, w >> 8]) + (n % (1 << w)).to_bytes(w // 8, "little")
    return None


def bits_needed(n):
    return n.bit_length() if n >= 0 else (-n - 1).bit_length() + 1


def float_value(d):
    return bytes([1, 1, 64, 0]) + struct.pack("<d", d)


def read(text, mark="dot", group="none", as_="automatic"):
    """(value bytes, None) or (None, error name)"""
    m, g = MARK[mark], GROUP[group]
    if m in g:
        return None, "sameMarks"
    s = text.strip(WS)
    if not s:
        return None, "empty"
    gc = "[" + re.escape(g) + "]?" if g else ""
    hexd = re.fullmatch(r"([+-]?)0([xXoObB])(.+)", s)
    if hexd:
        base = {"x": 16, "o": 8, "b": 2}[hexd.group(2).lower()]
        digit = {16: "[0-9a-fA-F]", 8: "[0-7]", 2: "[01]"}[base]
        if not re.fullmatch(f"{digit}(?:{gc}{digit})*", hexd.group(3)):
            return None, "notNumber"
        n = int(re.sub("[" + re.escape(g) + "]", "", hexd.group(3)) if g else hexd.group(3), base)
        if hexd.group(1) == "-":
            n = -n
        if as_ == "floating":
            try:
                return float_value(float(n)), None
            except OverflowError:
                return None, "floatRange"
        v = int_value(n)
        return (v, None) if v else (None, "tooWide")
    dec = re.fullmatch(f"([+-]?)(\\d(?:{gc}\\d)*)?(?:{re.escape(m)}(\\d*))?(?:[eE]([+-]?\\d+))?", s)
    if not dec or (not dec.group(2) and not dec.group(3)):
        return None, "notNumber"
    sign, whole, frac, exp = dec.groups()
    whole = re.sub("[" + re.escape(g) + "]", "", whole) if (whole and g) else (whole or "")
    has_mark = m in s and (dec.group(3) is not None)
    has_exp = exp is not None
    ascii_ = sign + (whole or "0") + ("." + frac if frac else "") + ("e" + exp if has_exp else "")
    if as_ == "integer" or (as_ == "automatic" and not has_mark and not has_exp):
        q = Fraction(ascii_)
        if q.denominator != 1:
            return None, "fraction"
        n = int(q)
        v = int_value(n)
        return (v, None) if v else (None, "tooWide")
    d = float(ascii_)
    if d in (float("inf"), float("-inf")):
        return None, "floatRange"
    return float_value(d), None


CASES = [
    # (name, text, params, error values or None)
    ("an integer", "42", {}), ("a sign", "+42", {}), ("a minus", "-42", {}),
    ("zero", "0", {}), ("minus zero is the integer 0", "-0", {}),
    ("the widths: 255 is 8 bits", "255", {}), ("256 is 16 bits", "256", {}),
    ("-128 is 8 bits", "-128", {}), ("-129 is 16 bits", "-129", {}),
    ("2^64 is 128 bits", "18446744073709551616", {}),
    ("2^1024 - 1 is 1024 bits", str((1 << 1024) - 1), {}),
    ("-2^1023 is 1024 bits", str(-(1 << 1023)), {}),
    ("2^1024 is past 1024 bits", str(1 << 1024), {}, {"bits": "1025"}),
    ("-2^1023 - 1 is past 1024 bits", str(-(1 << 1023) - 1), {}, {"bits": "1025"}),
    ("a fraction is a float", "19.99", {}), ("a leading mark", ".5", {}),
    ("a trailing mark", "5.", {}), ("an exponent", "1e3", {}), ("a capital E and a sign", "2.5E-3", {}),
    ("an exponent's plus", "1e+2", {}), ("minus zero float", "-0.0", {}),
    ("white space around", "  \t 7 \n", {}), ("no-break spaces around", " 12 ", {}),
    ("hex", "0x1F", {}), ("hex, lower x and digits", "0xff", {}), ("hex, a minus", "-0x10", {}),
    ("octal", "0o17", {}), ("binary", "0b1011", {}), ("a capital B", "0B11", {}),
    ("hex, 1024 bits", "0x" + "f" * 256, {}),
    ("hex past 1024 bits", "0x1" + "0" * 256, {}, {"bits": "1025"}),
    ("hex as a float", "0x1F", {"as": "floating"}),
    ("hex past 2^53 as a float, rounded to even", "0x20000000000001", {"as": "floating"}),
    ("an integer as a float", "42", {"as": "floating"}),
    ("2^1024 as a float", str(1 << 1024), {"as": "floating"}, {}),
    ("a decimal comma", "19,99", {"mark": "comma"}),
    ("a decimal comma, an exponent", "1,5e2", {"mark": "comma"}),
    ("a dot isn't a decimal mark when the mark is a comma", "19.99", {"mark": "comma"}, "pos"),
    ("group: comma", "1,234,567", {"group": "comma"}),
    ("group: comma with a fraction", "1,234.5", {"group": "comma"}),
    ("group: dot with a decimal comma", "1.234.567,89", {"mark": "comma", "group": "dot"}),
    ("group: space", "1 234 567", {"group": "space"}),
    ("group: no-break space", "1 234", {"group": "space"}),
    ("group: narrow no-break space", "1 234", {"group": "space"}),
    ("group: apostrophe", "1'234'567", {"group": "apostrophe"}),
    ("group: right single quote", "1’234", {"group": "apostrophe"}),
    ("group: underscore", "1_000_000", {"group": "underscore"}),
    ("group: underscore in hex", "0xFF_FF", {"group": "underscore"}),
    ("group: Indian grouping is digits between separators", "1,23,45,678", {"group": "comma"}),
    ("group: a separator at the start", ",123", {"group": "comma"}, "pos"),
    ("group: two separators", "1,,234", {"group": "comma"}, "pos"),
    ("group: a separator before the mark", "1,.5", {"group": "comma"}, "pos"),
    ("group: not in the fraction", "1.234,5", {"group": "comma"}, "pos"),
    ("no group: a comma is refused", "1,234", {}, "pos"),
    ("the same mark twice", "1", {"mark": "comma", "group": "comma"}, {"mark": ",", "notext": True}),
    ("As Integer: a fraction is refused", "1.5", {"as": "integer"}, {}),
    ("As Integer: 1.0 is 1", "1.0", {"as": "integer"}),
    ("As Integer: 1.5e3 is 1500", "1.5e3", {"as": "integer"}),
    ("As Integer: 1e-1 has a fraction", "1e-1", {"as": "integer"}, {}),
    ("As Integer: 100e-2 is 1", "100e-2", {"as": "integer"}),
    ("As Float: an integer's text", "7", {"as": "floating"}),
    ("Auto: 1.0 is a float", "1.0", {}),
    ("Auto: 1e2 is a float", "1e2", {}),
    ("past a float's range", "1e400", {}, {}),
    ("under a float's range is zero", "1e-400", {}),
    ("the largest float", "1.7976931348623157e308", {}),
    ("past it by rounding", "1.7976931348623159e308", {}, {}),
    ("a float's correct rounding", "0.1", {}),
    ("a 30-digit fraction", "3.14159265358979323846264338327", {}),
    ("empty", "", {}, {}), ("white space only", "   ", {}, {}),
    ("a currency sign", "$5", {}, "pos"), ("a unit", "5 kg", {}, "pos"), ("a percent", "5%", {}, "pos"),
    ("letters", "abc", {}, "pos"), ("a sign alone", "-", {}, "pos"), ("two signs", "--5", {}, "pos"),
    ("a mark alone", ".", {}, "pos"), ("an exponent with no digits", "1e", {}, "pos"),
    ("a fraction in hex", "0x1.8", {}, "key"), ("no digits after 0x", "0x", {}, "key"),
    ("a digit past octal", "0o8", {}, "key"), ("inf isn't a number", "inf", {}, "pos"),
    ("NaN isn't a number", "NaN", {}, "pos"),
]

# The first character that can't be part of a number, by hand (1-based), for the "pos" cases
POSITIONS = {
    "a dot isn't a decimal mark when the mark is a comma": ("3", "."),
    "group: a separator at the start": ("1", ","),
    "group: two separators": ("2", ","),
    "group: a separator before the mark": ("2", ","),
    "group: not in the fraction": ("6", ","),
    "no group: a comma is refused": ("2", ","),
    "a currency sign": ("1", "$"),
    "a unit": ("2", " "),
    "a percent": ("2", "%"),
    "letters": ("1", "a"),
    "a sign alone": ("2", "the end"),
    "two signs": ("2", "-"),
    "a mark alone": ("2", "the end"),
    "an exponent with no digits": ("3", "the end"),
    "inf isn't a number": ("1", "i"),
    "NaN isn't a number": ("1", "N"),
}


def quote(text):
    return text if len(text) <= 40 else text[:40] + "…"


def make_cases():
    out = []
    for c in CASES:
        name, text, params = c[0], c[1], c[2]
        extra = c[3] if len(c) > 3 else None
        value, why = read(text, params.get("mark", "dot"), params.get("group", "none"),
                          params.get("as", "automatic"))
        case = {"name": name, "params": params, "in": {"in": {"text": text}}}
        if why is None:
            assert extra is None, name
            case["out"] = {"out": {"hex": value.hex()}}
        else:
            assert extra is not None, (name, why)
            err = {"key": f"{OP}.errors.{why}"}
            if extra == "pos":
                pos, found = POSITIONS[name]
                err["values"] = {"text": quote(text), "found": found, "position": pos}
            elif isinstance(extra, dict) and extra.get("notext"):
                err["values"] = {k: v for k, v in extra.items() if k != "notext"}
            elif isinstance(extra, dict):
                err["values"] = {"text": quote(text), **extra}
            # The key alone (a string): the runner then checks no values
            case["error"] = err if "values" in err else err["key"]
        out.append(case)
    # Skip on one text: the error stands (Skip leaves items out of a list only)
    out.append({"name": "Skip on one text is still the error", "params": {"misfit": "skip"},
                "in": {"in": {"text": "x"}}, "error": f"{OP}.errors.notNumber"})
    return out


IS_FILE = "src-shared/ops/bridge/is-number/vectors/made.json"
IS_OP = "bridge.number.is"
IS_SOURCE = ("Made for task 133 from the same cases as Text to number's (task 131): true where "
             "this script's reader reads the text, false where it gives any error but sameMarks, "
             "which is Is number's error too (scripts/bitsmixer/number-oracle.py)")


def is_cases():
    """Is number (task 133): Text to number's cases, true or false"""
    out = []
    for c in CASES:
        name, text, params = c[0], c[1], {k: v for k, v in c[2].items() if k != "misfit"}
        value, why = read(text, params.get("mark", "dot"), params.get("group", "none"),
                          params.get("as", "automatic"))
        case = {"name": name, "params": params, "in": {"in": {"text": text}}}
        if why == "sameMarks":
            case["error"] = f"{IS_OP}.errors.sameMarks"
        else:
            case["out"] = {"out": {"hex": "01" if why is None else "00"}}
        out.append(case)
    out.append({"name": "past 64 KiB is false", "params": {},
                "in": {"in": {"text": "1" * 65537}}, "out": {"out": {"hex": "00"}}})
    out.append({"name": "300 digits as a float is a number", "params": {"as": "floating"},
                "in": {"in": {"text": "1" * 300}}, "out": {"out": {"hex": "01"}}})
    return out


def main():
    problems = 0
    total = 0
    for file, source, make in ((FILE, SOURCE, make_cases), (IS_FILE, IS_SOURCE, is_cases)):
        doc = {"source": source, "made": True, "cases": make()}
        total += len(doc["cases"])
        path = os.path.join(REPO, file)
        if "--write" in sys.argv[1:]:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
            print(f"wrote {file}")
        else:
            with open(path, encoding="utf-8") as f:
                bad = 0 if json.load(f) == doc else 1
            if bad:
                print(f"{file} isn't what number-oracle.py writes (--write)")
            problems += bad
    print(f"number-oracle: {total} cases, {problems} problems")
    return problems


if __name__ == "__main__":
    sys.exit(main())
