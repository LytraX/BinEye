#!/usr/bin/env python3
"""Read number's and Write number's vectors, from Python's standard library only.

    python -I scripts/bitsmixer/bytes-number-oracle.py            # checks the vectors files
    python -I scripts/bitsmixer/bytes-number-oracle.py --write    # writes them

- **Read number:** struct.unpack (b B h H i I q Q f d, with < and >) for 8 to 64 bits and the
  floats; int.from_bytes(..., signed=) for 24 and 128 bits. The number value it gives (ENGINE.md,
  "The number value") is written by this script: an integer at the type's width (24 bits at 32),
  byte 1 records the chosen width and the reading (signed or unsigned); a float as binary64, from
  struct.pack('<d', the value struct gave). Every type, sign and byte order; the edges (0, 1, -1,
  the extremes); an offset; too few bytes (the error names how many there were).
- **Write number:** struct.pack and int.to_bytes(..., signed=), whose OverflowError is the
  node's "doesn't fit"; a float into an integer type is refused by the rule. An integer into a
  float: float64 by float(n) (Python rounds an int to nearest, ties to even); float32 by this
  script's own rounding of the int to 24 bits (ties to even), checked against
  struct.pack('<f', float(n)) wherever float(n) is exact (|n| <= 2^53), since a double rounding
  could differ past it. struct.pack('<f') of a float past binary32's range raises OverflowError:
  the node's floatRange.
- **NaNs** are made by hand (struct's float32 to float64 conversion quiets a signaling NaN through
  the C cast, which the op doesn't: it keeps the bits, ENGINE.md "Read number and Write number"):
  a quiet and a signaling float32 NaN read, and a binary64 NaN written as float32 (its payload's
  top 23 bits, made quiet when they're all zero).
"""
import json
import math
import os
import struct
import sys

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops", "bridge")

TYPES = {"int8": 1, "int16": 2, "int24": 3, "int32": 4, "int64": 8, "int128": 16,
         "float32": 4, "float64": 8}
FMT = {1: "b", 2: "h", 4: "i", 8: "q"}


