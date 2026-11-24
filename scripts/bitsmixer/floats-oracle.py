#!/usr/bin/env python3
"""The floats' vectors (task 137 fix 1; bineye/core/floats.h), from Python's standard library only.

    python -I scripts/bitsmixer/floats-oracle.py            # checks the file below
    python -I scripts/bitsmixer/floats-oracle.py --write    # writes it

src-shared/cpp/bitsmixer/tests/floats-vectors.json: what the engine's floats.h must give, which is
std::to_chars's and std::from_chars's text. The test runner checks it on every machine (the Mac
too, where std's can't build), and on Windows, Linux and WebAssembly also compares floats.h with
std's own on these and on 10^7 random doubles and 10^6 random strings.

- **Formatting:** the shortest digits are Python's repr() (David Gay's shortest round-trip, the
  closest of the shortest), laid out as std::to_chars does: fixed or scientific, whichever is
  shorter, fixed on a tie; a whole number in fixed form is its exact digits (printf's %.0f, so
  2^70 is 1180591620717411303424); scientific's exponent has at least two digits and a sign.
- **Parsing:** std::from_chars's general format reads the longest prefix of: an optional -, digits
  with an optional point (at least one digit), an optional exponent (e or E, an optional sign,
  digits), or inf, infinity, nan, nan(letters, digits, _) in any case. The value is Python's
  float() of that prefix, correctly rounded. Rounded to an infinity, or to zero from non-zero
  digits, it's out of range.
"""
import json
import math
import os
import random
import re
import struct
import sys

sys.dont_write_bytecode = True
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(REPO, "src-shared", "cpp", "bitsmixer", "tests", "floats-vectors.json")


def bits(d):
    return struct.unpack("<Q", struct.pack("<d", d))[0]


def of_bits(b):
    return struct.unpack("<d", struct.pack("<Q", b))[0]


def digits_exp(d):
    """d > 0, finite: the shortest digits (no trailing zeros) and e, d = digits × 10^e"""
    r = repr(d)
    mant, _, ex = r.partition("e")
    e = int(ex) if ex else 0
    whole, _, frac = mant.partition(".")
    if frac == "0":
        frac = ""
    digits = (whole + frac).lstrip("0")
    e -= len(frac)
    stripped = digits.rstrip("0")
    e += len(digits) - len(stripped)
    return stripped, e


def special(d, sci):
    if math.isnan(d):
        return "-nan" if math.copysign(1, d) < 0 else "nan"
    if math.isinf(d):
        return "-inf" if d < 0 else "inf"
    if d == 0:
        return ("-" if math.copysign(1, d) < 0 else "") + ("0e+00" if sci else "0")
    return None


def scientific_of(sign, digits, e):
    x = len(digits) - 1 + e
    mant = digits[0] + ("." + digits[1:] if len(digits) > 1 else "")
    return sign + mant + "e" + ("-" if x < 0 else "+") + "%02d" % abs(x)


def scientific(d):
    s = special(d, True)
    if s is not None:
        return s
    digits, e = digits_exp(abs(d))
    return scientific_of("-" if d < 0 else "", digits, e)


def shortest(d):
    s = special(d, False)
    if s is not None:
        return s
    sign = "-" if d < 0 else ""
    digits, e = digits_exp(abs(d))
    n = len(digits)
    sci = scientific_of("", digits, e)
    if e >= 0:
        fixed = str(int(abs(d)))  # exact, as %.0f
    elif n + e > 0:
        fixed = digits[: n + e] + "." + digits[n + e:]
    else:
        fixed = "0." + "0" * (-(n + e)) + digits
    return sign + (fixed if len(fixed) <= len(sci) else sci)


NUM = re.compile(r"-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")
SPECIAL = re.compile(r"-?(?:infinity|inf|nan\([0-9A-Za-z_]*\)|nan)", re.IGNORECASE)


def parse(text):
    """(status, used, bits): status ok, invalid or range"""
    m = SPECIAL.match(text)
    if m:
        t = m.group(0)
        body = t.lstrip("-").lower()
        neg = t.startswith("-")
        if body.startswith("nan"):
            v = -math.nan if neg else math.nan
            return "ok", len(t), "nan" if not neg else "-nan"
        return "ok", len(t), bits(-math.inf if neg else math.inf)
    m = NUM.match(text)
    if not m:
        return "invalid", 0, None
    t = m.group(0)
    v = float(t)
    mant = re.split(r"[eE]", t)[0]
    nonzero = any(c in "123456789" for c in mant)
    if math.isinf(v) or (v == 0 and nonzero):
        return "range", len(t), None
    return "ok", len(t), bits(v)