def int_value(n, width=None, signed=None, chosen=False):
    """A number value of a Python int: at `width` with byte 1 `signed`, or the narrowest"""
    if width is None:
        for w in (8, 16, 32, 64, 128, 256, 512, 1024):
            if 0 <= n < (1 << w):
                width, signed = w, False
                break
            if n < 0 and n >= -(1 << (w - 1)):
                width, signed = w, True
                break
    flags = int(signed) | (2 if chosen else 0)
    return bytes([0, flags, width & 255, width >> 8]) + (n % (1 << width)).to_bytes(
        width // 8, "little")


def float_value(d):
    return bytes([1, 1, 64, 0]) + struct.pack("<d", d)


def float_bits_value(bits):
    return bytes([1, 1, 64, 0]) + bits.to_bytes(8, "little")


def read_int(data, n, signed, order):
    if n in FMT:
        f = ("<" if order == "little" else ">") + (FMT[n] if signed else FMT[n].upper())
        return struct.unpack(f, data)[0]
    return int.from_bytes(data, order, signed=signed)


def read_case(name, data, typ, signed, order, offset=0):
    n = TYPES[typ]
    params = {"type": typ, "order": order}
    if typ.startswith("int"):
        params["isSigned"] = signed
    if offset:
        params["offset"] = offset
    case = {"name": name, "params": params, "in": {"in": {"hex": data.hex()}}}
    have = len(data) - offset if offset <= len(data) else 0
    if have < n:
        case["error"] = {"key": "bridge.number.read.errors.tooFew",
                         "values": {"need": str(n), "offset": str(offset), "have": str(max(have, 0))}}
        return case
    chunk = data[offset:offset + n]
    if typ.startswith("float"):
        f = ("<" if order == "little" else ">") + ("f" if n == 4 else "d")
        value = float_value(struct.unpack(f, chunk)[0])
    else:
        width = 32 if n == 3 else n * 8
        value = int_value(read_int(chunk, n, signed, order), width, signed, chosen=True)
    case["out"] = {"out": {"hex": value.hex()}}
    return case


def round_to_float32(n):
    """An int rounded to binary32 (nearest, ties to even): the IEEE bits, or None past its range"""
    if n == 0:
        return 0
    sign = 0x80000000 if n < 0 else 0
    m = abs(n)
    e = m.bit_length() - 1
    if m.bit_length() > 24:
        shift = m.bit_length() - 24
        top, rest = m >> shift, m & ((1 << shift) - 1)
        half = 1 << (shift - 1)
        if rest > half or (rest == half and top & 1):
            top += 1
            if top >> 24:
                top >>= 1
                e += 1
    else:
        top = m << (24 - m.bit_length())
    if e > 127:
        return None
    return sign | ((e + 127) << 23) | (top & 0x7FFFFF)


def write_case(name, value_bytes, typ, signed, order, number):
    """`number` is the Python value the input stands for (int or float), for the expectation"""
    n = TYPES[typ]
    params = {"type": typ, "order": order}
    if typ.startswith("int"):
        params["isSigned"] = signed
    case = {"name": name, "params": params, "in": {"in": {"hex": value_bytes.hex()}}}
    shown = number_text(number)
    if typ.startswith("int"):
        if isinstance(number, float):
            case["error"] = {"key": "bridge.number.write.errors.floatAsInteger",
                             "values": error_values({"value": shown})}
            return case
        try:
            out = number.to_bytes(n, order, signed=signed)
        except OverflowError:
            bits = n * 8
            if signed:
                case["error"] = {"key": "bridge.number.write.errors.notFitSigned",
                                 "values": error_values({"value": shown, "bits": str(bits),
                                                         "min": str(-(1 << (bits - 1))),
                                                         "max": str((1 << (bits - 1)) - 1)})}
            else:
                case["error"] = {"key": "bridge.number.write.errors.notFitUnsigned",
                                 "values": error_values({"value": shown, "bits": str(bits),
                                                         "max": str((1 << bits) - 1)})}
            return case
        if n in FMT:
            f = ("<" if order == "little" else ">") + (FMT[n] if signed else FMT[n].upper())
            assert struct.pack(f, number) == out
        case["out"] = {"out": {"hex": out.hex()}}
        return case
    e = "<" if order == "little" else ">"
    try:
        if typ == "float64":
            x = float(number)  # an int: rounded to nearest, ties to even (OverflowError past it)
            out = struct.pack(e + "d", x)
        elif isinstance(number, float):
            out = struct.pack(e + "f", number)
        else:
            bits = round_to_float32(number)
            if bits is None:
                raise OverflowError
            if abs(number) <= (1 << 53):
                assert struct.pack("<I", bits) == struct.pack("<f", float(number)), number
            out = bits.to_bytes(4, order)
    except OverflowError:
        case["error"] = {"key": "bridge.number.write.errors.floatRange",
                         "values": error_values({"value": shown,
                                                 "bits": "32" if typ == "float32" else "64"})}
        return case
    case["out"] = {"out": {"hex": out.hex()}}
    return case


def error_values(values):
    """An error's values as the engine keeps them: one past 256 characters keeps its first 256,
    then "…(N characters)", N its length grouped by thousands"""
    return {k: v if len(v) <= 256 else f"{v[:256]}…({len(v):,} characters)"
            for k, v in values.items()}


def number_text(x):
    """As the engine's number::text writes a value: an int in decimal; a float as C++'s
    std::to_chars writes it shortest: the shortest digits that read back (repr's), in fixed or
    scientific notation, whichever is shorter, fixed on a tie (the standard's rule); inf, nan"""
    if isinstance(x, int):
        return str(x)
    if math.isnan(x):
        return "-nan" if math.copysign(1, x) < 0 else "nan"
    if math.isinf(x):
        return "-inf" if x < 0 else "inf"
    return shortest_text(x)


def shortest_text(x):
    from decimal import Decimal
    sign, digits, exp = Decimal(repr(x)).as_tuple()
    ds = "".join(map(str, digits)).lstrip("0") or "0"
    # strip trailing zeros into the exponent
    exp += len("".join(map(str, digits))) - len("".join(map(str, digits)).rstrip("0") or "0")
    ds = ds.rstrip("0") or "0"
    neg = "-" if sign else ""
    if ds == "0":
        return neg + "0"
    point = len(ds) + exp  # the decimal point's place after the first `point` digits
    sci_exp = point - 1
    sci = ds[0] + ("." + ds[1:] if len(ds) > 1 else "") + "e" + ("-" if sci_exp < 0 else "+") +         str(abs(sci_exp)).rjust(2, "0")
    if point <= 0:
        fixed = "0." + "0" * (-point) + ds
    elif point >= len(ds):
        fixed = ds + "0" * (point - len(ds))
    else:
        fixed = ds[:point] + "." + ds[point:]
    return neg + (fixed if len(fixed) <= len(sci) else sci)


def read_cases():
    cases = []
    edges = {
        1: [0, 1, 0x7F, 0x80, 0xFF],
        2: [0, 1, 0x7FFF, 0x8000, 0xFFFF, 0x1234],
        3: [0, 1, 0x7FFFFF, 0x800000, 0xFFFFFF, 0x123456],
        4: [0, 1, 0x7FFFFFFF, 0x80000000, 0xFFFFFFFF, 0x12345678],
        8: [0, 1, (1 << 63) - 1, 1 << 63, (1 << 64) - 1, 0x0123456789ABCDEF],
        16: [0, 1, (1 << 127) - 1, 1 << 127, (1 << 128) - 1, 0x0123456789ABCDEF0011223344556677],
    }
    for typ, n in TYPES.items():
        if not typ.startswith("int"):
            continue
        for signed in (False, True):
            for order in ("little", "big"):
                for u in edges[n]:
                    data = u.to_bytes(n, "little")
                    cases.append(read_case("%s %s %s: %s" % (typ, "signed" if signed else "unsigned",
                                                             order, data.hex()),
                                           data, typ, signed, order))
    floats = [0.0, -0.0, 1.0, -1.5, 0.1, 3.4028234663852886e38, 1.401298464324817e-45,
              1.1754943508222875e-38, float("inf"), float("-inf"), 1e300, 5e-324, 123456.789]
    for typ in ("float32", "float64"):
        f = "f" if typ == "float32" else "d"
        for order in ("little", "big"):
            for x in floats:
                try:
                    data = struct.pack(("<" if order == "little" else ">") + f, x)
                except OverflowError:
                    continue
                cases.append(read_case("%s %s: %r" % (typ, order, x), data, typ, False, order))
    # An offset, past a header; the user's length header (2 bytes, big endian)
    blob = bytes.fromhex("00102030405060708090a0b0c0d0e0ff")
    for typ, off in (("int16", 1), ("int32", 3), ("int24", 13), ("int64", 8), ("float32", 12)):
        cases.append(read_case("%s at offset %d" % (typ, off), blob, typ, True, "little", off))
    header = bytes.fromhex("0005") + b"hello" + b"rest"
    cases.append(read_case("a 2-byte big-endian length header", header, "int16", False, "big"))
    # Too few bytes: at the end, past the end, an empty input
    cases.append(read_case("too few: 3 of 4", bytes(3), "int32", False, "little"))
    cases.append(read_case("too few: an offset past the end", bytes(4), "int8", False, "little", 9))
    cases.append(read_case("too few: an offset at the end", bytes(4), "int16", False, "little", 4))
    cases.append(read_case("too few: empty", b"", "float64", False, "little"))
    cases.append(read_case("too few: 15 of 16", bytes(20), "int128", False, "big", 5))
    # NaNs, by hand: the float32's bits widened, its payload shifted up 29 bits
    for name, f32, f64 in (("a quiet float32 NaN", 0x7FC00001, 0x7FF8000020000000),
                           ("a signaling float32 NaN, kept signaling", 0x7F800001, 0x7FF0000020000000),
                           ("a negative quiet float32 NaN", 0xFFC00000, 0xFFF8000000000000)):
        cases.append({"name": name, "params": {"type": "float32", "order": "little"},
                      "in": {"in": {"hex": f32.to_bytes(4, "little").hex()}},
                      "out": {"out": {"hex": float_bits_value(f64).hex()}}})
    return cases


def write_cases():
    cases = []
    ints = [(0, None), (1, None), (5, (16, True)), (127, None), (128, None), (255, None), (256, None),
            (300, None), (-1, None), (-128, None), (-129, None), (32767, None), (65535, None),
            (65536, None), (-32768, None), ((1 << 23) - 1, None), (1 << 23, None), (-(1 << 23), None),
            ((1 << 31) - 1, None), (1 << 31, None), ((1 << 63) - 1, None), (1 << 63, None),
            (-(1 << 63), None), ((1 << 64) - 1, None), (1 << 64, None), ((1 << 127) - 1, None),
            (-(1 << 127), None), ((1 << 128) - 1, None), (1 << 128, None), (-1, (1024, True)),
            ((1 << 200) + 5, None)]
    for typ in TYPES:
        if not typ.startswith("int"):
            continue
        for signed in (False, True):
            for order in ("little", "big"):
                for n, at in ints:
                    vb = int_value(n) if at is None else int_value(n, *at)
                    cases.append(write_case("%s %s %s: %d%s" % (
                        typ, "signed" if signed else "unsigned", order, n,
                        "" if at is None else " (%d bits, read signed)" % at[0]), vb, typ, signed, order, n))
        cases.append(write_case("%s: a float is refused" % typ, float_value(2.5), typ, False, "little", 2.5))
    flts = [0.0, -0.0, 1.0, -1.5, 0.1, 3.4028234663852886e38, 3.4028235677973366e38, 3.5e38,
            float("inf"), float("-inf"), 1e300, -1e300, 5e-324, 1e-46, 1.4e-45]
    for typ in ("float32", "float64"):
        for order in ("little", "big"):
            for x in flts:
                cases.append(write_case("%s %s: the float %r" % (typ, order, x), float_value(x),
                                        typ, False, order, x))
            for n in (0, 1, -7, 16777216, 16777217, 16777219, (1 << 53) + 1, (1 << 53) + 3,
                      -(1 << 60) - 1, (1 << 100) + (1 << 76), (1 << 127) + (1 << 103),
                      (1 << 128) - (1 << 103), (1 << 128) - (1 << 104), (1 << 1023) * 2 - 1):
                cases.append(write_case("%s %s: the integer %d" % (typ, order, n), int_value(n),
                                        typ, False, order, n))
    # NaNs written as float32, by hand: the top 23 bits of the payload, quiet when they're zero
    for name, f64, f32 in (("a quiet NaN as float32", 0x7FF8000020000000, 0x7FC00001),
                           ("a NaN whose payload's top bits are zero becomes quiet", 0x7FF0000000000001, 0x7FC00000),
                           ("a negative NaN as float32", 0xFFF8000000000000, 0xFFC00000)):
        cases.append({"name": name, "params": {"type": "float32", "order": "little"},
                      "in": {"in": {"hex": float_bits_value(f64).hex()}},
                      "out": {"out": {"hex": f32.to_bytes(4, "little").hex()}}})
    cases.append({"name": "a NaN as float64 keeps its bits", "params": {"type": "float64", "order": "big"},
                  "in": {"in": {"hex": float_bits_value(0x7FF4000000000123).hex()}},
                  "out": {"out": {"hex": (0x7FF4000000000123).to_bytes(8, "big").hex()}}})
    cases.append({"name": "a decimal kind is refused", "params": {"type": "int8"},
                  "in": {"in": {"hex": "020040000000000000000000"}},
                  "error": {"key": "engine.errors.numberKind", "values": {"kind": "2"}}})
    return cases


SOURCE_READ = ("Made for task 133: every expected number is from Python's struct.unpack (8 to 64 "
               "bits, the floats) and int.from_bytes (24 and 128 bits), written as a number value "
               "by scripts/bitsmixer/bytes-number-oracle.py; the NaNs by hand (its header says why)")
SOURCE_WRITE = ("Made for task 133: every expected byte string is from Python's struct.pack and "
                "int.to_bytes (OverflowError: doesn't fit), float(int) for float64 and the "
                "script's own rounding to float32 checked against struct.pack where exact "
                "(scripts/bitsmixer/bytes-number-oracle.py); the NaNs by hand")

FILES = {
    os.path.join(OPS, "read-number", "vectors", "made.json"): (SOURCE_READ, read_cases),
    os.path.join(OPS, "write-number", "vectors", "made.json"): (SOURCE_WRITE, write_cases),
}


def main():
    write = "--write" in sys.argv
    problems = 0
    for path, (source, make) in FILES.items():
        doc = {"source": source, "made": True, "cases": make()}
        names = [c["name"] for c in doc["cases"]]
        dup = {n for n in names if names.count(n) > 1}
        assert not dup, dup
        if write:
            with open(path, "w", encoding="utf-8", newline="") as f:
                json.dump(doc, f, ensure_ascii=False, indent=2)
                f.write("\n")
            print("wrote", os.path.relpath(path, REPO), len(doc["cases"]), "cases")
            continue
        try:
            have = json.load(open(path, encoding="utf-8"))
        except FileNotFoundError:
            have = None
        print(("ok " if have == doc else "differs: ") + os.path.relpath(path, REPO))
        problems += have != doc
    print("%d problems" % problems)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