def doubles(rng):
    out = [0.0, -0.0, math.inf, -math.inf, 5e-324, -5e-324, of_bits(0x000FFFFFFFFFFFFF),
           2.2250738585072014e-308, 1.7976931348623157e308, -1.7976931348623157e308, 1.0, -1.0,
           0.1, 0.2, 0.3, 1 / 3, 2 / 3, math.pi, math.e, 2.0**53, 2.0**53 + 2, 2.0**63, 2.0**64,
           2.0**70, 1.2345678901234568e20, 9.999999999999999e22, 1e22, 1e23, 123456.0, 1234567.0,
           0.5, 0.25, 0.125, 100.0, 1e15, 1e16, 1e17, 123456789012345680.0, 4.35, 0.3e-5]
    for k in range(-30, 31):
        x = 10.0**k
        out += [x, math.nextafter(x, 0), math.nextafter(x, math.inf), 9 * x, 1.5 * x, 12345 * x]
    for k in range(-1074, 1024, 37):
        out.append(2.0**k)
    for _ in range(3000):
        b = rng.getrandbits(64)
        d = of_bits(b)
        if not math.isnan(d):
            out.append(d)
    for _ in range(2000):
        out.append(rng.randrange(1, 10**rng.randrange(1, 18)) * 10.0**rng.randrange(-25, 25))
    return out


def strings(rng):
    out = ["0", "-0", "1", "-1", ".5", "5.", "-.5", "1e", "1e+", "1e-", "1e5x", "1.5E+3", "1E-3",
           "+1", " 1", "", "-", ".", "-.", "e5", "inf", "-INF", "Infinity", "-infinity", "infinit",
           "infx", "nan", "-nan", "NaN(123)", "nan(", "nan()", "nan(a_1)", "nan(a-1)", "1e400",
           "-1e400", "1e-400", "-1e-400", "0e400", "0.000e-400", "4.9e-324", "5e-324",
           "2.4703282292062327e-324", "2.4703282292062328e-324", "1.7976931348623157e308",
           "1.7976931348623158e308", "1.7976931348623159e308", "2.2250738585072011e-308",
           "2.2250738585072012e-308", "0x1p3", "1_0", "00001", "1." + "0" * 800 + "1",
           "9" * 400, "0." + "0" * 400 + "1", "1e00000000000000000000001", "1e-0000000000000000000001",
           "123456789012345678901234567890", "0.1000000000000000055511151231257827",
           "9007199254740993", "9007199254740992.5", "1.5", "2.5e-1", "--1", "-+1", "1.2.3",
           "1e2e3", "١"]
    for _ in range(3000):
        n = rng.randrange(1, 26)
        ds = "".join(rng.choice("0123456789") for _ in range(n))
        cut = rng.randrange(0, n + 1)
        s = ("-" if rng.random() < 0.3 else "") + ds[:cut] + ("." if rng.random() < 0.6 else "") + ds[cut:]
        if rng.random() < 0.5:
            s += rng.choice("eE") + rng.choice(["", "+", "-"]) + str(rng.randrange(0, 340))
        if rng.random() < 0.1:
            s += rng.choice(["x", " ", "e", ".", "+"])
        out.append(s)
    return out


def build():
    rng = random.Random(137)
    fmt = []
    for d in doubles(rng):
        fmt.append({"bits": "%016x" % bits(d), "shortest": shortest(d), "scientific": scientific(d)})
    par = []
    for s in strings(rng):
        st, used, b = parse(s)
        case = {"text": s, "status": st, "used": used}
        if b is not None:
            case["bits"] = b if isinstance(b, str) else "%016x" % b
        par.append(case)
    return {
        "source": "Made for task 137 fix 1: scripts/bitsmixer/floats-oracle.py, Python's repr() for the shortest digits (laid out as std::to_chars does) and float() for the values (the prefix std::from_chars reads); every machine's runner checks it",
        "made": True,
        "format": fmt,
        "parse": par,
    }


def main():
    want = build()
    text = json.dumps(want, indent=1, ensure_ascii=True) + "\n"
    if "--write" in sys.argv:
        with open(OUT, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        print("wrote %s: %d format cases, %d parse cases" % (os.path.relpath(OUT, REPO), len(want["format"]), len(want["parse"])))
        return 0
    with open(OUT, encoding="utf-8") as f:
        have = json.load(f)
    bad = 0 if have == want else 1
    print("floats-oracle.py: %d format cases, %d parse cases, %s" % (len(want["format"]), len(want["parse"]), "0 different" if not bad else "the file differs"))
    return bad


if __name__ == "__main__":
    sys.exit(main())
